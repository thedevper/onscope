// The dry run (dry-run-browser.mjs), one long walk: the whole sample site, from first baselines to the PR comment.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { flatten } from '../../../plugins/qa/web/scripts/lib/report.mjs';
import { freePort, qa, sandbox, skip } from './dry-run-browser.mjs';

test('dry run: the whole site, both screen sizes, a known bug, a planted accessibility fault, then the PR comment', { skip, timeout: 600_000 }, async () => {
  const dir = sandbox();
  const env = { PORT: String(await freePort()) };
  // First run: the repo's own suite runs as regression; the screenshots have no baseline yet.
  const first = qa(dir, env, 'run');
  assert.equal(first.code, 0, first.stderr);
  assert.equal(first.json.run.kind, 'local');
  assert.equal(first.json.run.url, null, 'no url in the requirements: the repo config\'s own baseURL and webServer are used');
  const r1 = JSON.parse(readFileSync(join(dir, '.qa-web', 'results.json'), 'utf8'));
  assert.ok(r1.suites.length, 'Playwright wrote its JSON results');
  assert.equal(first.json.summary.baseline, 4, 'two pages at two sizes: four first screenshots');
  assert.ok(existsSync(join(dir, 'qa', 'qa-web-ui.spec.mjs-snapshots')), 'the baselines sit beside the UI spec, to be committed');
  // The suite replayed AC1.1 and AC1.2 (passing tests name them); only BUG-1's test names AC1.3, and a bug test is no
  // replay, so AC1.3 is checked by hand with AC2.1, which no test names.
  assert.deepEqual(first.json.replayed, { passed: ['AC1.1', 'AC1.2'], failing: [], none: ['AC1.3', 'AC2.1'] });
  // A kept check in the repo's suite is checked alone in the main run, where it passes.
  const kept = qa(dir, env, 'bug-test', 'e2e/booking.spec.ts');
  assert.equal(kept.code, 0, kept.stderr);
  assert.deepEqual(kept.json.tests.map((t) => [t.title.slice(0, 5), t.status]), [['AC1.1', 'passed'], ['AC1.2', 'passed'], ['BUG-1', 'failed']]);

  // Second run compares against them; nothing on the site changed, so the screenshots pass.
  const second = qa(dir, env, 'run');
  assert.equal(second.code, 0, second.stderr);
  const report = qa(dir, env, 'report', '--pr', '7');
  assert.equal(report.code, 0, report.stderr);
  const body = report.json.body;
  assert.match(body, /^## qa-web: ❌ 1 open bug, 3 failing checks \(this comment does not block the merge\)$/m, 'BUG-1 and its own failing test are counted apart');
  assert.match(body, /\| Regression e2e \| 2 pass, 1 fail \|/);
  assert.match(body, /\| UI: screenshots vs last good \| 4 pass \|/);
  assert.match(body, /\| UI: accessibility \| 2 pass, 2 fail \|/, 'the home page logo has no alt, at both sizes');
  assert.match(body, /\| UI: fits the screen \| 4 pass \|/);
  assert.match(body, /image without alt/);
  assert.match(body, /BUG-1 \(high\)\*\* A booking with no phone number is confirmed · breaks AC1\.3/);
  assert.match(body, /BUG-1 AC1\.3 a booking with no phone is refused/);
  assert.match(body, /### Acceptance criteria with no test yet\n\n- AC2\.1 The home page links to \/book\./);
  assert.doesNotMatch(body, /AC1\.4/, 'a struck criterion is not asked for');
  assert.match(body, /\| Exploratory QA \| not run \|/);
  assert.ok(report.json.attach.length >= 1, 'the failing checks carry their screenshots');
  for (const f of report.json.attach) assert.ok(existsSync(join(dir, f)), `${f} exists to attach`);
  assert.equal(readFileSync(join(dir, '.qa-web', 'comment.md'), 'utf8'), body);
  assert.match(readFileSync(join(dir, '.gitignore'), 'utf8'), /^\.qa-web\/$/m);

  // A visible change to the home page, with a strip wider than any screen: its screenshots and its fit fail at both
  // sizes, with the difference picture attached.
  const server = join(dir, 'server.mjs');
  writeFileSync(server, readFileSync(server, 'utf8').replace('<h1>Book a visit</h1>', '<h1 style="color:#c00">Book a visit today</h1><div style="width:3000px;height:4px"></div>'));
  assert.equal(qa(dir, env, 'run').code, 0);
  const third = qa(dir, env, 'report');
  assert.match(third.json.body, /\| UI: screenshots vs last good \| 2 pass, 2 fail \|/);
  assert.match(third.json.body, /\| UI: fits the screen \| 2 pass, 2 fail \|/);
  assert.match(third.json.body, /scrolls sideways by \d+px/);
  assert.match(third.json.body, /\*\*screenshot \/\*\* \(qa-web-desktop\)/);
  assert.ok(third.json.attach.some((f) => /home-[0-9a-f]{6}-diff\.png$/.test(f)), `a diff picture is attached: ${third.json.attach}`);

  // The owner says the change was intended: --accept-ui rewrites qa-web's baselines only; the repo's suite is not run.
  const accept = qa(dir, env, 'run', '--accept-ui');
  assert.equal(accept.code, 0, accept.stderr);
  const accepted = flatten(JSON.parse(readFileSync(join(dir, '.qa-web', 'results.json'), 'utf8')));
  assert.ok(accepted.length && accepted.every((t) => /^qa-web-/.test(t.project)), 'only qa-web projects ran');
  assert.equal(qa(dir, env, 'run').code, 0);
  assert.match(qa(dir, env, 'report').json.body, /\| UI: screenshots vs last good \| 4 pass \|/);
});

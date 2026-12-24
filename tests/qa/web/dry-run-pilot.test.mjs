// The dry run (dry-run-browser.mjs) on the pilot's site, behind a sign-in: its pages and its bug tests.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { flatten } from '../../../plugins/qa/web/scripts/lib/report.mjs';
import { tempDir } from '../../helpers.mjs';
import { freePort, pilotSite, qa, skip, why } from './dry-run-browser.mjs';

// The pilot's faults, end to end: signed-in pages, the server's environment through `env:` and the repo's own test
// command, a page with an id, bug tests in a run of their own, and one that depends on another's data.
test('dry run: sign-in, environment, page values, bug tests apart', { skip, timeout: 600_000 }, async () => {
  const dir = pilotSite();
  const env = { PORT: String(await freePort()) };
  const today = new Date().toLocaleDateString('sv-SE');
  const bug = (n, slug, body) => {
    writeFileSync(join(dir, 'qa', 'bugs', `BUG-${n}-${slug}.qa.mjs`), `import { expect, test } from '@playwright/test';\n${body}\n`);
    writeFileSync(join(dir, 'qa', 'bugs', `BUG-${n}-${slug}.md`), ['---', 'qa-web-bug: 1', `id: BUG-${n}`, `title: ${slug}`, 'severity: low', 'status: open', 'criteria: [AC1.2]',
      `found: ${today}`, `test: qa/bugs/BUG-${n}-${slug}.qa.mjs`, '---', '## Steps', '1. a', '## Expected', 'e', '## Actual', 'a'].join('\n'));
  };
  // BUG-2 changes the shared count; BUG-3 needs it untouched before its check, so it fails early in the full bug run
  // (one worker, file order) and at its check alone.
  bug(2, 'bump', "test('BUG-2 AC1.2 a bump is not counted', async ({ request }) => {\n  await request.get('/bump');\n  await test.step('check', async () => expect(await (await request.get('/count')).text()).toBe('0'));\n});");
  bug(3, 'fresh', "test('BUG-3 AC1.2 a fresh count', async ({ request }) => {\n  expect(await (await request.get('/count')).text(), 'needs an untouched count').toBe('0');\n  await test.step('check', async () => expect('no').toBe('yes'));\n});");

  // First run with a server fault: the broken page's checks fail on a 5xx and the baselines written are provisional.
  const first = qa(dir, { ...env, BROKEN: '1' }, 'run');
  assert.equal(first.code, 0, first.stderr);
  const main = flatten(JSON.parse(readFileSync(join(dir, '.qa-web', 'results.json'), 'utf8')));
  const of = (re) => main.filter((t) => re.test(t.title) && /^qa-web-/.test(t.project));
  assert.ok(main.some((t) => t.title === 'sign in' && t.status === 'passed'), `the sign-in ran through the test: command\n${why(main.filter((t) => t.title === 'sign in'), first.stderr)}`);
  const account = of(/ \/account$/);
  assert.deepEqual(account.map((t) => t.status).sort(), ['baseline', 'baseline', 'passed', 'passed', 'passed', 'passed', 'passed', 'passed'], `signed in, with the env: greeting\n${why(account, first.stderr)}`);
  assert.equal(of(/^screenshot \/visit\/\{visit\.id\}$/).length, 2);
  assert.ok(of(/\/visit\//).every((t) => t.status !== 'failed'), `the page value filled in /visit/42\n${why(of(/\/visit\//), first.stderr)}`);
  // The bug tests ran apart, after; BUG-3 failed before its check there and at its check alone.
  const bugRun = flatten(JSON.parse(readFileSync(join(dir, '.qa-web', 'bugs.json'), 'utf8')));
  assert.deepEqual(bugRun.filter((t) => t.layer === 'bugs').map((t) => [t.title.slice(0, 5), t.failedAt]), [['BUG-2', 'check'], ['BUG-3', 'before-check']]);
  assert.ok(!main.some((t) => t.project === 'qa-web-bugs'), 'no bug test in the main run');
  assert.deepEqual(first.json.run.odd.map((o) => [o.id, o.alone]), [['BUG-3', 'fails at its check']]);
  const serverNote = readFileSync(join(dir, '.qa-web', 'server.json'), 'utf8');
  writeFileSync(join(dir, '.qa-web', 'server.json'), '{"mark":1}');
  const alone = qa(dir, env, 'bug-test', 'qa/bugs/BUG-3-fresh.qa.mjs');
  assert.equal(alone.code, 0, alone.stderr);
  assert.deepEqual(alone.json.tests.map((t) => [t.status, t.failedAt]), [['failed', 'check']]);
  assert.equal(readFileSync(join(dir, '.qa-web', 'server.json'), 'utf8'), '{"mark":1}', "a bug-test call writes its own server note, not the run's");
  assert.deepEqual(readdirSync(join(dir, '.qa-web')).filter((f) => f.startsWith('bug-test-')), [], 'it leaves no files behind');
  // Named by a full path through a link to the repo (as /var is to /private/var on macOS), it is still a bug test.
  const link = join(tempDir('onscope-qa-web-link-'), 'repo');
  symlinkSync(dir, link, 'dir');
  const byPath = qa(dir, env, 'bug-test', join(link, 'qa', 'bugs', 'BUG-3-fresh.qa.mjs'));
  assert.deepEqual(byPath.json.tests?.map((t) => [t.status, t.failedAt]), [['failed', 'check']], byPath.stderr);
  writeFileSync(join(dir, '.qa-web', 'server.json'), serverNote);

  const report = qa(dir, env, 'report').json.body;
  assert.match(report, /BUG-3's test .* fails before its check: .*needs an untouched count.* in the full bug run and fails at its check alone/);
  assert.match(report, /\| Bug tests \(fail until fixed\) \| 2 fail \|/);
});

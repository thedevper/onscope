// The dry run (dry-run-browser.mjs) on the pilot's site, behind a sign-in: its screenshot baselines.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { flatten } from '../../../plugins/qa/web/scripts/lib/report.mjs';
import { tempDir } from '../../helpers.mjs';
import { freePort, pilotSite, qa, skip, why } from './dry-run-browser.mjs';

// The pilot's faults, end to end: a mask, a hidden moving line and a fixed clock, a server error that makes the baselines
// provisional and a --rebaseline that clears them.
test('dry run: masks, hide and clock, a server error, provisional baselines', { skip, timeout: 600_000 }, async () => {
  const dir = pilotSite();
  const env = { PORT: String(await freePort()) };
  // First run with a server fault: the broken page's checks fail on a 5xx and the baselines written are provisional.
  const first = qa(dir, { ...env, BROKEN: '1' }, 'run');
  assert.equal(first.code, 0, first.stderr);
  const main = flatten(JSON.parse(readFileSync(join(dir, '.qa-web', 'results.json'), 'utf8')));
  const of = (re) => main.filter((t) => re.test(t.title) && /^qa-web-/.test(t.project));
  assert.ok(of(/ \/broken$/).every((t) => t.status === 'failed' && /server answered 5xx on \/broken/.test(t.error)));
  assert.equal(first.json.run.serverErrors, 8);
  assert.equal(first.json.run.provisional.serverErrors, 8);
  assert.match(first.json.run.server.servers[0].command, /node server\.mjs/);

  const report = qa(dir, env, 'report').json.body;
  assert.match(report, /Ran against the local server at http:\/\/127\.0\.0\.1:\d+ \(`node server\.mjs`\)/);
  assert.match(report, /8 checks failed on a server error/);
  assert.match(report, /baselines written on .* are provisional/);
  assert.match(report, new RegExp(`Screenshot baselines are per OS: this run compared ${process.platform === 'darwin' ? 'darwin' : 'linux'}'s`));

  // The fault fixed: --rebaseline rewrites the baselines and they stop being provisional; the next run compares
  // clean, with the changing number masked, the moving line hidden (#557) and the browser's date fixed.
  const re = qa(dir, env, 'run', '--rebaseline');
  assert.equal(re.code, 0, re.stderr);
  assert.equal(re.json.run.provisional, null);
  const third = qa(dir, env, 'run');
  assert.equal(third.code, 0, third.stderr);
  const shots = flatten(JSON.parse(readFileSync(join(dir, '.qa-web', 'results.json'), 'utf8'))).filter((t) => t.layer === 'screenshot');
  assert.deepEqual(shots.map((t) => t.status), Array(6).fill('passed'), why(shots, third.stderr));

  // A browser that is not there fails before any test, in one message.
  const none = qa(dir, { ...env, PLAYWRIGHT_BROWSERS_PATH: tempDir('onscope-qa-web-nobrowser-') }, 'run');
  assert.equal(none.code, 3);
  assert.match(none.json.message, /browser is not installed for the version this repo uses\. Installing it is a setup step/);
  assert.ok(!existsSync(join(dir, '.qa-web', 'results.json')) || none.stderr.length < 2000, 'no full run before saying so');
});

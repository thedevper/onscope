// plugins/qa/backend/scripts/qa.mjs end to end on the fixture API (tests/qa/backend/fixtures/sample-api). CI has no
// Hurl, so most tests put a fake `hurl` first on PATH that writes the JSON report Hurl 8 writes; the last test runs the
// real Hurl and the fixture's own server, and is skipped where Hurl is not installed.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { ROOT, tempDir } from '../../helpers.mjs';

const QA = join(ROOT, 'plugins', 'qa', 'backend', 'scripts', 'qa.mjs');
const FIXTURE = join(ROOT, 'tests', 'qa', 'backend', 'fixtures', 'sample-api');
const BUG_TEST = 'qa/api/bugs/BUG-1-read-other-order.hurl';

// The fake: `hurl --version`, and a run that writes <--report-json dir>/report.json with one object per file. Every
// request passes, except where FAKE_HURL_FAIL ({"<file>": <request index>}) says which request of a file fails;
// FAKE_HURL_SKIP (["<file>"]) leaves files out of the report.
const HURL_LIB = pathToFileURL(join(ROOT, 'plugins', 'qa', 'backend', 'scripts', 'lib', 'hurl.mjs')).href;
const FAKE = `#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { requestCount } from '${HURL_LIB}';
const a = process.argv.slice(2);
if (a[0] === '--version') { console.log('hurl 8.1.0 (fake)'); process.exit(0); }
const dir = a[a.indexOf('--report-json') + 1];
const failAt = JSON.parse(process.env.FAKE_HURL_FAIL || '{}');
const skip = JSON.parse(process.env.FAKE_HURL_SKIP || '[]');
const files = a.filter((x) => x.endsWith('.hurl') && !skip.includes(x));
const times = a.includes('--repeat') ? Number(a[a.indexOf('--repeat') + 1]) : 1;
const report = [];
for (let i = 0; i < times; i++) for (const f of files) {
  const n = requestCount(readFileSync(f, 'utf8'));
  const at = failAt[f];
  const entries = [];
  for (let k = 1; k <= (at || n); k++) entries.push({ index: k, line: k, asserts: [{ line: k, success: k !== at, ...(k === at && { message: 'Assert status code\\n  actual value is <200>' }) }] });
  report.push({ filename: f, success: !at, entries });
}
mkdirSync(dir, { recursive: true });
writeFileSync(dir + '/report.json', JSON.stringify(report));
process.exit(report.every((r) => r.success) ? 0 : 3);
`;

// A copy of the fixture with no git of its own, and a bin folder holding the fake (or not).
function setup({ fake = true } = {}) {
  const dir = tempDir('qa-backend-');
  cpSync(FIXTURE, join(dir, 'repo'), { recursive: true });
  // The test accounts' passwords, as the requirements' api-variables file (kept out of git) holds them.
  writeFileSync(join(dir, 'repo', 'qa', 'api', 'local.env'), 'ann_password=ann-pass\nbob_password=bob-pass\n');
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  if (fake) {
    writeFileSync(join(bin, 'hurl.mjs'), FAKE);
    writeFileSync(join(bin, 'hurl'), `#!/bin/sh\nexec node "$(dirname "$0")/hurl.mjs" "$@"\n`);
    chmodSync(join(bin, 'hurl'), 0o755);
  }
  // Node, git and a shell only: no real hurl, oasdiff or schemathesis is found.
  const PATH = [bin, dirname(process.execPath), '/usr/bin', '/bin'].join(':');
  mkdirSync(join(dir, 'home'));
  return { root: join(dir, 'repo'), PATH, HOME: join(dir, 'home') };
}

// qa.mjs run without blocking this process, so the API a test serves here can answer it.
function qa(env, args, extra = {}) {
  return new Promise((ok) => {
    const child = spawn(process.execPath, [QA, ...args, '--root', env.root], { env: { PATH: env.PATH, HOME: env.HOME, ...extra } });
    let stdout = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.resume();
    child.on('close', (code) => {
      let json;
      try {
        json = JSON.parse(stdout);
      } catch {}
      ok({ code, json, stdout });
    });
  });
}

// An API that answers anything: the fake Hurl only needs something at the address.
async function api(t) {
  const server = createServer((_, res) => res.end('{}'));
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

test('no requirements file: exit 2 and what to write; no Hurl: exit 3 and how to install it', async (t) => {
  const env = setup();
  rmSync(join(env.root, 'qa', 'requirements.md'));
  const none = await qa(env, ['run']);
  assert.equal(none.code, 2);
  assert.match(none.json.message, /no requirements file/);
  const noHurl = setup({ fake: false });
  const r = await qa(noHurl, ['run', '--url', await api(t)]);
  assert.equal(r.code, 3);
  assert.match(r.json.message, /Hurl is not installed.*brew install hurl/);
});

test('a production host is refused before anything runs; a bad key is a problem', async () => {
  const env = setup();
  const file = join(env.root, 'qa', 'requirements.md');
  const text = readFileSync(file, 'utf8');
  writeFileSync(file, text.replace('contract: openapi.yaml', 'contract: openapi.yaml\nproduction: [api.example.com]'));
  const r = await qa(env, ['run', '--url', 'https://api.example.com']);
  assert.equal(r.code, 1);
  assert.match(r.json.message, /listed under production/);
  assert.equal(existsSync(join(env.root, '.qa-backend', 'run.json')), false);
  // The host is compared as Node and curl both read it: case, a trailing dot and a port do not hide it, and an
  // address curl would send elsewhere (user@, a backslash before @) is refused outright.
  for (const u of ['https://API.Example.com/v1', 'https://api.example.com.', 'https://api.example.com:443']) assert.match((await qa(env, ['run', '--url', u])).json.message, /listed under production/, u);
  for (const u of ['http://example.org\\@api.example.com', 'https://user:pw@api.example.com']) assert.match((await qa(env, ['run', '--url', u])).json.message, /plain host/, u);
  writeFileSync(file, text.replace('contract: openapi.yaml', 'contract: missing.yaml').replace('api-variables: qa/api/local.env', 'api-variables: ../secrets.env'));
  const p = await qa(env, ['requirements']);
  assert.equal(p.json.ok, false);
  assert.ok(p.json.problems.includes('contract missing.yaml does not exist'));
  assert.ok(p.json.problems.some((x) => x.startsWith('api-variables "../secrets.env" must be one path inside the repo')));
  // A base_url in the variables file would go round the production check: a problem.
  writeFileSync(join(env.root, 'qa', 'api', 'local.env'), 'ann_password=x\nbase_url=https://api.example.com\n');
  writeFileSync(file, text);
  assert.ok((await qa(env, ['requirements'])).json.problems.some((x) => x.includes('sets base_url')));
});

test('bugs: the next free id, and the line that reruns a bug test; an open report needs its test', async () => {
  const env = setup();
  const r = await qa(env, ['bugs']);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.next, 'BUG-2');
  assert.equal(r.json.bugs[0].rerun, `node ${QA} bug-test ${BUG_TEST}`);
  rmSync(join(env.root, BUG_TEST));
  const gone = await qa(env, ['bugs']);
  assert.equal(gone.json.ok, false);
  assert.match(gone.json.bugs[0].problems[0], /does not exist: write the regression test/);
});

test('run: kept checks pass, the open bug is known, failed 0; the report says so and keeps .qa-backend out of git', async (t) => {
  const env = setup();
  const url = await api(t);
  const fail = { FAKE_HURL_FAIL: JSON.stringify({ [BUG_TEST]: 4 }) };
  // A report put beside the tests is not read, so the run and its comment name it (#1347).
  writeFileSync(join(env.root, 'qa', 'api', 'bugs', 'BUG-2-misplaced.md'), '');
  const r = await qa(env, ['run', '--url', url, '--pr', '7'], fail);
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual(r.json.skipped.map((s) => s.file), ['qa/api/bugs/BUG-2-misplaced.md']);
  assert.deepEqual(r.json.summary, { passed: 1, failed: 0, known: 1, resolved: 0, regressed: 0, broken: 0 });
  assert.deepEqual(r.json.replayed, { passed: ['AC2.1'], failing: ['AC2.2'], none: ['AC1.1', 'AC1.2', 'AC2.3'] });
  assert.deepEqual(r.json.layers.breaking, { on: false, why: 'oasdiff is not installed' });
  assert.match(readFileSync(join(env.root, '.gitignore'), 'utf8'), /^\.qa-backend\/$/m);
  const rep = await qa(env, ['report', '--pr', '7']);
  assert.match(rep.json.body, /\*\*1 passed, 0 failed\*\*, 1 known bug still open/);
  assert.match(rep.json.body, /\| BUG-1 .* \| critical \| AC2\.2 \| still there \|/);
  assert.match(rep.json.body, /oasdiff is not installed/);
  assert.match(rep.json.body, /### Bug reports not read\n[\s\S]*`qa\/api\/bugs\/BUG-2-misplaced\.md`/);
  assert.equal(readFileSync(join(env.root, '.qa-backend', 'comment.md'), 'utf8'), rep.json.body);
  // A report for another PR's run is refused.
  assert.equal((await qa(env, ['report', '--pr', '8'])).code, 1);

  // The bug's setup breaks: broken, a failure. Then its fix lands: resolved, still no failure.
  const broken = await qa(env, ['run', '--url', url, '--pr', '7'], { FAKE_HURL_FAIL: JSON.stringify({ [BUG_TEST]: 2 }) });
  assert.equal(broken.json.summary.failed, 1);
  assert.equal(broken.json.failing[0].outcome, 'broken');
  const fixed = await qa(env, ['run', '--url', url, '--pr', '7']);
  assert.equal(fixed.json.summary.resolved, 1);
  assert.equal(fixed.json.summary.failed, 0);
  // One history line per commit and PR: the reruns replaced it.
  assert.equal(readFileSync(join(env.root, '.qa-backend', 'history.jsonl'), 'utf8').trim().split('\n').length, 1);

  // A kept check Hurl leaves out of its report did not run: a failure, not a gap in the count.
  const gap = await qa(env, ['run', '--url', url, '--pr', '7'], { FAKE_HURL_SKIP: JSON.stringify(JSON.parse(readFileSync(join(env.root, '.qa-backend', 'run.json'), 'utf8')).checks.map((c) => c.file)) });
  assert.equal(gap.json.summary.failed, 1);
  assert.equal(JSON.parse(readFileSync(join(env.root, '.qa-backend', 'run.json'), 'utf8')).checks[0].failedAt, 'run');

  // Marked fixed and failing again: it came back, also when its test: is spelled ./qa/...
  const report = join(env.root, 'qa', 'bugs', 'BUG-1-read-other-order.md');
  writeFileSync(report, readFileSync(report, 'utf8').replace('status: open', 'status: fixed').replace(`test: ${BUG_TEST}`, `test: ./${BUG_TEST}`));
  const back = await qa(env, ['run', '--url', url, '--pr', '7'], fail);
  assert.equal(back.json.summary.regressed, 1);
  assert.equal(back.json.summary.failed, 1);
});

test('bug-test: one result per run with --repeat; a count outside 1..20 and a file outside the repo are refused', async (t) => {
  const env = setup();
  const url = await api(t);
  const r = await qa(env, ['bug-test', BUG_TEST, '--url', url, '--repeat', '3'], { FAKE_HURL_FAIL: JSON.stringify({ [BUG_TEST]: 4 }) });
  assert.equal(r.json.tests.length, 3);
  assert.ok(r.json.tests.every((x) => x.failedAt === 'check' && x.ids.join() === 'BUG-1,AC2.2'));
  assert.equal((await qa(env, ['bug-test', BUG_TEST, '--url', url, '--repeat', '21'])).code, 1);
  assert.equal((await qa(env, ['bug-test', '../outside.hurl', '--url', url])).code, 1);
  assert.equal((await qa(env, ['run', '--repeat', '2'])).code, 1);
});

const realHurl = spawnSync('hurl', ['--version'], { encoding: 'utf8' }).status === 0;
test('the real Hurl on the fixture API: started from api-start, checked, and stopped', { skip: !realHurl && 'Hurl is not installed' }, async () => {
  const env = setup({ fake: false });
  const r = await qa({ ...env, PATH: process.env.PATH }, ['run']);
  assert.equal(r.code, 0, r.stdout);
  assert.equal(r.json.summary.passed, 1);
  assert.equal(r.json.summary.failed, 0);
  assert.equal(r.json.summary.known, 1);
  // The server api-start began is gone: nothing answers at its port. qa.mjs sends SIGTERM as it exits, and the
  // server's close takes a moment, so it gets up to 3 seconds.
  let up = true;
  for (let i = 0; i < 30 && up; i++) {
    up = await fetch('http://127.0.0.1:4917/', { signal: AbortSignal.timeout(500) }).then(() => true, () => false);
    if (up) await new Promise((ok) => setTimeout(ok, 100));
  }
  assert.equal(up, false);
});

// #1201: node ends on a signal without its exit handlers, so a stopped run left the API it had started.
test('a run stopped by a signal ends the API that api-start began', async () => {
  const text = (f) => (existsSync(f) ? readFileSync(f, 'utf8').trim() : '');
  const until = async (ok) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 50)); return ok(); };
  const gone = (pid) => { try { return process.kill(pid, 0), false; } catch (e) { return e.code === 'ESRCH'; } };
  for (const [sig, code] of [['SIGTERM', 143], ['SIGINT', 130], ['SIGHUP', 129]]) {
    const env = setup();
    const file = join(env.root, 'qa', 'requirements.md');
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^api-start:.*$/m, () => 'api-start: echo $$ > api.pid; exec sleep 120'));
    const k = spawn(process.execPath, [QA, 'run', '--url', 'http://127.0.0.1:1', '--root', env.root], { env, stdio: 'ignore' });
    const ended = new Promise((r) => k.on('exit', (c, s) => r(c ?? s)));
    assert.ok(await until(() => text(join(env.root, 'api.pid'))), sig);
    const pid = Number(text(join(env.root, 'api.pid')));
    k.kill(sig);
    assert.equal(await ended, code, sig);
    const stopped = await until(() => gone(pid));
    if (!stopped) process.kill(pid, 'SIGKILL');
    assert.ok(stopped, `${sig}: the API is gone`);
  }
});

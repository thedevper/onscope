// #1113: a worker session ran worker.mjs --master-settings in its own worktree (the "not an onscope master session"
// error told it to), and master-settings.json then recorded the worker's worktree as ONSCOPE_CWD: every master call
// was refused after. A worker never writes the master settings; the master session itself can write them back.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { WORKER, setup, run, start, workers, refundTree } from './lib/worker-fixture.mjs';

const file = (s) => join(s.data, 'master-settings.json');
// A worker's environment: the master's own variables are not passed on (worker.mjs workerEnv).
const workerEnv = (s, extra = {}) => {
  const env = { ...s.env, ...extra };
  delete env.ONSCOPE_MASTER;
  delete env.ONSCOPE_CWD;
  return env;
};
const runIn = (cwd, args, env) => {
  const r = spawnSync(process.execPath, [WORKER, ...args], { env, cwd, encoding: 'utf8' });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
};

test('#1113 starting a worker leaves master-settings.json as it was', () => {
  const s = setup();
  const before = readFileSync(file(s), 'utf8');
  // Three in a row, as in the incident (its --role was not the writer: the worker's own --master-settings was).
  for (const name of ['refund', 'paid', 'report']) {
    const r = start(s, name, ['--thread', `shop-demo/${name}`]);
    assert.equal(r.code, 0, r.stderr);
  }
  assert.equal(readFileSync(file(s), 'utf8'), before);
});

test('#1113 a worker cannot run --master-settings: in its worktree, a folder below it, or by its session id elsewhere', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const before = readFileSync(file(s), 'utf8');
  const tree = refundTree(s);
  mkdirSync(join(tree, 'src'), { recursive: true });
  const [w] = workers(s);
  for (const [cwd, env] of [
    [tree, workerEnv(s)],
    [join(tree, 'src'), workerEnv(s)],
    [s.repo, workerEnv(s, { CLAUDE_CODE_SESSION_ID: w.session })],
  ]) {
    const r = runIn(cwd, ['--master-settings'], env);
    assert.equal(r.code, 1, `${cwd}: ${r.stdout}`);
    assert.match(r.stderr, /a worker never writes the master settings/);
    assert.equal(readFileSync(file(s), 'utf8'), before, `${cwd}: unchanged`);
  }
  // A look-alike that must pass: a normal session in the master's folder.
  const ok = runIn(s.cwd, ['--master-settings'], workerEnv(s));
  assert.equal(ok.code, 0, ok.stderr);
});

test('#1113 the "not a master session" error never tells a worker to run --master-settings', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const r = runIn(refundTree(s), ['--inbox', 'master'], workerEnv(s));
  assert.equal(r.code, 1);
  assert.match(r.stderr, /this is not an onscope master session/);
  assert.match(r.stderr, /a worker never runs it/);
});

test('#1113 the master session writes its own folder back with --master-settings; a session with another id cannot', () => {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const good = readFileSync(file(s), 'utf8');
  const bad = JSON.parse(good);
  bad.env.ONSCOPE_CWD = realpathSync(refundTree(s));
  writeFileSync(file(s), JSON.stringify(bad));
  const master = { CLAUDE_CODE_SESSION_ID: 'master-sid' };
  // The master's calls are refused, and the refusal names the repair.
  const refused = run(s, ['--inbox', 'master'], master);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /not the folder recorded/);
  assert.match(refused.stderr, /in this master session, run node \S+ --master-settings/);
  // Another session that carries the master's variables (a leak) is not the master: nothing written.
  const leak = run(s, ['--master-settings'], { CLAUDE_CODE_SESSION_ID: 'other-sid' });
  assert.equal(leak.code, 1);
  assert.match(leak.stderr, /already a master session/);
  assert.equal(JSON.parse(readFileSync(file(s), 'utf8')).env.ONSCOPE_CWD, bad.env.ONSCOPE_CWD);
  // The master itself: written back to its folder, and its calls work again.
  const fixed = run(s, ['--master-settings'], master);
  assert.equal(fixed.code, 0, fixed.stderr);
  assert.equal(JSON.parse(readFileSync(file(s), 'utf8')).env.ONSCOPE_CWD, realpathSync(s.cwd));
  assert.equal(run(s, ['--inbox', 'master'], master).code, 0);
  // --open stays outside a master.
  assert.match(run(s, ['--master-settings', '--open'], master).stderr, /already a master session/);
});

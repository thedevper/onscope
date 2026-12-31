// #1466: Claude Code retires an idle session and keeps its job listed as blocked with no process: --end stops that job too,
// reads the list again and says when it is still there. It never fails the end.
import assert from 'node:assert/strict';
import { chmodSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { listAgents, run, setup, start, stops, workers } from './lib/worker-fixture.mjs';

// claude stop as measured: with the background service up the job leaves the list (exit 0); down, exit 1 and it stays.
// `after`: what `claude agents` does once a stop ran.
function world({ service = 'up', after = '', row = {} } = {}) {
  const s = setup();
  assert.equal(start(s, 'refund').code, 0);
  const { session, worktree } = workers(s)[0];
  listAgents(s, [
    { id: 'ab12cd34', cwd: worktree, kind: 'background', startedAt: 1, sessionId: session, name: 'refund', state: 'blocked', ...row },
    { id: 'ee12cd34', cwd: '/w/other', kind: 'background', startedAt: 1, sessionId: 'ee12cd34-f0e3-42a3-9036-5d7264d888c3', name: 'refund', state: 'blocked' }, // only its name
  ]);
  renameSync(join(s.bin, 'claude'), join(s.bin, 'claude-fake'));
  writeFileSync(join(s.bin, 'claude'), `#!${process.execPath}
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const [list, mark] = [${JSON.stringify(join(s.bin, 'agents.json'))}, ${JSON.stringify(join(s.bin, 'stopped'))}];
const argv = process.argv.slice(2);
if (argv[0] === 'agents' && fs.existsSync(mark) && ${JSON.stringify(after)} === 'unread') process.exit(1);
const r = spawnSync(${JSON.stringify(join(s.bin, 'claude-fake'))}, argv, { stdio: 'inherit' });
if (argv[0] === 'stop') {
  fs.writeFileSync(mark, '');
  if (${JSON.stringify(service)} === 'down') process.exit(1);
  fs.writeFileSync(list, JSON.stringify(JSON.parse(fs.readFileSync(list, 'utf8')).filter((a) => a.id !== argv[1])));
}
process.exit(r.status ?? 1);
`);
  chmodSync(join(s.bin, 'claude'), 0o755);
  return s;
}
const end = (s) => {
  const r = run(s, ['--end', 'refund']);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(workers(s), [], 'ended either way');
  return r.stdout;
};

test('#1466: --end stops a retired job of the worker\'s own session, and no other', () => {
  const s = world();
  assert.match(end(s), /cleared refund's retired job ab12cd34 from claude agents\n/);
  assert.deepEqual(stops(s), [['stop', 'ab12cd34']]);
});

test('#1466: a stop that does not take, or a list that cannot be read after it, is said and fails nothing', () => {
  const down = world({ service: 'down' });
  assert.match(end(down), /refund's retired job is still listed \(ab12cd34 blocked\): .*run claude stop ab12cd34\n/);
  const unread = world({ after: 'unread' });
  assert.match(end(unread), /retired job ab12cd34 was told to stop, but claude agents --json could not be read after it/);
});

test('#1466: a job that is done, or another session\'s in the same worktree, is left alone', () => {
  for (const row of [{ state: 'done' }, { pid: 999999, status: 'idle' }, { sessionId: 'dd12cd34-f0e3-42a3-9036-5d7264d888c3' }, { kind: 'interactive' }]) {
    const s = world({ row });
    assert.doesNotMatch(end(s), /retired job/, JSON.stringify(row));
    assert.deepEqual(stops(s), [], JSON.stringify(row));
  }
});

// #823: the owner is away for hours; a worker's request that waits past the broker's wait is denied and drops out of
// the queue. The broker writes it to the missed ledger, and the owner's next prompt in the master chat shows it once.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { catchUp, recordMissed } from '../scripts/missed.mjs';
import { writeJsonAtomic } from '../scripts/lib/io.mjs';
import { ROOT, contextOf, run, tempDir } from './helpers.mjs';

const MASTER = 'aaaaaaaa-1111-2222-3333-444444444444';
function setup() {
  const home = tempDir();
  const config = join(home, '.claude');
  const D = join(config, 'onscope');
  mkdirSync(D, { recursive: true });
  writeFileSync(join(D, 'master-session.json'), JSON.stringify({ sessionId: MASTER, at: new Date(Date.now() - 5 * 60_000).toISOString() }));
  // The pane is alive, so the only context is the catch-up.
  writeFileSync(join(D, 'pane-events.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), kind: 'poll.alive', master: MASTER })}\n`);
  writeFileSync(join(D, 'workers.json'), JSON.stringify({ version: 1, workers: [{ name: 'worker-1', session: 'session-worker-1', worktree: home, started: '2026-11-01T10:00:00+07:00' }] }));
  writeFileSync(join(D, 'broker.json'), JSON.stringify({ version: 1, timeoutSeconds: 1, pollMs: 50 }));
  const env = { HOME: home, CLAUDE_CONFIG_DIR: config, ONSCOPE_MASTER: 'set' };
  const prompt = (session = MASTER) => run('skills/master/scripts/pane-watch.mjs', { env, input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: session, prompt: 'status' }) });
  return { D, env, prompt };
}

test('#823: a request denied unanswered is in the ledger, and the owner\'s next prompt in the master chat shows it once', () => {
  const s = setup();
  const b = spawnSync(process.execPath, [join(ROOT, 'scripts', 'broker.mjs')], {
    env: { PATH: process.env.PATH, ...s.env },
    input: JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: 'session-worker-1', cwd: '/w', permission_mode: 'bypassPermissions', tool_name: 'Bash', tool_input: { command: 'npm publish --dry-run' } }),
    encoding: 'utf8',
  });
  assert.match(JSON.parse(b.stdout).hookSpecificOutput.decision.message, /No answer from the owner within 1 s/);
  const recs = readFileSync(join(s.D, 'missed.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(recs.map((r) => [r.worker, r.what, r.why]), [['worker-1', 'Bash: npm publish --dry-run', 'no answer within 1 s']]);
  // A worker's prompt (another session) shows nothing and marks nothing seen; nor does a task notification or a peer's
  // message in the master, which reach the hook as prompts too.
  assert.equal(contextOf(s.prompt('session-worker-1').stdout), '');
  for (const text of ['<task-notification>\n<task-id>b1</task-id>', '<cross-session-message from="uds:/tmp/x.sock" from-name="worker-1">\nhi']) {
    const r = run('skills/master/scripts/pane-watch.mjs', { env: s.env, input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: MASTER, prompt: text }) });
    assert.equal(contextOf(r.stdout), '', text);
  }
  const first = contextOf(s.prompt().stdout);
  assert.match(first, /while the owner was away, 1 worker request\(s\) waited past the broker's wait and were denied unanswered/);
  assert.match(first, /- \d\d:\d\d worker-1 \d+-\d+: Bash: npm publish --dry-run \(no answer within 1 s\)/);
  assert.match(first, /worker\.mjs --pending/);
  assert.equal(contextOf(s.prompt().stdout), '', 'shown once');
  // A later deny shows on the next prompt, alone.
  recordMissed(s.D, { at: new Date(Date.now() + 1000).toISOString(), worker: 'worker-1', id: '2-2', what: 'Bash: gh release create v1', why: 'no answer within 600 s' });
  const next = contextOf(s.prompt().stdout);
  assert.match(next, /1 worker request\(s\)/);
  assert.match(next, /gh release create v1/);
  assert.doesNotMatch(next, /npm publish/);
  // Seen is where the reading stopped, not a time: a deny stamped in the same millisecond, or earlier (two brokers, a
  // clock step back), is still new; a line still being written is neither shown nor marked.
  const at = recs[0].at;
  recordMissed(s.D, { at, worker: 'worker-1', id: '3-3', what: 'Bash: same millisecond', why: 'no answer within 600 s' });
  writeFileSync(join(s.D, 'missed.jsonl'), `${readFileSync(join(s.D, 'missed.jsonl'), 'utf8')}{"at":"${at}","worker":"worker-1","id":"4-4","what":"Bash: in fl`);
  const same = contextOf(s.prompt().stdout);
  assert.match(same, /1 worker request\(s\)[\s\S]*same millisecond/);
  writeFileSync(join(s.D, 'missed.jsonl'), `${readFileSync(join(s.D, 'missed.jsonl'), 'utf8')}ight","why":"x"}\n`);
  assert.match(contextOf(s.prompt().stdout), /4-4: Bash: in flight/, 'the line finished after the last prompt shows on the next');
});

test('#823: the master whose record has no start time still gets the catch-up', () => {
  const s = setup();
  writeFileSync(join(s.D, 'master-session.json'), JSON.stringify({ sessionId: MASTER }));
  recordMissed(s.D, { at: new Date().toISOString(), worker: 'worker-1', id: '5-5', what: 'Bash: npm publish', why: 'no answer within 600 s' });
  assert.match(contextOf(s.prompt().stdout), /5-5: Bash: npm publish/);
});

test('#823: the catch-up lists the newest 20, names how many more, strips control characters, and shows again when its mark fails', () => {
  const D = tempDir();
  const t0 = Date.now() - 3600_000;
  for (let i = 0; i < 23; i++) recordMissed(D, { at: new Date(t0 + i * 1000).toISOString(), worker: 'w', id: `id-${i}`, what: i === 22 ? 'Bash: echo \u001b[2Jx' : `Bash: step ${i}`, why: 'no answer within 600 s' });
  writeFileSync(join(D, 'missed.jsonl'), `${readFileSync(join(D, 'missed.jsonl'), 'utf8')}not json\n{"at":"never"}\n`);
  const failing = () => {
    throw new Error('read-only');
  };
  const block = catchUp(D, failing);
  assert.match(block, /23 worker request\(s\).*\(the oldest 3 not listed\)/);
  assert.doesNotMatch(block, /step 2 \(/);
  assert.match(block, /step 3 /);
  assert.doesNotMatch(block, /\u001b/);
  assert.equal(existsSync(join(D, 'missed-seen.json')), false);
  assert.match(catchUp(D, writeJsonAtomic), /23 worker request/, 'not marked, so shown again');
  assert.equal(catchUp(D, writeJsonAtomic), '');
  assert.equal(catchUp(tempDir(), writeJsonAtomic), '', 'no ledger: nothing');
  // A line from another day carries its date.
  const old = tempDir();
  recordMissed(old, { at: '2026-01-05T03:04:00Z', worker: 'w', id: '9-9', what: 'Bash: x', why: 'y' });
  assert.match(catchUp(old, writeJsonAtomic), /- 2026-01-0[45] \d\d:\d\d w 9-9/);
});

test('#823: a ledger line torn by a crash does not take the next record with it', () => {
  const D = tempDir();
  writeFileSync(join(D, 'missed.jsonl'), '{"at":"2026-12-01T10:00:00Z","worker":"w","id":"1-1","what":"Bash: x');
  recordMissed(D, { at: new Date().toISOString(), worker: 'w', id: '2-2', what: 'Bash: npm publish', why: 'no answer within 600 s' });
  assert.match(catchUp(D, writeJsonAtomic), /1 worker request\(s\)[\s\S]*2-2: Bash: npm publish/);
});

// #862 item 1: the three reads in tail() and seenTo(), each pinned.
test('#862: the catch-up reads only the ledger\'s last 256 KB', () => {
  const D = tempDir();
  const pad = 'x'.repeat(1000);
  const lines = Array.from({ length: 300 }, (_, i) => JSON.stringify({ at: new Date(Date.now() - 1000).toISOString(), worker: 'w', id: `id-${i}`, what: `Bash: ${pad}`, why: 'y' }));
  writeFileSync(join(D, 'missed.jsonl'), `${lines.join('\n')}\n`);
  const n = Number(/(\d+) worker request\(s\)/.exec(catchUp(D, writeJsonAtomic))?.[1]);
  const fit = lines.filter((_, i) => lines.slice(i).join('\n').length + 1 <= 256 * 1024).length;
  assert.ok(n === fit || n === fit - 1, `${n} of 300 read, ${fit} fit in 256 KB`);
});
test('#862: a seen offset that is no whole number from 0 counts as none', () => {
  for (const offset of [-5, 1.5, '3', null]) {
    const D = tempDir();
    recordMissed(D, { at: new Date().toISOString(), worker: 'w', id: '1-1', what: 'Bash: a', why: 'y' });
    recordMissed(D, { at: new Date().toISOString(), worker: 'w', id: '2-2', what: 'Bash: b', why: 'y' });
    writeFileSync(join(D, 'missed-seen.json'), JSON.stringify({ offset }));
    assert.match(catchUp(D, writeJsonAtomic), /2 worker request\(s\)[\s\S]*1-1[\s\S]*2-2/, JSON.stringify(offset));
  }
});
test('#862: a ledger shorter than the seen mark (replaced) is read from its start', () => {
  const D = tempDir();
  recordMissed(D, { at: new Date().toISOString(), worker: 'w', id: '7-7', what: 'Bash: new ledger', why: 'y' });
  writeFileSync(join(D, 'missed-seen.json'), JSON.stringify({ offset: 10_000 }));
  assert.match(catchUp(D, writeJsonAtomic), /1 worker request\(s\)[\s\S]*7-7: Bash: new ledger/);
});

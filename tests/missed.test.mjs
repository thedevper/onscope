// #823: the owner is away for hours; a worker's request that waits past the broker's wait is denied and drops out of
// the queue. The broker writes it to the missed ledger, and the owner's next prompt in the master chat shows it once.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { callKey, catchUp, markReasked, recordMissed, reofferAllow } from '../scripts/missed.mjs';
import { ANSWERS_FILE, answersById, linesOf, openMissed } from '../scripts/lib/missed-rows.mjs';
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
  writeFileSync(join(D, 'safety.json'), JSON.stringify({ version: 1, switches: { global: { approvals: 'ask' } }, log: [] })); // approvals ask, stored: the default is judge (#1302).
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

// #823 item 4: the owner's press on the pane's re-offer row lets the worker's re-run of that exact call run, once.
test('#823: a re-offer allow runs the worker\'s re-run of the denied call once, recorded as the owner\'s; the next one asks again', () => {
  const s = setup();
  const call = { tool_name: 'Bash', tool_input: { command: 'npm publish --dry-run', description: 'dry run' } };
  const broker = (c = call, timeout) => {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'broker.mjs')], {
      env: { PATH: process.env.PATH, ...s.env },
      input: JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: 'session-worker-1', cwd: '/w', permission_mode: 'bypassPermissions', ...c }),
      encoding: 'utf8',
      timeout,
      killSignal: 'SIGKILL', // the broker traps SIGTERM and exits 1, which would hide the kill
    });
    assert.equal(r.signal, null, 'the broker answered before the spawn timeout');
    return JSON.parse(r.stdout).hookSpecificOutput.decision;
  };
  assert.equal(broker().behavior, 'deny');
  const [miss] = readFileSync(join(s.D, 'missed.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual([miss.key, miss.tool, miss.input, miss.cwd, miss.session], [callKey('Bash', call.tool_input, '/w'), 'Bash', call.tool_input, '/w', 'session-worker-1']);
  const press = { at: new Date().toISOString(), id: miss.id, worker: 'worker-1', key: miss.key, decision: 'allow', by: 'owner', via: 'pane' };
  writeFileSync(join(s.D, ANSWERS_FILE), `${JSON.stringify(press)}\n`);
  // Another call of the same worker does not run on it (it waits, then is denied as any other).
  assert.equal(broker({ tool_name: 'Bash', tool_input: { command: 'npm publish', description: 'dry run' } }).behavior, 'deny');
  // A sandbox switch is another call too; a fresh description, or the fields in another order, is the same one.
  assert.equal(broker({ tool_name: 'Bash', tool_input: { ...call.tool_input, dangerouslyDisableSandbox: true } }).behavior, 'deny');
  assert.equal(broker({ ...call, cwd: '/w/sub' }).behavior, 'deny', 'the same command from another folder is another call');
  // Allowed at once, never queued (#1086): a queued call would now wait 600 s, and the spawn is killed after 30 s, a
  // gap no start-up time under load comes near (a wall-clock cut of 900 ms measured node's start-up, not the queue).
  const brokerJson = join(s.D, 'broker.json');
  const quick = readFileSync(brokerJson, 'utf8');
  writeFileSync(brokerJson, JSON.stringify({ version: 1, timeoutSeconds: 600, pollMs: 50 }));
  assert.equal(broker({ tool_name: 'Bash', tool_input: { description: 'publish dry run again', command: 'npm publish --dry-run' } }, 30_000).behavior, 'allow');
  writeFileSync(brokerJson, quick);
  const allows = readFileSync(join(s.D, 'approvals.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(allows.map((r) => [r.worker, r.decision, r.by, r.via, r.proof, r.carried, r.what]), [['worker-1', 'allow', 'owner', 'broker', 're-offer', miss.id, 'Bash: npm publish --dry-run']]);
  assert.equal(broker().behavior, 'deny', 'used once: the next run asks again');
});

test('#823: a re-offer allow fits only its own worker, call, ledger line and 30 minutes, and only a pane press by the owner', () => {
  const D = tempDir();
  const input = { command: 'gh release create v1' };
  const key = callKey('Bash', input, '/w');
  const now = Date.now();
  const started = now - 3_600_000;
  recordMissed(D, { at: new Date(now - 120_000).toISOString(), worker: 'w', id: '1-1', what: 'Bash: gh release create v1', why: 'y', key, tool: 'Bash', input, cwd: '/w' });
  // A miss recorded without its input (over 8000 characters): the owner never saw the whole call, so no allow fits it.
  recordMissed(D, { at: new Date(now - 120_000).toISOString(), worker: 'w', id: '2-2', what: 'Write: big.txt', why: 'y', key: callKey('Write', { file_path: 'big.txt', content: 'x'.repeat(9000) }, '/w'), tool: 'Write', cwd: '/w' });
  const allow = (o = {}) => JSON.stringify({ at: new Date(now - 60_000).toISOString(), id: '1-1', worker: 'w', key, decision: 'allow', by: 'owner', via: 'pane', ...o });
  const call = (inp = input, cwd = '/w') => ({ tool: 'Bash', input: inp, cwd });
  const tryWith = (line, worker = 'w', c = call(), since = started) => {
    writeFileSync(join(D, ANSWERS_FILE), `${line}\n`);
    return reofferAllow(D, worker, c, since, () => {}, now)?.id;
  };
  assert.equal(reofferAllow(D, 'w', call(), started, () => {}, now), undefined, 'no answers file');
  assert.equal(tryWith(allow(), 'w', call(input, '/w/sub')), undefined, 'another folder');
  assert.equal(tryWith(allow(), 'w', call(), now - 60_000), undefined, 'a name reused after --end: the miss is the earlier worker\'s');
  // A record that fails (the approvals lock held) leaves the allow unused: the next run can still use it.
  writeFileSync(join(D, ANSWERS_FILE), `${allow()}\n`);
  assert.throws(() => reofferAllow(D, 'w', call(), started, () => { throw new Error('locked'); }, now), /locked/);
  assert.equal(reofferAllow(D, 'w', call(), started, () => {}, now)?.id, '1-1');
  assert.equal(tryWith(allow({ at: new Date(now - 31 * 60_000).toISOString() })), undefined, 'lapsed');
  assert.equal(tryWith(allow({ at: new Date(now + 60_000).toISOString() })), undefined, 'from the future');
  assert.equal(tryWith(allow({ decision: 'deny' })), undefined);
  assert.equal(tryWith(allow({ via: 'master' })), undefined);
  assert.equal(tryWith(allow({ by: 'switch' })), undefined);
  assert.equal(tryWith(allow({ id: '9-9' })), undefined, 'no such miss in the ledger');
  assert.equal(tryWith(allow({ worker: 'v' }), 'v'), undefined, 'the miss is another worker\'s');
  const big = { file_path: 'big.txt', content: 'x'.repeat(9000) };
  assert.equal(tryWith(allow({ id: '2-2', key: callKey('Write', big, '/w') }), 'w', { tool: 'Write', input: big, cwd: '/w' }), undefined, 'a miss stored without its input');
  assert.equal(tryWith(allow(), 'w', call({ command: 'gh release create v2' })), undefined, 'another call');
  assert.equal(tryWith(`${allow()}\n${JSON.stringify({ at: new Date(now).toISOString(), id: '1-1', decision: 'withdrawn' })}`), undefined, 'withdrawn');
  assert.equal(tryWith(`${allow()}\n${allow({ worker: 'v', id: '9-9' })}`, 'v'), undefined, 'another worker\'s live allow does not reach this miss');
  assert.equal(tryWith(allow()), '1-1');
  assert.equal(reofferAllow(D, 'w', call(), started, () => {}, now), undefined, 'used');
  const kept = readFileSync(join(D, ANSWERS_FILE), 'utf8');
  writeFileSync(join(D, ANSWERS_FILE), `${kept}${JSON.stringify({ at: new Date(now).toISOString(), id: '1-1', decision: 'withdrawn' })}\n${allow({ at: new Date(now).toISOString() })}\n`);
  assert.equal(reofferAllow(D, 'w', call(), started, () => {}, now), undefined, 'a withdraw or a new allow after the use never runs it again');
});

test('#823: a worker that asks the missed call again closes its row: by key, or by line for a ledger line without one', () => {
  const D = tempDir();
  const now = Date.now();
  const at = (ago) => new Date(now - ago).toISOString();
  const push = { command: 'git push origin fix/example 2>&1 | tail -2' };
  const commit = { command: 'git commit -q -m "fix: example"' };
  // Shaped as the live ledger's lines: one written before the key (what only), one with it.
  recordMissed(D, { at: at(600_000), worker: 'w', id: 'old-1', what: `Bash: ${push.command}`, why: 'no answer within 600 s' });
  recordMissed(D, { at: at(550_000), worker: 'w', id: 'new-0', what: `Bash: ${commit.command}`, why: 'no answer within 600 s', key: callKey('Bash', commit, '/w'), tool: 'Bash', input: commit, cwd: '/w' });
  recordMissed(D, { at: at(500_000), worker: 'w', id: 'new-1', what: `Bash: ${commit.command}`, why: 'no answer within 600 s', key: callKey('Bash', commit, '/w'), tool: 'Bash', input: commit, cwd: '/w' });
  recordMissed(D, { at: at(400_000), worker: 'v', id: 'v-1', what: `Bash: ${push.command}`, why: 'no answer within 600 s' });
  const allowed = { at: at(60_000), id: 'kept-1', worker: 'w', key: 'k', decision: 'allow', by: 'owner', via: 'pane' };
  recordMissed(D, { at: at(300_000), worker: 'w', id: 'kept-1', what: 'Bash: npm run build', why: 'y', key: callKey('Bash', { command: 'npm run build' }, '/w'), tool: 'Bash', input: { command: 'npm run build' }, cwd: '/w' });
  writeFileSync(join(D, ANSWERS_FILE), `${JSON.stringify({ ...allowed, key: callKey('Bash', { command: 'npm run build' }, '/w') })}\n`);
  const rows = () => openMissed(linesOf(readFileSync(join(D, 'missed.jsonl'), 'utf8')), linesOf(readFileSync(join(D, ANSWERS_FILE), 'utf8')), new Map([['w', now - 3_600_000], ['v', now - 3_600_000]]), now).map((r) => r.id);
  assert.deepEqual(rows(), ['old-1', 'new-1', 'v-1']);
  const ask = (worker, input, cwd = '/w', since = now - 3_600_000) => markReasked(D, worker, { tool: 'Bash', input, cwd }, `Bash: ${input.command}`, since, now);
  assert.deepEqual(ask('w', { command: 'git status' }), [], 'another call closes nothing');
  assert.deepEqual(ask('w', commit, '/w/sub'), [], 'the same command from another folder is another call');
  assert.deepEqual(ask('w', commit, '/w', now - 60_000), [], 'a miss before this worker started is not its own');
  assert.deepEqual(ask('w', commit), ['new-1']);
  assert.deepEqual(ask('w', push), ['old-1'], 'a line without a key matches on its line');
  assert.deepEqual(ask('w', { command: 'npm run build' }), [], 'a live allow is left for the re-run to use');
  assert.deepEqual(rows(), ['v-1'], 'only the other worker\'s row is left');
  assert.deepEqual(ask('w', commit), [], 'closed once');
  const lines = linesOf(readFileSync(join(D, ANSWERS_FILE), 'utf8'));
  assert.deepEqual(lines.slice(1).map((l) => [l.id, l.worker, l.decision, l.by]), [['new-1', 'w', 'reasked', 'broker'], ['new-0', 'w', 'reasked', 'broker'], ['old-1', 'w', 'reasked', 'broker']], 'an older miss of the same call is closed with it');
});

test('#823: an allow written after the broker closed the row (reasked) never runs the call', () => {
  const D = tempDir();
  const now = Date.now();
  const input = { command: 'npm run build' };
  const key = callKey('Bash', input, '/w');
  recordMissed(D, { at: new Date(now - 120_000).toISOString(), worker: 'w', id: '1-1', what: 'Bash: npm run build', why: 'y', key, tool: 'Bash', input, cwd: '/w' });
  assert.deepEqual(markReasked(D, 'w', { tool: 'Bash', input, cwd: '/w' }, 'Bash: npm run build', now - 3_600_000, now - 60_000), ['1-1']);
  // The owner's press on the row as it was drawn before the close lands after it.
  writeFileSync(join(D, ANSWERS_FILE), `${readFileSync(join(D, ANSWERS_FILE), 'utf8')}${JSON.stringify({ at: new Date(now - 30_000).toISOString(), id: '1-1', worker: 'w', key, decision: 'allow', by: 'owner', via: 'pane' })}\n`);
  assert.equal(reofferAllow(D, 'w', { tool: 'Bash', input, cwd: '/w' }, now - 3_600_000, () => {}, now), undefined);
  assert.equal(answersById(linesOf(readFileSync(join(D, ANSWERS_FILE), 'utf8'))).get('1-1').decision, 'reasked');
});

// A date with no time parses, but is no start the registry writes: it must count as none too.
for (const started of [undefined, 'yesterday', '2026-11-01'])
  test(`#823: a worker whose started is ${started === undefined ? 'missing' : 'malformed'} gets no re-offer allow and closes no row`, () => {
    const s = setup();
    writeFileSync(join(s.D, 'workers.json'), JSON.stringify({ version: 1, workers: [{ name: 'worker-1', session: 'session-worker-1', worktree: '/w', ...(started && { started }) }] }));
    const allowed = { command: 'npm publish --dry-run' };
    const other = { command: 'npm run lint' };
    const at = new Date(Date.now() - 60_000).toISOString();
    recordMissed(s.D, { at, worker: 'worker-1', id: 'm-1', what: `Bash: ${allowed.command}`, why: 'y', key: callKey('Bash', allowed, '/w'), tool: 'Bash', input: allowed, cwd: '/w' });
    recordMissed(s.D, { at, worker: 'worker-1', id: 'm-2', what: `Bash: ${other.command}`, why: 'y', key: callKey('Bash', other, '/w'), tool: 'Bash', input: other, cwd: '/w' });
    writeFileSync(join(s.D, ANSWERS_FILE), `${JSON.stringify({ at: new Date().toISOString(), id: 'm-1', worker: 'worker-1', key: callKey('Bash', allowed, '/w'), decision: 'allow', by: 'owner', via: 'pane' })}\n`);
    const broker = (tool_input) => JSON.parse(spawnSync(process.execPath, [join(ROOT, 'scripts', 'broker.mjs')], {
      env: { PATH: process.env.PATH, ...s.env },
      input: JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: 'session-worker-1', cwd: '/w', permission_mode: 'bypassPermissions', tool_name: 'Bash', tool_input }),
      encoding: 'utf8',
    }).stdout).hookSpecificOutput.decision.behavior;
    assert.equal(broker(allowed), 'deny', 'no allow without a start');
    assert.equal(broker(other), 'deny');
    assert.deepEqual(linesOf(readFileSync(join(s.D, ANSWERS_FILE), 'utf8')).map((l) => [l.id, l.decision, l.used]), [['m-1', 'allow', undefined]], 'nothing used, nothing closed');
  });

test('#823: the broker closes the row of a call the worker asks again, before the live card answers it', () => {
  const s = setup();
  const input = { command: 'git push origin fix/example 2>&1 | tail -2' };
  // A line written before the key, as both lines in a live ledger were.
  recordMissed(s.D, { at: new Date(Date.now() - 60_000).toISOString(), worker: 'worker-1', id: 'old-1', what: `Bash: ${input.command}`, why: 'no answer within 600 s' });
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'broker.mjs')], {
    env: { PATH: process.env.PATH, ...s.env },
    input: JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: 'session-worker-1', cwd: '/w', permission_mode: 'bypassPermissions', tool_name: 'Bash', tool_input: input }),
    encoding: 'utf8',
  });
  assert.equal(JSON.parse(r.stdout).hookSpecificOutput.decision.behavior, 'deny', r.stderr);
  const answers = linesOf(readFileSync(join(s.D, ANSWERS_FILE), 'utf8'));
  assert.deepEqual(answers.map((l) => [l.id, l.decision]), [['old-1', 'reasked']]);
});

test('#823: the re-offer rows: the newest miss of each call of a worker still wanting it, with no answer yet', () => {
  const at = (m) => new Date(Date.UTC(2026, 11, 5, 10, m)).toISOString();
  const missed = [
    { at: at(1), id: 'a', worker: 'w', key: 'k1', what: 'Bash: x' },
    { at: at(2), id: 'b', worker: 'w', key: 'k1', what: 'Bash: x' },
    { at: at(3), id: 'c', worker: 'w', key: 'k2', what: 'Bash: y' },
    { at: at(4), id: 'd', worker: 'gone', key: 'k1', what: 'Bash: x' },
    { at: at(5), id: 'e', worker: 'w', what: 'Bash: old line' },
    { at: at(6), id: 'f', worker: 'w', what: 'Bash: old line' },
  ];
  const answers = [{ at: at(7), id: 'c', decision: 'deny' }, { at: at(8), id: 'c', used: true }];
  const live = new Map([['w', Date.parse(at(0))]]);
  const now = Date.parse(at(10));
  assert.deepEqual(openMissed(missed, answers, live, now).map((r) => [r.id, r.older]), [['b', ['a']], ['f', ['e']]]);
  const allowB = [...answers, { at: at(9), id: 'b', decision: 'allow' }];
  assert.deepEqual(openMissed(missed, allowB, live, now).map((r) => [r.id, r.older]), [['a', []], ['f', ['e']]], 'an older miss left unanswered still shows');
  // #1111: the worker declined an allow and it lapsed unused; offering the row again re-sent "run it again" at every press.
  assert.deepEqual(openMissed(missed, allowB, live, Date.parse(at(9)) + 30 * 60_000).map((r) => [r.id, r.older]), [['a', []], ['f', ['e']]], 'AC7.11 an allow left unused 30 minutes stays an answer: its row does not show again');
  assert.deepEqual(openMissed(missed, [...allowB, { at: at(11), id: 'b', decision: 'withdrawn' }], live, now).map((r) => r.id), ['b', 'f'], 'an allow withdrawn (its message never went) shows again');
  assert.deepEqual(openMissed(missed, [...answers, { at: at(9), id: 'b', decision: 'done', by: 'worker' }], live, now).map((r) => r.id), ['a', 'f'], 'AC7.12 a miss the worker reported done shows no row');
  assert.deepEqual(openMissed(missed, [...allowB, { at: at(11), id: 'b', used: true }, { at: at(12), id: 'b', decision: 'withdrawn' }], live, Date.parse(at(9)) + 30 * 60_000).map((r) => r.id), ['a', 'f'], 'a used allow stays settled after a withdraw');
  assert.deepEqual(openMissed(missed, answers, new Map([['w', Date.parse(at(5))]]), now).map((r) => r.id), ['f'], 'misses before the worker started (a reused name) are not offered');
  assert.deepEqual(openMissed(missed, answers, new Map([['w', NaN]]), now), [], 'no start time offers none');
  assert.deepEqual(answersById(linesOf('not json\n{"at":"x","id":"z"}\n')), new Map());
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

// #1111: the worker did the work of a missed call another way (worker.mjs --missed-done writes a done line). An allow
// pressed after it (on the row as drawn before) never runs the call.
test('AC7.12 the broker runs nothing on an allow written after the worker\'s done line', () => {
  const D = tempDir();
  const input = { command: 'git commit -m x' };
  const key = callKey('Bash', input, '/w');
  const now = Date.now();
  recordMissed(D, { at: new Date(now - 120_000).toISOString(), worker: 'w', id: '1-1', what: 'Bash: git commit -m x', why: 'y', key, tool: 'Bash', input, cwd: '/w' });
  const allow = JSON.stringify({ at: new Date(now - 1000).toISOString(), id: '1-1', worker: 'w', key, decision: 'allow', by: 'owner', via: 'pane' });
  const done = JSON.stringify({ at: new Date(now - 2000).toISOString(), id: '1-1', worker: 'w', decision: 'done', by: 'worker' });
  writeFileSync(join(D, ANSWERS_FILE), `${done}\n${allow}\n`);
  assert.equal(reofferAllow(D, 'w', { tool: 'Bash', input, cwd: '/w' }, now - 3_600_000, () => assert.fail('no allow after done'), now), undefined);
  writeFileSync(join(D, ANSWERS_FILE), `${allow}\n`);
  assert.equal(reofferAllow(D, 'w', { tool: 'Bash', input, cwd: '/w' }, now - 3_600_000, () => {}, now)?.id, '1-1', 'the look-alike with no done line still runs');
});

test('AC7.12 worker.mjs --missed-done <worker> <id> records the done line once, and refuses a bad id, an unknown worker or another worker\'s miss', () => {
  const s = setup();
  const env = { ...s.env, ONSCOPE_MASTER: '' };
  recordMissed(s.D, { at: new Date().toISOString(), worker: 'worker-1', id: '1700000000000-42', what: 'Bash: git commit -m x', why: 'y' });
  recordMissed(s.D, { at: new Date().toISOString(), worker: 'worker-2', id: '1700000000000-43', what: 'Bash: npm test', why: 'y' });
  const cli = (...args) => run('skills/master/scripts/worker.mjs', { env, args: ['--missed-done', ...args] });
  assert.notEqual(cli('worker-9', '1700000000000-42').code, 0);
  const bad = cli('worker-1', '../x;rm');
  assert.notEqual(bad.code, 0);
  assert.match(bad.stderr, /--missed-done <worker> <id>/);
  assert.match(cli('worker-1', '1700000000000-43').stderr, /no missed call 1700000000000-43 of worker-1/);
  assert.match(cli('worker-1', '9-9').stderr, /no missed call 9-9 of worker-1/);
  assert.equal(existsSync(join(s.D, ANSWERS_FILE)), false, 'a refused report writes nothing');
  const ok = cli('worker-1', '1700000000000-42');
  assert.equal(ok.code, 0, ok.stderr);
  assert.match(ok.stdout, /recorded done another way: the master pane drops its row/);
  assert.match(cli('worker-1', '1700000000000-42').stdout, /already done or run: nothing more recorded/);
  assert.deepEqual(linesOf(readFileSync(join(s.D, ANSWERS_FILE), 'utf8')).map((r) => [r.id, r.worker, r.decision, r.by]), [['1700000000000-42', 'worker-1', 'done', 'worker']]);
});

test('AC7.12 worker.mjs --missed-done on a miss whose allow already ran writes nothing', () => {
  const s = setup();
  const env = { ...s.env, ONSCOPE_MASTER: '' };
  recordMissed(s.D, { at: new Date().toISOString(), worker: 'worker-1', id: '1700000000000-42', what: 'Bash: git commit -m x', why: 'y' });
  const ran = `${JSON.stringify({ at: new Date().toISOString(), id: '1700000000000-42', worker: 'worker-1', decision: 'allow', by: 'owner', via: 'pane' })}\n${JSON.stringify({ at: new Date().toISOString(), id: '1700000000000-42', worker: 'worker-1', used: true })}\n`;
  writeFileSync(join(s.D, ANSWERS_FILE), ran);
  const r = run('skills/master/scripts/worker.mjs', { env, args: ['--missed-done', 'worker-1', '1700000000000-42'] });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /already done or run: nothing more recorded/);
  assert.equal(readFileSync(join(s.D, ANSWERS_FILE), 'utf8'), ran);
});

// #697, #742, #743: mods/lib/stall.mjs, the stall signs the pane shows, on made-up transcripts and ps listings.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hungStep, isHung, outputsOf, refusedLast, treeCpu } from '../mods/lib/stall.mjs';
import { cpuSeconds, isClaude, psRows } from '../scripts/lib/wake.mjs';

const AT = Date.parse('2026-11-29T10:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
const use = (id, at, name = 'Bash', extra = {}) => JSON.stringify({ type: 'assistant', timestamp: iso(at), message: { role: 'assistant', content: [{ type: 'text', text: 'running it' }, { type: 'tool_use', id, name, input: {} }] }, ...extra });
const result = (id, at, content, extra = {}) => JSON.stringify({ type: 'user', timestamp: iso(at), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: true }] }, ...extra });
const CANCEL = "The user doesn't want to take this action right now. STOP what you are doing and wait for the user to tell you how to proceed.";
const REJECT = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed.";
const tail = (...lines) => `${lines.join('\n')}\n`;

test('refusedLast: the last tool call whose result is the refusal, paired by id', () => {
  assert.deepEqual(refusedLast(tail(use('t1', AT), result('t1', AT + 1_000, 'ok'), use('t2', AT + 2_000, 'mcp__made_up__search'), result('t2', AT + 3_000, CANCEL))), { at: AT + 3_000, tool: 'mcp__made_up__search', id: 't2' });
  // The result as text blocks counts too.
  assert.equal(refusedLast(tail(use('t1', AT), result('t1', AT + 1_000, [{ type: 'text', text: CANCEL }])))?.id, 't1');
  // The reject text can be the owner's own no: never shown as a cancel that was not theirs.
  assert.equal(refusedLast(tail(use('t1', AT), result('t1', AT + 1_000, REJECT))), undefined);
});

test('refusedLast: no sign when a later call followed, its result is not in yet, or it is another result', () => {
  assert.equal(refusedLast(tail(use('t1', AT), result('t1', AT + 1_000, CANCEL), use('t2', AT + 2_000), result('t2', AT + 3_000, 'ok'))), undefined, 'a later call ran');
  assert.equal(refusedLast(tail(use('t1', AT), result('t1', AT + 1_000, CANCEL), use('t2', AT + 2_000))), undefined, 'the last call has no result yet');
  assert.equal(refusedLast(tail(use('t1', AT), result('t1', AT + 1_000, 'Exit code 1\nnpm ERR! test failed'))), undefined);
  assert.equal(refusedLast(tail(use('t1', AT), result('t1', AT + 1_000, `npm said: ${CANCEL}`))), undefined, 'the text quoted inside a result');
  assert.equal(refusedLast(tail(use('t1', AT), result('t9', AT + 1_000, CANCEL))), undefined, 'a result of another call');
  assert.equal(refusedLast(''), undefined);
  assert.equal(refusedLast(undefined), undefined);
});

test('refusedLast: a later turn (the worker\'s text, a message to it) is past the refusal; the interrupt line is not', () => {
  const said = (type, at, content) => JSON.stringify({ type, timestamp: iso(at), message: { role: type, content } });
  const base = [use('t1', AT), result('t1', AT + 1_000, CANCEL)];
  assert.equal(refusedLast(tail(...base, said('user', AT + 1_500, [{ type: 'text', text: '[Request interrupted by user for tool use]' }])))?.id, 't1');
  assert.equal(refusedLast(tail(...base, said('assistant', AT + 2_000, [{ type: 'text', text: 'Stopped as asked.' }]))), undefined);
  assert.equal(refusedLast(tail(...base, said('user', AT + 2_000, 'that is enough for today'))), undefined);
});

test('refusedLast: a cut first line is skipped; a subagent\'s calls are not the worker\'s own', () => {
  const cut = result('t0', AT - 1_000, CANCEL).slice(20);
  assert.equal(refusedLast(tail(cut, use('t1', AT), result('t1', AT + 1_000, CANCEL)))?.id, 't1');
  assert.equal(refusedLast(tail(use('t1', AT), result('t1', AT + 1_000, 'ok'), use('s1', AT + 2_000, 'Bash', { isSidechain: true }), result('s1', AT + 3_000, CANCEL, { isSidechain: true }))), undefined);
});

// PS_TREE lines, as `env TZ=UTC0 LC_ALL=C ps -axo pid=,ppid=,pgid=,time=,lstart=,command=` writes them.
const line = (pid, ppid, pgid, cpu, command, start = 'Sun Nov 29  9:05:01 2026') => `${String(pid).padStart(5)} ${String(ppid).padStart(5)} ${String(pgid).padStart(5)} ${cpu.padStart(10)} ${start}     ${command}`;

test('psRows and cpuSeconds read ps\'s columns, its time forms and a padded start', () => {
  const rows = psRows([line(40001, 12, 40001, '0:00.40', '/bin/zsh -c source /made/up/shell-snapshots/snapshot-zsh-1.sh && eval x'), line(40002, 40001, 40001, '1-02:03:04', 'sleep 3'), 'garbage'].join('\n'));
  assert.deepEqual(rows.map((r) => [r.pid, r.ppid, r.pgid, r.cpu, r.start]), [[40001, 12, 40001, 0.4, 'Sun Nov 29 9:05:01 2026'], [40002, 40001, 40001, 93_784, 'Sun Nov 29 9:05:01 2026']]);
  assert.equal(rows[0].command, '/bin/zsh -c source /made/up/shell-snapshots/snapshot-zsh-1.sh && eval x');
  assert.equal(cpuSeconds('12:34.56'), 754.56);
  assert.equal(cpuSeconds('01:02:03'), 3_723);
  assert.ok(Number.isNaN(cpuSeconds('-')));
});

test('isClaude: claude by its program (name, installed binary, node and the script), never by its arguments', () => {
  for (const c of ['claude daemon run --origin transient', '/Users/someone/.local/bin/claude daemon run', 'claude bg-spare --bg-spare /tmp/x.sock', '/Users/someone/.local/share/claude/versions/2.1.332 -p --verbose', '/opt/claude/versions/2.1.332', 'node /opt/made-up/bin/claude --resume x', '/bin/sh /opt/made-up/claude daemon run']) assert.equal(isClaude(c), true, c);
  for (const c of ['/bin/zsh -c source /made/up/shell-snapshots/snapshot-zsh-1.sh && eval npm test', 'node claudette.js', 'grep claude-code notes.md', '/opt/claude/versions.txt', "/bin/zsh -c source /made/up/shell-snapshots/snapshot-zsh-1.sh && eval 'cd /work/claude && npm test'", 'tail -f /home/claude ok', 'node /opt/made-up/claude.js']) assert.equal(isClaude(c), false, c);
});

test('treeCpu sums a shell\'s group and every descendant, never another group', () => {
  const rows = psRows([line(40001, 12, 40001, '0:00.40', 'sh'), line(40002, 40001, 40001, '0:01.00', 'sleep 3'), line(40003, 40002, 40003, '0:02.00', 'node own-group-child'), line(40009, 12, 40009, '9:00.00', 'other shell')].join('\n'));
  assert.equal(treeCpu(rows, 40001), 3.4);
  assert.equal(treeCpu(rows, 40009), 540);
  assert.equal(treeCpu(rows, 777), 0);
});

test('hungStep and isHung: hung once neither CPU nor output moved for the limit; an unread output is never hung', () => {
  const LIMIT = 15 * 60_000;
  let s = hungStep(undefined, { cpu: 0.4, out: '8 100' }, AT);
  s = hungStep(s, { cpu: 0.4, out: '8 100' }, AT + 10 * 60_000);
  assert.equal(isHung(s, AT + 10 * 60_000, LIMIT), false);
  s = hungStep(s, { cpu: 0.4, out: '8 100' }, AT + LIMIT);
  assert.equal(isHung(s, AT + LIMIT, LIMIT), true);
  // CPU moved, or the output grew: the clock starts again.
  assert.equal(isHung(hungStep(s, { cpu: 0.41, out: '8 100' }, AT + LIMIT), AT + LIMIT, LIMIT), false);
  assert.equal(isHung(hungStep(s, { cpu: 0.4, out: '9 200' }, AT + LIMIT), AT + LIMIT, LIMIT), false);
  // No output file read: no proof it wrote nothing, so the clock never runs.
  let blind = hungStep(undefined, { cpu: 0.4, out: '' }, AT);
  blind = hungStep(blind, { cpu: 0.4, out: '' }, AT + 2 * LIMIT);
  assert.equal(isHung(blind, AT + 2 * LIMIT, LIMIT), false);
});

test('outputsOf reads lsof\'s file name for fd 1 of each pid', () => {
  const two = outputsOf('p40001\nf1\nn/private/tmp/made-up/tasks/b1.output\np40005\nf1\nn/private/tmp/made-up/tasks/b2.output\n');
  assert.deepEqual([...two], [[40001, '/private/tmp/made-up/tasks/b1.output'], [40005, '/private/tmp/made-up/tasks/b2.output']]);
  // A pid lsof found no fd 1 file for (a pipe, a tty) is left out.
  assert.deepEqual([...outputsOf('p40001\nf1\np40005\nf1\nn/private/tmp/made-up/tasks/b2.output\n')], [[40005, '/private/tmp/made-up/tasks/b2.output']]);
  // A device is no output file: its size never proves a write.
  assert.deepEqual([...outputsOf('p40001\nf1\nn/dev/null\np40005\nf1\nn/dev/ttys004\n')], []);
  assert.equal(outputsOf('').size, 0);
  assert.equal(outputsOf(undefined).size, 0);
});

// #866: the stall rule's limit has one source, scripts/lib/stall-limit.mjs; wake.mjs (the master pane) and agent-stall.mjs
// (the broker) both hand out that same function.
test('stallLimitMs: 1 to 1440 minutes, anything else 15; wake.mjs and agent-stall.mjs share one function', async () => {
  const { stallLimitMs } = await import('../scripts/lib/wake.mjs');
  const { stallLimitMs: brokerCopy } = await import('../scripts/lib/agent-stall.mjs');
  assert.equal(brokerCopy, stallLimitMs);
  const cases = [[1, 60_000], [1440, 1440 * 60_000], [7.5, 450_000], [0, 900_000], [1441, 900_000], [-3, 900_000], ['5', 900_000], [null, 900_000], [undefined, 900_000], [NaN, 900_000], [Infinity, 900_000]];
  for (const [minutes, ms] of cases) {
    assert.equal(stallLimitMs(minutes), ms, `wake.mjs ${minutes}`);
    assert.equal(brokerCopy(minutes), ms, `agent-stall.mjs ${minutes}`);
  }
});

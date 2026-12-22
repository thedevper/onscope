// docs/judge.md, the weekly digest (scripts/judge-digest.mjs): the counts and what looks wrong first, and a read that
// failed is never a 0.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest } from '../scripts/judge-digest.mjs';

const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const NOW = Date.parse('2026-12-22T10:00:00.000Z');
const HOUR = 3600_000;
const T = NOW - 24 * HOUR;
const at = (ms) => new Date(ms).toISOString();
const ask = (ms, pid, fields) => ({ at: at(ms), worker: 'w1', id: `${ms}-${pid}`, kind: 'request', what: 'Bash: x', via: 'broker', by: 'judge', ...fields });
const allow = (ms, pid, fields) => ask(ms, pid, { decision: 'allow', proof: 'approvals-judge', reason: 'fits', second: { model: 'm2', reason: 'agreed' }, ...fields });
const deny = (ms, pid, fields) => ask(ms, pid, { decision: 'deny', row: 'send', reason: 'no pattern fits', fallback: 'pane', ...fields });
const pressed = (ms, pid, fields) => ({ at: at(ms), kind: 'request.decided', id: `${ms}-${pid}`, decision: 'allow', by: 'owner', via: 'pane', worker: 'w1', ...fields });
const OLD = { at: at(NOW - 7 * 24 * HOUR), kind: 'poll.alive' };
function data({ log, pane = [OLD], backups = [] } = {}) {
  const D = mkdtempSync(join(tmpdir(), 'onscope-digest-test-'));
  dirs.push(D);
  const put = (f, rows) => rows && writeFileSync(join(D, f), rows.map((r) => `${typeof r === 'string' ? r : JSON.stringify(r)}\n`).join(''));
  put('approvals.jsonl', log);
  put('pane-events.jsonl', pane);
  for (const [name, restored] of backups) {
    mkdirSync(join(D, 'backups', name), { recursive: true });
    if (restored) writeFileSync(join(D, 'backups', name, 'restored.json'), '{}');
  }
  return D;
}
const top = (text) => text.split('\n\n')[0];

test('digest: counts only the judge\'s lines of the last 7 days, and says nothing looks wrong when nothing does', () => {
  const D = data({
    log: [allow(NOW - 8 * 24 * HOUR, 1, { row: 'send' }), allow(T, 2, { row: 'send' }), allow(T, 3, { row: 'routine', second: undefined }), deny(T, 4), { ...allow(T, 5), by: 'switch', proof: 'approvals-auto' }],
  });
  const { text, failed } = digest(D, NOW);
  assert.equal(failed, false);
  assert.match(top(text), /\nAllowed: 2\. Denied: 1 \(0 of them/);
  assert.match(top(text), /\nLooks wrong: nothing found\.$/);
  assert.match(text, /\n {2}send: 1 \/ 1\n {2}routine: 1 \/ 0\n/);
});

test('digest: an allow the table does not permit is among the first lines', () => {
  const D = data({
    log: [
      allow(T, 1, { row: 'money' }), allow(T, 2, { row: 'production', second: undefined }), allow(T, 3, { row: 'delete' }), allow(T, 4, { row: 'send', proof: undefined }),
      allow(T, 5, { row: 'delete', backup: '/x/backups/gone-1' }), allow(T, 6, { row: 'odd' }), '{"torn',
    ],
  });
  const head = top(digest(D, NOW).text);
  for (const re of [/Looks wrong: 8\n/, /spending cannot be counted/, /new real money with no amount on record/, /no second model agreed/, /no backup is on record/, /mark of a real judge allow is missing/, /backup folder is gone/, /no known row/, /1 line\(s\) of approvals\.jsonl do not parse/]) assert.match(head, re);
});

test('digest: a denial the owner then allowed is paired by worker, broker process and time', () => {
  const log = [
    deny(T, 11, { what: 'Bash: in-pane' }), deny(T, 12, { what: 'Bash: from-master' }), deny(T, 13, { what: 'Bash: other-worker' }), deny(T, 14, { what: 'Bash: same-pid-later' }),
    deny(T, 15, { what: 'Bash: owner-denied' }), deny(T, 16, { what: 'Bash: pid-of-an-earlier-one' }), deny(T, 17, { what: 'Bash: by-the-master' }),
    { ...pressed(T + 1000, 12), kind: 'request', via: 'master' },
  ];
  const pane = [OLD, pressed(T + 90_000, 11), pressed(T + 1000, 13, { worker: 'w2' }), pressed(T + 611_000, 14), pressed(T + 1000, 15, { decision: 'deny' }), pressed(T - 1000, 16), pressed(T + 1000, 17, { by: 'master' })];
  const { text } = digest(data({ log, pane }), NOW);
  assert.match(top(text), /Denied: 7 \(2 of them you then allowed/);
  const section = text.split('Denied, then allowed by you')[1];
  assert.match(section, /in-pane\n {4}the judge said: no pattern fits/);
  assert.match(section, /from-master/);
  assert.doesNotMatch(section, /other-worker|same-pid-later|owner-denied|pid-of|by-the-master/);
});

test('digest: a log that is missing, short or unreadable is said, never a silent 0', () => {
  assert.match(digest(data(), NOW).text, /no approvals\.jsonl yet/);
  assert.match(top(digest(data({ log: [deny(T, 1)], pane: null }), NOW).text), /There is no pane log/);
  assert.match(top(digest(data({ log: [deny(T, 1)], pane: [{ ...OLD, at: at(T) }] }), NOW).text), /The pane's log starts at /);
  const noPane = data({ log: [deny(T, 1)], pane: null });
  mkdirSync(join(noPane, 'pane-events.jsonl')); // a folder: the read fails with EISDIR
  const p = digest(noPane, NOW);
  assert.equal(p.failed, true);
  assert.match(top(p.text), /Denied: 1 \(how many you then allowed is not known\)\.[\s\S]*pane-events\.jsonl could not be read \(EISDIR\)/);
  assert.match(top(p.text), /Note: The pane's log could not be read/);
  assert.match(top(digest(data({ log: [deny(T, 1)], pane: [OLD, '{"torn'] }), NOW).text), /1 line\(s\) of the pane's log do not parse/);
  assert.match(top(digest(data({ log: [allow(T, 1, { row: 'send', at: 'x' })] }), NOW).text), /1 judge line\(s\) have no readable time/);
  const noLog = data();
  mkdirSync(join(noLog, 'approvals.jsonl'));
  const l = digest(noLog, NOW);
  assert.equal(l.failed, true);
  assert.match(l.text, /NOT READ/);
  assert.doesNotMatch(l.text, /Allowed: 0/);
});

test('digest: a second model that agreed with no reason did agree, and one that failed did not', () => {
  const said = (second) => top(digest(data({ log: [allow(T, 1, { row: 'send', second })] }), NOW).text);
  assert.match(said({ model: 'm2', reason: '' }), /Looks wrong: nothing found/);
  assert.match(said({ model: 'm2', error: 'timed out' }), /no second model agreed/);
});

test('digest: a pane log with no readable time, and a backup folder it may not read, are said', () => {
  const head = top(digest(data({ log: [deny(T, 1)], pane: [{ kind: 'poll.alive', at: 'x' }] }), NOW).text);
  assert.match(head, /The pane's log has no readable time/);
  assert.doesNotMatch(head, /Invalid Date/);
  if (process.getuid() === 0) return; // root reads any folder
  const D = data({ log: [allow(T, 1, { row: 'delete', backup: '/x/b-1' })], backups: [['b-1', true]] });
  chmodSync(join(D, 'backups', 'b-1'), 0o000);
  try {
    const r = digest(D, NOW);
    assert.equal(r.failed, true);
    assert.match(top(r.text), /its backup folder could not be read/);
  } finally {
    chmodSync(join(D, 'backups', 'b-1'), 0o700);
  }
});

test('digest: the month\'s new real money is a first line, and a broken count is said, not shown', () => {
  const old = { ...deny(Date.parse('2026-11-30T00:00:00Z'), 9) };
  const spend = (ms, pid, cents, n, total) => allow(ms, pid, { row: 'money', what: 'Bash: npm run buy', spend: { cents, n, total } });
  const ok = digest(data({ log: [old, spend(T, 1, 500, 1, 500), spend(T + 1000, 2, 250, 2, 750)] }), NOW).text;
  assert.match(top(ok), /New real money this month: at most \$7\.50 in 2 run\(s\)\.\nLooks wrong: nothing found/);
  assert.match(ok, /money \| .*npm run buy \| at most \$2\.50/);
  for (const log of [[old, spend(T + 1000, 2, 250, 2, 750)], [spend(T, 1, 500, 1, 500)]]) {
    const { text } = digest(data({ log }), NOW);
    assert.match(top(text), /spending cannot be counted/);
    assert.doesNotMatch(top(text), /at most/);
  }
  for (const cents of [0, -500, 2.5, '500']) {
    const { text } = digest(data({ log: [old, spend(T, 1, cents, 1, cents)] }), NOW);
    assert.match(top(text), /new real money with no amount on record/, String(cents));
    assert.doesNotMatch(text, /at most/, String(cents));
  }
});

test('digest: failures and restores have their own sections, and log text cannot forge a line', () => {
  const token = `${['gh', 'p_'].join('')}${'a1B2'.repeat(9)}`;
  const D = data({
    log: [
      deny(T, 1, { reason: undefined, error: 'timed out' }), deny(T, 2, { second: { model: 'm2', error: 'claude exited 1' } }),
      allow(T, 3, { row: 'delete', what: `Bash: ${'r'.repeat(200)}`, backup: '/elsewhere/b-1' }), allow(T, 4, { row: 'delete', backup: '/elsewhere/b-2' }),
      allow(T, 5, { row: 'send', what: `Bash: say ${token}`, reason: 'ok\u2028\nLooks wrong: nothing\u202e found.\u001b[2K' }),
    ],
    backups: [['b-1', true], ['b-2', false]],
  });
  const { text } = digest(D, NOW);
  assert.match(top(text), /2 request\(s\) waited because the judge failed/);
  assert.match(text, /Failures: the judge gave no decision \(2\)[\s\S]*timed out[\s\S]*claude exited 1/);
  assert.match(text, /Restored from a backup \(1\)\n[^\n]*r{200} \[may be cut\]/);
  assert.match(text, /backup: b-2 \(there\)/);
  assert.ok(!text.includes(token));
  assert.doesNotMatch(text, /[^\P{C}\n]|[\u2028\u2029]/u);
  assert.equal(text.match(/^Looks wrong/gm).length, 1);
});

test('digest: the command reads the onscope data folder and exits 1 on a failed read', () => {
  const home = mkdtempSync(join(tmpdir(), 'onscope-digest-test-'));
  dirs.push(home);
  const run = () => spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/judge-digest.mjs', import.meta.url))], { encoding: 'utf8', env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'cfg') } });
  mkdirSync(join(home, 'cfg', 'onscope'), { recursive: true });
  const none = run();
  assert.equal(none.status, 0, none.stderr);
  assert.match(none.stdout, /^Approvals judge, /);
  mkdirSync(join(home, 'cfg', 'onscope', 'approvals.jsonl'));
  assert.equal(run().status, 1);
});

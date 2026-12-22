// docs/judge.md, the money row: which declarations count, how the month is counted from approvals.jsonl, and that money is
// reached only through a spend the owner declared.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { admit, prove, settle } from '../scripts/judge.mjs';
import { namesDeclared, pinOf } from '../scripts/lib/judge-deploys.mjs';
import { checkSpends, nextSpend, spentIn } from '../scripts/lib/judge-spends.mjs';
import { centsOf, usdText } from '../scripts/lib/usd.mjs';

const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const temp = () => (dirs.push(realpathSync(mkdtempSync(join(tmpdir(), 'onscope-spend-test-')))), dirs.at(-1));
const local = (...a) => new Date(...a).getTime(); // a local time: month is 0-based
const NOW = local(2026, 11, 15, 12);
const row = (ms, fields) => JSON.stringify({ at: new Date(ms).toISOString(), worker: 'w', decision: 'deny', by: 'judge', row: 'send', ...fields });
const spend = (ms, cents, n, total) => row(ms, { decision: 'allow', row: 'money', spend: { cents, n, total } });
const OLD = row(local(2026, 10, 20));
function log(...lines) {
  const file = join(temp(), 'approvals.jsonl');
  writeFileSync(file, lines.map((l) => `${l}\n`).join(''));
  return file;
}

test('spends: an amount is whole cents, in one plain spelling', () => {
  for (const [v, c] of [['20', 2000], [20, 2000], ['2.5', 250], [2.5, 250], ['2.50', 250], ['0.01', 1], ['0', 0], [0.1 + 0.2, undefined], ['1e3', undefined], ['-1', undefined], ['1.234', undefined], ['', undefined], ['1000000', undefined], [null, undefined], [' 5', undefined], [Infinity, undefined]]) assert.equal(centsOf(v), c, String(v));
  assert.deepEqual([2000, 250, 1, 1999].map(usdText), ['20', '2.50', '0.01', '19.99']);
});

test('spends: the month is the allow\'s own local month, at both edges', () => {
  const [first, last] = [local(2026, 11, 1), local(2027, 0, 1) - 1];
  const file = log(OLD, spend(first - 1, 900, 1, 900), spend(first, 500, 1, 500), spend(last, 300, 2, 800));
  assert.deepEqual(spentIn(file, first), { n: 2, cents: 800 });
  assert.deepEqual(spentIn(file, last), { n: 2, cents: 800 });
  assert.deepEqual(spentIn(file, last + 1), { n: 0, cents: 0 }, 'the next month starts at 0');
  assert.deepEqual(nextSpend(file, 200, 1000, last), { cents: 200, n: 3, total: 1000 }, 'up to the line');
  assert.throws(() => nextSpend(file, 201, 1000, last), /the month's line is \$10, \$8 of it is spent, and this run can cost \$2\.01/);
});

test('spends: a log that cannot show the whole month is a throw, never a low count', () => {
  const t = local(2026, 11, 3);
  const [a, b, c] = [spend(t, 500, 1, 500), spend(t + 1000, 300, 2, 800), spend(t + 2000, 100, 3, 900)];
  assert.deepEqual(spentIn(log(OLD, a, b, c), NOW), { n: 3, cents: 900 });
  assert.throws(() => spentIn(join(temp(), 'none.jsonl'), NOW), /cannot be read \(ENOENT\)/);
  assert.throws(() => spentIn(temp(), NOW), /cannot be read \(EISDIR\)/);
  for (const [name, lines] of Object.entries({
    empty: [], 'starts in the month': [a, b, c], 'starts in the month with no spend': [row(t)], 'turned over after an old line was lost': [b, OLD, c], 'the first allow is gone': [OLD, b, c], 'a middle one is gone': [OLD, a, c],
    'an amount lowered': [OLD, spend(t, 100, 1, 100), b], 'a line of the month torn': [OLD, a, '{"at":"2026-', b], 'the first line torn': ['{"at":"2026-'],
    'an amount below zero': [OLD, spend(t, -500, 1, -500)], 'no amount': [OLD, row(t, { decision: 'allow', row: 'money' })], 'a spend with no time': [OLD, spend(t, 500, 1, 500).replace(/"at":"[^"]*"/, '"at":"x"')],
    'one dated after the month': [OLD, a, spend(local(2027, 1, 1), 300, 2, 800)],
  })) assert.throws(() => spentIn(log(...lines), NOW), /this month's spending cannot be counted/, name);
  assert.throws(() => spentIn(log(OLD, a, '{"torn', OLD), NOW), /does not parse/, 'a back-dated line after a torn one does not hide it');
  assert.throws(() => spentIn(log(OLD, row(t), '{"torn', OLD), NOW), /does not parse/, 'nor in a month with no spend yet');
  assert.deepEqual(spentIn(log(OLD, a, OLD, b), NOW), { n: 2, cents: 800 }, 'an older line written late, all else whole');
  assert.throws(() => spentIn(log(OLD, b.replace('"by":"judge"', '"by":"x"')), NOW), /missing or changed/, 'a spend line counts whoever it names');
  for (const [c, l] of [[0, 100], [-1, 100], [1.5, 100], [NaN, 100], [undefined, 100], [1, 0], [1, NaN], [1, undefined], [1, 10.5], [1, Infinity]]) assert.throws(() => nextSpend(log(OLD), c, l, NOW), /whole cents above 0/, `${c} ${l}`);
  assert.deepEqual(spentIn(log('{"torn', OLD, a), NOW), { n: 1, cents: 500 }, 'a line torn before the month is no matter');
  // After the first older line, a torn line is older only when every time it still shows is from before the month.
  const cut = (l) => l.slice(0, -9);
  for (const [name, l] of Object.entries({ 'no time': '{"torn', 'its time cut': '{"at":"2026-11-2', 'a time of the month': cut(a), 'a line of the month glued on': cut(OLD) + a, 'a time that is none': '{"at":"x"}',
    'a line glued on, its time cut': cut(OLD) + '{"at":"2026-12-2', 'its key cut': cut(OLD) + '{"at', 'only its start left': cut(OLD) + '{"', 'its time spaced': cut(OLD) + a.replace('"at":', '"at": '), 'its time a number': `${cut(OLD)}{"at":${t},"x` })) {
    assert.throws(() => spentIn(log(OLD, l, OLD, a), NOW), /does not parse/, `${name}: the older line after it proves nothing`);
  }
  assert.deepEqual(spentIn(log(OLD, cut(OLD), a), NOW), { n: 1, cents: 500 }, 'its own time is older');
  assert.deepEqual(spentIn(log(OLD, cut(OLD).replace('"at":', '"at" : '), a), NOW), { n: 1, cents: 500 }, 'spaced too');
  assert.throws(() => spentIn(log(OLD, '{"torn', a), NOW), /line 2 can be of this month and does not parse; while it is there, a later month can be a deny too/);
  assert.throws(() => spentIn(log(OLD, a, cut(OLD)), NOW), /does not parse/, 'not once the month has begun');
  // Known limit (docs/judge.md): the last lines cut off are not seen.
  assert.deepEqual(spentIn(log(OLD, a), NOW), { n: 1, cents: 500 });
});

const OK = { repo: '/r', command: 'npm run buy', maxUsd: 5, files: [], sha256: 'a'.repeat(64) };
test('spends: a declaration is checked, and an amount is needed', () => {
  assert.deepEqual(checkSpends([OK]), [OK]);
  for (const bad of ['x', {}, [null], [{ ...OK, extra: 1 }], [{ ...OK, repo: 'r' }], [{ ...OK, sha256: undefined }], [OK, OK], ...[undefined, 0, -5, '5 USD', 1.234, null].map((maxUsd) => [{ ...OK, maxUsd }]), ...['npm run buy && x', 'npm run buy -- x', 'buy', ''].map((command) => [{ ...OK, command }]), [{ ...OK, files: ['../x'] }]]) assert.throws(() => checkSpends(bad), /judge\.spends/, JSON.stringify(bad));
});

const git = (dir, ...a) => {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8' });
  assert.equal(r.status, 0, `${a.join(' ')}: ${r.stderr}`);
};
function setup() {
  const wt = temp();
  git(wt, 'init', '-q', '-b', 'main');
  mkdirSync(join(wt, 'scripts'));
  writeFileSync(join(wt, 'package.json'), JSON.stringify({ scripts: { buy: 'bash scripts/buy.sh', lint: 'echo ok' } }));
  writeFileSync(join(wt, 'scripts/buy.sh'), 'echo buy\n');
  git(wt, 'add', '.');
  git(wt, 'commit', '-q', '-m', 'one');
  const d = { repo: wt, command: 'npm run buy', maxUsd: 5, files: ['scripts/buy.sh'] };
  d.sha256 = pinOf(wt, d).sha256;
  // The real clock: prove() reads it itself.
  const now = new Date();
  const file = log(row(local(now.getFullYear(), now.getMonth(), 1) - 1));
  const see = (command = d.command, more = {}, spends = [d]) => admit({ tool_name: 'Bash', tool_input: { command, ...more }, cwd: wt }, { worktree: wt, spends });
  return { wt, d, file, see, check: (limit = 2000, x = d) => prove({ rows: ['money'], spend: x }, wt, Date.now() + 20_000, { file, limit }) };
}

test('spends: only the declared command, word for word, is shown as money', () => {
  const s = setup();
  assert.deepEqual(s.see().rows, ['money']);
  assert.equal(s.see().spend, s.d);
  for (const [c, more] of [['npm run buy '], ['npm  run buy'], ['npm run buy; ls'], ['npm run -s buy'], ['npm run buy', { run_in_background: true }]]) assert.equal(s.see(c, more).spend, undefined, c);
  const both = admit({ tool_name: 'Bash', tool_input: { command: 'npm run buy' }, cwd: s.wt }, { worktree: s.wt, spends: [s.d], deploys: [s.d] });
  assert.match(both.stop, /as a deploy and as a spend/);
  // Not the declared call, but it names the command or a script of it: never shown, for either tool that runs a command.
  for (const tool_name of ['Bash', 'Monitor']) for (const command of ['git add scripts/buy.sh && git push', 'cat scripts/BUY.sh']) for (const list of ['spends', 'deploys']) {
    assert.match(admit({ tool_name, tool_input: { command, description: 'x' }, cwd: s.wt }, { worktree: s.wt, [list]: [s.d] }).stop, /names a script of a (spend|deploy) the owner declared/, `${tool_name} ${command} ${list}`);
  }
  assert.match(admit({ tool_name: 'Monitor', tool_input: { command: 'npm run buy', description: 'x' }, cwd: s.wt }, { worktree: s.wt, spends: [s.d] }).stop, /names a script of a spend/);
});

test('spends: a declared command with no script or file to know it by is known by its text', () => {
  const list = [{ ...OK, command: 'kubectl get pods' }];
  for (const tool_name of ['Bash', 'Monitor']) assert.equal(namesDeclared({ tool_name, tool_input: { command: 'kubectl get pods' } }, list), true);
  assert.equal(namesDeclared({ tool_name: 'Bash', tool_input: { command: 'kubectl get nodes' } }, list), false);
});

test('spends: every fact must hold: a line set, room in it, the pinned scripts, a clean worktree', () => {
  const s = setup();
  const ok = s.check();
  assert.match(ok.text ?? ok.missing, /at most \$5 for one run\nthe owner's line for this month: \$20;/);
  assert.equal(s.check().text, ok.text, 'the same state gives the same text');
  assert.match(s.check(0).missing, /a monthly line \(the owner set none/);
  assert.match(s.check(499).missing, /room in the month's line \(the month's line is \$4\.99, \$0 of it is spent/);
  assert.match(s.check(2000, { ...s.d, sha256: 'b'.repeat(64) }).missing, /changed since the owner declared this spend/);
  writeFileSync(join(s.wt, 'scripts/buy.sh'), 'echo buy more\n');
  assert.match(s.check().missing, /a clean worktree/);
  git(s.wt, 'commit', '-q', '-am', 'two');
  assert.match(s.check().missing, /changed since the owner declared this spend/);
  const cut = setup();
  writeFileSync(cut.file, '');
  assert.match(cut.check().missing, /cannot be counted/);
});

test('spends: money is allowed only when the code checked it, whoever names it', () => {
  const allow = (row) => ({ decision: 'allow', row, reason: 'r', evidence: { pattern: 1 } });
  assert.deepEqual(settle(allow('money'), { rows: ['money'], verified: 'money' }), { allow: true, row: 'money', reason: 'r', second: true });
  for (const [named, ctx] of [['money', { rows: ['send'], send: ['p'], verified: 'send' }], ['money', { rows: ['money'] }], ['money', { rows: ['production'], verified: 'production' }], ['routine', { rows: ['money'] }], ['never', { rows: ['money'], verified: 'money' }], ['production', { rows: ['money'], verified: 'money' }]]) assert.equal(settle(allow(named), ctx).allow, false, `${named} ${JSON.stringify(ctx)}`);
});

test('spends: --pin prints a declaration that counts, and refuses a command the gate reads as routine', () => {
  const s = setup();
  const pin = (d) => spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/lib/judge-spends.mjs', import.meta.url)), '--pin', JSON.stringify(d)], { encoding: 'utf8' });
  const { sha256, ...bare } = s.d;
  const waits = pin(bare);
  assert.equal(waits.status, 0, waits.stderr);
  assert.equal(checkSpends([JSON.parse(waits.stdout)])[0].sha256, sha256);
  const folder = pin({ ...bare, files: ['scripts'] });
  assert.equal(folder.status, 1);
  assert.match(folder.stderr, /files must name files, not a folder \(scripts\)/);
  assert.throws(() => checkSpends([{ ...s.d, files: ['scripts'] }]), /not a folder/);
  const routine = pin({ ...bare, command: 'npm run lint' });
  assert.equal(routine.status, 1);
  assert.match(routine.stderr, /reads as routine/);
});

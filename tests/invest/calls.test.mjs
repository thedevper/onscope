// invest's calls: the scoring math (Brier, the reference, BSS, calibration), the fold's problem list, and the CLI on a
// mock calls file in a throwaway home. Mockup data only.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, symlinkSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { run, tempDir } from '../helpers.mjs';
import { due, fold, orderWords, review, score } from '../../plugins/invest/scripts/calls.mjs';
import { vaultRelative } from '../../plugins/invest/scripts/lib/config.mjs';

const CALLS = 'plugins/invest/scripts/calls.mjs';
const call = (id, confidence, extra = {}) => ({ op: 'call', id, at: '2026-01-05T10:00:00Z', claim: `ACME claim ${id}`, confidence, resolves_on: '2026-03-01', kill: ['ACME revenue below 1.0bn by 2026-03-01'], base_rate: null, line: 1, ...extra });
const res = (id, result, at = '2026-03-02T10:00:00Z') => ({ op: 'resolve', id, at, result, evidence: 'mock filing, 2026-03-02', line: 2 });

test('Brier is the mean squared gap; the reference is the base rate, else the hit rate; BSS is 1 - Brier / reference', () => {
  const { calls, problems } = fold([call('a', 80, { base_rate: 0.5 }), call('b', 30, { base_rate: 0.5 }), call('c', 60), call('d', 90), res('a', 1), res('b', 0), res('c', 0), res('d', 1)]);
  assert.deepEqual(problems, []);
  const s = score(calls);
  // (0.2² + 0.3² + 0.6² + 0.1²) / 4 = (0.04 + 0.09 + 0.36 + 0.01) / 4 = 0.125
  assert.equal(s.brier, 0.125);
  // Hit rate 2/4 = 0.5; every reference is 0.5, so each term is 0.25.
  assert.equal(s.hitRate, 0.5);
  assert.equal(s.reference, 0.25);
  assert.equal(s.bss, 0.5);
  assert.deepEqual(s.referenceFrom, { baseRate: 2, hitRate: 2 });
  assert.deepEqual(s.buckets.map((b) => [b.range, b.n, b.hitRate]), [['30-39', 1, 0], ['60-69', 1, 0], ['80-89', 1, 1], ['90-100', 1, 1]]);
});

test('a base rate moves the reference: a 0.9 base rate on a call that missed makes the reference harder to beat', () => {
  const s = score(fold([call('a', 20, { base_rate: 0.9 }), res('a', 0)]).calls);
  assert.equal(s.brier, 0.04);
  assert.equal(s.reference, 0.81);
  assert.equal(s.bss, round(1 - 0.04 / 0.81));
});
const round = (x) => Math.round(x * 1e4) / 1e4;

test('no resolved call, or a reference of 0, gives no BSS rather than a made-up one; voids are left out', () => {
  assert.equal(score([]).bss, null);
  const all1 = score(fold([call('a', 70), res('a', 1)]).calls);
  assert.equal(all1.reference, 0, 'a hit rate of 1 on all calls is a perfect reference');
  assert.equal(all1.bss, null);
  const v = score(fold([call('a', 70), { op: 'void', id: 'a', at: '2026-03-02', reason: 'source never published', line: 2 }]).calls);
  assert.deepEqual([v.n, v.void], [0, 1]);
});

test('100% sits in the top bucket and 0% in the bottom', () => {
  const s = score(fold([call('a', 100), call('b', 0), res('a', 1), res('b', 0)]).calls);
  assert.deepEqual(s.buckets.map((b) => b.range), ['0-9', '90-100']);
  assert.equal(s.brier, 0);
});

test('the fold lists every bad line: partial result, no evidence, no kill, resolve before the call, double resolve, unknown id, order words', () => {
  const { problems } = fold([
    call('a', 70), { ...res('a', 0.5) },
    call('b', 70, { kill: [] }),
    call('c', 101),
    call('d', 50, { resolves_on: '2025-12-01' }),
    call('e', 50), { op: 'resolve', id: 'e', at: '2026-03-02', result: 1, evidence: '', line: 3 },
    call('f', 50), res('f', 1), res('f', 0),
    res('zzz', 1),
    call('g', 50, { claim: 'Buy ACME before earnings' }),
    call('h', 50, { event_on: '2026-01-01' }),
    call('a', 60),
    { op: 'edit', id: 'a', line: 9 },
  ]);
  const has = (re) => assert.ok(problems.some((p) => re.test(p)), `${re} in ${problems.join(' | ')}`);
  has(/result of a must be 1 or 0, never partial/);
  has(/call b: no kill criteria/);
  has(/call c: confidence must be a whole number 0-100/);
  has(/call d: resolves_on is before the call was written/);
  has(/resolve of e has no evidence/);
  has(/resolve of f, already resolved/);
  has(/resolve of zzz, which no earlier line writes/);
  has(/claim reads as an order \("Buy"\)/);
  has(/call h: event_on must be a date on or after/);
  has(/unknown op "edit"/);
  has(/id a is used twice; the first call stands/);
  assert.equal(fold([call('x', 60), res('x', 1), call('x', 60)]).calls[0].status, 'resolved', 'a resolved call never comes back open');
});

test('order words: buy, sell, trim, stop loss and Thai phrases count; a sell-off, a buyback and sell-side do not', () => {
  for (const t of ['buy ACME', 'Sell half', 'trim the position', 'we should sell ACME', 'ACME misses; then buy more', 'set a stop loss', 'ควรซื้อ ACME', 'ขายทำกำไร']) assert.ok(orderWords(t).length, t);
  for (const t of ['a sell-off after the print', 'ACME announces a buy back', 'sell-side consensus', 'revenue grows 10%', 'ACME will buy Foo Corp before June', 'insiders sell more than 1M shares by 2027-03-01', 'ACME will trim its workforce']) assert.deepEqual(orderWords(t), [], t);
});

test('due lists open calls whose date has come, oldest first; review prints them, the week, the score and a small-n note', () => {
  const { calls } = fold([call('a', 70, { resolves_on: '2026-03-03' }), call('b', 60, { resolves_on: '2026-02-20' }), call('c', 60, { resolves_on: '2026-04-01' }), call('d', 80), res('d', 1, '2026-02-28T09:00:00Z')]);
  assert.deepEqual(due(calls, '2026-03-03').map((c) => c.id), ['b', 'a']);
  const md = review(calls, '2026-03-03');
  assert.match(md, /^# Calls review 2026-03-03/);
  assert.match(md, /- b \(due 2026-02-20, 60%\)/);
  assert.match(md, /- d: result 1 at 80%/);
  assert.match(md, /Brier 0\.04/);
  assert.match(md, /Only 1 resolved: read this as a trend/);
});

function home() {
  const h = tempDir('onscope-invest-');
  const cfg = join(h, 'invest.json');
  writeFileSync(cfg, JSON.stringify({ vault: join(h, 'vault') }));
  return { h, file: join(h, 'vault', 'invest', 'calls.jsonl'), env: { HOME: h, INVEST_CONFIG: cfg, INVEST_TODAY: '2026-01-05' } };
}

test('the CLI writes a call to <vault>/invest/calls.jsonl, resolves it 1 or 0, refuses partial, and check passes', () => {
  const { file, env } = home();
  const add = run(CALLS, { env, args: ['add', '--claim', "ACME's Q1 revenue, as filed, grows more than 10% year on year", '--confidence', '65', '--resolves', '2026-05-01', '--event', '2026-04-20', '--kill', 'revenue growth below 5% in the filing', '--base-rate', '0.4', '--base-rate-source', 'mock event history, n=12, 2020-2025', '--ticker', 'ACME', '--json'] });
  assert.equal(add.code, 0, add.stderr);
  const c = JSON.parse(add.stdout);
  assert.equal(c.id, 'c-20260105-1');
  assert.equal(c.base_rate, 0.4);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8').trim()), c);

  const later = { ...env, INVEST_TODAY: '2026-05-02' };
  assert.match(run(CALLS, { env: later, args: ['due'] }).stdout, /c-20260105-1 due 2026-05-01/);
  const half = run(CALLS, { env: later, args: ['resolve', c.id, '--result', '0.5', '--evidence', 'mock filing'] });
  assert.equal(half.code, 1);
  assert.match(half.stderr, /must be 1 .* or 0 .*voided/);
  const ok = run(CALLS, { env: later, args: ['resolve', c.id, '--result', '1', '--evidence', 'mock 10-Q, 2026-04-21; it also says it will sell a unit'] });
  assert.equal(ok.code, 0, ok.stderr);
  assert.match(ok.stdout, /resolved 1 \(Brier 0\.1225\)/);
  assert.equal(run(CALLS, { env: later, args: ['resolve', c.id, '--result', '1', '--evidence', 'x'] }).code, 1, 'a resolved call stays resolved');

  const s = JSON.parse(run(CALLS, { env: later, args: ['score', '--json'] }).stdout);
  assert.deepEqual([s.n, s.brier, s.reference], [1, 0.1225, 0.36]);
  const chk = run(CALLS, { env: later, args: ['check'] });
  assert.equal(chk.code, 0, chk.stdout);
  assert.equal(JSON.parse(chk.stdout).failed, 0, 'quoted evidence that says "sell" is no order');
});

test('a call is stamped on the local day it was written, so check agrees with add in any time zone', () => {
  // At any moment UTC-10 or UTC+14 is on another date than UTC, so a UTC stamp would fail one of these.
  for (const TZ of ['Pacific/Honolulu', 'Pacific/Kiritimati']) {
    const { env } = home();
    delete env.INVEST_TODAY;
    const add = run(CALLS, { env: { ...env, TZ }, args: ['add', '--claim', 'ACME files its annual report', '--confidence', '90', '--resolves', new Date().toLocaleDateString('sv-SE', { timeZone: TZ }), '--kill', 'no filing by the date', '--json'] });
    assert.equal(add.code, 0, add.stderr);
    assert.match(JSON.parse(add.stdout).at, /[+-]\d\d:\d\d$/);
    const chk = run(CALLS, { env: { ...env, TZ }, args: ['check'] });
    assert.equal(chk.code, 0, `${TZ}: ${chk.stdout}`);
  }
});

test('the CLI refuses a call written after its date or event, one with no kill criteria, and an order', () => {
  const { env } = home();
  const base = ['add', '--claim', 'ACME closes above 100 on 2026-02-01', '--confidence', '55'];
  const cases = [
    [[...base, '--resolves', '2026-01-01', '--kill', 'x'], /has passed: a call is written before its outcome is known/],
    [[...base, '--resolves', '2026-02-01', '--event', '2026-01-02', '--kill', 'x'], /--event must be a date today or later/],
    [[...base, '--resolves', '2026-02-01'], /--kill is needed/],
    [['add', '--claim', 'Buy ACME under 90', '--confidence', '55', '--resolves', '2026-02-01', '--kill', 'x'], /reads as an order \("Buy"\)/],
    [['add', '--claim', 'ACME up', '--confidence', '55.5', '--resolves', '2026-02-01', '--kill', 'x'], /whole number 0-100/],
  ];
  for (const [args, re] of cases) {
    const r = run(CALLS, { env, args });
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.stderr, re);
  }
});

test('check: a broken line fails it with the line named; no config passes with a note; a config that cannot be read fails', () => {
  const { h, file, env } = home();
  mkdirSync(join(h, 'vault', 'invest'), { recursive: true });
  writeFileSync(file, `${JSON.stringify(call('c-1', 70))}\nnot json\n`);
  const bad = run(CALLS, { env, args: ['check'] });
  assert.equal(bad.code, 1);
  assert.match(JSON.parse(bad.stdout).problems.join('\n'), /line 2: not JSON/);

  const none = run(CALLS, { env: { HOME: h, INVEST_CONFIG: join(h, 'missing.json') }, args: ['check'] });
  assert.equal(none.code, 0, none.stderr);
  assert.match(JSON.parse(none.stdout).note, /no invest config/);
  writeFileSync(join(h, 'words-only.json'), JSON.stringify({ privateWords: ['examplebank'] }));
  const nowhere = run(CALLS, { env: { HOME: h, INVEST_CONFIG: join(h, 'words-only.json') }, args: ['check'] });
  assert.equal(nowhere.code, 0, 'a config with no calls file and no vault has no calls to fail');
  assert.match(JSON.parse(nowhere.stdout).note, /names no "calls" file/);

  writeFileSync(join(h, 'broken.json'), '{ not json');
  const broken = run(CALLS, { env: { HOME: h, INVEST_CONFIG: join(h, 'broken.json') }, args: ['check'] });
  assert.equal(broken.code, 1, 'a failed read is not "no calls"');
});

test('order words: "to" and a third-person subject are no instruction cue', () => {
  for (const t of ['The Fed will begin to trim its balance sheet by 2026-06-01', 'ACME agrees to sell its unit by 2026-09-30', 'Insiders continue to sell through Q2', 'ACME beats, then ACME will buy back shares']) assert.deepEqual(orderWords(t), [], t);
  for (const t of ['you sell ACME', 'I buy at 90', "let's trim"]) assert.ok(orderWords(t).length, t);
});

test('a call line with a problem is invalid: never scored or due, refused a resolve, and a valid void clears its problems', () => {
  const bad = [call('a', 250), call('b', 70, { kill: [] }), call('c', 60, { claim: 'Buy ACME' }), call('d', 60), call('d', 60, { line: 5 })];
  const before = fold(bad);
  assert.deepEqual(before.calls.map((c) => c.status), ['invalid', 'invalid', 'invalid', 'open']);
  assert.deepEqual(due(before.calls, '2026-12-31').map((c) => c.id), ['d'], 'an invalid call is never due');
  const scored = fold([...bad, res('a', 1), res('d', 1)]);
  assert.equal(score(scored.calls).n, 1, 'only the valid call is scored');
  assert.equal(score(scored.calls).brier, 0.16, 'confidence 250 never enters the Brier mean');
  assert.match(scored.problems.join('\n'), /resolve of a, whose call line has problems; void it instead/);

  const voids = ['a', 'b', 'c', 'd'].map((id, i) => ({ op: 'void', id, at: '2026-01-06T10:00:00Z', reason: 'mock: written wrong', line: 10 + i }));
  const after = fold([...bad, res('a', 1), ...voids]);
  assert.deepEqual(after.problems, [], 'a valid void after the call clears its problems, the duplicate id and a refused resolve too');
  assert.deepEqual(after.calls.map((c) => c.status), ['void', 'void', 'void', 'void']);
  assert.match(fold([call('e', 250), { op: 'void', id: 'e', at: '2026-01-06', reason: '', line: 2 }]).problems.join('\n'), /confidence must be/, 'a void with no reason clears nothing');
  assert.match(fold([call('f', 50), { op: 'void', id: 'f', at: '2026-01-06', reason: 'x', line: 2 }, call('f', 50, { line: 3 })]).problems.join('\n'), /id f is used twice/, 'a problem written after the void stays');
});

test('the CLI refuses to resolve an invalid call and voids it; check then passes', () => {
  const { h, file, env } = home();
  mkdirSync(join(h, 'vault', 'invest'), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ ...call('c-1', '70'), line: undefined })}\n`);
  const later = { ...env, INVEST_TODAY: '2026-03-02' };
  const r = run(CALLS, { env: later, args: ['resolve', 'c-1', '--result', '1', '--evidence', 'mock filing'] });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /cannot be scored; void it/);
  assert.equal(run(CALLS, { env: later, args: ['check'] }).code, 1);
  assert.equal(run(CALLS, { env: later, args: ['void', 'c-1', '--reason', 'mock: confidence written as text'] }).code, 0);
  const chk = run(CALLS, { env: later, args: ['check'] });
  assert.equal(chk.code, 0, chk.stdout);
});

test('a base rate is checked strictly: an empty or spaced value is refused, never stored as 0', () => {
  const { env } = home();
  const base = ['add', '--claim', 'ACME closes above 100 on 2026-02-01', '--confidence', '55', '--resolves', '2026-02-01', '--kill', 'x', '--base-rate-source', 'mock, n=10'];
  for (const v of ['', ' ', '1.5', '-0', '0x1', '1e-1']) {
    const r = run(CALLS, { env, args: [...base, `--base-rate=${v}`] });
    assert.equal(r.code, 1, JSON.stringify(v));
    assert.match(r.stderr, /--base-rate must be a number 0-1/);
  }
  for (const [v, n] of [['0', 0], ['.35', 0.35], ['1', 1], ['0.4', 0.4]]) {
    const r = run(CALLS, { env, args: [...base, '--base-rate', v, '--json'] });
    assert.equal(r.code, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).base_rate, n);
  }
});

test('a torn line is skipped with a warning, a new call starts its own line after it, and repair moves it to .bad', () => {
  const { h, file, env } = home();
  mkdirSync(join(h, 'vault', 'invest'), { recursive: true });
  const good = JSON.stringify({ ...call('c-1', 70), line: undefined });
  writeFileSync(file, `${good}\n{"op":"call","id":"c-2`);
  const list = run(CALLS, { env, args: ['list'] });
  assert.equal(list.code, 0, list.stderr);
  assert.match(list.stdout, /c-1 open/);
  assert.match(list.stderr, /skipped 1 line .*calls\.mjs repair/);
  const add = run(CALLS, { env, args: ['add', '--claim', 'ACME closes above 100 on 2026-02-01', '--confidence', '55', '--resolves', '2026-02-01', '--kill', 'x', '--json'] });
  assert.equal(add.code, 0, add.stderr);
  assert.equal(readFileSync(file, 'utf8').split('\n')[2], add.stdout.trim(), 'the new call is its own line, not glued to the torn one');
  const chk = run(CALLS, { env, args: ['check'] });
  assert.equal(chk.code, 1);
  assert.match(JSON.parse(chk.stdout).problems.join('\n'), /line 2: not JSON.*calls\.mjs repair/);
  const rep = run(CALLS, { env, args: ['repair'] });
  assert.equal(rep.code, 0, rep.stderr);
  assert.match(rep.stdout, /moved 1 line/);
  assert.equal(readFileSync(`${file}.bad`, 'utf8'), '{"op":"call","id":"c-2\n');
  assert.deepEqual(readFileSync(file, 'utf8').trim().split('\n'), [good, add.stdout.trim()]);
  assert.equal(run(CALLS, { env, args: ['check'] }).code, 0);
  assert.match(run(CALLS, { env, args: ['repair'] }).stdout, /nothing to repair/);
});

// #531: a git vault whose save command refuses any uncommitted edit, as a careful user's save script does.
function gitVault() {
  const h = tempDir('onscope-invest-git-');
  const vault = join(h, 'vault');
  mkdirSync(join(vault, 'invest'), { recursive: true });
  mkdirSync(join(h, 'tmp'));
  const genv = { HOME: h, TMPDIR: join(h, 'tmp'), GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'Mock', GIT_AUTHOR_EMAIL: 'mock@example.test', GIT_COMMITTER_NAME: 'Mock', GIT_COMMITTER_EMAIL: 'mock@example.test' };
  const git = (...a) => {
    const r = spawnSync('git', ['-C', vault, ...a], { env: { PATH: process.env.PATH, ...genv }, encoding: 'utf8' });
    assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  git('init', '-q');
  writeFileSync(join(vault, 'README.md'), 'mock vault\n');
  git('add', 'README.md');
  git('commit', '-qm', 'init');
  // <save> "<message>" <staging folder> <read-at commit>: refuses an uncommitted edit or a moved HEAD, else copies and commits.
  const save = join(h, 'save.sh');
  writeFileSync(save, [
    'set -e',
    `cd '${vault}'`,
    'if [ -n "$(git status --porcelain)" ]; then echo "save: refused, uncommitted edits in the vault" >&2; exit 1; fi',
    'if [ "$(git rev-parse HEAD)" != "$3" ]; then echo "save: refused, the vault moved since $3" >&2; exit 1; fi',
    'cp -R "$2"/. .',
    'git add -A',
    'git commit -qm "$1"',
    'echo "save: committed $(git rev-parse --short HEAD)"',
  ].join('\n'));
  const cfg = join(h, 'invest.json');
  writeFileSync(cfg, JSON.stringify({ vault, save: `sh ${save}` }));
  return { h, vault, git, save, file: join(vault, 'invest', 'calls.jsonl'), env: { ...genv, INVEST_CONFIG: cfg, INVEST_TODAY: '2026-01-05' } };
}
const ADD = ['add', '--claim', 'ACME closes above 100 on 2026-02-01', '--confidence', '55', '--resolves', '2026-02-01', '--kill', 'x'];

test('in a git vault with a save command, add, resolve and void commit the calls file through it, so a later save is not refused (#531)', () => {
  const { h, git, save, file, env } = gitVault();
  const add = run(CALLS, { env, args: [...ADD, '--json'] });
  assert.equal(add.code, 0, add.stderr);
  const id = JSON.parse(add.stdout).id;
  assert.equal(git('status', '--porcelain'), '', 'the calls file is committed, not left as an uncommitted edit');
  assert.match(git('log', '-1', '--format=%s'), /^invest: calls/);
  assert.equal(git('show', 'HEAD:invest/calls.jsonl'), add.stdout.trim());

  const later = { ...env, INVEST_TODAY: '2026-02-02' };
  const r = run(CALLS, { env: later, args: ['resolve', id, '--result', '1', '--evidence', 'mock close, 2026-02-01'] });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 2);
  const add2 = run(CALLS, { env: later, args: ['add', '--claim', 'ACME closes above 120 on 2026-03-01', '--confidence', '40', '--resolves', '2026-03-01', '--kill', 'x', '--json'] });
  assert.equal(add2.code, 0, add2.stderr);
  const v = run(CALLS, { env: later, args: ['void', JSON.parse(add2.stdout).id, '--reason', 'mock: source never published'] });
  assert.equal(v.code, 0, v.stderr);
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(git('rev-list', '--count', 'HEAD'), '5', 'one commit per write');

  // The skill's next note save goes through, which #531 saw refused.
  const stage = join(h, 'stage');
  mkdirSync(join(stage, 'invest', 'analysis'), { recursive: true });
  writeFileSync(join(stage, 'invest', 'analysis', '2026-02-02-acme.md'), 'mock note\n');
  const note = spawnSync('sh', [save, 'invest: acme', stage, git('rev-parse', 'HEAD')], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' });
  assert.equal(note.status, 0, note.stderr);
  assert.equal(run(CALLS, { env: later, args: ['check'] }).code, 0);
});

test('a refused save writes nothing: the call is not in the vault, the error names the save, and the user edit stays as it was', () => {
  const { h, vault, git, file, env } = gitVault();
  writeFileSync(join(vault, 'README.md'), 'the user is editing this\n');
  const add = run(CALLS, { env, args: ADD });
  assert.equal(add.code, 1);
  assert.match(add.stderr, /save.*refused, uncommitted edits/s);
  assert.equal(existsSync(file), false, 'nothing is written past the save');
  assert.equal(readFileSync(join(vault, 'README.md'), 'utf8'), 'the user is editing this\n');
  assert.equal(git('rev-list', '--count', 'HEAD'), '1');
  assert.deepEqual(readdirSync(join(h, 'tmp')), [], 'the staging folder is removed after a refused save too');
  assert.doesNotMatch(add.stderr, /commit it once/, 'the README edit is the user\'s, not the calls file');
});

test('a calls file left uncommitted by an older calls.mjs: the refusal says to commit it once, and after that the save goes through', () => {
  const { git, file, env } = gitVault();
  writeFileSync(file, `${JSON.stringify({ ...call('c-1', 70), line: undefined })}\n`);
  const add = run(CALLS, { env, args: ADD });
  assert.equal(add.code, 1);
  assert.match(add.stderr, /invest\/calls\.jsonl has uncommitted changes .*commit it once/);
  assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 1, 'nothing appended');
  git('add', 'invest/calls.jsonl');
  git('commit', '-qm', 'calls');
  const again = run(CALLS, { env, args: ADD });
  assert.equal(again.code, 0, again.stderr);
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(git('show', 'HEAD:invest/calls.jsonl').split('\n').length, 2);
});

test('--file, a calls file outside the vault, or no save command writes the file directly, as before', () => {
  const { h, git, file, env } = gitVault();
  const out = join(h, 'elsewhere.jsonl');
  assert.equal(run(CALLS, { env, args: [...ADD, '--file', out] }).code, 0);
  assert.equal(readFileSync(out, 'utf8').trim().split('\n').length, 1);
  writeFileSync(env.INVEST_CONFIG, JSON.stringify({ vault: join(h, 'vault'), calls: out, save: 'sh /nonexistent/save.sh' }));
  assert.equal(run(CALLS, { env, args: ADD }).code, 0, 'a calls file outside the vault never runs the save');
  assert.equal(readFileSync(out, 'utf8').trim().split('\n').length, 2);
  writeFileSync(env.INVEST_CONFIG, JSON.stringify({ vault: join(h, 'vault') }));
  assert.equal(run(CALLS, { env, args: ADD }).code, 0);
  assert.ok(existsSync(file));
  assert.equal(git('rev-list', '--count', 'HEAD'), '1', 'no save command: nothing is committed');
});

test('--file into the vault, or a vault that is no git repo, writes in place even with a save command set', () => {
  const { h, git, save, file, env } = gitVault();
  assert.equal(run(CALLS, { env, args: [...ADD, '--file', file] }).code, 0, 'an explicit --file is the user\'s own path');
  assert.match(git('status', '--porcelain'), /\?\? invest\//);
  assert.equal(git('rev-list', '--count', 'HEAD'), '1');

  const plain = join(h, 'plain-vault');
  mkdirSync(plain);
  writeFileSync(env.INVEST_CONFIG, JSON.stringify({ vault: plain, save: `sh ${save}` }));
  const r = run(CALLS, { env: { ...env, LANG: 'de_DE.UTF-8', LC_ALL: 'de_DE.UTF-8' }, args: ADD });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(readFileSync(join(plain, 'invest', 'calls.jsonl'), 'utf8').trim().split('\n').length, 1);
});

test('a calls path through a symlink to the vault still goes through the save', () => {
  const { h, vault, git, save, env } = gitVault();
  symlinkSync(vault, join(h, 'link'));
  writeFileSync(env.INVEST_CONFIG, JSON.stringify({ vault, calls: join(h, 'link', 'invest', 'calls.jsonl'), save: `sh ${save}` }));
  const add = run(CALLS, { env, args: ADD });
  assert.equal(add.code, 0, add.stderr);
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(git('rev-list', '--count', 'HEAD'), '2');
});

test('repair in a git vault with a save command commits both files in one save', () => {
  const { git, file, env } = gitVault();
  const good = JSON.stringify({ ...call('c-1', 70), line: undefined });
  writeFileSync(file, `${good}\n{"op":"call","id":"c-2\n`);
  git('add', 'invest/calls.jsonl');
  git('commit', '-qm', 'calls with a torn line');
  const rep = run(CALLS, { env, args: ['repair'] });
  assert.equal(rep.code, 0, rep.stderr);
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(git('show', 'HEAD:invest/calls.jsonl'), good);
  assert.equal(git('show', 'HEAD:invest/calls.jsonl.bad'), '{"op":"call","id":"c-2');
  assert.equal(git('log', '-1', '--format=%s'), 'invest: calls repair');
  assert.equal(run(CALLS, { env, args: ['check'] }).code, 0);
});

// A save script of the test's own, called as the real one is.
const saveWith = (h, name, lines) => {
  const p = join(h, name);
  writeFileSync(p, lines.join('\n'));
  return `sh ${p}`;
};

test('a save that exits 0 without writing the calls file is a failed write, never a success', () => {
  const { h, vault, file, env } = gitVault();
  writeFileSync(env.INVEST_CONFIG, JSON.stringify({ vault, save: saveWith(h, 'noop.sh', ['exit 0']) }));
  const add = run(CALLS, { env, args: ADD });
  assert.equal(add.code, 1, 'the call was never saved');
  assert.match(add.stderr, /exited 0 but invest\/calls\.jsonl in the vault does not hold the new text/);
  assert.equal(existsSync(file), false);
});

test('a save that changes the file to other text and then fails says the vault changed, not that nothing was written', () => {
  const { h, vault, env } = gitVault();
  writeFileSync(env.INVEST_CONFIG, JSON.stringify({ vault, save: saveWith(h, 'half.sh', [`cd '${vault}'`, 'echo "half a line" > invest/calls.jsonl', 'echo "save: commit failed" >&2', 'exit 1']) }));
  const add = run(CALLS, { env, args: ADD });
  assert.equal(add.code, 1);
  assert.match(add.stderr, /save: commit failed/);
  assert.match(add.stderr, /failed \(exit 1\) after it changed invest\/calls\.jsonl in the vault/);
  assert.doesNotMatch(add.stderr, /nothing was written/);
});

test('a vault repo with no commit yet goes through the save with an empty read-at commit', () => {
  const { h, env } = gitVault();
  const fresh = join(h, 'fresh');
  mkdirSync(fresh);
  const gitIn = (...a) => spawnSync('git', ['-C', fresh, ...a], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' });
  assert.equal(gitIn('init', '-q').status, 0);
  const save = saveWith(h, 'first.sh', ['set -e', `cd '${fresh}'`, '[ -z "$3" ] || { echo "save: expected no read-at, got $3" >&2; exit 1; }', 'cp -R "$2"/. .', 'git add -A', 'git commit -qm "$1"']);
  writeFileSync(env.INVEST_CONFIG, JSON.stringify({ vault: fresh, save }));
  const add = run(CALLS, { env, args: ADD });
  assert.equal(add.code, 0, add.stderr);
  assert.equal(gitIn('rev-list', '--count', 'HEAD').stdout.trim(), '1');
  assert.equal(gitIn('status', '--porcelain').stdout, '');
});

test('no git on the PATH writes in place; a GIT_DIR from outside does not move the save to another repo', () => {
  const { git, file, env } = gitVault();
  const add = run(CALLS, { env: { ...env, PATH: '/nonexistent-bin' }, args: ADD });
  assert.equal(add.code, 0, add.stderr);
  assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 1);
  git('add', 'invest/calls.jsonl');
  git('commit', '-qm', 'calls');
  const again = run(CALLS, { env: { ...env, GIT_DIR: '/nonexistent/repo/.git', GIT_WORK_TREE: '/nonexistent' }, args: ADD });
  assert.equal(again.code, 0, again.stderr);
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(git('rev-list', '--count', 'HEAD'), '3');
});

test('repair through the save keeps the lines already in .bad and adds the new ones after them', () => {
  const { git, file, env } = gitVault();
  const good = JSON.stringify({ ...call('c-1', 70), line: undefined });
  writeFileSync(file, `${good}\n{"op":"call","id":"c-3\n`);
  writeFileSync(`${file}.bad`, '{"op":"call","id":"c-old\n');
  git('add', 'invest');
  git('commit', '-qm', 'calls with a torn line and an old .bad');
  const rep = run(CALLS, { env, args: ['repair'] });
  assert.equal(rep.code, 0, rep.stderr);
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(git('show', 'HEAD:invest/calls.jsonl.bad'), '{"op":"call","id":"c-old\n{"op":"call","id":"c-3');
  assert.equal(git('show', 'HEAD:invest/calls.jsonl'), good);
});

test('after a torn last line, a call added through the save starts its own line', () => {
  const { git, file, env } = gitVault();
  const good = JSON.stringify({ ...call('c-1', 70), line: undefined });
  writeFileSync(file, `${good}\n{"op":"call","id":"c-2`);
  git('add', 'invest/calls.jsonl');
  git('commit', '-qm', 'calls with a torn last line');
  const add = run(CALLS, { env, args: [...ADD, '--json'] });
  assert.equal(add.code, 0, add.stderr);
  assert.deepEqual(git('show', 'HEAD:invest/calls.jsonl').split('\n'), [good, '{"op":"call","id":"c-2', add.stdout.trim()]);
});

test('a save that hangs is stopped after INVEST_SAVE_TIMEOUT seconds, and the error says it may still be running, never that nothing was written', () => {
  const { h, vault, env } = gitVault();
  // The stub writes its pid, then sleeps past the timeout: with exec, the signal reaches it, not only sh.
  const pidFile = join(h, 'save.pid');
  writeFileSync(env.INVEST_CONFIG, JSON.stringify({ vault, save: saveWith(h, 'hang.sh', [`echo $$ > '${pidFile}'`, 'exec sleep 30']) }));
  const t0 = Date.now();
  const add = run(CALLS, { env: { ...env, INVEST_SAVE_TIMEOUT: '1' }, args: ADD });
  assert.ok(Date.now() - t0 < 15000, 'the timeout stopped the save');
  assert.equal(add.code, 1);
  assert.match(add.stderr, /stopped after 1 s and may still be running.*check the vault \(git status, git log\)/);
  assert.doesNotMatch(add.stderr, /nothing was written/);
  const pid = Number(readFileSync(pidFile, 'utf8'));
  assert.throws(() => process.kill(pid, 0), /ESRCH/, 'the save script itself got the signal');
});

test('a save that commits and then exits non-zero (such as 3 for "not pushed") says the file was written, not that it may be uncommitted', () => {
  const { h, vault, git, env } = gitVault();
  writeFileSync(env.INVEST_CONFIG, JSON.stringify({ vault, save: saveWith(h, 'nopush.sh', [`cd '${vault}'`, 'cp -R "$2"/. .', 'git add -A', 'git commit -qm "$1"', 'echo "save: committed, push failed" >&2', 'exit 3']) }));
  const add = run(CALLS, { env, args: ADD });
  assert.equal(add.code, 1);
  assert.match(add.stderr, /save: committed, push failed/);
  assert.match(add.stderr, /invest\/calls\.jsonl in the vault holds the new text, but the save command reported exit 3/);
  assert.doesNotMatch(add.stderr, /may now be uncommitted|nothing was written/);
  assert.equal(git('status', '--porcelain'), '');
});

test('vaultRelative: the vault itself is "", a path inside is its vault path, a sibling with the same prefix is outside', () => {
  const h = tempDir('onscope-invest-rel-');
  const vault = join(h, 'vault');
  mkdirSync(vault);
  assert.equal(vaultRelative(vault, vault), '');
  assert.equal(vaultRelative(`${vault}/`, vault), '');
  assert.equal(vaultRelative(join(vault, 'invest', 'calls.jsonl'), vault), join('invest', 'calls.jsonl'));
  assert.equal(vaultRelative(join(h, 'vault2', 'x'), vault), null);
});

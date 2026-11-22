// invest's calls: the scoring math (Brier, the reference, BSS, calibration), the fold's problem list, and the CLI on a
// mock calls file in a throwaway home. Mockup data only.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { run, tempDir } from '../helpers.mjs';
import { due, fold, orderWords, review, score } from '../../plugins/invest/scripts/calls.mjs';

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

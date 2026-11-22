// invest's outcome: the portfolio's money-weighted return against buy-and-hold with the same cash, from a mock ledger.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run, tempDir } from '../helpers.mjs';
import { outcome, parseLedger, xirr } from '../../plugins/invest/scripts/outcome.mjs';

const OUTCOME = 'plugins/invest/scripts/outcome.mjs';
const near = (a, b, eps = 1e-4) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

test('xirr: 1000 in, 1100 out a year later is 10%; a loss is negative', () => {
  near(xirr([{ date: '2025-01-01', cf: -1000 }, { date: '2026-01-01', cf: 1100 }]), 1.1 ** (365.25 / 365) - 1, 1e-3);
  near(xirr([{ date: '2025-01-01', cf: -1000 }, { date: '2026-01-01', cf: 900 }]), 0.9 ** (365.25 / 365) - 1, 1e-3);
  assert.equal(xirr([{ date: '2025-01-01', cf: 1000 }, { date: '2026-01-01', cf: 1000 }]), null, 'no rate solves all-positive flows');
  assert.equal(xirr([{ date: '2025-01-01', cf: -1000 }, { date: '2025-06-01', cf: -500 }, { date: '2026-01-01', cf: 0 }]), -1, 'a total loss is -100%, not n/a');
});

test('the benchmark buys units with each flow at its price times FX, and the gap is portfolio minus benchmark', () => {
  // Base currency per benchmark unit of currency: 35 then 34. Two deposits, one value row.
  const rows = parseLedger([
    'date,kind,amount,bench_price,fx,note',
    '# mock ledger',
    '2025-01-02,flow,35000,100,35,first deposit',
    '2025-07-01,flow,17000,125,34,second',
    '2026-01-05,value,60000,130,34,after fees and tax owed',
  ].join('\n'));
  const r = outcome(rows);
  // Units: 35000/(100*35) = 10, 17000/(125*34) = 4; end 14 * 130 * 34 = 61880.
  assert.equal(r.benchmarkValue, 61880);
  assert.equal(r.portfolioValue, 60000);
  assert.equal(r.gap, -1880);
  assert.equal(r.netIn, 52000);
  assert.ok(r.portfolioAnnual < r.benchmarkAnnual);
  near(r.annualGap, r.portfolioAnnual - r.benchmarkAnnual);
  assert.match(r.note, /a few years are still mostly noise/);
});

test('a withdrawal sells benchmark units; --at reads an earlier value row; a short span is called noise', () => {
  const rows = parseLedger([
    'date,kind,amount,bench_price,fx',
    '2025-01-02,flow,1000,100,1',
    '2025-03-01,value,1050,104,1',
    '2025-06-01,flow,-500,110,1',
    '2025-12-31,value,700,120,1',
  ].join('\n'));
  assert.equal(outcome(rows).benchmarkValue, round2((10 - 500 / 110) * 120));
  const early = outcome(rows, '2025-03-01');
  assert.equal(early.benchmarkValue, 1040);
  assert.equal(early.flows, 1);
  assert.match(early.note, /under a year/);
});
const round2 = (x) => Math.round(x * 100) / 100;

test('two value rows on one day: the one written last is the end value', () => {
  const rows = parseLedger('date,kind,amount,bench_price,fx\n2025-01-02,flow,1000,100,1\n2026-01-02,value,900,110,1\n2026-01-02,value,1200,110,1\n');
  assert.equal(outcome(rows).portfolioValue, 1200);
  assert.equal(outcome(parseLedger('date,kind,amount,bench_price,fx\n2025-01-02,flow,1000,100,1\n2026-01-02,value,1200,110,1\n2026-01-02,value,900,110,1\n')).portfolioValue, 900);
});

test('the ledger parser names every bad line and a missing column', () => {
  assert.throws(() => parseLedger('date,kind,amount,fx\n2025-01-01,flow,1,1'), /no bench_price column/);
  assert.throws(() => parseLedger('date,kind,amount,bench_price,fx\n2025-02-30,flow,1,1,1'), /line 2: date must be YYYY-MM-DD/, 'a day that does not exist');
  assert.throws(() => parseLedger('date,kind,amount,bench_price,fx\n2025-13-40,deposit,x,0,1\n2025-01-01,value,-5,1,1'), (e) => /line 2: date must be YYYY-MM-DD; kind must be flow or value; amount must be a number; bench_price must be a number above 0/.test(e.message) && /line 3: a value cannot be below 0/.test(e.message));
});

test('the CLI reads the ledger from the config, refuses one inside the vault, and imports nothing that can send', () => {
  const h = tempDir('onscope-invest-');
  const vault = join(h, 'vault');
  mkdirSync(vault);
  const ledger = join(h, 'ledger.csv');
  const csv = 'date,kind,amount,bench_price,fx\n2025-01-02,flow,1000,100,1\n2026-01-02,value,1200,110,1\n';
  writeFileSync(ledger, csv);
  const cfg = join(h, 'invest.json');
  writeFileSync(cfg, JSON.stringify({ vault, ledger }));
  const ok = run(OUTCOME, { env: { HOME: h, INVEST_CONFIG: cfg }, args: ['--json'] });
  assert.equal(ok.code, 0, ok.stderr);
  assert.deepEqual([JSON.parse(ok.stdout).portfolioValue, JSON.parse(ok.stdout).benchmarkValue], [1200, 1100]);

  writeFileSync(join(vault, 'ledger.csv'), csv);
  writeFileSync(cfg, JSON.stringify({ vault, ledger: join(vault, 'ledger.csv') }));
  const inside = run(OUTCOME, { env: { HOME: h, INVEST_CONFIG: cfg } });
  assert.equal(inside.code, 1);
  assert.match(inside.stderr, /inside the vault/);
  writeFileSync(cfg, '{ broken');
  const broken = run(OUTCOME, { env: { HOME: h, INVEST_CONFIG: cfg }, args: ['--ledger', join(vault, 'ledger.csv')] });
  assert.equal(broken.code, 1, 'a config that cannot be read never skips the vault check');
  assert.match(broken.stderr, /is not valid/);
  assert.equal(run(OUTCOME, { env: { HOME: h, INVEST_CONFIG: join(h, 'none.json') }, args: ['--ledger', ledger, '--at', '2025-13-40'] }).code, 1);

  // A relative ledger is read from the config's folder, wherever the script runs.
  writeFileSync(cfg, JSON.stringify({ ledger: 'ledger.csv' }));
  assert.equal(run(OUTCOME, { env: { HOME: h, INVEST_CONFIG: cfg }, cwd: tempDir('onscope-invest-cwd-') }).code, 0, 'relative to the config');
  // On a folder system that ignores case (macOS by default), a vault named in another case is still the vault.
  if (existsSync(join(h, 'VAULT'))) {
    writeFileSync(cfg, JSON.stringify({ vault: join(h, 'VAULT'), ledger: join(vault, 'ledger.csv') }));
    assert.match(run(OUTCOME, { env: { HOME: h, INVEST_CONFIG: cfg } }).stderr, /inside the vault/);
  }

  for (const f of ['scripts/outcome.mjs', 'scripts/lib/config.mjs']) {
    const src = readFileSync(join(ROOT, 'plugins', 'invest', f), 'utf8');
    const imports = [...src.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    for (const i of imports) assert.ok(['node:fs', 'node:os', 'node:path', 'node:util', 'node:url', './lib/config.mjs'].includes(i), `${f} imports ${i}`);
    assert.doesNotMatch(src, /fetch\(|child_process|node:http|node:net/, f);
  }
});

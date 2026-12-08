// product's pm.mjs economics: a strategy's options (references/strategy.md) get their numbers computed in code, with
// the guesses listed and the weak unit economics flagged, and bad input refused with a reason.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { economics, optionEconomics } from '../../plugins/product/scripts/lib/economics.mjs';
import { ROOT, run, tempDir } from '../helpers.mjs';

const src = (value, source = 'interviews 2026-11') => ({ value, source });
const PRO = {
  name: 'Pro subscription',
  users: 'retail traders',
  price: src(300, 'assumption: ask 10 traders what they pay today'),
  customers: src(100),
  grossMargin: src(0.8),
  churn: src(0.05),
  cac: src(1200, 'assumption: one paid post per 20 sign-ups'),
  fixedCosts: src(12000),
  reachable: src(10000),
  conversion: src(0.02),
};

test('economics: revenue, LTV, LTV:CAC, payback, break-even and profit are computed from the inputs', () => {
  const o = optionEconomics(PRO);
  assert.deepEqual(o.problems, []);
  // contribution 300 × 0.8 = 240; LTV 240 / 0.05 = 4800; 4800 / 1200 = 4; payback 1200 / 240 = 5; break-even 12000 / 240 = 50.
  assert.deepEqual(o.numbers, { revenuePerMonth: 30000, contributionPerCustomer: 240, ltv: 4800, ltvToCac: 4, paybackMonths: 5, breakEvenCustomers: 50, profitPerMonth: 12000, customersFromMarket: 200 });
  assert.deepEqual(o.flags, []);
  assert.deepEqual(o.assumptions, ['price', 'cac'], 'the inputs whose source is an assumption are listed back');
});

test('economics: weak unit economics and a customer count the market cannot give are flagged', () => {
  const o = optionEconomics({ ...PRO, cac: src(5000), customers: src(300), conversion: src(0.01) });
  // LTV 4800 / 5000 = 0.96; payback 5000 / 240 ≈ 20.8 months; reachable 10000 × 0.01 = 100 < 300.
  assert.equal(o.numbers.ltvToCac, 0.96);
  assert.equal(o.numbers.paybackMonths, 20.83);
  assert.ok(o.flags.some((f) => /under 3×/.test(f)), o.flags.join('\n'));
  assert.ok(o.flags.some((f) => /over 12/.test(f)), o.flags.join('\n'));
  assert.ok(o.flags.some((f) => /more than the 100 the reachable market gives/.test(f)), o.flags.join('\n'));
  const small = optionEconomics({ ...PRO, customers: src(20) });
  assert.ok(small.flags.some((f) => /under the 50 needed to break even/.test(f)), small.flags.join('\n'));
  assert.equal(small.numbers.profitPerMonth, 20 * 240 - 12000);
});

test('economics: counts are taken from the rounded product, flags compare what is printed, and an overflow is a problem', () => {
  // 2900 / (100 × 0.29) and 100 × 0.29 are 99.99999999999999 and 28.999999999999996 in floating point.
  const thin = optionEconomics({ name: 'Thin', price: src(100), grossMargin: src(0.29), fixedCosts: src(2900), customers: src(100), reachable: src(100), conversion: src(0.29) });
  assert.equal(thin.numbers.breakEvenCustomers, 100);
  assert.equal(thin.numbers.customersFromMarket, 29);
  assert.ok(!thin.flags.some((f) => /break even/.test(f)), thin.flags.join('\n'));
  // LTV 4800 / 1601 = 2.998…, printed 3: on the bar, so no "3× CAC, under 3×".
  const edge = optionEconomics({ ...PRO, cac: src(1601) });
  assert.equal(edge.numbers.ltvToCac, 3);
  assert.ok(!edge.flags.some((f) => /under 3×/.test(f)), edge.flags.join('\n'));
  const huge = optionEconomics({ ...PRO, price: src(1e308), customers: src(10) });
  assert.ok(huge.problems.some((p) => /revenuePerMonth is too large/.test(p)), huge.problems.join('\n'));
});

test('economics: each flag sits exactly at its bar: on it is no flag, a step past it is', () => {
  const flags = (o) => optionEconomics({ ...PRO, ...o }).flags.join('\n');
  // contribution 240, LTV 4800.
  assert.match(flags({ cac: src(1920) }), /LTV is 2\.5× CAC, under 3×/);
  assert.doesNotMatch(flags({ cac: src(1600) }), /under 3×/, 'exactly 3× is on the bar');
  assert.doesNotMatch(flags({ cac: src(2880) }), /over 12/, 'payback exactly 12 months is on the bar');
  assert.match(flags({ cac: src(2883) }), /CAC takes 12\.01 months to earn back, over 12/);
  // break-even 50; the market gives 10000 × 0.02 = 200.
  assert.match(flags({ customers: src(49) }), /49 customers is under the 50 needed to break even/);
  assert.doesNotMatch(flags({ customers: src(50) }), /break even/);
  assert.doesNotMatch(flags({ customers: src(200) }), /reachable market/);
  assert.match(flags({ customers: src(201) }), /201 customers is more than the 200 the reachable market gives/);
});

test('economics: an option with only some inputs (own use) computes what it can and leaves the rest null', () => {
  const o = optionEconomics({ name: 'Own use', model: 'none', fixedCosts: src(500) });
  assert.deepEqual(o.problems, []);
  assert.equal(o.numbers.revenuePerMonth, null);
  assert.equal(o.numbers.breakEvenCustomers, null);
  const noChurn = optionEconomics({ ...PRO, churn: src(0) });
  assert.equal(noChurn.numbers.ltv, null, 'churn 0 gives no finite LTV');
  assert.deepEqual(noChurn.problems, [], 'churn 0 is no bad input, only a flag');
  assert.ok(noChurn.flags.some((f) => /churn 0/.test(f)));
  const free = optionEconomics({ ...PRO, grossMargin: src(0) });
  assert.ok(free.flags.some((f) => /contributes 0/.test(f)), free.flags.join('\n'));
  assert.deepEqual(optionEconomics({ ...PRO, cac: src(1, 'Assumptions: two posts') }).assumptions, ['price', 'cac']);
});

test('economics: a number without a source, a rate written as a percent, an unknown input and a duplicate name are refused', () => {
  const r = economics({
    options: [
      { ...PRO, price: 300 },
      { ...PRO, name: 'Data licence', churn: src(5), cost: src(1), toString: src(1) },
      { ...PRO, name: 'Data licence', cac: { value: 100, source: ' ' } },
    ],
  });
  assert.equal(r.ok, false);
  const all = r.problems.join('\n');
  assert.match(all, /Pro subscription\.price: write it as \{ "value"/);
  assert.match(all, /Data licence\.churn: 5 is outside 0…1 \(a rate is a fraction/);
  assert.match(all, /unknown input "cost"/);
  assert.match(all, /unknown input "toString"/, 'an inherited name is no known input');
  assert.match(all, /Data licence\.cac: no source/);
  assert.match(all, /two options are named "Data licence"/);
  assert.equal(economics({ options: [{ ...PRO, price: src(Number.NaN) }] }).ok, false);
  assert.equal(economics([]).ok, false);
});

test('economics: fewer than 2 or more than 4 options is noted, not refused', () => {
  assert.deepEqual(economics({ options: [PRO] }).notes, ['1 option(s): a strategy compares 2 to 4']);
  assert.deepEqual(economics({ options: [PRO, { ...PRO, name: 'B2B' }] }).notes, []);
  const none = economics({ options: [] });
  assert.equal(none.ok, false, 'an empty strategy is no clean one');
  assert.match(none.problems[0], /no options/);
  assert.deepEqual(economics({ options: [PRO, { name: 'Bare' }] }).notes, ['Bare: no number could be computed; give it at least its costs']);
  assert.deepEqual(economics({ options: [PRO, { name: 'Own use', model: 'none', fixedCosts: src(500) }] }).notes, ['Own use: only its costs were given: add price and customers to compare it']);
  const named = (n) => Array.from({ length: n }, (_, i) => ({ ...PRO, name: `O${i}` }));
  assert.deepEqual(economics({ options: named(4) }).notes, [], '4 options is in range');
  assert.deepEqual(economics({ options: named(5) }).notes, ['5 option(s): a strategy compares 2 to 4']);
});

test('pm.mjs economics <file>: prints the JSON and exits 0 on clean input, 1 on bad input or a missing file', () => {
  const dir = tempDir('onscope-product-econ-');
  writeFileSync(join(dir, 'good.json'), JSON.stringify({ currency: 'THB', options: [PRO, { name: 'Own use', model: 'none' }] }));
  writeFileSync(join(dir, 'bad.json'), '{ not json');
  const pm = (...args) => run('plugins/product/scripts/pm.mjs', { args, cwd: dir, env: { HOME: dir } });
  const good = pm('economics', 'good.json');
  assert.equal(good.code, 0, good.stderr);
  const out = JSON.parse(good.stdout);
  assert.equal(out.ok, true);
  assert.equal(out.currency, 'THB');
  assert.equal(out.options[0].numbers.ltv, 4800);
  const bad = pm('economics', 'bad.json');
  assert.equal(bad.code, 1);
  assert.match(JSON.parse(bad.stdout).problems[0], /bad\.json: /);
  const missing = pm('economics', 'missing.json');
  assert.equal(missing.code, 1);
  assert.match(JSON.parse(missing.stdout).problems[0], /not found/);
  assert.equal(pm('economics').code, 64, 'a missing file argument is a usage error');
});

test("strategy.md's example options file reads clean and every input it shows is one economics knows", () => {
  const ref = readFileSync(join(ROOT, 'plugins', 'product', 'skills', 'product', 'references', 'product', 'strategy.md'), 'utf8');
  const example = /```json\n([\s\S]*?)```/.exec(ref)?.[1];
  assert.ok(example, 'a json example in strategy.md');
  const r = economics(JSON.parse(example));
  assert.deepEqual(r.problems, []);
  assert.ok(r.options[0].numbers.ltv > 0);
  assert.deepEqual(r.options[0].assumptions, ['price', 'customers', 'churn', 'cac', 'conversion']);
});

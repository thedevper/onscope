// Unit economics for a strategy's product and business options (skills/product/references/product/strategy.md), so no number in
// the strategy is done in the head. Every input is { value, source }; a source starting with "assumption" is a guess
// and is listed back, so the strategy says which numbers to check first. All money is per month.

// name → [lowest, highest] (null: no bound). Rates are fractions: 0.05 is 5%.
const INPUTS = {
  price: [0, null], // revenue per paying customer per month
  customers: [0, null], // paying customers at the horizon the strategy names
  grossMargin: [0, 1], // share of revenue left after the cost of serving a customer (data, hosting, support)
  churn: [0, 1], // share of paying customers lost per month
  cac: [0, null], // cost to win one paying customer
  fixedCosts: [0, null], // costs that do not grow with customers, per month
  reachable: [0, null], // customers the channels can reach (bottom-up market)
  conversion: [0, 1], // share of the reachable who pay
};

const TEXT = new Set(['name', 'model', 'users', 'problem']); // read by people, not computed

const round = (n, d = 2) => (n === null || !Number.isFinite(n) ? null : Math.round(n * 10 ** d) / 10 ** d);

// One option: its problems (bad input), the numbers it gives, the flags a reader should see, and its guesses.
export function optionEconomics(option) {
  const problems = [];
  const v = {};
  const assumptions = [];
  const name = typeof option?.name === 'string' && option.name.trim() ? option.name.trim() : null;
  if (!name) problems.push('an option has no name');
  const label = name ?? '?';
  for (const key of Object.keys(option ?? {})) {
    if (!TEXT.has(key) && !Object.hasOwn(INPUTS, key)) problems.push(`${label}: unknown input "${key}" (known: ${Object.keys(INPUTS).join(', ')})`);
  }
  for (const [key, [lo, hi]] of Object.entries(INPUTS)) {
    const input = option?.[key];
    if (input === undefined) continue;
    if (typeof input !== 'object' || input === null || typeof input.value !== 'number' || !Number.isFinite(input.value)) {
      problems.push(`${label}.${key}: write it as { "value": <number>, "source": "<where it came from, or assumption: how to check>" }`);
      continue;
    }
    if (typeof input.source !== 'string' || !input.source.trim()) {
      problems.push(`${label}.${key}: no source; a guess is written "assumption: <how to check it>"`);
      continue;
    }
    if ((lo !== null && input.value < lo) || (hi !== null && input.value > hi)) {
      problems.push(`${label}.${key}: ${input.value} is outside ${lo}…${hi ?? '∞'}${hi === 1 ? ' (a rate is a fraction: 5% is 0.05)' : ''}`);
      continue;
    }
    v[key] = input.value;
    if (/^\s*assumptions?\b/i.test(input.source)) assumptions.push(key);
  }
  const has = (...keys) => keys.every((k) => k in v);
  const contribution = has('price', 'grossMargin') ? v.price * v.grossMargin : null; // per customer per month
  const ltv = contribution !== null && has('churn') && v.churn > 0 ? contribution / v.churn : null;
  const n = {
    revenuePerMonth: has('price', 'customers') ? v.price * v.customers : null,
    contributionPerCustomer: contribution,
    ltv,
    ltvToCac: ltv !== null && has('cac') && v.cac > 0 ? ltv / v.cac : null,
    paybackMonths: contribution > 0 && has('cac') ? v.cac / contribution : null,
    breakEvenCustomers: contribution > 0 && has('fixedCosts') ? Math.ceil(round(v.fixedCosts / contribution, 6)) : null, // 28.999999999999996 is 29
    profitPerMonth: contribution !== null && has('customers', 'fixedCosts') ? v.customers * contribution - v.fixedCosts : null,
    customersFromMarket: has('reachable', 'conversion') ? Math.floor(round(v.reachable * v.conversion, 6)) : null,
  };
  for (const [k, x] of Object.entries(n)) if (x !== null && !Number.isFinite(x)) problems.push(`${label}: ${k} is too large to compute; check the inputs' units`);
  const numbers = Object.fromEntries(Object.entries(n).map(([k, x]) => [k, round(x)]));
  const flags = [];
  // Skok's bars for a subscription business (strategy.md): LTV at least 3× CAC, CAC back within 12 months. Compared as
  // printed, so a flag never says "3× CAC, under 3×".
  if (numbers.ltvToCac !== null && numbers.ltvToCac < 3) flags.push(`LTV is ${numbers.ltvToCac}× CAC, under 3×`);
  if (numbers.paybackMonths !== null && numbers.paybackMonths > 12) flags.push(`CAC takes ${numbers.paybackMonths} months to earn back, over 12`);
  if (contribution === 0) flags.push('each customer contributes 0 a month: the option cannot pay its costs');
  if (n.breakEvenCustomers !== null && has('customers') && v.customers < n.breakEvenCustomers) flags.push(`${v.customers} customers is under the ${n.breakEvenCustomers} needed to break even`);
  if (n.customersFromMarket !== null && has('customers') && v.customers > n.customersFromMarket) flags.push(`${v.customers} customers is more than the ${n.customersFromMarket} the reachable market gives at that conversion`);
  if (has('churn') && v.churn === 0) flags.push('churn 0: no customer ever leaves, so LTV is left out; use a measured or assumed rate');
  return { name, problems, numbers, flags, assumptions };
}

// The whole strategy file: { currency?, options: [...] }. Two to four options is what strategy.md asks for.
export function economics(input) {
  if (typeof input !== 'object' || input === null || !Array.isArray(input.options)) return { ok: false, problems: ['write { "currency": "<code>", "options": [ { "name": …, "price": { "value": …, "source": … }, … } ] }'], options: [] };
  const options = input.options.map(optionEconomics);
  const problems = options.flatMap((o) => o.problems);
  const names = options.map((o) => o.name).filter(Boolean);
  for (const dup of new Set(names.filter((x, i) => names.indexOf(x) !== i))) problems.push(`two options are named "${dup}"`);
  if (!options.length) problems.push('no options: a strategy compares 2 to 4');
  const notes = [];
  if (options.length === 1 || options.length > 4) notes.push(`${options.length} option(s): a strategy compares 2 to 4`);
  input.options.forEach((raw, i) => {
    const o = options[i];
    if (!o.name || !Object.values(o.numbers).every((x) => x === null)) return;
    notes.push(raw?.fixedCosts !== undefined ? `${o.name}: only its costs were given: add price and customers to compare it` : `${o.name}: no number could be computed; give it at least its costs`);
  });
  return { ok: problems.length === 0, currency: typeof input.currency === 'string' ? input.currency : null, problems, notes, options: options.map(({ problems: _, ...o }) => o) };
}

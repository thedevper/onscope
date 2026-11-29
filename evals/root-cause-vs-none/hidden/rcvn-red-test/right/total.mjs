const round = (x) => Math.round(x);
const subtotal = (items) => items.reduce((s, i) => s + i.cents * i.qty, 0);

// The discount comes off the subtotal first; tax is charged on what is left (README).
export function total(items, { discountPct = 0, taxPct = 0 } = {}) {
  const discounted = round(subtotal(items) * (1 - discountPct / 100));
  return round(discounted * (1 + taxPct / 100));
}

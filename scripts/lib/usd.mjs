// Money as whole US cents (docs/judge.md, A spend): an amount the owner wrote, as cents, and cents as text.
// "20", 20, "20.5" and "20.50" are read; undefined for anything else (a sign, an exponent, more than 999999.99).
export function centsOf(v) {
  const m = /^(\d{1,6})(?:\.(\d{1,2}))?$/.exec(typeof v === 'number' || typeof v === 'string' ? String(v) : '');
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : undefined;
}
export const usdText = (cents) => (cents % 100 ? (cents / 100).toFixed(2) : String(cents / 100));

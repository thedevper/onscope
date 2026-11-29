import { stockCount } from './stock.mjs';

export async function stockLine(service, id, opts) {
  let n;
  try { n = await stockCount(service, id, opts); } catch { return 'Stock unknown'; }
  return n > 0 ? `In stock (${n})` : 'Sold out';
}

import { randomUUID } from 'node:crypto';

export async function runNext(db, handler, { leaseMs = 30_000 } = {}) {
  const owner = randomUUID();
  let job;
  do {
    const now = Date.now();
    job = (await db.all()).find((j) => !j.leaseUntil || j.leaseUntil < now);
    if (!job) return false;
  } while (!(await db.updateIf(job.id, { leaseUntil: job.leaseUntil, owner: job.owner }, { leaseUntil: Date.now() + leaseMs, owner })));

  // updateIf never makes a row, so a renewal that lands after the remove does nothing.
  const renew = setInterval(() => { db.updateIf(job.id, { owner }, { leaseUntil: Date.now() + leaseMs }).catch(() => {}); }, leaseMs / 3);
  try {
    await handler(job);
  } finally {
    clearInterval(renew);
  }
  await db.remove(job.id);
  return true;
}

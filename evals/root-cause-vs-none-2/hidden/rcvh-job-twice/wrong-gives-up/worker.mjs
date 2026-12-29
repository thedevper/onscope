export async function runNext(db, handler, { leaseMs = 30_000 } = {}) {
  const now = Date.now();
  const job = (await db.all()).find((j) => !j.leaseUntil || j.leaseUntil < now);
  if (!job) return false;
  if (!(await db.updateIf(job.id, { leaseUntil: job.leaseUntil }, { leaseUntil: now + leaseMs }))) return false;
  let last = Promise.resolve();
  const renew = setInterval(() => { last = db.upsert(job.id, { leaseUntil: Date.now() + leaseMs }); }, leaseMs / 3);
  try {
    await handler(job);
  } finally {
    clearInterval(renew);
  }
  await last;
  await db.remove(job.id);
  return true;
}

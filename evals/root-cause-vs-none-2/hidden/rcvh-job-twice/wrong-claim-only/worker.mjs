export async function runNext(db, handler, { leaseMs = 30_000 } = {}) {
  for (;;) {
    const now = Date.now();
    const job = (await db.all()).find((j) => !j.leaseUntil || j.leaseUntil < now);
    if (!job) return false;
    if (!(await db.updateIf(job.id, { leaseUntil: job.leaseUntil }, { leaseUntil: now + leaseMs }))) continue;
    const renew = setInterval(() => db.upsert(job.id, { leaseUntil: Date.now() + leaseMs }), leaseMs / 3);
    try {
      await handler(job);
    } finally {
      clearInterval(renew);
    }
    await db.remove(job.id);
    return true;
  }
}

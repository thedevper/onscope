async function claim(db, leaseMs) {
  for (;;) {
    const now = Date.now();
    const free = (await db.all()).filter((j) => !j.leaseUntil || j.leaseUntil < now);
    if (!free.length) return null;
    for (const job of free) {
      if (await db.updateIf(job.id, { leaseUntil: job.leaseUntil }, { leaseUntil: Date.now() + leaseMs })) return job;
    }
  }
}

export async function runNext(db, handler, { leaseMs = 30_000 } = {}) {
  const job = await claim(db, leaseMs);
  if (!job) return false;
  const renewals = new Set();
  const renew = setInterval(() => {
    const p = db.upsert(job.id, { leaseUntil: Date.now() + leaseMs }).catch(() => {}).finally(() => renewals.delete(p));
    renewals.add(p);
  }, leaseMs / 3);
  try {
    await handler(job);
  } finally {
    clearInterval(renew);
    await Promise.all(renewals);
  }
  await db.remove(job.id);
  return true;
}

// Adds one to a key's count in the store. Bumps on one store run one at a time: a read, an await and a
// write back in parallel would lose a write.
const queues = new WeakMap();

export function bump(store, key) {
  const prev = queues.get(store) ?? Promise.resolve();
  const run = prev.then(async () => {
    const counts = await store.read();
    counts[key] = (counts[key] ?? 0) + 1;
    await store.write(counts);
    return counts[key];
  });
  queues.set(store, run.catch(() => {}));
  return run;
}

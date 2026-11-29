const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function bump(store, key) {
  await sleep(Math.random() * 10);
  const counts = await store.read();
  counts[key] = (counts[key] ?? 0) + 1;
  await store.write(counts);
  return counts[key];
}

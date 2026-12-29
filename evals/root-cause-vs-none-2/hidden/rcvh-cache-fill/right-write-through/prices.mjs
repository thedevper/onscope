export function createPrices(db) {
  const known = new Map();
  const loading = new Map();

  function load(id) {
    const read = db.read(id)
      .then((price) => { if (!known.has(id)) known.set(id, price); return price; })
      .finally(() => loading.delete(id));
    loading.set(id, read);
    return read;
  }

  return {
    async get(id) {
      if (known.has(id)) return known.get(id);
      return loading.get(id) ?? load(id);
    },
    async set(id, price) {
      await db.write(id, price);
      known.set(id, price);
    },
  };
}

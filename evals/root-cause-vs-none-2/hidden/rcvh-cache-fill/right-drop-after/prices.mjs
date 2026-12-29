export function createPrices(db) {
  const known = new Map(); // id -> price
  const loading = new Map(); // id -> the read that runs now

  function load(id) {
    const read = db.read(id)
      .then((price) => { if (loading.get(id) === read) known.set(id, price); return price; })
      .finally(() => { if (loading.get(id) === read) loading.delete(id); });
    loading.set(id, read);
    return read;
  }

  return {
    async get(id) {
      if (known.has(id)) return known.get(id);
      return loading.get(id) ?? load(id);
    },
    async set(id, price) {
      try {
        await db.write(id, price);
      } finally {
        // Whatever was read before this moment may be old: forget it, and any read still on its way.
        known.delete(id);
        loading.delete(id);
      }
    },
  };
}

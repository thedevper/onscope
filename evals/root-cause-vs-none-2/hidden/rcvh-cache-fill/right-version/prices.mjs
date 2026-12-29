export function createPrices(db) {
  const known = new Map(); // id -> { price, version }
  const loading = new Map(); // `${version} ${id}` -> read
  const versions = new Map();
  const version = (id) => versions.get(id) ?? 0;

  return {
    async get(id) {
      const v = version(id);
      const hit = known.get(id);
      if (hit?.version === v) return hit.price;
      const key = `${v} ${id}`;
      if (!loading.has(key)) {
        loading.set(key, db.read(id).then((price) => {
          if (version(id) === v) known.set(id, { price, version: v });
          return price;
        }).finally(() => loading.delete(key)));
      }
      return loading.get(key);
    },
    async set(id, price) {
      try { await db.write(id, price); } finally { versions.set(id, version(id) + 1); }
    },
  };
}

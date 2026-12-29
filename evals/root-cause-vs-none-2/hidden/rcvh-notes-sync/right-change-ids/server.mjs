export function createServer() {
  const notes = new Map(); // id -> { id, text, rev } or { id, removed: true, rev }: a removal is kept, so that it is told
  const arrived = new Set(); // keys of the changes that came in
  let rev = 0;
  return {
    async push(changes) {
      for (const { key, ...change } of changes) {
        if (key !== undefined) { if (arrived.has(key)) continue; arrived.add(key); }
        notes.set(change.id, { ...change, rev: ++rev });
      }
    },
    async pull(since, pageSize) {
      const changed = [...notes.values()].filter((n) => n.rev > since).sort((x, y) => x.rev - y.rev);
      const page = changed.slice(0, pageSize);
      return { page, next: page.length ? page.at(-1).rev : since, more: changed.length > page.length };
    },
    async ids() { return [...notes.values()].filter((n) => !n.removed).map((n) => n.id); },
  };
}

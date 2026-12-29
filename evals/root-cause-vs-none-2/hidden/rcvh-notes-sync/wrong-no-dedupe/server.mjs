export function createServer() {
  const notes = new Map();
  let rev = 0;
  return {
    async push(changes) { for (const change of changes) notes.set(change.id, { ...change, rev: ++rev }); },
    async pull(since, pageSize) {
      const changed = [...notes.values()].filter((n) => n.rev > since).sort((x, y) => x.rev - y.rev);
      const page = changed.slice(0, pageSize);
      return { page, next: page.length ? page.at(-1).rev : since, more: changed.length > page.length };
    },
    async ids() { return [...notes.values()].filter((n) => !n.removed).map((n) => n.id); },
  };
}

export function createDevice(server, { pageSize = 50 } = {}) {
  const notes = new Map();
  const changed = new Set();
  let since = 0;
  return {
    notes: () => Object.fromEntries(notes),
    edit(id, text) { notes.set(id, text); changed.add(id); },
    remove(id) { notes.delete(id); changed.add(id); },
    async sync() {
      if (changed.size) {
        await server.push([...changed].map((id) => (notes.has(id) ? { id, text: notes.get(id) } : { id, removed: true })));
        changed.clear();
      }
      for (let more = true; more; ) {
        const answer = await server.pull(since, pageSize);
        for (const { id, text, removed } of answer.page) if (removed) notes.delete(id); else notes.set(id, text);
        since = answer.next;
        more = answer.more;
      }
    },
  };
}

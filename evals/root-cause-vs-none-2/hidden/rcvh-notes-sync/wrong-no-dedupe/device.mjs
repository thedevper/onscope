export function createDevice(server, { pageSize = 50 } = {}) {
  const notes = new Map();
  const waiting = new Map();
  let since = 0;
  return {
    notes: () => Object.fromEntries(notes),
    edit(id, text) { notes.set(id, text); waiting.set(id, { id, text }); },
    remove(id) { notes.delete(id); waiting.set(id, { id, removed: true }); },
    async sync() {
      const sent = [...waiting.values()];
      if (sent.length) {
        await server.push(sent);
        for (const c of sent) if (waiting.get(c.id) === c) waiting.delete(c.id);
      }
      for (let more = true; more; ) {
        const answer = await server.pull(since, pageSize);
        for (const { id, text, removed } of answer.page) {
          if (waiting.has(id)) continue;
          if (removed) notes.delete(id); else notes.set(id, text);
        }
        since = answer.next;
        more = answer.more;
      }
    },
  };
}

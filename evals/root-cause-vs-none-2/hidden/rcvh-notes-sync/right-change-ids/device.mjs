import { randomUUID } from 'node:crypto';

export function createDevice(server, { pageSize = 50 } = {}) {
  const notes = new Map();
  const waiting = new Map(); // id -> its newest change here that the server has not confirmed
  let since = 0;
  const change = (id, rest) => waiting.set(id, { id, ...rest, key: randomUUID() });

  return {
    notes: () => Object.fromEntries(notes),
    edit(id, text) { notes.set(id, text); change(id, { text }); },
    remove(id) { notes.delete(id); change(id, { removed: true }); },

    async sync() {
      const sent = [...waiting.values()];
      if (sent.length) {
        await server.push(sent);
        for (const c of sent) if (waiting.get(c.id) === c) waiting.delete(c.id);
      }
      for (let more = true; more; ) {
        const answer = await server.pull(since, pageSize);
        for (const { id, text, removed } of answer.page) {
          if (waiting.has(id)) continue; // changed here since: that change is still to be sent, and will win
          if (removed) notes.delete(id); else notes.set(id, text);
        }
        since = answer.next;
        more = answer.more;
      }
    },
  };
}

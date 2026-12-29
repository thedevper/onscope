let devices = 0;

export function createDevice(server, { pageSize = 50 } = {}) {
  const me = `${process.pid}-${++devices}-${Math.random()}`;
  const notes = new Map();
  let outbox = []; // changes in order, each with its number
  let count = 0;
  let since = 0;

  return {
    notes: () => Object.fromEntries(notes),
    edit(id, text) { notes.set(id, text); outbox.push({ n: ++count, id, text }); },
    remove(id) { notes.delete(id); outbox.push({ n: ++count, id, removed: true }); },

    async sync() {
      if (outbox.length) {
        const upTo = count;
        await server.push([...outbox], me);
        outbox = outbox.filter((c) => c.n > upTo);
      }
      for (let more = true; more; ) {
        const answer = await server.pull(since, pageSize);
        for (const { id, text, removed } of answer.page) {
          if (outbox.some((c) => c.id === id)) continue;
          if (removed) notes.delete(id); else notes.set(id, text);
        }
        since = answer.next;
        more = answer.more;
      }
    },
  };
}

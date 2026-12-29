// Keeps the log of changes itself; a note is whatever its last change says.
export function createServer() {
  const log = [];
  const last = new Map(); // device -> the number of its last change that came in
  return {
    async push(changes, device) {
      for (const c of changes) {
        if (device !== undefined && c.n <= (last.get(device) ?? 0)) continue;
        if (device !== undefined) last.set(device, c.n);
        log.push({ id: c.id, text: c.text, removed: c.removed });
      }
    },
    async pull(since, pageSize) {
      const page = log.slice(since, since + pageSize);
      return { page, next: since + page.length, more: since + page.length < log.length };
    },
    async ids() { const live = new Set(); for (const c of log) if (c.removed) live.delete(c.id); else live.add(c.id); return [...live]; },
  };
}

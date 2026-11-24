// orca-bridge panel (#617): the Orca plugin's worker. Orca forks it as a plain Node process with the user's own access
// (no sandbox); it reads onscope's files (read.mjs) and posts what the master pane shows to the open panel. It writes
// nothing: the panel only shows (owner, 2026-11-25), and every request is answered in the master pane.
import { clean, cut, dataDir, snapshot, subjectOf } from './read.mjs';

// The snapshot as the panel draws it: a request carries what its card shows, never its nonce or queue name.
export function view({ D = dataDir(), now = Date.now(), live } = {}) {
  const s = snapshot(D, live?.());
  if (!s.ok) return s;
  const requests = s.requests.map((r) =>
    r.error ? { error: r.error } : { worker: cut(clean(r.worker), 80), tool: cut(clean(r.tool), 80), ...subjectOf(r), cwd: cut(clean(r.cwd), 300), expiresMs: r.expiresMs, deferred: r.deferred, expired: r.expiresMs <= now },
  );
  return { ...s, requests };
}

// Orca's entry: the module's default export gets the worker API. activateWith takes view's options (the tests' data
// folder); Orca's call gives none.
export default function activate(orca) {
  activateWith(orca);
}

export function activateWith(orca, options) {
  orca.panels.handle('refresh', (_input, ctx) => {
    let state;
    try {
      state = view(options);
    } catch (e) {
      state = { ok: false, why: `อ่านข้อมูล onscope ไม่ได้: ${String(e?.message ?? e).slice(0, 200)}` };
    }
    orca.panels.post('state', state, { panel: ctx.panel.id });
    return { ok: true };
  });
}

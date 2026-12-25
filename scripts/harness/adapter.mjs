// The harness adapter interface (#1240, docs/harness-adapter.md): the five operations the orchestration core needs
// from an agent harness, so a worker can run on a harness other than Claude Code.
//   spawn(opts)    start a worker in its worktree with its brief
//   send(...)      deliver a message (onscope's own inbox, the same on every harness)
//   events(...)    progress, permission requests and done, as the harness reports them
//   respond(...)   answer a permission request
//   resume(...)    continue a worker's conversation with a new message
// An adapter is a plain object of these five functions plus a `harness` name; each documents its own arguments.
// An operation a harness cannot do returns { supported: false, why } rather than being left out.
import { boxOfName, send as inboxSend, MASTER_BOX } from '../lib/inbox.mjs';

export const OPERATIONS = ['spawn', 'send', 'events', 'respond', 'resume'];

// The adapter, checked: throws naming every operation that is missing or not a function.
export function checkAdapter(a) {
  const missing = OPERATIONS.filter((op) => typeof a?.[op] !== 'function');
  if (typeof a?.harness !== 'string' || missing.length) throw new Error(`not a harness adapter (${a?.harness ?? 'no harness name'}): missing ${missing.join(', ') || 'harness'}`);
  return a;
}

// send, shared by every adapter: messages go through onscope's inbox (scripts/lib/inbox.mjs), never a harness's own
// delivery. `to` is a worker's name or 'master'; D is onscope's data folder (scripts/lib/paths.mjs dataDir).
export const inboxSendTo = (D, to, { from, text, session }) => inboxSend(D, to, { from, text, session });
export { boxOfName, MASTER_BOX };

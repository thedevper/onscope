// One line per guard decision, so rule 7 can judge a guard by its record (how often it denied, asked or let a checked
// command through, and which check fired). Evidence only: it never changes a decision, and a write that fails is
// dropped, so a guard never fails because of its log. It never holds the command text, a path or any other part of the
// hook input (a secret must never land here): guard, decision and rule are fixed words from the guard's own code, and
// the session id is kept only in its plain form.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { appendLine } from './io.mjs';
import { dataDir } from './paths.mjs';

export const GUARD_EVENTS = 'guard-events.jsonl';

const WORD = /^[a-z0-9][a-z0-9-]{0,39}$/;
const SESSION = /^[A-Za-z0-9_-]{1,128}$/;

// guard: the guard's name; decision: allow (checked and let through), ask or deny; rule: a short fixed id of the check
// that fired; session: the hook input's session_id. D: the onscope data folder.
export function guardLog(guard, decision, rule, session, D) {
  try {
    D ??= dataDir(); // inside the try: a config dir it cannot read drops the line, never the guard
    if (![guard, decision, rule].every((w) => typeof w === 'string' && WORD.test(w))) return;
    const line = JSON.stringify({ at: new Date().toISOString(), guard, decision, rule, session: typeof session === 'string' && SESSION.test(session) ? session : null });
    const old = process.umask(0o077);
    try {
      mkdirSync(D, { recursive: true });
      appendLine(join(D, GUARD_EVENTS), line, { mode: 0o600 });
    } finally {
      process.umask(old);
    }
  } catch {}
}

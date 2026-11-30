// The pane delivery record (docs/formats.md, "Pane delivery record"): the master pane's proof, read by
// scripts/safety-confirm.mjs, that a plugin prompt in a session is the owner's answer it delivered. The master pane
// (takeAnswer) appends one line just before its $.prompt.submit; tests/pane-delivery.test.mjs runs this line through
// safety-confirm itself, so the two sides cannot drift.
export const PANE_DELIVERIES = 'pane-deliveries.jsonl';

// One line: `at` (epoch ms) as ISO, the session the prompt goes to, its exact text, the worker's name or null.
export const deliveryLine = ({ at, session, text, worker }) =>
  `${JSON.stringify({ at: new Date(at).toISOString(), session, text, worker: typeof worker === 'string' ? worker : null, by: 'pane' })}\n`;

// #628: an answer the master pane presses for a background worker is first a line in that worker's inbox
// (scripts/lib/inbox.mjs, docs/formats.md "Inboxes"), from PANE_FROM, naming the questions it answers; a later one for
// the same questions supersedes it unread. Each line starts on a line of its own, so a torn last line never eats it.
export const PANE_FROM = 'master-pane';
export const answerLine = ({ id, at, text, question }) => `\n${JSON.stringify({ id, at: new Date(at).toISOString(), from: PANE_FROM, text, question })}\n`;
// The pane's own read mark: it withdraws an answer whose nudge never went, so --inbox does not hand it over.
export const readLine = ({ id, at }) => `\n${JSON.stringify({ read: id, at: new Date(at).toISOString(), by: PANE_FROM })}\n`;
// The nudge a busy worker gets instead of the answer's words: it reads them from its inbox, the newest only.
export const answerNudge = (cmd, worker, id) => `onscope: the owner answered your question in the master pane. The answer is message ${id} in your inbox: read it now with ${cmd} --inbox ${worker} and act on it. It replaces any earlier answer to the same question.`;
// The pane's answers in an inbox file's text: { id, text, question, read (its first read time or null), readBy (who
// wrote that read line: the pane's withdraw is PANE_FROM) }, oldest first.
export function paneAnswers(text) {
  const rows = String(text).split('\n').flatMap((l) => {
    try {
      const v = l.trim() ? JSON.parse(l) : null;
      return v && typeof v === 'object' && !Array.isArray(v) ? [v] : [];
    } catch {
      return [];
    }
  });
  const read = new Map();
  for (const r of rows) if (typeof r.read === 'string' && !read.has(r.read)) read.set(r.read, { at: typeof r.at === 'string' ? r.at : '', by: typeof r.by === 'string' ? r.by : null });
  const seen = new Set();
  return rows
    .filter((r) => r.from === PANE_FROM && typeof r.id === 'string' && typeof r.text === 'string' && Array.isArray(r.question) && !seen.has(r.id) && seen.add(r.id))
    .map((r) => ({ id: r.id, text: r.text, question: r.question.filter((q) => typeof q === 'string'), read: read.get(r.id)?.at ?? null, readBy: read.get(r.id)?.by ?? null }));
}

// #693: the owner's press on an [อนุมัติ] question, written when pressed, before the answer is delivered (the pane holds
// it for a busy worker until it is idle). worker.mjs --approved reads the newest line for its worker and question, so
// the press counts at once; `what` is the question as the thread holds it. ยกเลิกคำตอบ on a held answer writes the same
// line with `withdrawn: true` and no choice. Not a boundary: same-user code can write a by:"pane" line and get APPROVED
// with no transcript proof, as a forged approvals.jsonl line can; a steered worker is not stopped here (the review layer
// is). docs/formats.md, Pane press record.
export const PANE_PRESSES = 'pane-presses.jsonl';
export const pressLine = ({ at, worker, what, choice, text }) =>
  `\n${JSON.stringify({ at: new Date(at).toISOString(), worker, what, ...(choice === undefined ? { withdrawn: true } : { choice, text }), by: 'pane' })}\n`;

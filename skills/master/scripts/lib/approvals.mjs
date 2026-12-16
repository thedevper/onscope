// The approvals record's file and how long a decision in it stays good, one copy for lib/approve.mjs (worker.mjs
// --approve, --approved, the broker's go) and mods/master-pane.tsx (its read of the master's records), so
// the two never read the file or the hour differently. No imports: the pane loads it as it does globs.mjs.
export const APPROVALS_FILE = 'approvals.jsonl';
// How long a relayed approval stays good for --approved: a question's id is its text's hash, so the same question
// asked again later is a new ask, never approved by an old record.
export const RELAY_MS = 60 * 60 * 1000;
// How long before a kept [อนุมัติ] press's hour the pane stops delivering it (#1159): worker.mjs --approved reads a
// prompt of that press's decision up to the press's time + RELAY_MS as its late delivery, and a woken session's
// prompt lands seconds or minutes after the pane sends it, so the pane's last send must leave this much room.
export const LATE_MARGIN_MS = 5 * 60 * 1000;
// The kind of a line recording that --approve could not wake the worker with a decision it had just recorded (#425):
// it has no id and no decision of its own, so it is never read as a decision; `of` is the decision record's `at`,
// `text` the words the wake carried, which the pane's ส่งซ้ำ sends again.
export const WAKE_FAILED = 'wake';

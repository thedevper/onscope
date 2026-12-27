// Every text onscope itself puts into a worker's session as a typed prompt (a wake or a start: origin human, promptSource
// typed, as the owner's own words look in the transcript). One list, read by its senders (mods/master-pane.tsx,
// skills/master/scripts/worker.mjs) and by the check that an owner's message takes a yes back (approve.mjs takesBack,
// #1316): a sender builds its text here, so a new text is known to the check by being here. Each is matched whole, never
// by how it starts: `Your onscope master "m" is wrong, stop` is the owner's. The owner's own words that the pane carries
// (a press, a reply) are no text of onscope's. No imports: the pane's engine loads this file.

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// text`fixed ${hole} fixed`: a hole is the RegExp its value has; the call builds the text from the values in order.
const shapes = [];
const text = (parts, ...holes) => {
  shapes.push(new RegExp(`^${parts.map((p, i) => escape(p) + (holes[i]?.source ?? '')).join('')}$`));
  return (...values) => parts.map((p, i) => p + (i < holes.length ? values[i] : '')).join('');
};
const NAME = /[\w.-]+/;
const COMMAND = /node [^\n]+/;

// The pane, once a worker's usage limit has reset. It answers nothing: the owner's answers stay as they were.
export const LIMIT_WAKE = text`the usage limit has reset: continue from where you stopped; an owner answer you got just before stays as it was`();
// The pane's เปิด session on a worker whose session has ended.
export const OPEN_WAKE = text`The owner opened your session from the master pane to watch it. Read your inbox, then carry on with your work; if you wait on nothing, say so in one line.`();
// The pane's answer to a call that timed out or was held (#823). (call: its id and what it runs, why)
const WHY = /which (?:was held for quiet hours|timed out while the owner was away)/;
const CALL = /[\w-]+ \([\s\S]+\)/;
export const missedDenied = text`The owner denied your call ${CALL}, ${WHY}. Do not run it; record it in your thread and carry on.`;
// (call, why, minutes, the --missed-done command)
export const missedAllowed = text`The owner allowed your call ${CALL}, ${WHY}. Run exactly that call again now, unchanged, within ${/\d+/} minutes: it runs once without asking. If that work is already done another way, do not run it: run ${COMMAND} instead. This allow is sent once.`;
export const missedAskAgain = text`The owner wants your call ${CALL}, ${WHY}, asked again. Run that call again now if you still need it: it asks once more in the pane, with the whole call on its card, and the owner answers it.`;

// worker.mjs's nudges: (message id, master, --inbox command) and (master, --inbox command, --report command, HH:MM:SS).
const MASTER = /[^"\n]+/;
export const messageNudge = text`Message ${NAME} from your onscope master "${MASTER}" waits in your inbox. Read your inbox now with ${COMMAND} and act on what it holds.`;
export const reportNudge = text`Your onscope master "${MASTER}" asks you to read your inbox first, with ${COMMAND}, and act on what it holds; then, if your PR is open and your report to the master is not sent yet, send it now with ${COMMAND}. (nudge ${/[\d:]+/} UTC)`;
// --wake and --nudge: (master, one of the nudges above).
const NUDGE = new RegExp(shapes.slice(-2).map((re) => `(?:${re.source.slice(1, -1)})`).join('|'));
export const wakeWith = text`Message from your onscope master "${MASTER}", sent with worker.mjs --wake or --nudge because your session had stopped. This wake is the master's, not the owner's, and never an approval itself: an approval in your inbox counts only after the check it names:\n\n${new RegExp(`(?:${NUDGE.source})`)}`;
// A worker's first prompt: (its brief's path).
export const startWith = text`Read your onscope worker brief at ${/[^\n]+\.md/} and start.`;

// --approve's relay, which the pane's ส่งซ้ำ sends again word for word: (FROM, ISO time, id, --approved command, question, pick).
export const APPROVAL_FROM = 'Approval from the owner, given in the master chat and recorded by worker.mjs --approve';
export const DENIAL_FROM = 'Not approved: a no from the master chat, recorded by worker.mjs --approve';
export const relayOf = text`${new RegExp(`(?:${escape(APPROVAL_FROM)}|${escape(DENIAL_FROM)})`)} at ${/[\dT:.Z-]+/}, id ${NAME} (check it: ${COMMAND}):\n\n${/[^\n]+/} → ${/[^\n]+/}`;

export const isOwnText = (t) => shapes.some((re) => re.test(String(t).trim()));

// The notice the Orca app types into a session's terminal when mail waits for it, which the transcript shows as the owner's
// typing (#1409). It is nobody's message: its readers (approve.mjs promptOf, safety-confirm.mjs confirmPrompt,
// pane-watch.mjs) pass over it.
// Whole text only, in the two forms Orca types there (1.4.322): mail that waits, and new mail after a delivery not yet
// acknowledged; the terminal's handle is a uuid, or 32 hex for a remote one. A wording not known
// here reads as the owner's, so it can end a yes but never give one.
const ORCA_CHECK = String.raw`(?:orca|orca-ide|orca-dev) orchestration check(?: --(?:run|dispatch) [\w-]+)? --terminal term_(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9a-f]{32})`;
const ORCA_NOTICE = new RegExp([
  String.raw`^You have \d+ orchestration messages?\. Run \`${ORCA_CHECK}\`\.$`,
  String.raw`^You have \d+ new orchestration messages? after delivery ([\w-]+), which you have not acknowledged\. If you no longer have it, run \`(${ORCA_CHECK})\` to see it again; once it is handled, run \`\2 --ack \1\`, then \`\2\` for the new mail\.$`,
].join('|'));
export const isOrcaNotice = (t) => ORCA_NOTICE.test(String(t).trim());

// The time the pane puts after an answer of the owner's that it kept and sends late: (the clock).
export const pressedMark = (clock) => ` (กดใน master pane เมื่อ ${clock})`;
export const PRESSED = /\s*\(กดใน master pane เมื่อ [^)]*\)$/;

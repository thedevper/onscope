// The pane delivery record (docs/formats.md, "Pane delivery record"): the master pane's proof, read by
// scripts/safety-confirm.mjs, that a plugin prompt in a session is the owner's answer it delivered. The master pane
// (takeAnswer) appends one line just before its $.prompt.submit; tests/pane-delivery.test.mjs runs this line through
// safety-confirm itself, so the two sides cannot drift.
export const PANE_DELIVERIES = 'pane-deliveries.jsonl';

// One line: `at` (epoch ms) as ISO, the session the prompt goes to, its exact text, the worker's name or null.
export const deliveryLine = ({ at, session, text, worker }) =>
  `${JSON.stringify({ at: new Date(at).toISOString(), session, text, worker: typeof worker === 'string' ? worker : null, by: 'pane' })}\n`;

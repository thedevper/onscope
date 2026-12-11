// broker.json's stallMinutes as ms: a number from 1 to 1440, else 15 (#866). The one source of the stall rule's limit:
// scripts/lib/wake.mjs re-exports it for the master pane, and scripts/lib/agent-stall.mjs (core, which may not import the
// master's wake.mjs) imports it. A leaf with no imports, so both can load it.
export const stallLimitMs = (minutes) => (typeof minutes === 'number' && minutes >= 1 && minutes <= 1440 ? minutes : 15) * 60_000;

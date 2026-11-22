#!/usr/bin/env node
// SessionStart: one line naming the calls due to resolve; nothing when none are due or no calls file is set up.
// A config or calls file that cannot be read says so in that line: a failed read is not "none due".
import { callsPath, loadConfig, today } from '../scripts/lib/config.mjs';
import { due, fold, readLines } from '../scripts/calls.mjs';

const say = (line) => {
  process.stdout.write(`${JSON.stringify({ systemMessage: line, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: line } })}\n`);
  process.exit(0);
};
const cfg = loadConfig();
if (cfg.error) say(`invest: the config cannot be read, so due calls are unknown: ${cfg.error}`);
const file = callsPath(cfg.config);
if (!file) process.exit(0);
let lines;
let bad;
try {
  ({ lines, bad } = readLines(file));
} catch (e) {
  say(`invest: the calls file cannot be read, so due calls are unknown: ${e.message}`);
}
const d = due(fold(lines).calls, today());
// A line that no longer parses could be a due call, so it is named, never skipped quietly.
const unread = bad.length ? ` ${bad.length} line${bad.length === 1 ? '' : 's'} of the calls file cannot be read, so more may be due: say "check my calls".` : '';
if (!d.length && !unread) process.exit(0);
if (!d.length) say(`invest:${unread}`);
const shown = d.slice(0, 3).map((c) => `${c.id} (due ${c.resolves_on})`).join(', ');
say(`invest: ${d.length} call${d.length === 1 ? '' : 's'} due to resolve: ${shown}${d.length > 3 ? ', …' : ''}. Say "resolve my due calls".${unread}`);

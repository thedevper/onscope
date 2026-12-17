// Skill usage log (#516). See docs/formats.md "Skill usage log".
//   hook                                   async PostToolUse hook on the Skill tool: appends one run; never prints, never fails
//   settle [--force]                       settles pending runs unless the last settle is under 20 h old (run by the async Skill PostToolUse hook, #1167)
//   summary [--since <date>] [--until <date>]   per-skill runs, unmeasured runs and status, correction rate and error rate, as JSON
import { parseArgs } from 'node:util';
import { failUncaught, readStdin } from './lib/io.mjs';
import { append, parseDate, runFromHook, settleIfDue, summary } from './lib/skill-usage.mjs';

const [cmd] = process.argv.slice(2);
if (cmd === 'hook') {
  try {
    const row = runFromHook(await readStdin());
    if (row) append(row);
  } catch {}
  // Settling rides on this hook (B4 allows no new hook entry): every skill run checks the stamp, and settles when it is over 20 h old.
  try {
    settleIfDue();
  } catch {}
} else if (cmd === 'settle') {
  // By hand or the report's fix: settles pending runs when the last settle is over 20 h old (--force: now). Never prints.
  try {
    settleIfDue({ force: process.argv.includes('--force') });
  } catch (e) {
    console.error(`skill usage: settle failed: ${e.message}`);
    process.exit(1);
  }
} else if (cmd === 'summary') {
  failUncaught((msg) => {
    console.error(`skill usage: ${msg}`);
    process.exit(1);
  });
  const { values } = parseArgs({ args: process.argv.slice(3), options: { since: { type: 'string' }, until: { type: 'string' } } });
  let range;
  try {
    range = { since: parseDate(values.since, 'since'), until: parseDate(values.until, 'until') };
  } catch (e) {
    console.error(`skill usage: ${e.message}`);
    process.exit(1);
  }
  console.log(JSON.stringify(summary(range), null, 2));
} else {
  console.error('usage: skill-usage.mjs hook < hook-input.json | skill-usage.mjs summary [--since <date>] [--until <date>]');
  process.exit(1);
}

// Skill usage log (#516). See docs/formats.md "Skill usage log".
//   hook                                   async PostToolUse hook on the Skill tool: appends one run; never prints, never fails
//   summary [--since <date>] [--until <date>]   per-skill runs, unmeasured runs and status, correction rate and error rate, as JSON
import { parseArgs } from 'node:util';
import { failUncaught, readStdin } from './lib/io.mjs';
import { append, parseDate, runFromHook, summary } from './lib/skill-usage.mjs';

const [cmd] = process.argv.slice(2);
if (cmd === 'hook') {
  try {
    const row = runFromHook(await readStdin());
    if (row) append(row);
  } catch {}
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

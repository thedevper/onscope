// SessionStart hook: inject onscope's rules page as session context.
// M1 injects the rules only; resume and expiring facts come with the memory milestone.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readStdin } from './lib/io.mjs';
import { pluginRoot } from './lib/paths.mjs';

await readStdin();
const rules = readFileSync(join(pluginRoot(), 'rules', 'rules.md'), 'utf8').trim();
const context = `onscope rules for this session. The user's own CLAUDE.md and messages win where they conflict.\n\n${rules}`;
process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: context } }));

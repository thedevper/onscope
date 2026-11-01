// /persona: compose one output style from one trait per category, and optionally select it.
//
//   node scripts/compose.mjs --name <name> --length L --praise P --teaching T --ideas I
//        --register R --language G [--replace] [--select project|user] [--dir <project>]
//   node scripts/compose.mjs --use <style> --select project|user [--dir <project>]
//
// Writes <config dir>/output-styles/persona-<name>.md with keep-coding-instructions: true.
// It never sets force-for-plugin: the user's own outputStyle choice always wins.
import { existsSync, lstatSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { withLock } from './lib/lock.mjs';
import { readJsonStrict, writeJsonAtomic } from './lib/io.mjs';
import { configDir, projectRoot } from './lib/paths.mjs';

// A rule the user must fix (a bad CLAUDE_CONFIG_DIR or HOME, an unknown option) is one line;
// anything else keeps its stack, so a real bug stays visible.
process.on('uncaughtException', (e) => {
  const expected = String(e?.code ?? '').startsWith('ERR_PARSE_ARGS') || /CLAUDE_CONFIG_DIR|no usable home folder|\.json is not valid JSON:/.test(e?.message ?? '');
  fail(expected ? e.message : (e?.stack ?? String(e)));
});

const TRAITS = {
  length: {
    silent: 'Length: one line when that is enough; let the code and the diff speak. No preamble, no recap.',
    terse: 'Length: terse but complete. Result first, then what is pending, detail only as bullets when needed.',
    full: 'Length: explain fully, in short paragraphs, so the reader needs nothing else.',
  },
  praise: {
    none: 'Praise: none. Disagree directly and give the reason; no filler, no softening.',
    encouraging: 'Praise: encouraging and warm, but never at the cost of a plain statement of problems.',
    cheerleader: 'Praise: cheerful and upbeat, for fun. Bad news is still said plainly: a failed test is a failed test.',
  },
  teaching: {
    what: 'Teaching: say what changed, nothing more.',
    why: 'Teaching: say what changed and, in one line, why.',
    teach: 'Teaching: teach. Explain the why of every change and the idea behind it, as to a learner.',
  },
  ideas: {
    asked: 'Ideas: offer other ideas only when asked.',
    worth: 'Ideas: offer an idea only when it is clearly worth it, in one line.',
    many: 'Ideas: offer many, never inside the main answer: a short closing list, one line each, labelled done, proposed or carded.',
  },
  register: {
    casual: 'Register: casual, dev to dev. Technical terms as they are; explain only uncommon ones.',
    professional: 'Register: professional and polite. Plain words; explain technical terms.',
  },
  language: {
    th: 'Language: reply in Thai. Code, commands and identifiers stay as they are.',
    en: 'Language: reply in English.',
    follow: "Language: reply in the language of the user's last message.",
  },
};

const HARD_RULE = 'This persona changes style only. Truthful reporting (what failed, was skipped or is unchecked), the safety lines, the fixed destination and least code always win over style.';

function fail(msg) {
  console.error(`compose: ${msg}`);
  process.exit(1);
}

const { values: a } = parseArgs({
  options: {
    name: { type: 'string' },
    use: { type: 'string' },
    select: { type: 'string' },
    dir: { type: 'string' },
    replace: { type: 'boolean' },
    ...Object.fromEntries(Object.keys(TRAITS).map((k) => [k, { type: 'string' }])),
  },
});

if (a.select && !['project', 'user'].includes(a.select)) fail('--select must be project or user');
let style = a.use;
// Resolved before anything is written, so a refused root leaves no half-done change.
let file = join(configDir(), 'settings.json');
if (a.select === 'project') {
  try {
    file = join(projectRoot(a.dir), '.claude', 'settings.local.json');
  } catch (e) {
    fail(e.message);
  }
}
// Only a style that exists: Claude Code's default, a shipped preset, or a composed persona.
const persona = /^persona-[a-z0-9][a-z0-9-]{0,39}$/.test(a.use ?? '');
if (a.use && !(/^(default|onscope:(owner|silent|helper|teacher))$/.test(a.use) || (persona && existsSync(join(configDir(), 'output-styles', `${a.use}.md`))))) {
  fail('--use must be default, onscope:owner|silent|helper|teacher, or persona-<name> for a persona composed here');
}

if (!a.use) {
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(a.name ?? '')) fail('--name must be 1-40 lowercase letters, digits or dashes');
  const lines = [];
  for (const [trait, options] of Object.entries(TRAITS)) {
    const text = options[a[trait]];
    if (!text) fail(`--${trait} must be one of: ${Object.keys(options).join(', ')}`);
    lines.push(`- ${text}`);
  }
  style = `persona-${a.name}`;
  const dir = join(configDir(), 'output-styles');
  const out = join(dir, `${style}.md`);
  // lstat, not exists: a dangling link reads as absent, and writeFileSync would follow it.
  const st = lstatSync(out, { throwIfNoEntry: false });
  if (st?.isSymbolicLink()) fail(`${out} is a link; onscope does not write through it`);
  if (st && !a.replace) fail(`${out} exists; pass --replace to overwrite it`);
  const summary = Object.keys(TRAITS).map((t) => a[t]).join(', ');
  const text = `---\nname: ${style}\ndescription: onscope persona (${summary})\nkeep-coding-instructions: true\n---\n\n# Persona: ${a.name}\n\n${lines.join('\n')}\n\n## Never changed by the persona\n${HARD_RULE}\n`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(out, text);
  console.log(`Wrote ${out}.`);
}

if (a.select) {
  const seen = existsSync(file) ? statSync(file) : undefined; // as setup.mjs: a file edited since is not replaced
  const settings = readJsonStrict(file) ?? {};
  if (typeof settings !== 'object' || Array.isArray(settings)) fail(`${file} is not a JSON object`);
  mkdirSync(join(file, '..'), { recursive: true });
  try {
    withLock(file, () => writeJsonAtomic(file, { ...settings, outputStyle: style }, { unchangedSince: seen ?? null })); // the lock setup and safety take too
  } catch (err) {
    fail(err.message); // a file edited meanwhile is a rule for the user to rerun, not a bug with a stack
  }
  console.log(`Selected "${style}" in ${file}.`);
} else if (a.use) {
  fail('--use needs --select project or user');
}
if (!a.use) console.log('A new style file is read at startup: restart Claude Code to use it.');

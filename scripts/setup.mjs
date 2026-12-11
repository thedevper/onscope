// /setup: show the settings onscope wants in the user's settings.json as a diff, and write
// them only with --yes. The write is atomic and validated; unknown keys and "$defaults" stay.
//
//   node scripts/setup.mjs [--preset default|owner] [--yes]
//
// Both presets: commits and plain git push run without asking (push for every user since 2026-11-25,
// owner's order); `owner` is kept as a name older records hold.
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { withLock } from './lib/lock.mjs';
import { isDanglingLink, readJsonStrict, writeJsonAtomic } from './lib/io.mjs';
import { dataDir, settingsPath, setupStatePath } from './lib/paths.mjs';
import { storedSwitch } from './safety-lines.mjs';

const COMMIT_ALLOW = 'Creating local git commits in the current repository is allowed: commits are local and reversible.';
const PUSH_ALLOW = 'Plain git push of the current branch to its remote is allowed. Force push stays blocked.';
const PUSH_ASK = 'Bash(git push *)';
// Every install recommend.mjs prints goes through the native permission dialog: a recorded
// yes is typed by the model, so it is a reminder, not consent. The git clone rule matches only
// the form recommend prints (`git clone -q -- <source> '<temp folder>'`), not an ordinary clone.
const INSTALL_ASK = ['Bash(claude plugin install *)', 'Bash(claude plugin marketplace add *)', 'Bash(git clone -q -- *)'];
// A safety switch changes only after the owner allows `safety.mjs set` in the permission prompt;
// an explicit ask rule prompts in auto mode too (not in bypassPermissions). The safety-guard mod
// denies any other spelling of the command, so this rule is the one that matches.
const SAFETY_ASK = 'Bash(node *safety.mjs* set *)';
// A plain rm is refused (#702): user files go to the Trash with `trash <path>` (macOS 15 and later ship it; older macOS `mv <path> ~/.Trash/`, Linux `gio trash <path>`), and a
// deny holds in every mode, bypassPermissions too. It replaces the rm-trash mod, which rewrote rm into a move.
const RM_DENY = 'Bash(rm *)';

// Every entry onscope may manage. An entry here but not in the chosen preset is removed only
// when onscope added it (recorded in the state file); an entry the user had before stays.
const MANAGED = {
  'autoMode.allow': [COMMIT_ALLOW, PUSH_ALLOW],
  // soft_deny: the user's own explicit message can clear these (FULL CONTROL for production).
  // The stash/commit -a line does not clash with the broker's `git commit [-a]` allow (scripts/broker.mjs DEFAULT_AUTO):
  // it fires only in a checkout holding files Claude did not create, and a worker's own worktree holds none (#1033).
  // Its text stays as is: a reworded entry would leave the old one behind in every settings file, as MANAGED removes by exact text.
  'autoMode.soft_deny': [
    'Never permanently delete user files or real data (rm outside build, temp and cache directories, emptying the Trash, dropping tables): move user files to the Trash instead.',
    'Never run git stash, git add -A or git reset over files, or git commit -a in a checkout that holds files Claude did not create in this session: they may be someone else\'s uncommitted work.',
    'Never change a production database or production infrastructure (migrations, data writes, deploys, destroys) unless the user\'s own message said FULL CONTROL for that project.',
  ],
  // hard_deny: unconditional, no user message clears it.
  'autoMode.hard_deny': [
    'Never spend money: no purchases, no new paid services, plans or subscriptions, no paid upgrades.',
  ],
  // PUSH_ASK stays managed, though no preset wants it, so a re-run removes the one an older default added.
  'permissions.ask': [PUSH_ASK, ...INSTALL_ASK, SAFETY_ASK],
  'permissions.deny': [RM_DENY],
};

// MANAGED without the push ask rule (a spread keeps the key order).
const PUSH_AUTO = { ...MANAGED, 'permissions.ask': [...INSTALL_ASK, SAFETY_ASK] };
export const PRESETS = { default: PUSH_AUTO, owner: PUSH_AUTO };

// Whether the owner set push ask globally ("ask me again before push"). safety.json is read here, not
// through safety.mjs, which imports this file. A global ask counts with no yes mark (ask never loosens);
// a file that cannot be read, does not parse or has the wrong shape counts as ask, the safe side, and so does
// a stored value that is not ask, auto or off (storedSwitch(), the reader safety.mjs uses too), whose warning
// is returned for main() to print.
export function globalPushAsks() {
  let state;
  try {
    state = readJsonStrict(join(dataDir(), 'safety.json'));
  } catch {
    return { asks: true };
  }
  if (state === undefined) return { asks: false };
  const switches = state?.switches;
  if (!switches || typeof switches !== 'object' || Array.isArray(switches) || !Array.isArray(state.log)) return { asks: true };
  const stored = storedSwitch(switches, 'global', 'push');
  return { asks: stored?.value === 'ask', warning: stored?.warning };
}

// Apply a preset. added = { key: [entries onscope added earlier] } from the state file.
// Returns the new settings, the new added map and notes on entries kept because the user
// had them before onscope. The inputs are not changed.
// Both presets turn auto mode on: the safety lines are auto-mode classifier rules.
// pushAsks: under a global push ask switch the push rules are the switch's (safety.mjs mirror()): this run
// neither adds, removes nor notes them, and keeps the record of the ones onscope added.
export function applyPreset(settings, presetName, added = {}, { pushAsks = false } = {}) {
  const preset = PRESETS[presetName];
  if (!preset) throw new Error(`unknown preset "${presetName}" (use default or owner)`);
  const out = structuredClone(settings);
  const permissions = out.permissions ?? {};
  if (typeof permissions !== 'object' || Array.isArray(permissions)) throw new Error('"permissions" in settings must be an object');
  // Owner decision (2026-11-02): an owner who chose bypassPermissions keeps it; anything else becomes auto.
  out.permissions = { ...permissions, defaultMode: permissions.defaultMode === 'bypassPermissions' ? 'bypassPermissions' : 'auto' };
  const addedNext = {};
  const notes = [];
  const switchOwned = pushAsks ? [PUSH_ALLOW, PUSH_ASK] : [];
  for (const [key, all] of Object.entries(MANAGED)) {
    const managed = all.filter((entry) => !switchOwned.includes(entry));
    const [section, list] = key.split('.');
    const wanted = preset[key].filter((entry) => !switchOwned.includes(entry));
    const parent = out[section] ?? {};
    if (typeof parent !== 'object' || Array.isArray(parent)) throw new Error(`"${section}" in settings must be an object`);
    const isAutoMode = section === 'autoMode';
    if (parent[list] !== undefined && !Array.isArray(parent[list])) throw new Error(`"${key}" in settings must be an array`);
    const current = parent[list];
    // A new autoMode list starts with "$defaults" so the built-in rules stay. An existing list
    // is kept as the user wrote it, "$defaults" or not.
    let next = current ? [...current] : isAutoMode && wanted.length ? ['$defaults'] : [];
    const ours = (added[key] ?? []).filter((entry) => !switchOwned.includes(entry));
    // Note only an entry this preset does not want, which onscope would remove had it added it.
    for (const entry of next) {
      if (managed.includes(entry) && !wanted.includes(entry) && !ours.includes(entry)) notes.push(`kept ${key} entry "${entry}": it was there before onscope, so onscope leaves it alone`);
    }
    next = next.filter((entry) => !(ours.includes(entry) && !wanted.includes(entry)));
    const nowOurs = [...ours.filter((entry) => wanted.includes(entry) && next.includes(entry)), ...(added[key] ?? []).filter((entry) => switchOwned.includes(entry) && next.includes(entry))];
    for (const entry of wanted) {
      if (!next.includes(entry)) {
        next.push(entry);
        nowOurs.push(entry);
      }
    }
    if (nowOurs.length) addedNext[key] = nowOurs;
    if (current || next.length) {
      out[section] = { ...parent, [list]: next };
    }
  }
  return { settings: out, added: addedNext, notes };
}

// Line diff of two texts (LCS), printed as hunks with two lines of context.
export function diffLines(a, b) {
  const x = a.split('\n');
  const y = b.split('\n');
  const n = x.length;
  const m = y.length;
  const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i][j] = x[i] === y[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) ops.push([' ', x[i++], j++]);
    else if (i < n && (j === m || lcs[i + 1][j] >= lcs[i][j + 1])) ops.push(['-', x[i++]]);
    else ops.push(['+', y[j++]]);
  }
  const keep = ops.map(() => false);
  ops.forEach(([op], k) => {
    if (op !== ' ') for (let c = Math.max(0, k - 2); c <= Math.min(ops.length - 1, k + 2); c++) keep[c] = true;
  });
  const lines = [];
  ops.forEach(([op, text], k) => {
    if (keep[k]) lines.push(`${op} ${text}`);
    else if (k === 0 || keep[k - 1]) lines.push('  …');
  });
  return lines.join('\n');
}

function parseArgs(argv) {
  const args = { preset: 'default', yes: false };
  for (let k = 0; k < argv.length; k++) {
    if (argv[k] === '--yes') args.yes = true;
    else if (argv[k] === '--preset') args.preset = argv[++k];
    else if (argv[k].startsWith('--preset=')) args.preset = argv[k].slice('--preset='.length);
    else throw new Error(`unknown argument "${argv[k]}"`);
  }
  return args;
}

// Copy to a temp name, then rename, so a copy that dies halfway never leaves a partial backup.
function copyAtomic(from, to) {
  const tmp = `${to}.tmp-${process.pid}`;
  try {
    copyFileSync(from, tmp);
    renameSync(tmp, to);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const path = settingsPath();
  if (isDanglingLink(path)) throw new Error(`${path} is a dangling symlink; fix or remove the link first`);
  // Stat before reading: if the file moves on after this, the write aborts instead of overwriting.
  const seen = existsSync(path) ? statSync(path) : undefined;
  const rawText = seen ? readFileSync(path, 'utf8') : '';
  const before = readJsonStrict(path) ?? {};
  if (typeof before !== 'object' || Array.isArray(before) || before === null) throw new Error(`${path} must hold a JSON object`);
  const statePath = setupStatePath();
  if (isDanglingLink(statePath)) throw new Error(`${statePath} is a dangling symlink; fix or remove the link first`);
  const state = readJsonStrict(statePath) ?? { version: 1, added: {} };
  const { asks: pushAsks, warning } = globalPushAsks();
  if (warning) console.log(warning);
  const { settings: after, added, notes } = applyPreset(before, args.preset, state.added, { pushAsks });
  if (pushAsks) notes.push('push asks before every push here (a global push = ask switch, as "ask me again before push" sets, a stored push value that is not ask, auto or off, or a safety.json that does not parse), so the push rules are left as that switch set them');
  const oldText = existsSync(path) ? JSON.stringify(before, null, 2) : '';
  const newText = JSON.stringify(after, null, 2);
  console.log(`onscope setup, preset "${args.preset}", file ${path}`);
  for (const note of notes) console.log(`Note: ${note}.`);
  const firstRun = !existsSync(statePath);
  // Settings that already match still get a record naming this preset (none yet, one from before the
  // preset name, or the other preset's): the record keeps the backup state and the added list.
  const settingsChange = oldText !== newText;
  if (!settingsChange && state.preset === args.preset) {
    console.log('No changes: the settings already match this preset.');
    return;
  }
  if (settingsChange) console.log(diffLines(oldText, newText));
  else console.log(`No change to the settings: they already match this preset. Only the record ${statePath} changes, to name preset "${args.preset}"${firstRun && seen ? `, and the file as it is now is backed up to ${path}.onscope-backup` : ''}.`);
  if (settingsChange && seen && rawText.trimEnd() !== oldText) console.log('\nNote: the file\'s formatting will change: it is rewritten as 2-space JSON. The diff above shows every change in content.');
  const mode = before.permissions?.defaultMode;
  if (mode !== undefined && mode !== 'auto' && mode !== 'bypassPermissions') console.log(`\nNote: permissions.defaultMode changes from "${mode}" to "auto". onscope runs Claude Code in auto mode; the safety lines rely on it.`);
  if (!args.yes) {
    console.log(`\nNothing written. Run again with --yes to apply ${settingsChange ? 'this diff' : 'it'}.`);
    return;
  }
  // The backup is taken once, on the first onscope run (no record yet), so it is always the
  // file as it was before onscope. It sits in the config dir, next to settings.json, even when
  // settings.json links elsewhere. With no settings.json then, the record says so and no
  // backup is ever made later from onscope's own file.
  const original = firstRun ? (seen ? 'backup' : 'none') : state.original;
  const backup = `${path}.onscope-backup`;
  if (firstRun && seen && isDanglingLink(backup)) throw new Error(`${backup} is a dangling symlink; fix or remove the link first`);
  const makeBackup = firstRun && seen && !existsSync(backup);
  if (makeBackup) copyAtomic(realpathSync(path), backup);
  // The record goes first, so a settings.json that was written always has its record. If the
  // settings write then fails, the record is put back as it was (or removed on a first run),
  // and a backup this run made is removed, so the next first run backs up the file as it is then.
  const stateBefore = firstRun ? undefined : readFileSync(statePath, 'utf8');
  let wroteState = false;
  try {
    mkdirSync(dirname(statePath), { recursive: true });
    writeJsonAtomic(statePath, { version: 1, preset: args.preset, original, added });
    wroteState = true;
    if (!seen) mkdirSync(dirname(path), { recursive: true });
    if (settingsChange) writeJsonAtomic(path, after, { unchangedSince: seen ?? null });
    else {
      // A record-only run checks the settings it matched did not move on, as the settings write would.
      const now = statSync(path);
      if (now.size !== seen.size || now.mtimeMs !== seen.mtimeMs) throw new Error(`${path} changed while it was being written; run it again`);
    }
  } catch (err) {
    // Only a record this run wrote is undone; anything else at that path is left alone.
    if (wroteState && stateBefore === undefined) rmSync(statePath, { force: true });
    else if (wroteState) writeFileSync(statePath, stateBefore);
    if (makeBackup) rmSync(backup, { force: true });
    throw err;
  }
  if (original === 'backup' && existsSync(backup)) console.log(`\nWritten. The file as it was before onscope is kept as ${backup}.`);
  else if (original === 'none') console.log('\nWritten. There was no settings.json before onscope, so there is no backup.');
  else console.log('\nWritten.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    // A run that writes holds the settings lock (beside settings.json; withLock creates the config folder if it is missing, as the write would) from its read to its last write, so a run that fails and rolls
    // back never removes the record or the backup of another run. A dry run writes nothing and takes none.
    if (process.argv.includes('--yes')) withLock(settingsPath(), main);
    else main();
  } catch (err) {
    console.error(`onscope setup: ${err.message}. Nothing was written.`);
    process.exit(1);
  }
}

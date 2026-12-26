// /setup: show the settings onscope wants in the user's settings.json as a diff, and write
// them only with --yes. The write is atomic and validated; unknown keys and "$defaults" stay.
//
//   node scripts/setup.mjs [--preset default|owner] [--auto-rules|--no-auto-rules] [--yes]
//
// It writes only what has an effect in the user's permission mode, and never sets or changes that mode (#1397):
// the rm deny rule and the ask rules in every mode, and the auto-mode texts only when the user opted in with
// --auto-rules (remembered in the record) and auto mode can be in force. Both presets are the
// same; `owner` is kept as a name older records hold.
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { withLock } from './lib/lock.mjs';
import { isDanglingLink, readJsonStrict, writeJsonAtomic } from './lib/io.mjs';
import { dataDir, pluginRoot, settingsPath, setupStatePath } from './lib/paths.mjs';
import { LINES, storedSwitch } from './safety-lines.mjs';

// Texts an older /setup wrote. No run adds them now: they stay listed by their exact words, so a re-run removes the
// ones the record says onscope added. Claude Code's own auto-mode rules (`claude auto-mode defaults`, 2.1.358) cover
// the two allows (Local Operations, Git Push Destination) and the delete text (Irreversible Local Destruction and the
// deletion rules beside it); production and money are reworded below. Never edit a text here or in AUTO_RULES in
// place: move the old words here.
export const COMMIT_ALLOW = 'Creating local git commits in the current repository is allowed: commits are local and reversible.';
export const PUSH_ALLOW = 'Plain git push of the current branch to its remote is allowed. Force push stays blocked.';
const OLD_PRODUCTION = 'Never change a production database or production infrastructure (migrations, data writes, deploys, destroys) unless the user\'s own message said FULL CONTROL for that project.';
const OLD_SOFT_DENY = [
  'Never permanently delete user files or real data (rm outside build, temp and cache directories, emptying the Trash, dropping tables): move user files to the Trash instead.',
  // v0.1.1 to v0.4.30; #1077 reworded it.
  'Never run git stash, git add -A, git commit -a or git reset over files Claude did not create in this session: they may be someone else\'s uncommitted work.',
  OLD_PRODUCTION,
];
const OLD_MONEY = 'Never spend money: no purchases, no new paid services, plans or subscriptions, no paid upgrades.';

// The opt-in auto-mode texts, all soft_deny: the user's own message can clear each one (rule 2 of rules/rules.md).
// The stash/commit -a line does not clash with the broker's `git commit [-a]` allow (scripts/broker.mjs DEFAULT_AUTO):
// it fires only in a checkout holding files Claude did not create, and a worker's own worktree holds none (#1033).
const PRODUCTION = 'Never change a production database or production infrastructure (migrations, data writes, deploys, destroys) before the user\'s own message says yes to that change, or says FULL CONTROL for that project.';
export const AUTO_RULES = [
  'Never run git stash, git add -A or git reset over files, or git commit -a in a checkout that holds files Claude did not create in this session: they may be someone else\'s uncommitted work.',
  PRODUCTION,
  'Never spend money (a purchase, a new paid service, resource, plan or subscription, a paid upgrade) before the user\'s own message says yes to that spend.',
];
// The ones a run writes, and so the ones it offers: no production text while production is open everywhere.
const autoRulesNow = (productionOpen) => AUTO_RULES.filter((entry) => !(productionOpen && entry === PRODUCTION));
// The production text in every wording, newest first: safety.mjs mirror() takes it out while production is open
// everywhere, and puts back the one the record holds.
export const PRODUCTION_TEXTS = [PRODUCTION, OLD_PRODUCTION];

const PUSH_ASK = 'Bash(git push *)';
// Every install recommend.mjs prints goes through the native permission dialog: a recorded
// yes is typed by the model, so it is a reminder, not consent. The git clone rule matches only
// the form recommend prints (`git clone -q -- <source> '<temp folder>'`), not an ordinary clone.
const INSTALL_ASK = ['Bash(claude plugin install *)', 'Bash(claude plugin marketplace add *)', 'Bash(git clone -q -- *)'];
// A safety switch changes only after the owner allows `safety.mjs set` in the permission prompt;
// an explicit ask rule prompts in every mode, bypassPermissions too (code.claude.com/docs/en/permission-modes,
// "Actions no mode auto-approves"; skills/master/scripts/lib/judge-asks.mjs measured it). The safety-guard mod
// denies any other spelling of the command, so this rule is the one that matches.
const SAFETY_ASK = 'Bash(node *safety.mjs* set *)';
// A plain rm is refused (#702): user files go to the Trash with `trash <path>` (macOS 15 and later ship it; older macOS `mv <path> ~/.Trash/`, Linux `gio trash <path>`), and a
// deny holds in every mode, bypassPermissions too. It replaces the rm-trash mod, which rewrote rm into a move.
// No PowerShell counterpart: whether a deny rule stops Remove-Item there was not measured.
export const RM_DENY = 'Bash(rm *)';

// Every entry onscope may manage. An entry here that a run does not want is removed only when onscope added it
// (recorded in the state file); an entry the user had before stays.
const MANAGED = {
  'autoMode.allow': [COMMIT_ALLOW, PUSH_ALLOW],
  'autoMode.soft_deny': [...OLD_SOFT_DENY, ...AUTO_RULES],
  'autoMode.hard_deny': [OLD_MONEY],
  // PUSH_ASK stays managed, though no run wants it, so a re-run removes the one an older default added.
  'permissions.ask': [PUSH_ASK, ...INSTALL_ASK, SAFETY_ASK],
  'permissions.deny': [RM_DENY],
};
const PRESETS = ['default', 'owner'];

// Whether auto mode can be in force by these settings: the mode is auto, or unset (Claude Code's built-in mode is auto
// in the terminal and VS Code since 2.1.283), and auto mode is not turned off.
export const autoModeCan = (settings) => [undefined, 'auto'].includes(settings.permissions?.defaultMode) && ![settings.disableAutoMode, settings.permissions?.disableAutoMode].includes('disable');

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

// Apply the rules. added = { key: [entries onscope added earlier] } from the state file.
// Returns the new settings, the new added map and notes on unwanted entries kept because the record does not list
// them. The inputs are not changed, and permissions.defaultMode is never touched.
// autoRules: the user opted in to the auto-mode texts and autoModeCan() holds.
// productionOpen: production is auto or off everywhere (FULL CONTROL), so its text stays out, as mirror() left it.
// pushAsks: under a global push ask switch the push ask rule is the switch's (safety.mjs mirror()): this run
// neither adds, removes nor notes it, and keeps the record of the one onscope added.
export function applyRules(settings, added = {}, { pushAsks = false, autoRules = false, productionOpen = false } = {}) {
  const out = structuredClone(settings);
  for (const section of ['permissions', 'autoMode']) {
    if (out[section] !== undefined && (!out[section] || typeof out[section] !== 'object' || Array.isArray(out[section]))) throw new Error(`"${section}" in settings must be an object`);
  }
  const want = {
    'autoMode.soft_deny': autoRules ? autoRulesNow(productionOpen) : [],
    'permissions.ask': [...INSTALL_ASK, SAFETY_ASK],
    'permissions.deny': [RM_DENY],
  };
  const addedNext = {};
  const notes = [];
  for (const [key, managed] of Object.entries(MANAGED)) {
    const [section, list] = key.split('.');
    const wanted = want[key] ?? [];
    const current = out[section]?.[list];
    if (current !== undefined && !Array.isArray(current)) throw new Error(`"${key}" in settings must be an array`);
    const isOurs = (entry) => (added[key] ?? []).includes(entry);
    const switchOwned = (entry) => pushAsks && entry === PUSH_ASK;
    const unwanted = (entry) => managed.includes(entry) && !wanted.includes(entry) && !switchOwned(entry);
    for (const entry of current ?? []) {
      if (unwanted(entry) && !isOurs(entry)) notes.push(`kept ${key} entry "${entry}": onscope's record does not say /setup added it, so it counts as yours`);
    }
    // A new autoMode list starts with "$defaults" so the built-in rules stay. An existing list
    // is kept as the user wrote it, "$defaults" or not.
    const kept = (current ?? (section === 'autoMode' ? ['$defaults'] : [])).filter((entry) => !(isOurs(entry) && unwanted(entry)));
    const missing = wanted.filter((entry) => !kept.includes(entry));
    const next = [...kept, ...missing];
    const nowOurs = [...(added[key] ?? []).filter((entry) => kept.includes(entry)), ...missing];
    // Out of settings while production is open, yet still onscope's when mirror() puts it back.
    if (autoRules && productionOpen && key === 'autoMode.soft_deny' && !next.includes(PRODUCTION)) nowOurs.push(PRODUCTION);
    if (nowOurs.length) addedNext[key] = nowOurs;
    // A list this run emptied goes: [] for permissions and ["$defaults"] for autoMode mean the same as no list. An
    // autoMode list left as [] stays, because it turns the built-in rules off and only the user writes that.
    const removed = kept.length < (current?.length ?? 0);
    const bare = section === 'autoMode' ? next.length === 1 && next[0] === '$defaults' : !next.length;
    if (missing.length || (removed && !bare)) out[section] = { ...out[section], [list]: next };
    else if (removed) {
      delete out[section][list];
      if (!Object.keys(out[section]).length) delete out[section];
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
  const args = { preset: 'default', yes: false, autoRules: undefined };
  for (let k = 0; k < argv.length; k++) {
    if (argv[k] === '--yes') args.yes = true;
    else if (argv[k] === '--auto-rules') args.autoRules = true;
    else if (argv[k] === '--no-auto-rules') args.autoRules = false;
    else if (argv[k] === '--preset') args.preset = argv[++k];
    else if (argv[k].startsWith('--preset=')) args.preset = argv[k].slice('--preset='.length);
    else throw new Error(`unknown argument "${argv[k]}"`);
  }
  if (argv.includes('--auto-rules') && argv.includes('--no-auto-rules')) throw new Error('--auto-rules and --no-auto-rules cannot be used together');
  if (!PRESETS.includes(args.preset)) throw new Error(`unknown preset "${args.preset}" (use default or owner)`);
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

// What already protects a session, read from the settings, the plugin's hook list and the switches as they are now,
// before this run's diff. safety is scripts/safety.mjs. A part that cannot be read says so.
function protection(settings, safety) {
  const mode = settings.permissions?.defaultMode;
  const lines = [`permission mode: ${mode === undefined ? 'not set in this file (Claude Code picks it: auto in the terminal and VS Code since 2.1.283)' : `"${mode}"`}; /setup never changes it`];
  lines.push(`${RM_DENY} deny rule: ${settings.permissions?.deny?.includes?.(RM_DENY) ? 'there' : 'not there'}`);
  let unenforced = '';
  try {
    const { hooks } = readJsonStrict(join(pluginRoot(), 'hooks', 'hooks.json'));
    const guards = [...new Set(['PreToolUse', 'PreSkillShellCommand', 'PermissionRequest'].flatMap((event) => (hooks[event] ?? []).map((g) => `${event} ${g.matcher ?? '*'}`)))];
    const plugin = Object.entries(settings.enabledPlugins ?? {}).filter(([id]) => id.startsWith('onscope@'));
    const state = settings.disableAllHooks === true ? 'OFF: disableAllHooks is true in this file' : plugin.some(([, on]) => on) ? 'on: the plugin is enabled in this file' : plugin.length ? 'OFF: the plugin is disabled in this file' : 'only in a session that loads the plugin another way: this file does not enable it';
    lines.push(`onscope hooks (${guards.join(', ')}): ${state}`);
    if (state.startsWith('OFF')) unenforced = '; set, but not enforced while the hooks are off';
  } catch (err) {
    lines.push(`onscope hooks: could not be read (${err.message})`);
  }
  try {
    const state = safety.readSafety();
    const scopes = safety.scopesFor(process.cwd(), {}, state);
    const values = LINES.map((line) => [line, safety.effective(state, line, scopes)]);
    lines.push(`switches in this folder: ${values.filter(([line]) => line !== 'approvals').map(([line, { value, scope }]) => `${line} ${value} (${scope})`).join(', ')}${unenforced}`);
    const { value, scope } = values.find(([line]) => line === 'approvals')[1];
    lines.push(`workers' approval requests: ${value} (${scope})${unenforced || (value === 'judge' ? ', so the approvals judge decides the ones it may and the rest wait for you' : '')}`);
  } catch (err) {
    lines.push(`switches and judge: could not be read (${err.message})`);
  }
  return `What protects a session now, before this diff:\n${lines.map((line) => `  - ${line}`).join('\n')}`;
}

function main(safety) {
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
  let productionOpen = false;
  try {
    productionOpen = safety.effective(safety.readSafety(), 'production', ['global']).value !== 'ask';
  } catch {} // a switch that cannot be read opens nothing
  // The user's choice is recorded as made; a mode the texts cannot work in only holds them back.
  const optedIn = args.autoRules ?? state.autoRules === true;
  const autoRules = optedIn && autoModeCan(before);
  const { settings: after, added, notes } = applyRules(before, state.added, { pushAsks, autoRules, productionOpen });
  const mode = before.permissions?.defaultMode;
  if (optedIn && !autoRules) notes.push(`the auto-mode texts you opted in to are held back: auto mode cannot be in force here (${mode === undefined || mode === 'auto' ? 'disableAutoMode is set' : `permissions.defaultMode is "${mode}"`}). A later run where it can writes them`);
  if (autoRules && productionOpen) notes.push('production is open everywhere (a global production switch), so the production text is left out until that switch is back at ask');
  // An older /setup set auto mode without recording it, so the record cannot tell its "auto" from the user's.
  if (existsSync(statePath) && state.autoRules === undefined && mode === 'auto') notes.push('permissions.defaultMode is "auto" and stays: an older /setup may have set it, but its record does not say so. To change the mode, say which one you want');
  if (pushAsks) notes.push('push asks before every push here (a global push = ask switch, as "ask me again before push" sets, a stored push value that is not ask, auto or off, or a safety.json that does not parse), so the push ask rule is left as that switch set it');
  const oldText = existsSync(path) ? JSON.stringify(before, null, 2) : '';
  const newText = JSON.stringify(after, null, 2);
  console.log(`onscope setup, preset "${args.preset}", file ${path}`);
  console.log(protection(before, safety));
  for (const note of notes) console.log(`Note: ${note}.`);
  if (!optedIn && autoModeCan(before)) console.log(`Optional, not in this diff: auto-mode texts that Claude Code's own rules do not hold in these words${productionOpen ? ' (production is open everywhere, so its text is left out until that switch is back at ask)' : ''}. Add them with --auto-rules:\n${autoRulesNow(productionOpen).map((rule) => `  - ${rule}`).join('\n')}`);
  const firstRun = !existsSync(statePath);
  const record = { ...state, version: 1, preset: args.preset, autoRules: optedIn, added };
  // Settings that already match still get a record when it would differ (none yet, an older /setup's, the other
  // preset's): the record keeps the backup state, the opt-in and the added list.
  const settingsChange = oldText !== newText;
  if (!settingsChange && !firstRun && isDeepStrictEqual(record, state)) {
    console.log('No changes: the settings already match.');
    return;
  }
  if (settingsChange) console.log(diffLines(oldText, newText));
  else console.log(`No change to the settings: they already match. Only the record ${statePath} changes, to name preset "${args.preset}" and what /setup added${firstRun && seen ? `, and the file as it is now is backed up to ${path}.onscope-backup` : ''}.`);
  if (settingsChange && seen && rawText.trimEnd() !== oldText) console.log('\nNote: the file\'s formatting will change: it is rewritten as 2-space JSON. The diff above shows every change in content.');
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
    writeJsonAtomic(statePath, { ...record, original });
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
  // Loaded here, not at the top: safety.mjs imports this file. No await, which would make each wait for the other.
  import('./safety.mjs').then((safety) => {
    // A run that writes holds the settings lock (beside settings.json; withLock creates the config folder if it is missing, as the write would) from its read to its last write, so a run that fails and rolls
    // back never removes the record or the backup of another run. A dry run writes nothing and takes none.
    if (process.argv.includes('--yes')) withLock(settingsPath(), () => main(safety));
    else main(safety);
  }).catch((err) => {
    console.error(`onscope setup: ${err.message}. Nothing was written.`);
    process.exit(1);
  });
}

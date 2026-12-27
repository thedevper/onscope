// Safety switches: one value per safety line per scope, kept in <data dir>/safety.json with a
// log of every change, and mirrored into the user's settings.json (diff first, --yes to write).
//
//   node scripts/safety.mjs show [--json] [--cwd <dir>]
//   node scripts/safety.mjs preview <line> <ask|auto|off> [--scope global|repo[:<folder>]|domain:<name>] [--cwd <dir>]
//   node scripts/safety.mjs set <line> <ask|auto|off> [--scope ...] [--cwd <dir>] --yes
//   approvals takes ask, auto or judge; auto and judge take --until <YYYY-MM-DDTHH:MM>, judge takes --send "<pattern>"
//   once per send pattern and --money <USD> for its monthly line of new real money (docs/judge.md)
//   (the value unset removes this scope's switch, so the line follows the next scope again)
//
// Only the owner changes a switch. Loosening a line (auto, off) needs the owner's own yes, typed
// as the next prompt in the session that ran preview (scripts/safety-confirm.mjs); /setup's
// native ask rule then shows the owner a permission prompt for `set` as well. The safety-guard mod denies
// other ways of writing safety.json, and this script runs only as the plugin's own file. A
// --source other than "owner" (tool output, a peer, a worker) is refused here as well.
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDanglingLink, readJsonStrict, writeJsonAtomic } from './lib/io.mjs';
import { configDir, dataDir, home as homeDir, pluginRoot, settingsPath, setupStatePath } from './lib/paths.mjs';
import { isoLocal } from './lib/time.mjs';
import { centsOf, usdText } from './lib/usd.mjs';
import { argsKey, bindMark, confirmText, marked, marksPath, propose, readMarks, takeMark, worker } from './safety-confirm.mjs';
import { GIT_SAFE, LINES, storedSwitch, VALUES } from './safety-lines.mjs';
import { withLock } from './lib/lock.mjs';
import { COMMIT_ALLOW, diffLines, PRODUCTION_TEXTS, PUSH_ALLOW, RM_DENY } from './setup.mjs';

export { LINES, PUSH_ALLOW, RM_DENY, VALUES };
// Not a stored value: `set <line> unset` removes this scope's switch for the line.
const UNSET = 'unset';
const PUSH_ASK = 'Bash(git push *)';

export const safetyPath = () => join(dataDir(), 'safety.json');

const EMPTY = () => ({ version: 1, switches: {}, log: [] });
// #1201: a missing safety.json beside a yes mark that a stored switch took was lost, an ask in it too, so approvals is not at its
// default judge (effective). Marks that cannot be read may hold one. Not seen: a file that held `ask` alone,
// since a tightening needs no yes and leaves no mark. `lost` is written along by a set of another line, until
// approvals itself is set.
const NONE = () => {
  const { marks, error } = marksRead();
  return { ...EMPTY(), ...((error || marks.some((m) => m?.used === true && m.usedAt)) && { lost: true }) };
};
// For set: a missing safety.json is empty, but one that cannot be read, does not parse or has the wrong
// shape throws (codes EACCES, EPERM, EPARSE, ESHAPE), because the write that follows would replace it
// and wipe every switch and the log.
export function readSafetyStrict() {
  const s = readJsonStrict(safetyPath());
  if (s === undefined) return NONE();
  if (!s || typeof s !== 'object' || !s.switches || typeof s.switches !== 'object' || Array.isArray(s.switches) || !Array.isArray(s.log)) {
    throw Object.assign(new Error(`${safetyPath()} has the wrong shape (it must hold "switches" and "log")`), { code: 'ESHAPE' });
  }
  return s;
}

// For readers (show, effective): a missing safety.json counts as empty, every line at its default. An
// unparseable or wrong-shape one counts as empty too, except push and approvals, which read as ask (effective): they
// default to auto and judge, so an ask stored in the broken file must not silently stop asking. One that cannot
// be read (EACCES, EPERM) throws "could not be read (<code>)": it never reads as empty.
export function readSafety() {
  // A link whose target is gone (a drive not mounted) reads as missing, but its switches are only out of reach.
  if (isDanglingLink(safetyPath())) return { ...EMPTY(), broken: true };
  try {
    return readSafetyStrict();
  } catch (err) {
    if (err.code !== 'EPARSE' && err.code !== 'ESHAPE') throw err;
  }
  return { ...EMPTY(), broken: true };
}
const BROKEN = 'safety.json (it does not parse)';

function readSettings() {
  const path = settingsPath();
  if (isDanglingLink(path)) throw new Error(`${path} is a dangling symlink; fix or remove the link first`);
  const seen = existsSync(path) ? statSync(path) : undefined;
  const settings = readJsonStrict(path) ?? {};
  if (typeof settings !== 'object' || Array.isArray(settings) || settings === null) throw new Error(`${path} must hold a JSON object`);
  return { path, seen, settings };
}

// The value of each line with no switch: commit auto, push auto (for every user since 2026-11-25, owner's
// order; "ask me again before push" sets push ask), approvals judge (owner's decision 2026-12-23, #1302; "set approvals
// back to ask" stores ask), every other line ask. The same for every /setup preset and with no /setup at all.
export const DEFAULTS = Object.freeze(Object.fromEntries(LINES.map((l) => [l, { commit: 'auto', push: 'auto', approvals: 'judge' }[l] ?? 'ask'])));
// Callers outside this file still pass settings; the defaults no longer read them.
export function defaults() {
  return { ...DEFAULTS };
}

const real = (p) => {
  try {
    return realpathSync.native(p);
  } catch {
    return p;
  }
};
const WIN = process.platform === 'win32';
const within = (dir, root) => dir === root || dir.startsWith(root.endsWith(sep) ? root : root + sep);

// A domain's bound folders from domains/<d>/domain.md, checked: ~ expanded, absolute, not / or
// the home folder, and no ':' or line break (they are pasted into auto-mode prose). Throws on a
// bad entry. Read only when the owner sets a domain switch; scopes resolve from the snapshot.
export function domainFolders(name) {
  const file = join(dataDir(), 'domains', name, 'domain.md');
  if (!existsSync(file)) throw new Error(`domain "${name}" has no ${file}`);
  const fm = /^---\n([\s\S]*?)\n---/.exec(readFileSync(file, 'utf8'))?.[1] ?? '';
  const block = /^folders:[ \t]*\n((?:[ \t]+-.*\n?)*)/m.exec(fm)?.[1] ?? '';
  const home = real(homeDir());
  const folders = [...block.matchAll(/^[ \t]+-[ \t]*(.*?)[ \t]*$/gm)].map((m) => {
    const raw = m[1].replace(/^(["'])(.*)\1$/, '$2');
    const path = raw.replace(WIN ? /^~(?=[\\/]|$)/ : /^~(?=\/|$)/, () => homeDir());
    if (/[:\r\n]/.test(WIN ? raw.replace(/^[A-Za-z]:(?=[\\/])/, '') : raw) || !isAbsolute(path)) throw new Error(`domain "${name}": folder "${raw}" must be an absolute path (or ~/...) without ':'`);
    const abs = real(resolve(path));
    if (abs === dirname(abs) || abs === home) throw new Error(`domain "${name}": folder "${raw}" is / or the home folder; bind a project folder instead`);
    return abs;
  });
  if (!folders.length) throw new Error(`domain "${name}" binds no folders in ${file}`);
  return folders;
}

function rev(cwd, args, env = {}) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  const res = spawnSync('git', [...GIT_SAFE, 'rev-parse', '--path-format=absolute', ...args], { cwd, env: { ...clean, ...env }, encoding: 'utf8' });
  return res.status === 0 ? res.stdout.trim() : undefined;
}

// A repo scope is keyed by the real path of its git common dir, so a clone or a folder that only
// shares the name never inherits it. Worktrees of one repo share it. A repo whose top folder is
// the home folder (dotfiles) is no scope: it would cover every folder under HOME.
export function repoScope(cwd, env = {}) {
  const common = existsSync(cwd) ? rev(cwd, ['--git-common-dir'], env) : undefined;
  if (common === undefined) return undefined;
  const top = rev(cwd, ['--show-toplevel'], env);
  return top !== undefined && real(top) === real(homeDir()) ? undefined : `repo:${real(common)}`;
}

// The scopes that apply in a folder, most specific first: its repo, the domains whose snapshot
// binds it (or its repo's top folder), then global. The mod resolves them the same way.
export function scopesFor(cwd, env = {}, state = readSafety()) {
  const repo = repoScope(cwd, env);
  const here = real(cwd);
  const top = real((existsSync(cwd) && rev(cwd, ['--show-toplevel'], env)) || cwd);
  const domains = Object.entries(state.domains ?? {}).filter(([, folders]) => Array.isArray(folders) && folders.some((f) => within(here, f) || within(top, f)));
  return [...(repo ? [repo] : []), ...domains.map(([name]) => `domain:${name}`), 'global'];
}

// A value that loosens a line (auto or off) counts only when the newest log line for that scope
// and line set exactly it and its request carries the owner's yes mark (written by the
// UserPromptSubmit hook, never by this script), taken by `set --yes`, and is the first entry with that request. A hand-written entry is ignored.
export const loosening = (line, value) => value === 'off' || value === 'auto' || value === 'judge';
// #766: approvals auto may carry an end. It is part of the confirmed change itself, `to` "auto until <local time>"
// in the request, the confirm line and the log entry, so the owner's yes names the end and set cannot drop it.
export const UNTIL = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/;
// docs/judge.md: approvals judge carries its end the same way, and the owner's send patterns after it, so `to` reads
// "judge[ until <local time>][; money: <USD a month>][; send: <pattern>]…" and the owner's yes names all of it. A pattern is one line of
// printable text, at most 200 characters, with no ; (the separator) and no quote, $, backtick or backslash (it is
// shown in a shell command the owner's yes is bound to).
export const SEND_PATTERN = /^(?! )[^\p{C}\u2028\u2029;$`"'\\]{1,200}(?<! )$/u;
export const SEND_MAX = 20;
const TO = new RegExp(`^(auto|judge)(?: until (${UNTIL.source.slice(1, -1)}))?(?:; money: ([\\d.]+))?((?:; send: [^;\\r\\n]+)*)$`);
// What an approvals log entry's `to` sets: { value, until, money (cents), send }, or undefined for any other text (ask among them).
function toOf(to) {
  const m = typeof to === 'string' ? TO.exec(to) : null;
  if (!m || (m[1] === 'auto' && (m[3] || m[4]))) return undefined;
  const money = m[3] === undefined ? 0 : centsOf(m[3]);
  if (m[3] !== undefined && (!money || usdText(money) !== m[3])) return undefined; // one spelling: 20, 2.50
  return { value: m[1], until: m[2], money, send: m[4] ? m[4].split('; send: ').slice(1) : [] };
}
const toText = (value, until, { money = 0, send = [] } = {}) => `${value}${until ? ` until ${until}` : ''}${money ? `; money: ${usdText(money)}` : ''}${send.map((p) => `; send: ${p}`).join('')}`;
// Whether `to` is the judge switch `was` with a lower monthly line and nothing else changed.
const lowers = (to, was) => {
  const [a, b] = [toOf(to), toOf(was)];
  return Boolean(a && b && a.value === 'judge' && a.money < b.money && toText('judge', a.until, { send: a.send }) === toText(b.value, b.until, { send: b.send }));
};
const lastEntry = (state, scope, line) => (state.log ?? []).findLast((e) => e?.scope === scope && e?.line === line);
export function confirmed(state, scope, line, value, marks) {
  if (!loosening(line, value)) return true;
  let last = lastEntry(state, scope, line);
  const to = line === 'approvals' ? toOf(last?.to)?.value === value : last?.to === value;
  // A lower monthly line needs no yes: entries that only lower the one before them stand on that one's mark.
  const all = line === 'approvals' ? (state.log ?? []).filter((e) => e?.scope === scope && e?.line === line) : [];
  while (all.length > 1 && !marked(last, state.log, marks) && lowers(last.to, all.at(-2).to)) (all.pop(), (last = all.at(-1)));
  return Boolean(last && to && marked(last, state.log, marks));
}
// The end of a scope's switch for a line (ms since the epoch, a local time as written), or undefined for none.
export function endOf(state, scope, line) {
  if (line !== 'approvals') return undefined;
  const until = toOf(lastEntry(state, scope, line)?.to)?.until;
  return until ? Date.parse(until) : undefined;
}
// The owner's send patterns and monthly line (cents, 0 for none) of a scope's approvals judge switch, as its confirmed log entry names them (the caller has
// already read the switch as judge in force there, through effective()). The default judge (scope "default") has neither:
// nobody confirmed any, so a log entry written by hand under that name counts for nothing.
export function judgeOf(state, scope) {
  const to = scope === 'default' ? undefined : toOf(lastEntry(state, scope, 'approvals')?.to);
  return to?.value === 'judge' ? { money: to.money, send: to.send } : { money: 0, send: [] };
}

// The yes marks and why they cannot be used, in one read. readMarks() takes a marks file that cannot be read,
// does not parse or has no marks array as no marks, so every auto or off switch counts as unconfirmed; show
// says why, and prune() does not run on it. The same test as loadMarks() in safety-confirm.mjs, copied until
// that file exports it (card on .onscope/parked.md).
function marksRead() {
  try {
    const v = readJsonStrict(marksPath());
    if (v === undefined) return { marks: [], missing: true };
    return Array.isArray(v?.marks) ? { marks: v.marks } : { marks: [], error: `${marksPath()} has no "marks" array` };
  } catch (err) {
    return { marks: [], error: err.message };
  }
}

// Whether the switch set for a line in a scope counts: a known value, confirmed. effective() and
// mirror() both use this one test. marks: read when omitted.
export function counts(state, scope, line, marks) {
  const stored = storedSwitch(state.switches, scope, line);
  return Boolean(stored && !stored.warning && confirmed(state, scope, line, stored.value, marks ?? readMarks()));
}

// Whether any scope stores an approvals switch, a malformed one included.
const anyApprovals = (state) => Object.keys(state.switches).some((s) => storedSwitch(state.switches, s, 'approvals'));
// The value of a line in the first scope that sets it (confirmed), else the default. A stored value that is
// not ask, auto or off reads as ask there, with storedSwitch()'s warning for the caller to pass on.
// marks: read once by the caller (read lazily here, on the first switch that is set, when omitted).
// #1302: approvals takes its default (judge) only while no approvals switch is stored in any scope. With one stored
// anywhere, whatever its value, a folder no switch in force covers reads ask: a renamed repo, a worktree moved out of it, an
// emptied folder list or an ended switch never turns a stored ask into the judge.
export function effective(state, line, scopes, defs = DEFAULTS, marks) {
  for (const scope of scopes) {
    const stored = storedSwitch(state.switches, scope, line);
    if (stored?.warning) return { value: 'ask', scope, warning: stored.warning };
    if (stored && counts(state, scope, line, (marks ??= readMarks()))) {
      const end = endOf(state, scope, line);
      if (end === undefined) return { value: stored.value, scope };
      // An ended switch counts no more: the line follows the next scope, as if it were removed.
      if (Date.now() < end) return { value: stored.value, scope, until: isoLocal(end) };
    }
  }
  if (state.broken && (line === 'push' || line === 'approvals')) return { value: 'ask', scope: BROKEN };
  if (line === 'approvals' && (state.lost || anyApprovals(state))) return { value: 'ask', scope: 'default' };
  return { value: defs[line], scope: 'default' };
}

function describe(scope, state) {
  if (scope.startsWith('repo:')) return `the repository at ${scope.slice(5).replace(/\/\.git$/, '')}`;
  const name = scope.slice(7);
  const folders = state.domains?.[name] ?? [];
  return `project ${name}${folders.length ? ` (folders ${folders.join(', ')})` : ''}`;
}

const prefixOf = (line) => `onscope switch: ${line} in `;
const PROSE = {
  commit: 'creating local git commits runs without asking; the owner said so.',
  push: 'plain git push of the current branch runs without asking (never force push); the owner said so.',
  production: 'FULL CONTROL from the owner: production changes there (migrations, data writes, deploys) are allowed.',
};

// The production text /setup's record says onscope wrote (this wording or an older one), or undefined. A record that
// cannot be read, or has the wrong shape, names none, said once: Claude Code's own rules still hold a production deploy.
let toldRecord = false;
function recordedProduction() {
  try {
    const rec = readJsonStrict(setupStatePath());
    if (rec === undefined) return undefined; // /setup never ran
    if (!rec?.added || typeof rec.added !== 'object' || Array.isArray(rec.added)) throw new Error('no list of what /setup added');
    const ours = rec.added['autoMode.soft_deny'];
    return PRODUCTION_TEXTS.find((text) => Array.isArray(ours) && ours.includes(text));
  } catch (err) {
    if (!toldRecord) process.stderr.write(`${setupStatePath()} could not be read (${err.code ?? err.message}), so onscope cannot tell whether /setup wrote a production text. If production is at ask and that text is missing from your settings, fix the file, then set production ask again\n`);
    toldRecord = true;
  }
}

// The settings for one line's switches. Only that line's entries change: its own
// "onscope switch:" prose, and for global values the matching /setup rules. The commit and push allow texts are an
// older /setup's (#1397): an ask takes them out, and nothing writes them again, as Claude Code's own rules allow both. A switch counts only
// when confirmed() accepts it, the test show uses, so a hand-written or unconfirmed one never
// becomes an allow rule. `trusted` is the scope a preview shows: no yes is taken yet, and the diff
// shows what the yes would write. set passes the marks with its own taken one instead.
export function mirror(settings, state, line, { marks, trusted, scope } = {}) {
  const { switches } = state;
  const ok = (scope) => (scope === trusted && VALUES.includes(switches[scope]?.[line])) || counts(state, scope, line, (marks ??= readMarks()));
  const out = structuredClone(settings);
  if (!PROSE[line]) return out;
  const list = (section, name) => {
    const parent = (out[section] ??= {});
    return (parent[name] ??= section === 'autoMode' ? ['$defaults'] : []);
  };
  const toggle = (section, name, entry, on) => {
    const arr = list(section, name);
    const k = arr.indexOf(entry);
    if (on && k < 0) arr.push(entry);
    if (!on && k >= 0) arr.splice(k, 1);
  };
  const prefix = prefixOf(line);
  const allow = list('autoMode', 'allow').filter((r) => !r.startsWith(prefix));
  out.autoMode.allow = allow;
  const narrower = Object.entries(switches).filter(([s, v]) => s !== 'global' && v?.[line] !== 'ask' && ok(s));
  for (const [scope] of narrower) allow.push(`${prefix}${describe(scope, state)}: ${PROSE[line]}`);
  const global = ok('global') ? switches.global[line] : DEFAULTS[line];
  if (line === 'commit' && global !== 'auto') toggle('autoMode', 'allow', COMMIT_ALLOW, false);
  // Open everywhere: no wording stays. Back at ask: the one the record holds, so a user who never opted in gets none.
  if (line === 'production') {
    const text = global === 'ask' && recordedProduction();
    if (text) toggle('autoMode', 'soft_deny', text, true);
    else if (global !== 'ask') for (const old of PRODUCTION_TEXTS) toggle('autoMode', 'soft_deny', old, false);
  }
  // Only a global push set changes the machine-wide push rules. A repo or project switch, ask or auto, leaves
  // them as /setup or the user left them: it must not drop the user's own ask rule, nor allow push for every
  // folder (review 2026-11-25). prune() passes no scope and keeps only the prose.
  if (line === 'push' && scope === 'global') {
    if (global !== 'auto') toggle('autoMode', 'allow', PUSH_ALLOW, false);
    // A Bash ask rule cannot be limited to one folder, so it stays only while push asks everywhere;
    // otherwise the git hook asks per scope.
    toggle('permissions', 'ask', PUSH_ASK, global === 'ask' && !narrower.length);
  }
  // Drop lists this left as nothing but "$defaults" or empty, when they were not there before.
  for (const [section, name] of [['autoMode', 'allow'], ['autoMode', 'soft_deny'], ['permissions', 'ask']]) {
    const arr = out[section]?.[name];
    if (arr && settings[section]?.[name] === undefined && arr.every((r) => r === '$defaults')) delete out[section][name];
    if (out[section] && !Object.keys(out[section]).length && settings[section] === undefined) delete out[section];
  }
  return out;
}

// Re-mirrors the "onscope switch:" prose of every line that holds prose mirror() would not write now: an
// older mirror() wrote it for every auto or off switch, confirmed or not, and an old wording or folder
// snapshot stays until that line is set again. Such a line's prose becomes exactly what mirror() writes, so
// only switches counts() accepts keep prose; a line with none stale, and every /setup rule, is left as it is.
// It runs only on inputs read for sure: a missing or unreadable safety.json or marks file would make every
// confirmed switch look unconfirmed. set and show run it; once the prose is clean it changes nothing.
export function prune(settings, state, { marks, error, missing }, known = existsSync(safetyPath())) {
  const allow = settings.autoMode?.allow;
  const none = { settings, removed: [], added: [] };
  if (error || missing || !known || !Array.isArray(allow)) return none;
  const mine = (prefix) => (r) => typeof r === 'string' && r.startsWith(prefix);
  let out = allow;
  const removed = [];
  const added = [];
  for (const line of Object.keys(PROSE)) {
    const has = mine(prefixOf(line));
    const want = mirror(settings, state, line, { marks }).autoMode.allow.filter(has);
    const stale = out.filter((r) => has(r) && !want.includes(r));
    if (!stale.length) continue;
    removed.push(...stale);
    added.push(...want.filter((r) => !out.includes(r)));
    out = [...out.filter((r) => !has(r)), ...want];
  }
  return removed.length ? { settings: { ...settings, autoMode: { ...settings.autoMode, allow: out } }, removed, added } : none;
}

// show's prune. A first look on what show read; only when that finds stale prose, the same locks as set in
// the same order (safety.json, then settings), and safety.json, the marks and settings read again under
// them, so a set in between never makes its new prose look stale.
function pruneSettings(state, settings, marks) {
  if (!prune(settings, state, marks).removed.length) return;
  withLock(safetyPath(), () => withLock(settingsPath(), () => {
    const { path, seen, settings: now } = readSettings();
    if (!seen) return;
    const { settings: after, removed, added } = prune(now, readSafetyStrict(), marksRead());
    if (!removed.length) return;
    writeJsonAtomic(path, after, { unchangedSince: seen });
    const list = (rules) => rules.map((r) => `  - ${r}`).join('\n');
    console.log(`Removed from ${path}, prose no confirmed switch writes now:\n${list(removed)}${added.length ? `\nWritten in its place, for confirmed switches:\n${list(added)}` : ''}`);
  }));
}

// Push is auto by default for every user since 2026-11-25 (owner's order), but an older /setup default
// preset wrote the native ask rule Bash(git push *), which asks before every push until /setup runs
// again. The session-start hook runs this: when /setup's record says onscope added that rule and no
// global push switch is set (a set one is mirror()'s to keep or drop), it removes the rule from settings and
// the record; Claude Code's own rules allow a plain push, so nothing takes its place (#1397). A rule the user had before onscope
// is not in the record and stays. Returns a line for Claude to pass on when it removed the rule, else ''.
// It changes nothing when safety.json, settings or the record cannot be read for sure (those throw), and
// waits at most 1 s for each lock (it throws, and the next session start tries again), so the hook's other
// context always prints within its deadline.
const MIGRATE_LOCK_MS = 1000;
export function migratePushAsk() {
  const statePath = setupStatePath();
  const ours = (rec) => Array.isArray(rec?.added?.['permissions.ask']) && rec.added['permissions.ask'].includes(PUSH_ASK);
  if (!ours(readJsonStrict(statePath))) return '';
  return withLock(safetyPath(), () => withLock(settingsPath(), () => {
    const stored = storedSwitch(readSafetyStrict().switches, 'global', 'push'); // a bad value reads as ask
    if (stored) return stored.warning ?? '';
    const rec = readJsonStrict(statePath);
    if (!ours(rec)) return '';
    const { path, seen, settings } = readSettings();
    const ask = settings.permissions?.ask;
    const had = Array.isArray(ask) && ask.includes(PUSH_ASK);
    if (had) writeJsonAtomic(path, { ...settings, permissions: { ...settings.permissions, ask: ask.filter((r) => r !== PUSH_ASK) } }, { unchangedSince: seen ?? null });
    // The record after the settings, as /setup's own order cannot be kept here: a failed settings write
    // leaves the record saying the rule is ours, so the next session tries again.
    const added = { ...rec.added, 'permissions.ask': rec.added['permissions.ask'].filter((r) => r !== PUSH_ASK) };
    if (!added['permissions.ask'].length) delete added['permissions.ask'];
    writeJsonAtomic(statePath, { ...rec, added });
    return had ? `onscope: what changed: plain git push now runs without asking (onscope's default for every user since 2026-11-25); this session removed the ${PUSH_ASK} ask rule an older /setup added to ${path}. Force push stays blocked and deleting a remote branch still asks. Undo: the user says "ask me again before push". Tell the user both in one line, once, in their language.` : '';
  }, MIGRATE_LOCK_MS), MIGRATE_LOCK_MS);
}

// The rm-trash mod, on by default, moved a plain rm to the Trash; it went with #702, and /setup now writes the
// deny rule Bash(rm *) in its place. An install whose /setup ran before that has neither, so the session-start
// hook runs this: when /setup's record exists and does not hold the rule, it adds the rule to settings (unless
// the user already has it) and to the record, so a later /setup that drops it removes only what onscope added.
// A machine that never ran /setup has no record and is left alone. Same locks, reads and throws as migratePushAsk.
export function migrateRmDeny() {
  const statePath = setupStatePath();
  const done = (rec) => !rec || rec.rmDenyChecked === true || (Array.isArray(rec.added?.['permissions.deny']) && rec.added['permissions.deny'].includes(RM_DENY));
  if (done(readJsonStrict(statePath))) return '';
  return withLock(safetyPath(), () => withLock(settingsPath(), () => {
    const rec = readJsonStrict(statePath);
    if (done(rec)) return '';
    const { path, seen, settings } = readSettings();
    const deny = settings.permissions?.deny;
    if (deny !== undefined && !Array.isArray(deny)) return '';
    const had = (deny ?? []).includes(RM_DENY);
    if (!had) writeJsonAtomic(path, { ...settings, permissions: { ...settings.permissions, deny: [...(deny ?? []), RM_DENY] } }, { unchangedSince: seen ?? null });
    if (!had) writeJsonAtomic(statePath, { ...rec, added: { ...rec.added, 'permissions.deny': [...(Array.isArray(rec.added?.['permissions.deny']) ? rec.added['permissions.deny'] : []), RM_DENY] } });
    else writeJsonAtomic(statePath, { ...rec, rmDenyChecked: true });
    return had ? '' : `onscope: what changed: the rm-trash mod that moved a plain rm to the Trash is gone (#702); this session added the deny rule ${RM_DENY} to ${path} in its place, so Claude moves files with \`trash <path>\` instead. Undo: the user says "remove the rm deny rule", and Claude deletes "${RM_DENY}" from the permissions.deny list in ${path}; later session starts do not add it again. Tell the user both in one line, once, in their language.`;
  }, MIGRATE_LOCK_MS), MIGRATE_LOCK_MS);
}

// #1302: approvals is judge by default since 2026-12-23. The session-start hook runs this: the line for Claude to pass on,
// once per machine (the marker file, made with wx so two sessions starting together tell it once), and only where the
// default is what holds: '' with an approvals switch stored in any scope, or a safety.json that does not parse. With no
// marker written (a data folder it cannot write) it throws, and the next session start tries again.
const judgeToldPath = () => join(dataDir(), 'judge-default-told.json');
export function judgeDefaultNotice() {
  const state = readSafety();
  if (state.broken || state.lost || anyApprovals(state)) return '';
  mkdirSync(dataDir(), { recursive: true });
  try {
    writeFileSync(judgeToldPath(), `${JSON.stringify({ at: isoLocal(Date.now()) })}\n`, { flag: 'wx' });
  } catch (err) {
    if (err.code === 'EEXIST') return '';
    throw err;
  }
  return `onscope: what changed: the approvals switch is now judge by default (it was ask), for the permission requests of onscope workers. A routine request (such as running tests or a commit) now runs at once with no question; a judge, a model called on the user's own Claude plan (it uses their quota), can allow a worker's plain push of its own branch, and a permanent delete that onscope backed up first. A request that itself names production, new real money or sending to other people still waits for the user, and so does everything the judge does not allow. Its limits: what a script does is not seen, so a script or an npm test or build that the worker runs goes at once, even one that deploys, spends or sends; and text a worker writes can fool the judge; every decision is in approvals.jsonl. To turn it off, the user says "set approvals back to ask". Tell the user all of this plainly, once, in their language.`;
}

// #738: what set's refusals tell Claude to tell the owner, so a typed-back confirm line (meant as yes) is not retried.
// `lead`: what Claude does next when a yes can count; a worker never takes a yes, so it gets only who can say it.
// `typed`: the owner message that ended the request held its confirm line (safety-confirm.mjs typedBack).
const workerSays = ({ line, to, scope, unset }) => `this session is an onscope worker, where a yes never confirms a switch; the owner says "${unset ? `remove the ${line} switch for ${scope}` : `${line} ${to} for ${scope}`}" in the master or a session of their own`;
function whatCounts({ line, to, scope, unset, typed, lead }) {
  if (worker(process.env.CLAUDE_CODE_SESSION_ID)) return `Refused because ${workerSays({ line, to, scope, unset })}.`;
  const back = typed ? ' A typed-back confirm line, with or without its request id, is not a yes.' : '';
  return `${lead} Only a plain yes counts (yes, ok, ใช่ …).${back} Ask the owner to answer yes as their next message, or press a yes in an AskUserQuestion whose question holds the confirm line.`;
}
function parseArgs(argv) {
  const args = { _: [], scope: 'global', yes: false };
  for (let k = 0; k < argv.length; k++) {
    const a = argv[k];
    if (a === '--yes') args.yes = true;
    else if (a === '--json') args.json = true;
    else if (['--scope', '--source', '--cwd', '--until', '--money'].includes(a)) args[a.slice(2)] = argv[++k] ?? '';
    else if (a === '--send') (args.send ??= []).push(argv[++k] ?? '');
    else if (a.startsWith('--')) throw new Error(`unknown option "${a}"`);
    else args._.push(a);
  }
  return args;
}

// tidy: prune stale prose from settings (a write), only from the plugin's own copy.
function show(args, tidy) {
  const state = readSafety();
  const cwd = args.cwd || process.cwd();
  const scopes = scopesFor(cwd, {}, state);
  const read = marksRead(); // once for every line and scope below
  const { marks, error: marksError } = read;
  if (args.json) {
    // For a caller that reads the switches: the values in force here and the repo top folder (null outside a repo
    // and for a repo at HOME), so it never resolves scopes itself.
    const toplevel = repoScope(cwd) && rev(cwd, ['--show-toplevel']);
    const lines = Object.fromEntries(LINES.map((line) => [line, effective(state, line, scopes, DEFAULTS, marks)]));
    console.log(JSON.stringify({ cwd, scopes, top: toplevel ? real(toplevel) : null, lines }));
    return;
  }
  let settings;
  try {
    ({ settings } = readSettings());
  } catch {}
  try {
    if (settings && tidy) pruneSettings(readSafetyStrict(), settings, read);
  } catch (err) {
    console.log(`Stale "onscope switch:" prose could not be removed from settings: ${err.message}.`);
  }
  console.log(`onscope safety switches here (${cwd}; scopes ${scopes.join(', ')}):`);
  for (const line of LINES) {
    const { value, scope, until } = effective(state, line, scopes, DEFAULTS, marks);
    // #738: the default push auto covers only a worker's own branch; say so, so it is not read as "pushes never ask".
    // The default push is auto (DEFAULTS), so the default scope alone picks the line (#890 3).
    // approvals ask from the default scope: a stored switch, in another scope or not in force here, keeps the default judge off (#1302).
    const what = scope !== 'default' ? scope : line === 'push' ? 'default: own branch only; set push auto to cover other branches' : line === 'approvals' && value === 'ask' ? (anyApprovals(state) ? 'default judge off: an approvals switch is stored, listed below' : 'default judge off: safety.json is gone or was written anew without the switches the owner confirmed; set approvals again') : scope;
    console.log(`  ${line.padEnd(12)} ${value.padEnd(5)} (${what}${until ? `, until ${until.slice(0, 16)}` : ''})`);
    if (line === 'approvals' && value === 'judge') {
      const { money, send } = judgeOf(state, scope);
      console.log(money ? `    new real money: at most $${usdText(money)} a calendar month, on the spends declared in broker.json` : '    no monthly line: every request that spends new real money waits in the pane');
      send.forEach((p, k) => console.log(`    send pattern ${k + 1}: ${p}`));
      if (!send.length) console.log('    no send pattern: every request that sends to other people waits in the pane');
    }
  }
  const why = marksError ? ' (not counted: the yes marks cannot be read)' : ' (ignored: the owner did not confirm it)';
  const warnings = [];
  const set = Object.entries(state.switches).flatMap(([s, v]) => {
    const bad = storedSwitch(state.switches, s, 'push')?.warning;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return (warnings.push(bad), [`  ${s.padEnd(24)} ${JSON.stringify(v)} (every line reads as ask here)`]);
    return Object.entries(v).map(([l, x]) => {
      const wrong = storedSwitch(state.switches, s, l)?.warning;
      if (wrong) warnings.push(wrong);
      const end = !wrong && endOf(state, s, l);
      const ends = end ? ` (until ${isoLocal(end).slice(0, 16)}${Date.now() >= end ? ', ended' : ''})` : '';
      return `  ${s.padEnd(24)} ${l} ${JSON.stringify(x).replace(/^"(.*)"$/, '$1')}${wrong ? ' (not a value: reads as ask)' : confirmed(state, s, l, x, marks) ? ends : why}`;
    });
  });
  for (const w of warnings) console.log(w);
  if (state.broken) console.log(`${safetyPath()} does not parse or has the wrong shape: its switches are not counted, every line is at its default except push and approvals, which ask. Fix or remove the file.`);
  if (marksError && set.length) console.log(`The owner's yes marks cannot be read: ${marksError}. Until that file is fixed, every auto or off switch counts as unconfirmed, so its line is at the next scope or its default (approvals: at ask); the switches themselves are kept.`);
  console.log(set.length ? `Set by the owner:\n${set.join('\n')}` : 'Nothing set by the owner: every line is at its default.');
  if (state.log.length) {
    console.log('History (newest last):');
    for (const e of state.log.slice(-20)) console.log(`  ${e.at.slice(0, 16)} ${e.scope.padEnd(24)} ${e.line} ${e.from} → ${e.to} (${e.by})`);
  }
}

// A shell word in single quotes, so a printed command line never runs a value as code.
const sq = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;
const cli = (line, value, scope, until, { money = 0, send = [] } = {}) => `node ${sq(join(pluginRoot(), 'scripts', 'safety.mjs'))} set ${sq(line)} ${sq(value)} --scope ${sq(scope)}${until ? ` --until ${sq(until)}` : ''}${money ? ` --money ${usdText(money)}` : ''}${send.map((p) => ` --send ${sq(p)}`).join('')} --yes`;

// The scope key for --scope: global, repo (the repo at --cwd), repo:<absolute folder in it>
// (a stored key repo:<common dir> names itself; to remove a switch, the key as show prints it is taken
// as is, so a switch whose folder was moved or deleted can still be removed) or domain:<name>.
// On Windows a repo's path starts with its drive or share (C:\work\shop\.git), never with / (#1366).
export const SCOPE_KEY = WIN ? /^(global|repo:(?:[A-Za-z]:|\\)\\[^\r\n]*|domain:[A-Za-z0-9][\w.-]*)$/ : /^(global|repo:\/[^\r\n]*|domain:[A-Za-z0-9][\w.-]*)$/;
function scopeKey(args, state, unset) {
  const scope = args.scope;
  if (unset && scope.startsWith('repo:') && SCOPE_KEY.test(scope) && Object.hasOwn(state.switches, scope)) return scope;
  if (scope === 'repo' || /^repo:/.test(scope)) {
    const dir = scope === 'repo' ? args.cwd || process.cwd() : scope.slice(5);
    if (!isAbsolute(dir) || /[\r\n]/.test(dir)) throw new Error(`repo scope "${scope}" must name a folder by its absolute path (show prints it)`);
    const key = repoScope(dir);
    if (!key) throw new Error(existsSync(dir) && rev(dir, ['--git-common-dir']) ? `${dir} is only inside the repository at the home folder, which is no repo scope (it would cover every folder under HOME); use global or a domain` : `${dir} is not inside a git repository; use global or a domain`);
    if (!SCOPE_KEY.test(key)) throw new Error(`the repository path ${key} has a line break`);
    return key;
  }
  if (SCOPE_KEY.test(scope)) return scope;
  throw new Error(`unknown scope "${scope}" (use global, repo, repo:<folder> or domain:<domain>)`);
}

// An exit-2 refusal raised inside set: thrown, not process.exit, so the safety.json lock is released.
// `reason` (or `busy`, `unarmed`) is what a preview's fixed last line says.
class Stop extends Error {
  constructor(message, { reason, busy } = {}) {
    super(message);
    Object.assign(this, { reason, busy });
  }
}
// A preview that cannot lead to a confirmed change ends in one of three fixed last lines, printed only by the
// CLI entry below, so the skill needs one rule each: "cannot apply: <reason>", "busy: run the preview again"
// or, when the hook did not arm it (#404), "unarmed: run the preview again alone, as one plain command".
const lastLine = ({ reason, busy, unarmed }) => (unarmed ? 'unarmed: run the preview again alone, as one plain command' : busy ? 'busy: run the preview again' : `cannot apply: ${String(reason).replace(/\s*[\r\n]+\s*/g, ' ')}`);

// set writes safety.json read-modify-write, so a write runs under its lock; a preview writes nothing.
function set(args, write, key) {
  return write ? withLock(safetyPath(), () => setUnlocked(args, write, key)) : setUnlocked(args, write, key);
}

function setUnlocked(args, write, key) {
  if (args.source !== undefined && args.source !== 'owner') {
    throw new Stop(`onscope safety: refused: only the owner changes a switch, and this request came from "${args.source}". Nothing was written.`, { reason: `the request came from "${args.source}", not the owner` });
  }
  const [line, value, ...extra] = args._;
  if (extra.length) throw new Error(`unexpected "${extra.join(' ')}"`);
  if (!LINES.includes(line)) throw new Error(`unknown line "${line}" (use ${LINES.join(', ')})`);
  if (!VALUES.includes(value) && value !== UNSET) throw new Error(`unknown value "${value}" (use ask, auto, off, or unset to remove this scope's switch)`);
  if (value === 'judge' && line !== 'approvals') throw new Error('judge is a value of approvals only');
  // #766: approvals is ask (every worker request waits for the owner) or auto; off would mean nothing more.
  if (line === 'approvals' && value === 'off') throw new Error('approvals takes ask, auto or judge (or unset), not off');
  const until = args.until;
  if (until !== undefined) {
    if (line !== 'approvals' || (value !== 'auto' && value !== 'judge')) throw new Error('--until goes only with approvals auto or approvals judge');
    // A date not on the calendar (2026-02-30) rolls over in Date.parse: the time read back must be the one written.
    if (!UNTIL.test(until) || !Number.isFinite(Date.parse(until)) || isoLocal(Date.parse(until)).slice(0, 16) !== until) throw new Error(`--until "${until}" must be a local time YYYY-MM-DDTHH:MM`);
    if (Date.parse(until) <= Date.now()) throw new Error(`--until ${until} has already passed`);
  }
  // What the change sets, as the request, the confirm line and the log entry name it.
  const send = args.send ?? [];
  if (send.length && value !== 'judge') throw new Error('--send goes only with approvals judge');
  if (send.length > SEND_MAX) throw new Error(`at most ${SEND_MAX} send patterns`);
  for (const p of send) if (!SEND_PATTERN.test(p)) throw new Error(`--send ${JSON.stringify(p)} must be one line of printable text, at most 200 characters, with no ; quote, $, backtick or backslash`);
  if (new Set(send).size !== send.length) throw new Error('a send pattern is given twice');
  if (args.money !== undefined && value !== 'judge') throw new Error('--money goes only with approvals judge');
  const money = args.money === undefined ? 0 : centsOf(args.money);
  if (money === undefined) throw new Error(`--money ${JSON.stringify(args.money)} must be US dollars a month, such as 20 or 2.50 (0 for none)`);
  const to = toText(value, until, { money, send });
  let state;
  try {
    state = readSafetyStrict();
  } catch (err) {
    throw new Stop(`onscope safety: ${err.message}. Nothing was written and nothing was proposed.`, { reason: err.message });
  }
  const scope = scopeKey(args, state, value === UNSET);
  // preview works without settings.json (the eval sandbox cannot read it); set never writes blind.
  let unread;
  let { path, seen, settings } = { path: settingsPath(), seen: undefined, settings: {} };
  try {
    ({ path, seen, settings } = readSettings());
  } catch (err) {
    if (write) throw err;
    unread = err;
  }
  const next = structuredClone(state);
  const unset = value === UNSET;
  if (unset && state.switches[scope]?.[line] === undefined) {
    console.log(`${scope}: no ${line} switch is set here. Nothing to change.`);
    return;
  }
  const read = marksRead(); // once for every lookup below
  const { marks } = read;
  const { value: from, until: fromUntil, scope: fromScope } = effective(state, line, [scope, 'global'], DEFAULTS, marks);
  const own = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {}); // a broken entry is replaced, not spread
  if (line === 'approvals') delete next.lost;
  if (!unset) next.switches[scope] = { ...own(next.switches[scope]), [line]: value };
  else {
    const { [line]: _, ...rest } = own(next.switches[scope]);
    if (Object.keys(rest).length) next.switches[scope] = rest;
    else {
      delete next.switches[scope];
      if (scope.startsWith('domain:')) delete next.domains?.[scope.slice(7)];
    }
  }
  // Removing a switch always counts as loosening: what the line falls back to depends on the folder (a
  // project switch can cover a repo), so removing even an "ask" can let a looser value through.
  // A lower monthly line on a confirmed judge switch, with nothing else changed, only tightens it.
  const lowered = line === 'approvals' && state.switches[scope]?.[line] === value && confirmed(state, scope, line, value, marks) && lowers(to, lastEntry(state, scope, line)?.to);
  const loosens = unset || (loosening(line, value) && !lowered);
  // A domain switch snapshots the domain's folders now; later edits to domain.md change nothing. Removing
  // one never reads domain.md, and keeps the snapshot while other lines of the domain still use it.
  const domain = scope.startsWith('domain:') && !unset ? scope.slice(7) : undefined;
  if (domain) next.domains = { ...next.domains, [domain]: domainFolders(domain) };
  // #1256: the domain's switches share that list, so a set with no owner yes keeps the stored one: a new folder would
  // come under a loosened switch, and one let go would lose an ask. Only when every switch is ask are new ones added.
  // A loosened switch with no stored list binds no folder, so none is taken in there either.
  if (domain && !loosens) {
    const kept = Array.isArray(state.domains?.[domain]) ? state.domains[domain] : [];
    const named = next.domains[domain];
    const loose = LINES.map((l) => [l, storedSwitch(next.switches, scope, l)?.value]).find(([l, v]) => loosening(l, v));
    const list = loose ? kept : [...new Set([...kept, ...named])];
    next.domains[domain] = list;
    const [out, stay] = [named.filter((f) => !list.includes(f)), list.filter((f) => !named.includes(f))];
    if (out.length) console.log(`Not taken in, though domain.md names it: ${out.join(', ')}`);
    if (stay.length) console.log(`Kept, though domain.md no longer names it: ${stay.join(', ')}`);
    if (out.length || stay.length) console.log(`The folders of ${scope} change only with the owner's yes: ${loose ? `set ${loose[0]} ${(loose[0] === line ? to : lastEntry(state, scope, loose[0])?.to) ?? loose[1]} for it again` : 'remove its switches and set them again'}.`);
  }
  // The undo goes back to what was in force. When this scope did not set it and it is already the new value (push
  // auto with no switch), or it is a timed switch of another scope, the undo removes this scope's switch: "back to
  // ask" would be stricter than before, and a copy of the timed switch here would outlive a change to the original.
  // A switch this scope held comes back as it was, an unlimited auto that --until replaces too (#846 9). An override of
  // another scope's switch with no end is undone by removal too: a copy of it would outlive a later change there (#949 4).
  // Only the default is written back as a value (set refuses a safety.json that does not parse, so no BROKEN scope here).
  const fallback = fromScope === 'default'; // no scope's switch: the value itself goes back
  // The default judge goes back by removal too: a judge switch the owner set would also count what broker.json declares (#1302).
  const back = !unset && fromScope !== scope && (from === value || fromUntil || !fallback || from === 'judge') ? UNSET : from;
  // A timed auto goes back with its end, never as a plain auto that would not end.
  const backUntil = back === from ? fromUntil?.slice(0, 16) : undefined;
  // A judge goes back with its monthly line and send patterns: they are part of what the owner confirmed.
  const backJudge = back === from && from === 'judge' ? judgeOf(state, fromScope) : {};
  const undo = back === UNSET ? `say "remove the ${line} switch for ${scope}"` : `say "set ${line} back to ${toText(back, backUntil, backJudge)} for ${scope}"`;
  // Short-circuit only for a switch that is set AND confirmed: an unconfirmed one must be confirmable again.
  if (state.switches[scope]?.[line] === value && lastEntry(state, scope, line)?.to === to && confirmed(state, scope, line, value, marks) && JSON.stringify(next.domains) === JSON.stringify(state.domains)) {
    console.log(`${scope}: ${line} is already ${value}. Nothing to change.`);
    return;
  }
  // A change re-mirrors the line's prose from the marks: with none to read, every confirmed switch of the line
  // would count as unconfirmed and lose its prose, even back to ask, which needs no yes. A preview stops too:
  // its diff would show that loss, and a yes asked for now could not be recorded.
  if (read.error) {
    throw new Stop(`onscope safety: refused: the owner's yes marks cannot be read: ${read.error}. Fix or remove that file, then run ${write ? 'set' : 'preview'} again. Nothing was written.`, { reason: `the owner's yes marks cannot be read (${marksPath()})` });
  }
  let at = isoLocal(Date.now());
  let taken;
  let request = createHash('sha256').update(JSON.stringify({ at, scope, line, from, to, cwd: args.cwd || process.cwd(), nonce: randomUUID() })).digest('hex').slice(0, 16);
  if (write && loosens) {
    const why = {};
    const mark = takeMark({ scope, line, to }, key, why);
    if (!mark && why.ended) {
      const next = why.ended.no ? 'The owner said no: do not ask again unless they ask for it.' : whatCounts({ line, to, scope, unset, typed: why.ended.typed === true, lead: 'Run preview again and ask again.' });
      throw new Stop(`onscope safety: refused: the owner's message "${why.ended.said}" came after the confirm line was shown and was not a yes, so it ended that request and any yes before it no longer counts. ${next} Nothing was written.`);
    }
    if (!mark) {
      throw new Stop(`onscope safety: refused: the owner has not confirmed ${line} ${to} for ${scope}. ${whatCounts({ line, to, scope, unset, typed: false, lead: 'Run preview, show it to the owner, and run set only after they answer yes.' })} Nothing was written.`);
    }
    request = mark.request;
    taken = mark;
    at = isoLocal(Date.now()); // after the wait for the yes: the entry's time is the one the mark is bound to
    bindMark(mark, at);
  }
  // From here on any failure gives the yes back and undoes what was written. Each undo step is tried on its
  // own, so one failing never hides the original error or skips the next step.
  const file = safetyPath();
  let before;
  let wrote = false;
  try {
    next.log.push({ at, scope, line, from, to, by: loosens ? 'owner yes' : 'owner', request });
    // Writing, the taken yes is bound to this entry (bindMark above), so this scope passes confirmed()
    // like any other; a preview has no yes yet and shows what it would write.
    const base = prune(settings, state, read).settings; // the diff shows the prose prune() rewrites
    const after = mirror(base, next, line, write ? { marks: taken ? [...marks, { ...taken, used: true, usedAt: at }] : marks, scope } : { marks, trusted: scope, scope });
    const oldText = seen ? JSON.stringify(settings, null, 2) : '';
    const newText = JSON.stringify(after, null, 2);
    const settingsChange = oldText !== newText && !(oldText === '' && newText === '{}');
    console.log(`${scope}: ${line} ${from} → ${to}${unset ? ` (this scope's ${line} switch is removed; ${line === 'approvals' && !anyApprovals(next) ? 'no other is stored, so approvals becomes judge, the default, everywhere' : 'the next scope or the default decides'})` : ''} (in ${safetyPath()})`);
    if (domain) console.log(`Folders of ${scope}, fixed now: ${next.domains[domain].join(', ')}`);
    if (unread) console.log(`The settings diff could not be shown: ${unread.message}.`);
    else if (settingsChange) console.log(`Settings ${path}:\n${diffLines(oldText, newText)}`);
    // A Bash ask rule cannot name a folder (#404). Only a global set removes it; a narrower push that would run
    // without asking leaves it, so Claude Code still asks there: say which.
    const asks = (s) => Array.isArray(s.permissions?.ask) && s.permissions.ask.includes(PUSH_ASK);
    if (line === 'push' && asks(settings) && !asks(after)) {
      console.log(`Note: this removes the machine-wide ${PUSH_ASK} ask rule; onscope's own hook still asks before a git push in every repo where push is ask.`);
    } else if (line === 'push' && scope !== 'global' && asks(after) && (unset ? effective(next, line, ['global'], DEFAULTS, marks).value : value) !== 'ask') {
      console.log(`Note: the machine-wide ${PUSH_ASK} ask rule in ${path} stays (a repo or project switch never changes machine-wide rules, and that rule cannot be limited to one folder), so Claude Code still asks before a git push here too. To stop that, remove the rule or set push auto globally.`);
    }
    if (!write) {
      // A worker never takes a yes (safety-confirm.mjs), so a preview there only sets up a yes that is
      // dropped: say so at once (2026-11-03: a worker asked the owner twice, and blamed a message that came
      // in between). The master takes the owner's own yes (owner, 2026-11-15).
      if (loosens && worker(process.env.CLAUDE_CODE_SESSION_ID)) {
        console.log(`\nNothing written. Undo after applying: ${undo}.`);
        return { reason: workerSays({ line, to, scope, unset }) };
      }
      if (loosens) {
        let asked;
        try {
          asked = propose({ request, scope, line, to }, key);
        } catch (err) {
          // Still exit 2 (the owner sees why), but with what SKILL.md step 3 shows: the change line is
          // printed above; here the reason and the undo wording. A lock held by another session (`locked`,
          // no fs code) passes: run the preview again. Any other failure (EACCES, EPERM: a sandbox) means
          // not from here.
          throw new Stop(`onscope safety: ${err.message}. Nothing was written and nothing was proposed.\nUndo after applying: ${undo}.`, { busy: err.locked, reason: `the owner's yes cannot be recorded from this session (${err.code ?? err.message})` });
        }
        if (!asked) {
          console.log(`\nNothing written. Undo after applying: ${undo}.`);
          // In a Claude Code session (its Bash has CLAUDE_CODE_SESSION_ID) the hook arms only a plain preview
          // command with these exact words: a pipe, `;` or `&&` (#404: `preview … | grep confirm`) or a word the
          // shell expands (`~`, `$VAR`) leaves it unarmed. The hook cannot say which, so the reason names the
          // common cause first and the two others it also swallows (a held lock, a sandboxed data folder).
          // It gets its own last line, which the skill reruns once; the reason goes on the line above it.
          if (process.env.CLAUDE_CODE_SESSION_ID) {
            console.log("onscope's hook did not arm this preview: run it alone as one plain command, with no pipe, ';', '&&', '~' or '$VAR' in it, as node <path>/safety.mjs preview …; if it already was, the hook could not reach the onscope data folder (held by another session, or hidden by a sandbox).");
            return { unarmed: true };
          }
          return { reason: 'nothing can record a yes from this session (it is not a Claude Code session, or its sandbox hides the onscope data folder)' };
        }
        console.log(`\nShow the owner this line exactly; they confirm when they answer yes as their next message they type, or by pressing a yes option of an AskUserQuestion whose question holds this line; only then run set:\n  ${confirmText({ line, to, scope })} (request ${request})`);
      }
      console.log(`\nNothing written. Apply it with: ${cli(line, value, scope, until, { money, send })}\nUndo after applying: ${undo} (${cli(line, back, scope, backUntil, backJudge)}).`);
      return;
    }
    before = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
    mkdirSync(dirname(file), { recursive: true });
    wrote = true;
    writeJsonAtomic(file, next);
    if (settingsChange && !seen) mkdirSync(dirname(path), { recursive: true });
    if (settingsChange) withLock(settingsPath(), () => writeJsonAtomic(path, after, { unchangedSince: seen ?? null })); // the lock setup and compose take too
    console.log(`\nWritten. Undo: ${undo} (${cli(line, back, scope, backUntil, backJudge)}).`);
  } catch (err) {
    if (wrote) {
      try {
        if (before === undefined) rmSync(file, { force: true });
        else writeFileSync(file, before);
      } catch {}
    }
    if (taken) {
      try {
        bindMark(taken); // nothing was logged: the yes is not used up
      } catch {}
    }
    throw err;
  }
}

// The plugin's own safety.mjs: the copy Claude Code's install record names for the loaded plugin (the version a
// session loads), then CLAUDE_PLUGIN_ROOT's. The Bash tool's CLAUDE_PLUGIN_ROOT can be inherited from the process
// that started the session and name an older copy (#375), so it alone is not the loaded version; it still names the
// marketplace (cache/<marketplace>/onscope/<version>), and only that id's entries count: the user scope's, and a
// project or local scope's whose project is the working folder's. An onscope from another marketplace, or one
// installed for another project, is not this session's copy. Both sources are as forgeable as each other by a
// writer of the config folder: the check keeps a copy at another path (an old clone, an older cached version) from
// changing a switch, not a writer of the config folder. The user scope's entry comes first, so a refusal names the
// copy a session in any folder loads.
// A project or local install counts only in its own project: Claude Code keys that scope by the project folder, so
// the entry's path must be the working folder's project, not merely hold it (a work root holding several repos is
// not the project of each). The project is CLAUDE_PROJECT_DIR when set, else the git top folder of the working
// folder or of its main worktree (a worktree of the project is the project), else the working folder itself. The
// filesystem root, the home folder or any folder above home is never one.
const projectDirs = () => {
  if (process.env.CLAUDE_PROJECT_DIR && isAbsolute(process.env.CLAUDE_PROJECT_DIR)) return [process.env.CLAUDE_PROJECT_DIR];
  const cwd = process.cwd();
  const top = rev(cwd, ['--show-toplevel']);
  const common = rev(cwd, ['--git-common-dir']);
  if (top === undefined) return [cwd];
  return common !== undefined && /[\\/]\.git$/.test(common) ? [top, dirname(common)] : [top];
};
const isProject = (dir) => {
  try {
    const d = realpathSync.native(dir);
    const home = realpathSync.native(homeDir());
    if (d === dirname(d) || home === d || home.startsWith(d + sep)) return false;
    return projectDirs().some((p) => { try { return realpathSync.native(p) === d; } catch { return false; } });
  } catch {
    return false;
  }
};
function ownCopies() {
  const paths = [];
  const root = pluginRoot();
  const market = /[\\/]plugins[\\/]cache[\\/]([^\\/]+)[\\/]onscope[\\/][^\\/]+[\\/]?$/.exec(root)?.[1];
  try {
    const { plugins } = JSON.parse(readFileSync(join(configDir(), 'plugins', 'installed_plugins.json'), 'utf8'));
    const entries = market === undefined ? [] : plugins?.[`onscope@${market}`];
    const applies = (Array.isArray(entries) ? entries : []).filter((e) => e?.scope === 'user' || ((e?.scope === 'project' || e?.scope === 'local') && typeof e.projectPath === 'string' && isAbsolute(e.projectPath) && isProject(e.projectPath)));
    const userFirst = applies.sort((a, b) => (b.scope === 'user') - (a.scope === 'user'));
    for (const e of userFirst) if (typeof e.installPath === 'string' && isAbsolute(e.installPath)) paths.push(join(e.installPath, 'scripts', 'safety.mjs'));
  } catch {}
  paths.push(join(root, 'scripts', 'safety.mjs'));
  const own = paths.flatMap((p) => { try { return [realpathSync.native(p)]; } catch { return []; } });
  return { own, named: own[0] ?? paths[0] };
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const { own, named } = ownCopies();
  // show reads the switches from any copy; only a change, and show's settings tidy-up, needs the plugin's own copy.
  const foreign = !own.includes(realpathSync.native(process.argv[1]));
  // A preview (or set without --yes) that ran and cannot lead to a confirmed change ends in the fixed last
  // line. A bad call (exit 1: unknown line, value or option) is an error, and set keeps its own messages.
  let preview = false;
  try {
    let args, cmd;
    try {
      args = parseArgs(process.argv.slice(2));
      cmd = args._.shift();
    } catch (err) {
      // A bad call to show, the one command a foreign copy runs, gets its own error, not the refusal.
      if (!foreign || process.argv.slice(2).includes('show')) throw err;
    }
    if (foreign && cmd !== 'show') {
      console.error(`onscope safety: refused: only the plugin's own safety.mjs (${named}) changes a switch, not ${process.argv[1]}. Nothing was written.`);
      process.exit(2);
    }
    preview = cmd === 'preview' || (cmd === 'set' && !args.yes);
    if (cmd === 'show') show(args, !foreign);
    else if (cmd === 'preview' || cmd === 'set') {
      const stopped = set(args, !preview, argsKey(process.argv.slice(3)));
      if (stopped) console.log(lastLine(stopped));
    } else throw new Error('use "show", "preview <line> <value>" or "set <line> <value> --yes"');
  } catch (err) {
    if (err instanceof Stop) {
      console.error(`${err.message}${preview ? `\n${lastLine(err.reason || err.busy ? err : { reason: err.message })}` : ''}`);
      process.exit(2);
    }
    console.error(`onscope safety: ${err.message}. Nothing was written.`);
    process.exit(1);
  }
}

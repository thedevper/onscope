// Skill usage log (#516): one line per skill run, read back as per-skill run, correction and error counts.
// The hook writes the run; the two signals come from the run's transcript when the summary reads it,
// and a settled signal is appended so it outlives the transcript. Nothing here leaves the machine.
import { accessSync, appendFileSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { atOrAboveHome, configDir, dataDir, real } from './paths.mjs';
import { readJson, writeJsonAtomic } from './io.mjs';
import { quiet } from './sessions.mjs';

export const logPath = () => join(dataDir(), 'skill-usage.jsonl');

// The last time signals were settled (#1167): `settle` writes it, SessionStart runs `settle` when it is older than
// SETTLE_EVERY_MS, and the morning report says FAIL once it is older than SETTLE_FAIL_MS or missing.
export const settledPath = () => join(dataDir(), 'skill-usage-settled.json');
export const SETTLE_EVERY_MS = 20 * 3600e3;
export const SETTLE_FAIL_MS = 24 * 3600e3;
export function lastSettled() {
  try {
    const at = Date.parse(readJson(settledPath())?.lastAt);
    return Number.isFinite(at) ? at : null;
  } catch {
    return null;
  }
}
// The runs in the log (`runs`) and those older than SETTLE_FAIL_MS with no signal line yet (`overdue`): the ones a
// settle that did not happen leaves behind. A log that cannot be read counts as no runs.
export function pendingRuns(now = new Date()) {
  const rows = readLines(logPath()) ?? [];
  const done = new Set(rows.filter((r) => typeof r?.signal === 'string').map((r) => r.signal));
  const runs = rows.filter((r) => typeof r?.skill === 'string' && typeof r.at === 'string');
  return { runs: runs.length, overdue: runs.filter((r) => r.id && !done.has(r.id) && now - Date.parse(r.at) > SETTLE_FAIL_MS).length };
}
// Settles every pending run unless the last settle is newer than `every`; returns whether it ran. No model call.
export function settleIfDue({ now = new Date(), every = SETTLE_EVERY_MS, force = false } = {}) {
  const last = lastSettled();
  if (!force && last !== null && now - last < every) return false;
  summary({ now, settle: true });
  writeJsonAtomic(settledPath(), { lastAt: now.toISOString() });
  return true;
}

// A run is settled once two typed prompts followed it, or a day passed (the session moved on).
const SETTLE_MS = 24 * 3600e3;

// A typed prompt that reads as a correction. Cheap on purpose: a rate to compare skills and
// versions by, not a verdict on one run. Tuned on 2,057 real journal prompts (2026-11-22): a
// feature's own words (ยกเลิกการจอง), ความผิดปกติ and งานที่ไม่ใช่โค้ด are no correction.
const CORRECTION = [
  /^\s*(wrong\b|(no|nope|nah|stop|undo|revert)\s*([,.!]|$))/i,
  /\b(that'?s (wrong|not (it|right|what))|not what i (asked|meant|said|wanted)|you misunderstood)\b|\b(that'?s|is) incorrect\b|^\[Request interrupted by user/i,
  /(?<!ที่|หรือ)ไม่ใช่|(?<!ความ)ผิด(?!ปกติ|พลาด)|ไม่ถูก(?!ต้องไหม)|^\s*ไม่เอา|ไม่ได้บอกให้|บอกแล้วว่า|ฉันบอกให้/,
];
export const isCorrection = (text) => CORRECTION.some((re) => re.test(text));

// The repo's folder name: the main clone's for a linked worktree, so every worktree of one repo
// counts as one. A folder at HOME or above it (dotfiles) is not a repo of the work.
export function repoName(cwd) {
  if (!cwd) return 'unknown';
  // atOrAboveHome is true at the filesystem root too, so the walk always ends.
  for (let dir = resolve(cwd); !atOrAboveHome(dir); dir = dirname(dir)) {
    const git = join(dir, '.git');
    if (!existsSync(git)) continue;
    const link = quiet(() => /^gitdir:\s*(.+)$/m.exec(readFileSync(git, 'utf8'))?.[1]?.trim()); // a .git folder throws: the dir is the repo
    const target = link && resolve(dir, link);
    const at = target ? target.lastIndexOf(`${sep}.git${sep}worktrees${sep}`) : -1;
    return basename(at > 0 ? target.slice(0, at) : dir);
  }
  return atOrAboveHome(resolve(cwd)) ? 'unknown' : basename(resolve(cwd));
}

// Whether the plugin installed at `root` ships `name` (the part after `plugin:`), as the plugins reference lays a plugin
// out (read 2026-12-03): skills/<name>/SKILL.md, or the same under a `skills` path its plugin.json adds (a path may be
// one folder holding SKILL.md, `"."` the root); a SKILL.md whose frontmatter `name:` is it; a root SKILL.md when there
// is no skills/ folder and no `skills` key (one skill, named here for the plugin (its manifest `name`, else the installed id's), an inference: the reference gives no
// name); commands/<name>.md (`a:b` for commands/a/b.md), unless a `commands` key (not null) replaces that folder with its own
// paths (a file, or a folder of them) or an object map whose keys are the names. Every name matches by exact case, on
// a case-insensitive disk too. true when the folder cannot be read: only a readable plugin that lacks the skill says
// the name is someone else's (#773, #852).
function ships(root, name, plugin) {
  if (name.includes('/') || name.split(':').some((s) => ['', '.', '..'].includes(s))) return false; // no skill or command of a plugin is named so
  if (typeof root !== 'string' || !isAbsolute(root) || !quiet(() => (accessSync(root, constants.R_OK | constants.X_OK), statSync(root).isDirectory()))) return true;
  root = resolve(root); // a trailing slash or a `..` must not keep the root from matching itself (own, below)
  const manifest = quiet(() => readJson(join(root, '.claude-plugin', 'plugin.json'))) ?? {};
  const paths = (v) => [v].flat().filter((p) => typeof p === 'string').map((p) => resolve(root, p));
  const parts = name.split(':');
  const ls = (d) => quiet(() => readdirSync(d)) ?? [];
  // `parts` joined under `dir`, each part found by its exact name in its folder's listing, then `last` in the final one.
  const has = (dir, segs, last) => {
    for (const s of [...segs, last]) {
      if (!ls(dir).includes(s)) return false;
      dir = join(dir, s);
    }
    return true;
  };
  const named = new RegExp(`^name:\\s*['"]?${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]?\\s*$`, 'm');
  // Whether the SKILL.md in folder `d` is named so in its frontmatter (a body line that reads `name: x` is not).
  const isNamed = (d) => named.test(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(quiet(() => readFileSync(join(d, 'SKILL.md'), 'utf8')) ?? '')?.[1] ?? '');
  // A folder holding SKILL.md itself is named for the folder, the plugin root for the plugin.
  const own = (d) => (d === root ? (typeof manifest.name === 'string' ? manifest.name : plugin) : basename(d));
  const skillDirs = [join(root, 'skills'), ...paths(manifest.skills)];
  for (const dir of skillDirs) {
    if (has(dir, parts, 'SKILL.md') || isNamed(dir) || (own(dir) === name && has(dir, [], 'SKILL.md'))) return true;
    if (ls(dir).some((d) => isNamed(join(dir, d)))) return true;
  }
  if (manifest.skills === undefined && !existsSync(join(root, 'skills')) && (isNamed(root) || (own(root) === name && has(root, [], 'SKILL.md')))) return true;
  const { commands } = manifest;
  if (commands && typeof commands === 'object' && !Array.isArray(commands)) return Object.hasOwn(commands, name);
  const file = `${parts.at(-1)}.md`;
  return (commands == null ? [join(root, 'commands')] : paths(commands)).some((p) => (basename(p) === file && parts.length === 1 ? existsSync(p) : has(p, parts.slice(0, -1), file)));
}

// Where a skill comes from and its plugin's version (#773). `plugin:skill` is a plugin's when that plugin is installed
// and ships the skill: onscope's own from its root, another plugin's from Claude Code's install record: the entry for
// the project the cwd is in (a worktree inside a clone counts as the clone), else the user or managed one. The skill
// ran, so the plugin is on; no enabledPlugins check is needed. A `name:skill` whose installed plugin of that name
// does not ship it is an MCP server's (Claude Code 2.1.332+ shows those as `server:skill`, and a server may share a
// plugin's name); one with no installed plugin of that name is `unknown` (an MCP server's, or a --plugin-dir plugin);
// a bare name or a folder-scoped one (`apps/web:deploy`) is `local`. version null outside a plugin.
export function skillSource(skill, cwd, env = process.env) {
  const i = skill.indexOf(':');
  if (i < 1 || skill.slice(0, i).includes('/')) return { source: 'local', version: null };
  const plugin = skill.slice(0, i);
  const name = skill.slice(i + 1);
  const read = (p) => quiet(() => readJson(p));
  if (plugin === 'onscope' && env.CLAUDE_PLUGIN_ROOT) {
    const v = read(join(env.CLAUDE_PLUGIN_ROOT, '.claude-plugin', 'plugin.json'))?.version;
    if (typeof v === 'string') return ships(env.CLAUDE_PLUGIN_ROOT, name, plugin) ? { source: 'plugin', version: v } : { source: 'mcp', version: null };
  }
  const plugins = read(join(configDir(), 'plugins', 'installed_plugins.json'))?.plugins ?? {};
  const entries = Object.entries(plugins)
    .filter(([id, v]) => id.startsWith(`${plugin}@`) && Array.isArray(v))
    .flatMap(([, v]) => v)
    .filter((e) => typeof e?.version === 'string' || typeof e?.installPath === 'string'); // an install with no version reads null
  const here = cwd ? real(cwd) : '';
  const inside = (e) => {
    if (!here || typeof e.projectPath !== 'string') return false;
    const p = real(e.projectPath);
    return here === p || here.startsWith(p + sep);
  };
  const e = entries.find(inside) ?? entries.find((x) => ['user', 'managed'].includes(x.scope));
  // No install entry (a plugin loaded with --plugin-dir, or none by that name): which it is cannot be told.
  if (!e) return { source: 'unknown', version: null };
  return ships(e.installPath, name, plugin) ? { source: 'plugin', version: typeof e.version === 'string' ? e.version : null } : { source: 'mcp', version: null };
}

// Where Claude Code keeps a session's subagent transcripts: <project>/<session>/subagents/agent-<id>.jsonl
// beside <project>/<session>.jsonl (read from real transcripts, 2026-11-22 and 2026-11-29). `t` is the
// session's transcript or one of its subagents'; null when neither names the folder.
function subagentDir(t, session) {
  if (!t) return null;
  if (basename(dirname(t)) === 'subagents') return dirname(t);
  return typeof session === 'string' && /^[\w-]+$/.test(session) ? join(dirname(t), session, 'subagents') : null;
}

// One run from a PostToolUse hook on the Skill tool, or null for input that is not one.
export function runFromHook(input, env = process.env, now = new Date()) {
  if (input?.hook_event_name !== 'PostToolUse' || input.tool_name !== 'Skill') return null;
  const skill = typeof input.tool_input?.skill === 'string' ? input.tool_input.skill.trim() : '';
  if (!/^[\w.:@/-]{1,100}$/.test(skill)) return null;
  const str = (v) => (typeof v === 'string' && v.length <= 4096 ? v : null);
  const cwd = str(input.cwd);
  const row = { at: now.toISOString(), session: str(input.session_id), skill, ...skillSource(skill, cwd, env), repo: repoName(cwd), id: str(input.tool_use_id), transcript: str(input.transcript_path) };
  // A subagent's run is in its own transcript (subagentDir), not the session's; agent_transcript_path names it where given.
  const agent = str(input.agent_id);
  if (agent && /^[\w-]{1,100}$/.test(agent)) {
    row.agent = agent;
    const own = str(input.agent_transcript_path);
    const t = row.transcript;
    const dir = subagentDir(t, row.session);
    row.transcript = own ?? (dir ? join(dir, `agent-${agent}.jsonl`) : t);
  }
  return row;
}

export function append(row) {
  const path = logPath();
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, JSON.stringify(row) + '\n', { mode: 0o600 });
}

// A prompt the user typed: a user line that is no injected text (isMeta), no compaction summary,
// no tool result, and no harness or peer message (`<task-notification>`, a self-closing `<tag/>`,
// `<cross-session-message>`, `[SYSTEM …`). An interrupt (`[Request interrupted by user…`) is kept:
// it reads as a correction.
function typedText(line) {
  if (line?.type !== 'user' || line.isMeta || line.isCompactSummary || line.isVisibleInTranscriptOnly) return null;
  const c = line.message?.content;
  const parts = typeof c === 'string' ? [c] : Array.isArray(c) && !c.some((x) => x?.type === 'tool_result') ? c.filter((x) => x?.type === 'text').map((x) => String(x.text ?? '')) : [];
  const text = parts.join('\n').trim();
  return text && !/^(<[a-z-]+[\s/>]|\[SYSTEM|Message from your onscope master)/i.test(text) ? text : null;
}

// The end of the skill's run for the error signal: the turn ends (a turn_duration or stop-hook
// line, or an end_turn answer), or the next skill starts. A worker's turn can run for hours, and
// without the second bound every later error would count against the first skill of the turn. A
// run also ends after RUN_TOOLS tool results: in a real sample (2026-11-22, 176 runs) the errors of
// a long worker turn were spread over tool calls 2 to 74, mostly a harness guard's refusals, not
// the skill's own steps.
const RUN_TOOLS = 10;
const content = (l) => (Array.isArray(l?.message?.content) ? l.message.content : []);
const runEnds = (l) => (l?.type === 'system' && /^(turn_duration|stop_hook_summary)$/.test(l.subtype)) || l?.message?.stop_reason === 'end_turn' || (l?.type === 'assistant' && content(l).some((x) => x?.type === 'tool_use' && x.name === 'Skill'));

// A Bash result that only exited non-zero: the exit code is only in its text, "Exit code N" on the
// first line (real transcripts, 2026-12-04). Some commands exit non-zero by design (gh pr checks: 8
// pending, 1 no checks), so this is counted apart from an error (#920). A timeout stays an error.
const plainExit = (x, bash) => {
  if (!bash.has(x.tool_use_id)) return false;
  const text = typeof x.content === 'string' ? x.content : Array.isArray(x.content) ? x.content.filter((c) => c?.type === 'text').map((c) => String(c.text ?? '')).join('\n') : '';
  return /^Exit code \d+(\n(?!Command timed out)|$)/.test(text);
};

// The two signals of one run from its transcript's lines: a correction in the next two typed
// prompts, and a tool error before the run ends. null when the run is not in the transcript.
// Tools called in the same answer as the skill (one message id, written as several lines) are
// not the skill's steps, so their results are skipped.
export function signalsFrom(lines, id) {
  const at = lines.findIndex((l) => content(l).some((x) => x?.type === 'tool_use' && x.id === id));
  if (at < 0) return null;
  const mid = lines[at].message?.id;
  const same = new Set([id]);
  for (const l of mid ? lines : [lines[at]]) if (l === lines[at] || (l?.type === 'assistant' && l.message?.id === mid)) for (const x of content(l)) if (x?.type === 'tool_use') same.add(x.id);
  let error = false;
  let exit = false;
  let running = true;
  const bash = new Set(); // the run's Bash tool_use ids
  let results = 0;
  const prompts = [];
  for (const l of lines.slice(at + 1)) {
    for (const x of running && l?.type === 'assistant' ? content(l) : []) if (x?.type === 'tool_use' && x.name === 'Bash') bash.add(x.id);
    const text = typedText(l);
    if (text) {
      running = false;
      prompts.push(text);
      if (prompts.length === 2) break;
    } else if (running && runEnds(l)) running = false;
    else if (running && l?.type === 'user') {
      for (const x of content(l)) {
        if (x?.type !== 'tool_result' || same.has(x.tool_use_id)) continue;
        if (x.is_error && plainExit(x, bash)) exit = true;
        else if (x.is_error) error = true;
        if (++results >= RUN_TOOLS) running = false;
      }
    }
  }
  return { correction: prompts.some(isCorrection), error, exit, prompts: prompts.length };
}

const parseLines = (raw) => raw.split('\n').filter(Boolean).map((l) => quiet(() => JSON.parse(l), null));
const readLines = (path) => quiet(() => parseLines(readFileSync(path, 'utf8')), null);

// A date alone (YYYY, YYYY-MM, YYYY-MM-DD) is local midnight; anything else goes to Date. Throws on a bad one.
export function parseDate(given, name) {
  if (given == null) return null;
  const ymd = /^(\d{4})(?:-(\d\d))?(?:-(\d\d))?$/.exec(given);
  const [y, m, d] = ymd ? [+ymd[1], +(ymd[2] ?? 1), +(ymd[3] ?? 1)] : [];
  const at = ymd ? new Date(y, m - 1, d) : new Date(given);
  if (Number.isNaN(at.getTime()) || (ymd && (at.getFullYear() !== y || at.getMonth() !== m - 1 || at.getDate() !== d))) throw new Error(`--${name} ${given} is not a date`);
  return at;
}

// A run the logged transcript does not hold may be in another transcript of its session's subagents.
// Each file is read one at a time, and parsed only when its raw text names a run still missing.
// The session comes from every run logged with the transcript (`group`), found ones included.
function fromSubagents(t, runs, group) {
  const out = new Map();
  const dir = subagentDir(t, group.find((r) => typeof r.session === 'string' && /^[\w-]+$/.test(r.session))?.session);
  const files = dir ? (quiet(() => readdirSync(dir)) ?? []).filter((f) => /^agent-[\w-]+\.jsonl$/.test(f)) : [];
  for (const f of files) {
    const path = join(dir, f);
    if (path === t) continue;
    const raw = quiet(() => readFileSync(path, 'utf8'));
    const here = raw ? runs.filter((r) => !out.has(r.id) && raw.includes(r.id)) : [];
    if (!here.length) continue;
    const lines = parseLines(raw);
    for (const r of here) {
      const got = signalsFrom(lines, r.id);
      if (got) out.set(r.id, got);
    }
    if (out.size === runs.length) break;
  }
  return out;
}

// Per-skill runs and rates for runs in [since, until). Signals not yet in the log are read from
// the transcripts one at a time (a parsed one takes about 2.5 times its size in memory, and a
// machine can hold gigabytes of them) and, once settled, appended (`settle`), so they outlive the
// transcript. A run neither its transcript nor its session's subagent transcripts hold (gone)
// settles after a day as `unknown`: counted in runs and in unmeasured, not in known, and never read again.
export function summary({ since = null, until = null, now = new Date(), settle = true } = {}) {
  const rows = readLines(logPath()) ?? [];
  const signals = new Map();
  for (const r of rows) if (typeof r?.signal === 'string') signals.set(r.signal, r);
  const runs = rows.filter((r) => {
    if (typeof r?.skill !== 'string' || typeof r.at !== 'string') return false;
    const at = new Date(r.at);
    return !Number.isNaN(at.getTime()) && !(since && at < since) && !(until && at >= until);
  });
  const pending = new Map(); // transcript path -> its runs with no signal yet
  for (const r of runs) {
    if (!r.id || signals.has(r.id)) continue;
    const t = typeof r.transcript === 'string' ? r.transcript : '';
    pending.set(t, [...(pending.get(t) ?? []), r]);
  }
  for (const [t, waiting] of pending) {
    const lines = t ? readLines(t) : null;
    const read = new Map(waiting.map((r) => [r.id, lines && signalsFrom(lines, r.id)]));
    const missing = waiting.filter((r) => !read.get(r.id));
    if (missing.length) for (const [id, got] of fromSubagents(t, missing, waiting)) read.set(id, got);
    for (const r of waiting) {
      const got = read.get(r.id);
      const old = now - new Date(r.at) >= SETTLE_MS;
      if (got) signals.set(r.id, got);
      if (!settle || !(old || got?.prompts === 2)) continue;
      const row = got ? { signal: r.id, at: now.toISOString(), correction: got.correction, error: got.error, exit: got.exit } : { signal: r.id, at: now.toISOString(), unknown: true };
      append(row);
      signals.set(r.id, row);
    }
  }
  const skills = {};
  for (const r of runs) {
    const s = r.id ? signals.get(r.id) : undefined;
    const k = (skills[r.skill] ??= { source: null, runs: 0, known: 0, corrections: 0, errors: 0, exits: 0, mixed: 0, versions: {} });
    k.runs++;
    if (typeof r.source === 'string') k.source = r.source; // the newest run's; a line from before #773 has none
    const v = r.version ?? 'none';
    k.versions[v] = (k.versions[v] ?? 0) + 1;
    if (s && !s.unknown) {
      k.known++;
      if (s.correction) k.corrections++;
      if (s.error) k.errors++;
      else if (s.exit) k.exits++; // a run with an error too counts once, in errors
      if (typeof s.signal === 'string' && !('exit' in s)) k.mixed++; // settled before #920: its error counts plain exits too
    }
  }
  const rate = (n, d) => (d ? Math.round((n / d) * 1000) / 1000 : null);
  // No signal is not "never catches": a skill whose runs are mostly unmeasured is `unmeasured` (#745).
  for (const k of Object.values(skills)) {
    k.unmeasured = k.runs - k.known;
    k.status = k.known > k.unmeasured ? 'measured' : 'unmeasured';
    Object.assign(k, { correction_rate: rate(k.corrections, k.known), error_rate: rate(k.errors, k.known), exit_rate: rate(k.exits, k.known) });
  }
  const sorted = Object.fromEntries(Object.entries(skills).sort((a, b) => b[1].runs - a[1].runs || a[0].localeCompare(b[0])));
  return { runs: runs.length, skills: sorted };
}

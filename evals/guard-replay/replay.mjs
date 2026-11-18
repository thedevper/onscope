#!/usr/bin/env node
// Guard replay: the real Bash commands of the last days, from Claude Code's transcripts
// (<config>/projects/**/*.jsonl), run through the guards of this checkout, counted by guard and reason.
// A read-only command a guard blocks is a release stopper: the exit code is 1 when there is one.
//
//   node evals/guard-replay/replay.mjs [--days 7] [--projects <dir>] [--jobs 8] [--json]
//
// The guards run as their own code, never a copy of their rules:
//   secret-scan   scripts/secret-scan.mjs, the PreToolUse hook, fed the recorded hook input on stdin
//   egress-scan   scripts/egress-scan.mjs, the same way
//   rm-trash      the rm-trash mod's Bash check (mods/rm-trash.tsx): $ names read (readVars), then the delete
//                 matcher (trashCommand); a line with a plain rm and a temp rm counts one rewrite of each kind
//   safety        the same mod's nested-claude and safety.mjs-path checks (the Bash side of the
//                 safety-confirm flow: a nested claude that skips permissions, a safety.mjs that is
//                 not the plugin's own)
// Each command is replayed in its recorded folder, with the session's recorded permission mode, against
// that folder as it is now. The hooks run with CLAUDE_CONFIG_DIR set to a scratch copy of settings.json and
// the onscope switch files, so the owner's switches count and nothing in the real config folder is written.
// The guards only read: git reads (log, diff, status) and files. Nothing leaves the machine.
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { configDir, real } = await import(pathToFileURL(join(ROOT, 'scripts/lib/paths.mjs')).href);
const { clean } = await import(pathToFileURL(join(ROOT, 'scripts/lib/redact.mjs')).href);
// secret-scan's time budget starts at import; the replay's in-process gitActions gate runs the whole replay
// long, so it gets no budget here (else, 20 s in, every gate throws and which lines get a hook depends on time).
// The hook processes keep their own 20 s: the variable is put back before their env is built.
const budget = process.env.ONSCOPE_SCAN_BUDGET_MS;
process.env.ONSCOPE_SCAN_BUDGET_MS = String(1e9); // 11 days, under a timer's 2^31 ms
const { gitActions } = await import(pathToFileURL(join(ROOT, 'scripts/secret-scan.mjs')).href);
if (budget === undefined) delete process.env.ONSCOPE_SCAN_BUDGET_MS;
else process.env.ONSCOPE_SCAN_BUDGET_MS = budget;
const { sends } = await import(pathToFileURL(join(ROOT, 'scripts/egress-scan.mjs')).href);
const { shellWords } = await import(pathToFileURL(join(ROOT, 'scripts/shell-words.mjs')).href);
const { bare, base, trashCommand } = await import(pathToFileURL(join(ROOT, 'scripts/delete-match.mjs')).href);
const mod = await loadMod();
const { readVars } = await import(pathToFileURL(join(ROOT, 'mods/lib/rm-vars.mjs')).href);
// egress-scan.mjs returns at once on a line without its EGRESS_WORD, or with no sends(); the word is read from
// its source (it is not exported) so the two never drift.
const EGRESS_SRC = /^const EGRESS_WORD = \/(.+)\/;$/m.exec(readFileSync(join(ROOT, 'scripts/egress-scan.mjs'), 'utf8'));
if (!EGRESS_SRC) throw new Error('scripts/egress-scan.mjs no longer has `const EGRESS_WORD = /…/;`; update replay.mjs');
const EGRESS_WORD = new RegExp(EGRESS_SRC[1]);

// mods/rm-trash.tsx as node can load it: types stripped (it has no JSX), its imports pointed at this checkout,
// and the mod-only data folder lookup stubbed (only register() uses it, and the replay does not call register).
async function loadMod() {
  const src = readFileSync(join(ROOT, 'mods/rm-trash.tsx'), 'utf8');
  const warn = process.emitWarning;
  process.emitWarning = () => {}; // node 22 marks stripTypeScriptTypes experimental on every run
  let stripped;
  try {
    stripped = stripTypeScriptTypes(src, { mode: 'strip' });
  } finally {
    process.emitWarning = warn;
  }
  const at = pathToFileURL(join(ROOT, 'mods/rm-trash.tsx'));
  const js = stripped
    .replace(/from (['"])(\.\.?\/[^'"]+\.mjs)\1/g, (_, q, p) => `from ${JSON.stringify(new URL(p, at).href)}`) // the plugin's .mjs scripts and the mod's own lib/*.mjs
    .replace(/^import \{ dataDir \} from '\.\/lib\/paths'$/m, 'const dataDir = async () => undefined');
  // A mod-only TypeScript import (./lib/… without .mjs) node cannot load as it is: say so rather than fail on a cryptic import.
  if (/from ['"]\.\.?\//.test(js)) throw new Error('mods/rm-trash.tsx gained a relative import the replay does not map; update loadMod()');
  return import(`data:text/javascript,${encodeURIComponent(js)}`);
}

// ---------------------------------------------------------------------------------------------
// Read-only: every simple command of the line (sh -c, eval and shell here-documents opened up)
// runs a program that only reads, with no output redirect to a file. Unknown programs are not
// read-only, so the list errs toward "may write" and a stopper is a sure one.
const READS = new Set('ls cat head tail less more grep egrep fgrep rg ag wc jq yq echo printf pwd which whereis type file stat du df cut uniq tr column diff cmp comm basename dirname realpath readlink true false test [ [[ read : nl od xxd hexdump strings tree fd md5 shasum sha1sum sha256sum cksum id whoami uname sw_vers ps printenv lsof cd pushd popd sleep'.split(' '));
const GIT_READS = new Set('status log diff show rev-parse ls-files ls-tree grep blame describe shortlog cat-file merge-base rev-list for-each-ref reflog whatchanged name-rev show-ref symbolic-ref count-objects version help check-ignore var'.split(' '));
const GH_READS = { pr: /^(view|list|diff|checks|status)$/, issue: /^(view|list|status)$/, run: /^(view|list|watch)$/, repo: /^(view|list)$/, release: /^(view|list)$/, auth: /^status$/, search: /./ };

function gitReads(args) {
  let k = 0;
  while (k < args.length && /^-/.test(args[k])) k += /^(-C|-c|--git-dir|--work-tree|--namespace)$/.test(args[k]) ? 2 : 1;
  const sub = args[k];
  const rest = args.slice(k + 1);
  if (!sub) return true;
  if (GIT_READS.has(sub)) return !(sub === 'symbolic-ref' && (rest.filter((a) => !a.startsWith('-')).length > 1 || rest.some((a) => /^(-d|--delete)$/.test(a)))) && !(sub === 'reflog' && /^(expire|delete)$/.test(rest[0] ?? ''));
  // branch, tag and config list with these flags only; a name after them is a pattern only with a list flag
  // (`git branch --list -D x` deletes, so one write flag anywhere is enough to say no).
  const only = (flags, list) => rest.every((a) => !a.startsWith('-') || flags.test(a)) && (rest.every((a) => a.startsWith('-')) || rest.some((a) => list.test(a)));
  if (sub === 'branch') return only(/^(-a|-r|-v|-vv|-l|--list|--all|--remotes|--show-current|--contains|--no-contains|--merged|--no-merged|--points-at|--no-color|--color(=.*)?|--column(=.*)?|--format=.*|--sort=.*)$/, /^(-l|--list|--contains|--no-contains|--merged|--no-merged|--points-at)$/);
  if (sub === 'tag') return only(/^(-l|--list|-n\d*|--contains|--no-contains|--merged|--no-merged|--points-at|--column(=.*)?|--format=.*|--sort=.*)$/, /^(-l|--list|--contains|--no-contains|--merged|--no-merged|--points-at)$/);
  if (sub === 'config') {
    // A read: --get/--list, or one name alone (`git config user.name`); any other flag or a value writes.
    const flags = /^(--get|--get-all|--get-regexp|--list|-l|--global|--local|--system|--worktree|--show-origin|--show-scope|--name-only|--null|-z|--includes|--no-includes|--type=.*|--bool|--int|--path)$/;
    const names = rest.filter((a) => !a.startsWith('-')).length;
    if (/^(set|unset|edit|add|replace-all|rename-section|remove-section)$/.test(rest.find((a) => !a.startsWith('-')) ?? '')) return false; // git 2.46 subcommands
    return rest.every((a) => !a.startsWith('-') || flags.test(a)) && (rest.some((a) => /^(--get|--get-all|--get-regexp|--list|-l)$/.test(a)) ? names <= 2 : names === 1);
  }
  if (sub === 'remote') return rest.every((a) => /^(-v|--verbose)$/.test(a)) || /^(get-url|show)$/.test(rest.find((a) => !a.startsWith('-')));
  if (sub === 'stash' || sub === 'worktree' || sub === 'notes') return /^(list|show)$/.test(rest[0] ?? '');
  return false;
}

function ghReads(all) {
  let k = 0;
  while (k < all.length && /^-/.test(all[k])) k += /^(-R|--repo)$/.test(all[k]) ? 2 : 1;
  const args = all.slice(k);
  const [group, verb] = args;
  if (group === 'api') {
    // A GraphQL query is sent with -f query=…, and only a mutation writes.
    if (verb === 'graphql') return !args.some((a) => /\bmutation\b/.test(a) || /^(--input|-X|--method)/.test(a));
    return !args.some((a, j) => /^(-f|-F|--field|--raw-field|--input)(=|$)|^-[fF]./.test(a) || /^(-X|--method)$/.test(a) && !/^get$/i.test(args[j + 1] ?? '') || /^(-X|--method=)(?!get$)./i.test(a));
  }
  return Object.hasOwn(GH_READS, group) && GH_READS[group].test(verb ?? '');
}

export function readOnly(command) {
  const cs = mod.segments(command);
  if (!cs.length) return false;
  return cs.every((c) => {
    if (c.out.some((x) => x.t !== '/dev/null')) return false;
    const { w } = bare(c.w);
    if (!w.length) return !c.w.some((x) => x.dyn); // assignments or keywords alone; X=$(…) runs its own segment
    // Shell syntax that runs nothing itself: `for x in …` and `case $x in` (their words only expand; a $( ) in
    // them is a segment of its own), the closing words, and a case pattern left alone by the split: one glob
    // word right before its `)` or `|` (`*i18n*|*) …` → `*i18n*`, `*`), never a glob run as a program (`./*.sh`).
    if (/^(for|select)$/.test(w[0].t) && w[2]?.t === 'in' || w[0].t === 'case' || /^(esac|done|fi)$/.test(w[0].t)) return true;
    if (w.length === 1 && w[0].glob && /^\s*[|)]/.test(command.slice(c.end))) return true;
    if (w[0].dyn || w[0].sub) return false;
    const name = base(w[0].t);
    const args = w.slice(1).map((x) => x.t);
    if (args.some((a) => /^--output(=|$)/.test(a))) return false; // git diff/log --output, and the like, write a file
    // sh -c: the -c must come before the first operand (`bash deploy.sh -c ls` runs deploy.sh); the script is its own segment.
    if (/^(sh|bash|zsh)$/.test(name)) {
      const first = args.findIndex((a) => !a.startsWith('-'));
      return (first < 0 ? args : args.slice(0, first)).some((a) => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a)) || (c.here && !!c.body);
    }
    // A here-document body with $( ) or ` ` runs it when the delimiter is unquoted; the split does not open it up.
    if (c.here && /\$\(|`/.test(c.body ?? '')) return false;
    if (name === 'eval') return true; // opened up as its own segments
    // sed writes with -i, and with a w/W command or the w flag of s (`1w out`, `s/a/b/w out`); e runs a command.
    // A script in a file (-f) is not read here, so it may write.
    if (name === 'sed') return !args.some((a) => /^(-i|--in-place|-f|--file)/.test(a) || /^-[a-zA-Z]*[if]/.test(a) || (!a.startsWith('-') || /^--expression=/.test(a)) && /(^|[;}\s/\d$!=])[wWe](\s|$)/.test(a));
    if (name === 'date') return !args.some((a) => /^(-s|--set)/.test(a) || /^\d{4,}/.test(a)); // date -s, or BSD `date 2611150000`, sets the clock
    if (name === 'find') return !args.some((a) => /^-(delete|exec|execdir|ok|okdir|fprint\w*|fls)$/.test(a));
    if (name === 'awk') return !args.some((a) => /system\s*\(|>|\|/.test(a) || /^-[a-zA-Z]*[fi]|^--(file|include|load)/.test(a)); // -f script, gawk -i inplace
    // The other reads with a writing mode: yq -i, tree -o, fd -x/-X, and uniq or xxd with an output operand.
    if (name === 'yq') return !args.some((a) => /^(-i|--inplace)/.test(a));
    if (name === 'tree') return !args.some((a) => /^-o/.test(a));
    if (name === 'fd') return !args.some((a) => /^(-x|-X|--exec|--exec-batch)$/.test(a));
    if (name === 'uniq' || name === 'xxd') return args.filter((a) => !a.startsWith('-')).length < 2;
    if (name === 'sort') return !args.some((a) => /^(-o|--output)/.test(a));
    if (name === 'git') return gitReads(args);
    if (name === 'gh') return ghReads(args);
    return READS.has(name);
  });
}

// ---------------------------------------------------------------------------------------------
// The Bash calls of the transcripts: one per tool_use id, with its folder, time and the session's
// permission mode at that point (the last permission-mode record before it).
export function collect(projects, sinceMs) {
  const files = [];
  const walk = (dir) => {
    let names;
    try {
      names = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const d of names) {
      const p = join(dir, d.name);
      if (d.isDirectory()) walk(p);
      else if (d.name.endsWith('.jsonl')) {
        try {
          if (statSync(p).mtimeMs >= sinceMs) files.push(p);
        } catch {}
      }
    }
  };
  walk(projects);
  const seen = new Set();
  const calls = [];
  for (const file of files.sort()) {
    let mode = 'default';
    let text;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split('\n')) {
      if (!line.includes('ermission') && !line.includes('"Bash"')) continue;
      let o;
      try {
        o = JSON.parse(line);
      } catch {
        continue;
      }
      if (typeof o.permissionMode === 'string' && (o.type === 'permission-mode' || o.type === 'user')) mode = o.permissionMode;
      if (o.type !== 'assistant' || !Array.isArray(o.message?.content)) continue;
      const at = Date.parse(o.timestamp);
      if (!(at >= sinceMs)) continue;
      for (const c of o.message.content) {
        const command = c?.input?.command;
        if (c?.type !== 'tool_use' || c.name !== 'Bash' || typeof command !== 'string' || seen.has(c.id)) continue;
        seen.add(c.id);
        calls.push({ id: c.id, command, cwd: typeof o.cwd === 'string' ? o.cwd : process.cwd(), mode, session: o.sessionId, at: o.timestamp });
      }
    }
  }
  return calls;
}

// Whether the folder a line works in is gone: its recorded cwd, or the one its first command, a top-level
// `cd <path>` or `git -C <path>`, names. The guards read that folder as it is now, so their answer there says
// nothing about the guard. The words are read as the guards read them (scripts/shell-words.mjs); a path built at
// run time ($, a substitution, a glob, braces, ~user) or `cd -` is not judged, so the line counts as before. A
// `git -C` moves only its own command, so it counts only when no other git of the line runs in the recorded cwd.
export function folderGone({ command, cwd }) {
  if (!existsSync(cwd)) return true;
  let segs;
  try {
    segs = shellWords(command);
  } catch {
    return false; // unreadable: judged as before
  }
  const [first, ...rest] = segs;
  if (!first || first.depth) return false;
  const w = first.w;
  const gitC = w[0]?.t === 'git' && w[1]?.t === '-C' && !rest.some((s) => s.w[0] && basename(s.w[0].t) === 'git');
  const word = w[0]?.t === 'cd' ? w[1] : gitC ? w[2] : undefined;
  if (!word?.t || word.dyn || word.glob || word.br || /^-|^~[^/]/.test(word.t)) return false;
  return !existsSync(resolve(cwd, word.t.replace(/^~(?=\/|$)/, homedir())));
}

// ---------------------------------------------------------------------------------------------
// One reason per finding, the specifics (paths, numbers, quoted text) taken out, so like denies group.
export function reasonKey(text) {
  const first = String(text).split('\n')[0];
  const trash = /cannot be moved to the Trash \(([^)]*)\)/.exec(first);
  if (trash) return `delete that cannot go to the Trash (${trash[1]})`;
  return first
    .replace(/^onscope[\w -]*:\s*/, '')
    .replace(/(looks like a credential) at .*?(?=( to |\.\s|$))/, '$1 at …')
    .replace(/`[^`]*`/g, '`…`')
    .replace(/"[^"]*"/g, '"…"')
    .replace(/(^|[\s(])[~.]?\/\S+/g, '$1<path>')
    .replace(/(^|[\s(:,])(?<!\bto )[\w.-]+\/[\w./-]*\.\w+/g, '$1<path>') // relative file paths, not a repo named as the target or xargs/parallel
    .replace(/\d+/g, 'N')
    .replace(/<path>(:N)?(, <path>(:N)?)*/g, '<path>')
    .split(/\.\s/)[0]
    .slice(0, 160);
}

// A hook's answer as the replay counts it: block (deny, or exit 2), ask, warn (a systemMessage only), or none.
export function verdict(code, stdout, stderr) {
  if (code === 2) return { kind: 'block', reason: stderr.trim() || 'exit 2' };
  if (code !== 0) return { kind: 'error', reason: (stderr.trim() || `exit ${code}`).split('\n')[0] };
  let out;
  try {
    out = stdout.trim() ? JSON.parse(stdout.trim().split('\n').pop()) : undefined;
  } catch {
    return { kind: 'error', reason: `unreadable hook output: ${stdout.slice(0, 80)}` };
  }
  const d = out?.hookSpecificOutput?.permissionDecision;
  if (d === 'deny' || d === 'ask') return { kind: d === 'deny' ? 'block' : 'ask', reason: out.hookSpecificOutput.permissionDecisionReason ?? d };
  if (out?.systemMessage) return { kind: 'warn', reason: out.systemMessage };
  return { kind: 'none' };
}

function runHook(script, call, env) {
  const input = JSON.stringify({ session_id: 'guard-replay', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: call.command }, cwd: call.cwd, permission_mode: call.mode });
  return new Promise((done) => {
    const p = spawn(process.execPath, [join(ROOT, 'scripts', script)], { cwd: existsSync(call.cwd) ? call.cwd : tmpdir(), env });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), 35000); // the hook's own timeout is 30 s
    p.stdout.on('data', (b) => (stdout += b));
    p.stderr.on('data', (b) => (stderr += b));
    p.on('error', (err) => {
      clearTimeout(timer);
      done({ kind: 'error', reason: err.message });
    });
    p.on('close', (code, signal) => {
      clearTimeout(timer);
      done(signal ? { kind: 'error', reason: `killed (${signal}): over the hook timeout` } : verdict(code, stdout, stderr));
    });
    p.stdin.on('error', () => {});
    p.stdin.end(input);
  });
}

// The plugin's own safety.mjs, as the mod checks it by real path: this checkout's, or an installed onscope
// plugin's (the transcripts name the installed copy the session ran).
function ownSafety(word, cwd) {
  const path = real(resolve(cwd, word));
  if (path.toLowerCase() === real(join(ROOT, 'scripts/safety.mjs')).toLowerCase()) return true;
  try {
    return basename(path) === 'safety.mjs' && JSON.parse(readFileSync(join(dirname(path), '..', '.claude-plugin', 'plugin.json'), 'utf8')).name === 'onscope';
  } catch {
    return false;
  }
}

// The mod's Bash check, in its order (mods/rm-trash.tsx register): a nested claude that skips permissions,
// a safety.mjs that is not the plugin's own, then the delete matcher. A nested claude while a switch change
// waits is left out: that depends on a live pending file, not on the command.
// Like the mod, the first deny answers. A check that throws is counted as an error (the mod would not let the line run).
export function modCheck(call) {
  try {
    if (mod.nestedClaude(call.command) === 'bypass') return [{ guard: 'safety', kind: 'block', reason: 'a nested claude may not skip permissions' }];
    const script = mod.plainSafety(call.command);
    if (script && !ownSafety(script, call.cwd)) return [{ guard: 'safety', kind: 'block', reason: "only the plugin's own scripts/safety.mjs may run" }];
    // As register(): $ names read first (lib/rm-vars); the probe, with each temp rm as a plain rm, gives the deny.
    const vars = readVars(call.command, 'STAMP');
    const probe = trashCommand(vars.probe, '/T', 'STAMP');
    if (probe.deny) return [{ guard: 'rm-trash', kind: 'block', reason: probe.deny }];
    if (!probe.command) return [];
    const found = [];
    if (!vars.temps || trashCommand(vars.command, '/T', 'STAMP').command) found.push({ guard: 'rm-trash', kind: 'rewrite', reason: 'plain rm moved to the Trash' });
    if (vars.temps) found.push({ guard: 'rm-trash', kind: 'rewrite', reason: 'rm of a temp path, checked when it runs' });
    return found;
  } catch (err) {
    return [{ guard: 'rm-trash', kind: 'error', reason: `the mod's check threw: ${err.message}` }];
  }
}

// A scratch config folder: settings.json and the onscope switch files copied, so the hooks see the owner's
// switches and their writes (a safety.mjs preview noted by the secret scan) land in the copy.
function scratchConfig() {
  const dir = mkdtempSync(join(tmpdir(), 'onscope-guard-replay-'));
  const from = configDir();
  mkdirSync(join(dir, 'onscope'), { recursive: true });
  for (const f of ['settings.json', 'onscope/safety.json', 'onscope/setup-state.json', 'onscope/workers.json']) {
    try {
      copyFileSync(join(from, f), join(dir, f));
    } catch {}
  }
  return dir;
}

async function replay(calls, { jobs = 8 } = {}) {
  const config = scratchConfig();
  const env = { ...process.env, CLAUDE_CONFIG_DIR: config, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' };
  delete env.CLAUDE_PLUGIN_DATA;
  const results = [];
  let next = 0;
  const worker = async () => {
    while (next < calls.length) {
      const call = calls[next++];
      const found = modCheck(call);
      const cwdGone = folderGone(call);
      // The hooks' own early gates, so a process starts only where the hook would look (unreadable: let it decide).
      const gate = (f) => {
        try {
          return f().length > 0;
        } catch {
          return true;
        }
      };
      const git = gate(() => gitActions(call.command, call.cwd));
      const egress = EGRESS_WORD.test(call.command) && gate(() => sends(call.command, call.cwd));
      let ro;
      try {
        ro = readOnly(call.command);
      } catch {
        ro = false;
      }
      for (const [guard, script, on] of [['secret-scan', 'secret-scan.mjs', git], ['egress-scan', 'egress-scan.mjs', egress]]) {
        if (!on) continue;
        const f = { guard, ...(await runHook(script, call, env)) };
        // The hooks answer by mode (bypassPermissions turns some denies into warnings, others only deny there),
        // and a subagent's transcript records no mode at all. So a read-only line the recorded mode lets through
        // is asked again in the other mode; a block there is a stopper too.
        const other = call.mode === 'bypassPermissions' ? 'default' : 'bypassPermissions';
        const again = ro && f.kind !== 'block' && f.kind !== 'error' && (await runHook(script, { ...call, mode: other }, env));
        if (again?.kind === 'block') Object.assign(f, { strict: other, reason: f.kind === 'none' ? again.reason : f.reason });
        if (f.kind !== 'none' || f.strict) found.push(f);
      }
      results.push({ call, readOnly: ro, cwdGone, found });
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.max(1, jobs) }, worker));
  } finally {
    rmSync(config, { recursive: true, force: true });
  }
  return results.sort((a, b) => String(a.call.at).localeCompare(String(b.call.at)));
}

// Counts by guard, kind and reason; the blocked commands; the stoppers (read-only and blocked, in a folder that
// still exists: a folder gone since makes git reads fail, which says nothing about the guard).
export function summarize(results) {
  const counts = {};
  const blocked = [];
  const stoppers = [];
  for (const r of results) {
    const guards = [];
    for (const f of r.found) {
      const reason = reasonKey(f.reason);
      const key = `${f.guard}\t${f.kind}\t${reason}`;
      counts[key] = (counts[key] ?? 0) + 1;
      if (f.kind === 'block' || f.kind === 'error') guards.push(`${f.guard}: ${reason}`);
      else if (f.strict) guards.push(`${f.guard}: ${reason} (${f.kind === 'none' ? 'passes' : `${f.kind}s`} in ${r.call.mode} mode; blocks in ${f.strict} mode)`);
    }
    if (!guards.length) continue;
    const row = { at: r.call.at, mode: r.call.mode, cwd: r.call.cwd, cwdGone: r.cwdGone, readOnly: r.readOnly, guards, command: r.call.command };
    blocked.push(row);
    if (r.readOnly && !r.cwdGone) stoppers.push(row);
  }
  return { commands: results.length, readOnly: results.filter((r) => r.readOnly).length, counts, blocked, stoppers };
}

const show = (command) => {
  const c = clean(command);
  const one = (c || '[withheld: holds a credential shape]').replace(/\s*\n\s*/g, ' ⏎ ');
  return one.length > 240 ? `${one.slice(0, 237)}...` : one;
};

function report(s, days) {
  const lines = [`guard replay: ${s.commands} Bash commands (${s.readOnly} read-only) from the last ${days} days, run through the guards of ${ROOT}`, ''];
  const keys = Object.keys(s.counts).sort();
  lines.push('count  guard        kind     reason');
  for (const k of keys) {
    const [guard, kind, reason] = k.split('\t');
    lines.push(`${String(s.counts[k]).padStart(5)}  ${guard.padEnd(11)}  ${kind.padEnd(7)}  ${reason}`);
  }
  if (!keys.length) lines.push('    0  (no guard said anything)');
  lines.push('', `blocked: ${s.blocked.length} (read-only and blocked: ${s.stoppers.length}, target 0)`);
  for (const b of s.blocked) lines.push(`- ${b.readOnly ? '[READ-ONLY] ' : ''}${b.cwdGone ? '[folder gone] ' : ''}${b.at} ${b.mode} | ${b.guards.join('; ')}`, `    ${show(b.command)}`);
  lines.push('', s.stoppers.length ? `STOP: ${s.stoppers.length} read-only command(s) blocked; this guard change must not be released as it is.` : 'OK: no read-only command blocked.');
  return lines.join('\n');
}

if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  const opt = (name, fallback) => {
    const k = args.indexOf(name);
    return k >= 0 && args[k + 1] ? args[k + 1] : fallback;
  };
  const days = Number(opt('--days', 7));
  const jobs = Number(opt('--jobs', 8));
  const projects = resolve(opt('--projects', join(configDir(), 'projects')));
  if (!(days > 0) || !(jobs > 0) || !existsSync(projects)) {
    console.error('usage: node evals/guard-replay/replay.mjs [--days 7] [--projects <dir>] [--jobs 8] [--json]');
    process.exit(2);
  }
  const results = await replay(collect(projects, Date.now() - days * 86400000), { jobs });
  const s = summarize(results);
  const shown = (rows) => rows.map((b) => ({ ...b, command: show(b.command) }));
  if (args.includes('--json')) console.log(JSON.stringify({ ...s, blocked: shown(s.blocked), stoppers: shown(s.stoppers) }, null, 2));
  else console.log(report(s, days));
  process.exitCode = s.stoppers.length ? 1 : 0; // not process.exit(): a piped stdout would be cut before it drains
}

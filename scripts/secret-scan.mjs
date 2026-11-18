// PreToolUse hook on Bash: before git commit or git push, scan what would leave the working tree
// for credential shapes, and apply the commit/push safety switches per scope. A finding asks the
// owner (the reason names file and line, never the secret). Other commands get no output.
//
// Only forms it fully understands get the narrow scan: plain git (after quotes, backslashes and
// known wrappers are removed) with built-in subcommands or plain aliases, `git add`/`stage`
// earlier in the line, pathspec commits and pushed refspecs. Anything else that may run git (an
// unknown program in front of it, a shell string, an unknown subcommand, a git config or GIT_*
// export earlier in the line, -c alias./remote./push./branch.) scans everything in that repo.
// Any error exits 2, which blocks the call even if the hook entry lost its onFailure: block; a
// scan that runs out of time asks.
import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readStdin } from './lib/io.mjs';
import { real, settingsPath } from './lib/paths.mjs';
import { STRIPE_PUBLISHABLE, VENDOR_SHAPES } from './lib/redact.mjs';
import { note } from './safety-confirm.mjs';
import { shellWords } from './shell-words.mjs';
import { GIT_SAFE } from './safety-lines.mjs';
import { defaults, effective, readSafety, scopesFor } from './safety.mjs';

// The vendor-token shapes are redact's VENDOR_SHAPES (lib/redact.mjs), one list for both; the scanner
// owns the rest: key = value and a YAML key whose value sits on the next, indented line. Env
// references and placeholders pass. A quoted password or secret needs 8+ characters and is not an ordinary word (lowercase or Capitalised,
// up to 12 letters) or natural-language text (isText below); an unquoted value needs 16+ characters with a digit.
const KEY = String.raw`(?:^|[^A-Za-z0-9])[A-Za-z0-9_]*(?:api[_-]?key|secret|token|passw(?:or)?d|credential|private[_-]?key)[A-Za-z0-9_]*["']?\s*`;
const PW_KEY = String.raw`(?:^|[^A-Za-z0-9])[A-Za-z0-9_]*(?:secret|passw(?:or)?d)[A-Za-z0-9_]*["']?\s*`;
const VALUE = String.raw`["']?(?!process\.env|\$\{|<)(?=[A-Za-z0-9+/=_.~!@%^*-]*?\d)[A-Za-z0-9+/=_.~!@%^*-]{16,}`;
const QUOTED = String.raw`(["'])(?![a-z]{1,12}\1)(?![A-Z][a-z]{1,11}\1)(?![<$%{])([^"'\n]{8,}?)\1`;
const SHAPES = [...VENDOR_SHAPES, new RegExp(`${KEY}[:=]\\s*${VALUE}`, 'i')];
const PW_QUOTED = new RegExp(`${PW_KEY}[:=]\\s*${QUOTED}`, 'gi');
// Natural-language text, such as a UI label in a locale catalog (2026-11-17: Thai login labels stopped a commit and a push).
// Every blank-separated part is a word (letters, joined by a hyphen, with outer punctuation) or a number, words outnumber
// numbers, and a value with no blank is mostly non-ASCII letters, since Thai writes a phrase without blanks. A mixed part
// (Acme1!, Xq7#mP2) keeps the value a credential. Plain JS, not regex lookaheads: those backtracked on long values.
const WORD = /^[(["]?[\p{L}\p{M}]+(?:[-‐–][\p{L}\p{M}]+)*[.,:;!?…)\]]*$/u;
const NUMBER = /^[(]?\p{Nd}+[.,:;!?…)%]*$/u;
function isText(value) {
  const parts = value.split(/[ \t]+/).filter(Boolean);
  const words = parts.filter((w) => WORD.test(w)).length;
  const numbers = parts.filter((w) => NUMBER.test(w)).length;
  if (words + numbers < parts.length || words <= numbers) return false;
  if (parts.length > 1) return true;
  const nonAscii = (value.match(/[^\P{L}\x00-\x7F]/gu) ?? []).length;
  return nonAscii * 2 > (value.match(/\p{L}/gu) ?? []).length;
}
const pwHit = (line) => [...line.matchAll(PW_QUOTED)].some((m) => !isText(m[2]));
const KEY_ONLY = new RegExp(`${KEY}:\\s*(?:[|>][-+]?)?\\s*$`, 'i');
const NEXT_VALUE = new RegExp(`^\\s+${VALUE}["']?\\s*$`);
// A Stripe publishable key is public by design, so it is taken out of the line before any rule reads
// it, under any key name. Only a whole key: lowercase, as Stripe writes it, and ending at a blank, a
// quote, the line's end or closing punctuation; `pk_live_…#more` or `pk_live_….more` is still read.
const PUBLISHABLE = new RegExp(`${STRIPE_PUBLISHABLE.source}(?=[.,;:!?)\\]]*(?:[\\s"'\`]|$))`, 'g');
const unpublish = (line) => line?.replace(PUBLISHABLE, ' ');
const hit = (line, prev) => {
  const l = unpublish(line);
  const p = unpublish(prev);
  return SHAPES.some((re) => re.test(l)) || pwHit(l) || (p !== undefined && KEY_ONLY.test(p) && NEXT_VALUE.test(l));
};

const MAX = 32 * 1024 * 1024;
const FILE_MAX = 1024 * 1024;
// The whole scan stays well inside the hook's 30 s timeout; each git call gets what is left.
const BUDGET = Number(process.env.ONSCOPE_SCAN_BUDGET_MS) || 20000;
const deadline = Date.now() + BUDGET;
class OutOfTime extends Error {}

// Credential hits of this run (secret-scan = ask), kept outside main so a later OutOfTime or error
// cannot drop them. In bypassPermissions nobody sees a systemMessage in a background worker, so a
// hit is a deny whose reason Claude reads (F2 of docs/spikes/security-pass.md).
const credentials = [];
function denyCredentials(more) {
  const reason = [...credentials, more, '(bypassPermissions: denied, since nobody would see a warning. Nobody can approve it from here, and the safety switches are the owner\'s alone: never change them yourself. If it is not a secret, tell the owner.)'].filter(Boolean).join('\n');
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
}

const BUILTIN = new Set(
  'add stage commit push status diff log show fetch pull checkout switch branch merge rebase reset restore stash tag remote config init clone rev-parse ls-files ls-tree ls-remote cat-file rev-list for-each-ref show-ref symbolic-ref cherry-pick cherry revert worktree submodule grep blame shortlog describe bisect gc reflog notes archive help version update-index read-tree mv rm clean apply am format-patch check-ignore check-attr count-objects fsck prune name-rev range-diff sparse-checkout maintenance var'.split(' '),
);
const BLIND = new Set(['stash', 'apply', 'am', 'update-index', 'read-tree', 'restore']);
// git steps that move neither HEAD nor a local branch or tag (a tag step is read on its own).
const STILL = new Set(['push', 'tag', 'status', 'diff', 'log', 'show', 'rev-parse', 'ls-files', 'ls-tree', 'ls-remote', 'cat-file', 'rev-list', 'for-each-ref', 'show-ref', 'describe']);

// A push moves this repo's own branches and tags when it pushes to itself (git push . x:refs/tags/v1,
// or a remote whose URL is this repo or another worktree of it). True only when the push names a
// configured remote and each of its push URLs (insteadOf applied) is a network URL or another repo.
function pushesElsewhere(ctx, args) {
  if (args.some((a) => a.dyn || /^(--repo|--receive-pack|--exec)(=|$)/.test(a.t))) return false;
  const name = args.find((a) => !a.t.startsWith('-'))?.t;
  if (!name) return false;
  const urls = git(ctx, ['remote', 'get-url', '--push', '--all', name], [0, 2, 128]);
  if (urls.status) return false;
  const own = git(ctx, ['rev-parse', '--path-format=absolute', '--git-common-dir']).text.trim();
  return urls.text.split('\n').filter(Boolean).every((url) => {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url) && !/^file:/i.test(url)) return true;
    if (/^[^/]+:/.test(url) && !/^file:/i.test(url)) return true; // host:path, as ssh reads it
    const dir = resolve(ctx.dir, url.replace(/^file:\/\//i, ''));
    try {
      const theirs = git({ ...ctx, dir, env: {} }, ['rev-parse', '--path-format=absolute', '--git-common-dir'], [0, 128]);
      return theirs.status === 0 && real(theirs.text.trim()) !== real(own);
    } catch (err) {
      if (err instanceof OutOfTime) throw err;
      return false; // a folder that is not there
    }
  });
}

// pushesElsewhere, false when git cannot run there (a -C folder that is not there yet).
function elsewhere(ctx, args) {
  try {
    return pushesElsewhere(ctx, args);
  } catch (err) {
    if (err instanceof OutOfTime) throw err;
    return false;
  }
}

// The tag a git tag step makes and the commit it names (HEAD when none), or undefined when the step
// could be anything else: a list, a delete, an expansion, an option it does not know.
function tagMade(args) {
  const pos = [];
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a.dyn) return undefined;
    if (a.t === '--') {
      pos.push(...args.slice(k + 1).map((x) => (x.dyn ? '' : x.t)));
      break;
    }
    if (/^--(message|file|local-user|cleanup)$/.test(a.t)) k++;
    else if (/^--(annotate|sign|no-sign|force|edit|no-edit|(message|file|local-user|cleanup)=.*)$/.test(a.t)) continue;
    else if (/^-[asfe]*[mFu]$/.test(a.t)) k++;
    else if (/^-[asfe]+$|^-[asfe]*[mFu]./.test(a.t)) continue;
    else if (a.t.startsWith('-')) return undefined;
    else pos.push(a.t);
  }
  if (!pos.length || pos.length > 2 || pos.some((p) => !p)) return undefined;
  return { name: pos[0], target: pos[1] ?? 'HEAD' }; // git tag takes the name as written: refs/tags/v1 makes refs/tags/refs/tags/v1
}
// Wrappers that run their argument as the command, with the flags that take a value.
const WRAPPERS = { command: null, rtk: null, builtin: null, exec: /^-a$/, nohup: null, time: null, nice: /^-n$/, noglob: null, caffeinate: /^-[tw]$/, stdbuf: /^-[ioe]$/, xcrun: /^--(sdk|toolchain|log)$/, timeout: /^-[sk]$|^--(signal|kill-after)$/, sudo: /^-[ugCDhprtU]$/, doas: /^-[uC]$/, env: /^-u$|^--unset$/ };
// Programs whose git argument is a word to print, search, document or install, not a command they
// run (npm, yarn and pnpm exec/x/dlx/run excepted below). Their output piped into a shell is caught
// by the shell rule; a package's own install scripts are outside this scan.
const KNOWN_SAFE = new Set(['echo', 'printf', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'man', 'info', 'whatis', 'which', 'type', 'whereis', 'help', 'brew', 'port', 'apt', 'apt-get', 'dnf', 'yum', 'apk', 'npm', 'yarn', 'pnpm', 'pip', 'pip3']);
const WRITERS = new Set(['cp', 'mv', 'ln', 'curl', 'wget', 'tee', 'rsync', 'install', 'dd', 'unzip', 'tar', 'scp']);
// git itself, or a git-core binary (git-commit, git-push) that runs the same step, as a word or
// inside one (a path, a shell string).
const gitWord = (t) => /(^|[\s;&|(`/])git(-[a-z-]+)?(\s|$)/.test(t);
// Shells that run text fed through a pipe, here-document or here-string.
const SHELLS = /^(sh|bash|zsh|dash|ksh|mksh|ash|yash|fish|csh|tcsh)$/;
// Interpreters whose code string (-c, -e, eval) can run git without naming it as a shell word.
const INTERP = /^(node|nodejs|python[\d.]*|pypy[\d.]*|perl|ruby|bun|deno|php|osascript|lua|Rscript)$/;

// Strip ( { and the known wrappers with their flags, collecting GIT_* assignments. An unknown
// flag on a wrapper, env -S and similar make the segment uncertain.
function unwrap(words, env) {
  const w = words.map((x) => ({ ...x }));
  while (w.length && /^[({]+$/.test(w[0].t)) w.shift();
  if (w[0]) w[0].t = w[0].t.replace(/^[({]+/, '');
  while (w.length && /^[)}]+$/.test(w.at(-1).t)) w.pop();
  if (w.length) w.at(-1).t = w.at(-1).t.replace(/[)}]+$/, '');
  let assigned = false;
  for (;;) {
    const a = w[0]?.t ?? '';
    const assign = /^([A-Za-z_]\w*)=(.*)$/s.exec(a);
    if (assign) {
      if (/^GIT_/.test(assign[1]) || gitWord(assign[2])) {
        if (w[0].dyn) return { uncertain: true };
        env[assign[1]] = assign[2];
      }
      assigned = true;
      w.shift();
    } else if (Object.hasOwn(WRAPPERS, a) && !w[0].dyn) {
      if (a === 'command' && /^-[vV]$/.test(w[1]?.t ?? '')) return { w: [] };
      w.shift();
      if (a === 'rtk' && w[0]?.t === 'proxy') w.shift();
      const val = WRAPPERS[a];
      while (w[0]?.t.startsWith('-') || (a === 'env' && /^[A-Za-z_]\w*=/.test(w[0]?.t ?? ''))) {
        const f = w.shift();
        if (a === 'env' && /^[A-Za-z_]\w*=/.test(f.t)) {
          if (/^GIT_/.test(f.t)) env[f.t.slice(0, f.t.indexOf('='))] = f.t.slice(f.t.indexOf('=') + 1);
        } else if (val?.test(f.t)) w.shift();
        else if (!/^-[A-Za-z]+$|^-\d+$|^-[oie]\w+$|^--$/.test(f.t) || (a === 'env' && f.t !== '-i' && f.t !== '--')) return { uncertain: true };
      }
      if (a === 'timeout') w.shift();
    } else return { w, assigned: assigned && !w.length };
  }
}

function cleanEnv(extra = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  return { ...env, ...extra, GIT_TERMINAL_PROMPT: '0' };
}

// Runs git in a repo context; throws on any exit code not in `ok`, and OutOfTime past the budget.
function git(ctx, args, ok = [0]) {
  const left = deadline - Date.now();
  if (left <= 0) throw new OutOfTime();
  const fixed = [...GIT_SAFE, '-c', 'core.quotePath=false', '-c', 'diff.noprefix=false', '-c', 'diff.mnemonicPrefix=false', '-c', 'diff.relative=false', '-c', 'core.attributesFile=/dev/null'];
  const res = spawnSync('git', [...fixed, ...args], { cwd: ctx.dir, env: cleanEnv(ctx.env), encoding: 'utf8', maxBuffer: MAX, timeout: Math.min(left, 15000) });
  if (res.error?.code === 'ETIMEDOUT' || (res.signal && Date.now() >= deadline - 5)) throw new OutOfTime();
  if (res.error?.code === 'ENOBUFS') return { tooLarge: true, text: '', status: 0 };
  if (res.error) throw res.error;
  if (!ok.includes(res.status)) throw new Error(`git ${args.slice(0, 2).join(' ')} failed in ${ctx.dir}: ${res.stderr.trim().split('\n')[0]}`);
  return { text: res.stdout, status: res.status };
}

const repoKey = (ctx) => realpathSync.native(git(ctx, ['rev-parse', '--absolute-git-dir']).text.trim());
const RISKY_CONFIG = /^(alias|remote|push|branch|url|include|includeif)\./i;

// The git steps in a shell line: commit, push, or "any" (scan everything), with the repo
// context each runs in.
export function gitActions(command, cwd) {
  const actions = [];
  const added = new Map();
  let dir = cwd;
  const stack = [];
  let blind = '';
  // The folder or repo came from an expansion or a GIT_DIR-like variable set earlier, so a "scan
  // everything" runs in a guessed repo.
  let dirLost = false;
  const MOVES_REPO = /^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|NAMESPACE)=/;
  let unsure = false;
  // A line that cannot be read with certainty scans ignored files too only when it forces (git add -f).
  const force = /(^|\s)(-[a-zA-Z]*f[a-zA-Z]*|--force)(\s|$)/.test(command);
  let carry = '';
  // Tags a git tag step on this line makes before a push sends them (#303): repo and name to the
  // commit, read when the line is. Only while every step so far leaves HEAD, branches and tags as
  // they were (STILL): after any other step tags is null, and a push of a tag not yet made scans every
  // branch and tag, as before. A step's still is read at the next one's start, past the loop's continues.
  let tags = new Map();
  let still = true;
  // One shell line; a sh -c or bash -c body is read the same way, with the same state, as
  // egress-scan reads it (depth caps the nesting).
  const walk = (line, depth) => {
    const segs = shellWords(line);
    // Git named anywhere in the line: a word or a here-document or here-string text.
    const lineGit = segs.some((c) => c.w.some((x) => gitWord(x.t)) || gitWord(c.body));
    for (const seg of segs) {
      // A redirect on a git command writes after it, so it blinds only the steps after that one.
      blind ||= carry;
      if (!still) tags = null;
      still = false;
      carry = '';
      const writes = seg.out.some((o) => o.dyn || o.t !== '/dev/null');
      const env = {};
      const u = unwrap(seg.w, env);
      const ctx = { dir, env };
      const anyGit = seg.w.some((x) => gitWord(x.t)) || /\bgit\b/.test(seg.body);
      // sure: the segment is literally git commit or git push, only its arguments (or an earlier
      // step) are unread, so a credential in what it could send is denied in bypassPermissions like
      // a commit read in full (see sureScope). Its repo must be known: after a folder or repo change
      // it cannot follow it stays a warning. args: the push's own words when they were read.
      const uncertain = (sure, args = []) => {
        const known = sure && !dirLost;
        actions.push({ kind: 'any', ctx: known ? ctx : { dir, env: {} }, force, ...(known && { sure, added, args }) });
      };
      if (u.uncertain) {
        if (anyGit || unsure) uncertain();
        continue;
      }
      if (u.assigned && Object.keys(env).length) {
        unsure = true;
        dirLost ||= Object.entries(env).some(([k, v]) => MOVES_REPO.test(`${k}=${v}`));
        continue;
      }
      const w = u.w;
      const prog = w[0];
      if (!prog) continue;
      const name = basename(prog.t);
      if (name === 'cd' || name === 'pushd' || name === 'popd') {
        if (w[1]?.dyn) {
          blind ||= 'the line changes folder through an expansion';
          dirLost = true;
        } else if (name === 'popd') dir = stack.pop() ?? dir;
        else {
          if (name === 'pushd') stack.push(dir);
          dir = resolve(dir, (w[1]?.t ?? '~').replace(/^~(?=\/|$)/, process.env.HOME || '~'));
        }
        continue;
      }
      if (/^(export|declare|typeset|local|readonly)$/.test(name)) {
        if (w.slice(1).some((x) => x.dyn || /^GIT_/.test(x.t) || gitWord(x.t.slice(x.t.indexOf('=') + 1)))) unsure = true;
        dirLost ||= w.slice(1).some((x) => MOVES_REPO.test(x.t) || (x.dyn && !/^[A-Za-z_]\w*=/.test(x.t)));
        continue;
      }
      // sh -c 'body': the body runs in a subshell, so a cd inside it does not outlast it. Only the
      // -c among the shell's own options counts (bash deploy.sh -c prod is the script's argument).
      // A shell fed from a pipe or here-text may run that too, and a GIT_DIR-like prefix moves the
      // body's repo: those stay with the reading below.
      const own = (i) => w.slice(1, i).every((x) => !x.dyn && x.t.startsWith('-'));
      const read = !prog.dyn && SHELLS.test(name) && depth < 4 && !seg.piped && !seg.here && !Object.entries(env).some(([k, v]) => MOVES_REPO.test(`${k}=${v}`));
      // More options after -c (sh -c -- 'x', bash -c -e 'x') move the body: read none then.
      const body = read ? w.find((a, i) => i > 1 && /^-\w*c\w*$/.test(w[i - 1].t) && own(i) && !/^[-+]/.test(a.t)) : undefined;
      // A $VAR stays in the body's text and is read as an expansion there; a $( ) is not in it.
      if (body && !body.sub) {
        const keep = { dir, stack: [...stack], dirLost };
        const from = actions.length;
        walk(body.t, depth + 1);
        // Claude Code's own git push ask matches the outer line, never this body.
        for (const a of actions.slice(from)) if (a.raw) a.raw = seg.raw;
        ({ dir, dirLost } = keep);
        stack.splice(0, Infinity, ...keep.stack);
        if (writes) carry = `an earlier step in this line (${name}) writes files the scan cannot see yet`;
        continue;
      }
      if (prog.dyn || name !== 'git') {
        const safe = KNOWN_SAFE.has(prog.t) && !(/^(npm|yarn|pnpm)$/.test(name) && w.some((x) => /^(exec|x|dlx|run)$/.test(x.t)));
        const code = (INTERP.test(name) && w.slice(1).some((x) => /\bgit\b/.test(x.t))) || (SHELLS.test(name) && (seg.piped || seg.here) && lineGit);
        if ((prog.dyn && (unsure || /\bgit\b/.test(seg.raw))) || ((anyGit || code) && !safe)) uncertain();
        else if (writes || WRITERS.has(name)) blind ||= `an earlier step in this line (${name}) writes files the scan cannot see yet`;
        continue;
      }
      if (writes) carry = 'an earlier step in this line (git) writes files the scan cannot see yet';
      let args = w.slice(1);
      let sub;
      let bad = false;
      // lost: an expansion among git's own options (-C "$D", -c "$X", a flag word) hides the repo or
      // the step; an unknown but literal option leaves both known.
      let lost = false;
      for (let hop = 0; ; hop++) {
        let k = 0;
        for (; k < args.length && args[k].t.startsWith('-'); k++) {
          const a = args[k];
          const val = () => (args[++k] ? args[k] : ((bad = true), { t: '', dyn: false }));
          if (a.dyn) lost = true;
          else if (a.t === '-C') {
            const v = val();
            lost ||= v.dyn;
            ctx.dir = resolve(ctx.dir, v.t);
          } else if (a.t === '-c' || a.t === '--config-env') {
            const v = val();
            lost ||= v.dyn;
            bad ||= RISKY_CONFIG.test(v.t);
          } else if (/^--config-env=/.test(a.t)) bad ||= RISKY_CONFIG.test(a.t.slice(13));
          else if (/^--(git-dir|work-tree)(=|$)/.test(a.t)) {
            const v = a.t.includes('=') ? { t: a.t.slice(a.t.indexOf('=') + 1), dyn: false } : val();
            lost ||= v.dyn;
            ctx.env[a.t.startsWith('--git-dir') ? 'GIT_DIR' : 'GIT_WORK_TREE'] = v.t;
          } else if (/^--(namespace|exec-path)$/.test(a.t)) val();
          else if (!/^(--no-pager|-p|-P|--paginate|--bare|--no-replace-objects|--literal-pathspecs|--glob-pathspecs|--noglob-pathspecs|--icase-pathspecs|--no-optional-locks|--no-lazy-fetch|--no-advice|--(namespace|exec-path)=.*)$/.test(a.t)) bad = true;
        }
        if (args[k]?.dyn || lost) bad = true;
        for (const key of ['GIT_DIR', 'GIT_WORK_TREE']) if (ctx.env[key]) ctx.env[key] = resolve(ctx.dir, ctx.env[key]);
        sub = args[k]?.dyn ? undefined : args[k]?.t;
        if (bad) break;
        args = args.slice(k + 1);
        if (!sub || BUILTIN.has(sub)) break;
        const alias = hop < 5 ? git(ctx, ['config', '--get', `alias.${sub}`], [0, 1]).text.trim() : '';
        if (!alias || alias.startsWith('!')) {
          bad = true;
          break;
        }
        args = [...(shellWords(alias)[0]?.w ?? []), ...args];
      }
      const upload = sub === 'commit' || sub === 'push' ? sub : undefined;
      if (bad || (unsure && upload)) {
        uncertain(!lost && upload, bad ? [] : args);
        continue;
      }
      if (sub === 'stage') sub = 'add';
      if (STILL.has(sub) && (sub !== 'push' || (tags && elsewhere(ctx, args)))) still = true;
      if (sub === 'tag') {
        // A tag step it cannot read (or whose commit it cannot find) may move any tag. Its commit
        // counts only when named by HEAD, a local branch or tag, or its id: a push or fetch earlier
        // on the line moves a remote-tracking ref or FETCH_HEAD before the tag step runs.
        const made = tags && tagMade(args);
        // A target that names a tag made or moved earlier on the line reads, when the line runs, the
        // commit that step gave it, not the one there is now (git tag -f v1 x && git tag v9 v1).
        const madeHere = (t) => [...tags.keys()].some((k) => k === `${repoKey(ctx)}\0${t.replace(/^(refs\/)?tags\//, '')}`);
        const local = (t) => t === 'HEAD' || (!t.startsWith('-') && (/^[0-9a-f]{7,64}$/.test(t) || /^refs\/(heads|tags)\//.test(git(ctx, ['rev-parse', '--symbolic-full-name', t], [0, 128]).text.trim())));
        let sha = '';
        try {
          if (made && !madeHere(made.target) && local(made.target)) sha = git(ctx, ['rev-parse', '--verify', '-q', `${made.target}^{commit}`], [0, 1]).text.trim();
          if (sha) {
            // Every commit the name was given on this line: a second git tag of it may fail and leave the first.
            const key = `${repoKey(ctx)}\0${made.name}`;
            tags.set(key, [...(tags.get(key) ?? []), sha]);
          }
        } catch (err) {
          if (err instanceof OutOfTime) throw err;
          sha = '';
        }
        if (!sha) still = false;
      }
      if (sub === 'config') {
        if (!args.some((a) => /^(--get.*|--list|-l|get|list|--show-origin|--show-scope)$/.test(a.t))) unsure = true;
      } else if (sub === 'add') {
        let force = false;
        const specs = [];
        let all = false;
        for (const a of args) {
          if (a.dyn || a.t.startsWith('--pathspec-from-file')) all = true;
          else if (/^(-f|--force)$/.test(a.t) || /^-[a-zA-Z]*f/.test(a.t)) force = true;
          else if (/^(-A|--all|-u|--update)$/.test(a.t)) all = true;
          else if (!a.t.startsWith('-')) specs.push(a.t);
        }
        if (specs.some((s) => s.startsWith(':') || s === '.')) all = true;
        try {
          const key = repoKey(ctx);
          const prev = added.get(key) ?? { force: false, specs: [] };
          added.set(key, { force: prev.force || force, specs: all || !specs.length || prev.specs === null ? null : [...prev.specs, ...specs.map((s) => resolve(ctx.dir, s))] });
        } catch (err) {
          if (err instanceof OutOfTime) throw err;
        }
      } else if (BLIND.has(sub)) blind ||= `git ${sub} earlier in this line changes what gets committed`;
      else if (sub === 'commit') {
        let all = false;
        const paths = [];
        const files = [];
        let ddash = false;
        let dyn = false;
        for (let k = 0; k < args.length; k++) {
          const a = args[k].t;
          // A flag from an expansion (-$1 inside sh -c '...' _ a) may be -a; only a message is harmless.
          if (args[k].dyn && (ddash || !/^(-m|--message=)/.test(a))) dyn = true;
          if (ddash || !a.startsWith('-')) paths.push(resolve(ctx.dir, a));
          else if (a === '--') ddash = true;
          else if (a === '--all') all = true;
          else if (a.startsWith('--pathspec-from-file')) all = true;
          else if (a.startsWith('--file=')) files.push(a.slice(7));
          else if (a === '--file') files.push(args[++k]?.t ?? '-');
          else if (/^--(message|reuse-message|reedit-message|author|date|template|fixup|squash|cleanup|trailer)$/.test(a)) k++;
          else if (/^-[^-]/.test(a)) {
            for (let j = 1; j < a.length; j++) {
              if (a[j] === 'a') all = true;
              if ('mFCct'.includes(a[j])) {
                const v = j === a.length - 1 ? args[++k]?.t ?? '' : a.slice(j + 1);
                if (a[j] === 'F') files.push(v);
                break;
              }
            }
          }
        }
        if (dyn) uncertain('commit');
        else actions.push({ kind: 'commit', ctx, all, paths, files: files.filter((f) => f && f !== '-').map((f) => resolve(ctx.dir, f)), added, raw: seg.raw, blind });
      } else if (sub === 'push') actions.push({ kind: 'push', ctx, args, raw: seg.raw, blind, tags: new Map(tags ?? []) });
    }
  };
  walk(command, 0);
  return actions;
}

const DIFF = ['--text', '--no-textconv', '--no-ext-diff', '--no-color', '-U0'];

// Added lines of a unified diff (or git log -p) holding a credential shape: file, line, commit.
// `+++` names a file only in a diff header, so an added line starting "++" is still content.
// In a log, the message lines between "commit <sha>" and its first diff are scanned too.
export function findInDiff(text) {
  const found = [];
  let file = '';
  let n = 0;
  let commit = '';
  let header = false;
  let message = false;
  let prev;
  for (const line of text.split('\n')) {
    if (line.startsWith('commit ') && /^commit [0-9a-f]{7,}$/.test(line)) {
      commit = line.slice(7, 14);
      message = true;
    } else if (line.startsWith('diff --git ')) {
      header = true;
      message = false;
    } else if (message) {
      if (hit(line)) found.push(`the message of commit ${commit}`);
    } else if (header && line.startsWith('+++ ')) file = line.slice(4).replace(/^"?b\//, '').replace(/"$/, '');
    else if (line.startsWith('@@')) {
      header = false;
      n = Number(/\+(\d+)/.exec(line)?.[1] ?? 0);
      prev = undefined;
    } else if (!header && line.startsWith('+')) {
      if (hit(line.slice(1), prev)) found.push(`${file}:${n}${commit ? ` (commit ${commit})` : ''}`);
      prev = line.slice(1);
      n++;
    }
  }
  return found;
}

// The commits a push sends: refspec sources, --all/--tags/--mirror, a mirror remote, else the
// current branch. Anything it cannot resolve falls back to every branch and tag.
function pushRevs(ctx, args, made = new Map()) {
  const revs = new Set();
  // The tags made earlier on the line in this repo, by name.
  const repo = made.size ? `${repoKey(ctx)}\0` : '';
  const tags = new Map([...made].filter(([k]) => k.startsWith(repo)).map(([k, shas]) => [k.slice(repo.length), shas]));
  const positional = [];
  let wide = false;
  let del = false;
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a.dyn) wide = true;
    else if (/^(--all|--branches)$/.test(a.t)) revs.add('--branches');
    else if (a.t === '--mirror') revs.add('--all');
    else if (/^--(tags|follow-tags)$/.test(a.t)) revs.add('--tags');
    else if (/^(-d|--delete)$/.test(a.t)) del = true;
    else if (/^(--repo|-o|--push-option|--receive-pack|--exec)(=|$)/.test(a.t)) wide = true;
    else if (!a.t.startsWith('-')) positional.push(a.t);
  }
  const specs = positional.slice(1);
  const config = (k) => git(ctx, ['config', '--get', k], [0, 1]).text.trim();
  if (git(ctx, ['config', '--get-regexp', String.raw`^remote\..*\.mirror$`], [0, 1]).text.split('\n').some((l) => /\strue$/i.test(l))) revs.add('--all');
  if (config('push.followTags') === 'true') revs.add('--tags');
  for (const spec of del ? [] : specs) {
    const src = spec.replace(/^\+/, '').split(':')[0];
    if (!src) continue;
    // A tag made earlier on the line counts with its new commit, beside whatever the name reads as now.
    const shas = tags.get(src.replace(/^refs\/tags\//, ''));
    for (const sha of shas ?? []) revs.add(sha);
    const sha = src.includes('*') ? '' : git(ctx, ['rev-parse', '--verify', '-q', `${src}^{commit}`], [0, 1]).text.trim();
    if (sha) revs.add(sha);
    else if (!shas) wide = true;
  }
  if (!specs.length && !del && !revs.has('--branches') && !revs.has('--all')) {
    const configured = git(ctx, ['config', '--get-regexp', String.raw`^remote\..*\.push$`], [0, 1]).text.trim();
    if (config('push.default') === 'matching' || configured) wide = true;
    else if (git(ctx, ['rev-parse', '--verify', '-q', 'HEAD'], [0, 1]).status === 0) revs.add('HEAD');
  }
  if (wide) revs.add('--branches').add('--tags');
  // --tags (and --all) reads the tags there are now; a tag made earlier on the line is sent too.
  if (revs.has('--tags') || revs.has('--all')) for (const shas of tags.values()) for (const sha of shas) revs.add(sha);
  return [...revs];
}

// What the pushed remote already has: its remote-tracking refs. A remote it cannot name, or one this
// clone never fetched (or a URL), falls back to every remote's refs. A mirror's refs alone never
// count: a commit pushed to an internal mirror first is still scanned when it goes to GitHub.
function targetHas(ctx, args) {
  const every = ['--remotes'];
  if (args.some((a) => a.dyn || /^(--repo|-o|--push-option|--receive-pack|--exec)(=|$)/.test(a.t))) return every;
  // No remote named: git's own pick (pushRemote, pushDefault, the branch's remote, origin).
  const head = () => git(ctx, ['symbolic-ref', '-q', 'HEAD'], [0, 1]).text.trim();
  const name = args.find((a) => !a.t.startsWith('-'))?.t || git(ctx, ['for-each-ref', '--format=%(push:remotename)', head() || 'refs/heads/-']).text.trim() || 'origin';
  if (git(ctx, ['config', '--get', `remote.${name}.url`], [0, 1, 2]).status !== 0) return every;
  // --glob=refs/remotes/<name>/*, the * crossing slashes; a name with glob characters (only a hand-written
  // config has one) could match other remotes. A remote named <name>/x (a mirror) keeps its refs under
  // refs/remotes/<name>/x/: those are excluded (git 2.56 applies --exclude to --glob, not to --remotes=<pattern>).
  if (/[*?[\\]/.test(name)) return every;
  const nested = git(ctx, ['remote']).text.split('\n').filter((r) => r.startsWith(`${name}/`));
  const refs = git(ctx, ['for-each-ref', '--format=%(refname)', `refs/remotes/${name}/`]).text.split('\n');
  const own = refs.some((r) => r && !nested.some((o) => r.startsWith(`refs/remotes/${o}/`)));
  return own ? [...nested.map((o) => `--exclude=refs/remotes/${o}/*`), `--glob=refs/remotes/${name}/*`] : every;
}

function scanUntracked(ctx, { ignored, specs }, found, unscannable) {
  const top = git(ctx, ['rev-parse', '--show-toplevel']).text.trim();
  const at = { ...ctx, dir: top };
  const list = git(at, ['ls-files', '--others', '-z', ...(ignored ? [] : ['--exclude-standard']), ...(specs ? ['--', ...specs] : [])]);
  if (list.tooLarge) return true;
  let total = 0;
  for (const name of list.text.split('\0').filter(Boolean)) {
    if (Date.now() > deadline) throw new OutOfTime();
    const path = join(top, name);
    const st = lstatSync(path);
    if (!st.isFile()) continue;
    total += st.size;
    if (st.size > FILE_MAX || total > MAX) {
      unscannable.push(`${name} (too large)`);
      continue;
    }
    const text = readFileSync(path, 'utf8');
    if (text.includes('\0')) {
      unscannable.push(`${name} (binary)`);
      continue;
    }
    const lines = text.split('\n');
    lines.forEach((l, i) => hit(l, lines[i - 1]) && found.push(`${name}:${i + 1}`));
  }
  return false;
}

function scan(action) {
  const { ctx } = action;
  const diffs = [];
  const found = [];
  const unscannable = [];
  let tooLarge = false;
  const everything = action.kind === 'any';
  if (everything && git(ctx, ['rev-parse', '--git-dir'], [0, 128]).status) return { found, unscannable: ['(no repository in this folder to scan)'], tooLarge };
  if (action.kind === 'push' || everything) {
    const revs = everything ? ['--all'] : pushRevs(ctx, action.args, action.tags);
    const has = action.kind === 'push' || action.sure === 'push' ? targetHas(ctx, action.args) : ['--remotes'];
    if (revs.length) diffs.push(git(ctx, ['log', '-p', ...DIFF, '--diff-merges=first-parent', '--pretty=format:commit %H%n%B', ...revs, '--not', ...has]));
  }
  if (action.kind === 'commit' || everything) {
    const add = everything ? { force: action.force, specs: null } : action.added.get(repoKey(ctx));
    diffs.push(git(ctx, ['diff', '--cached', ...DIFF]));
    if (everything || action.all || add) diffs.push(git(ctx, ['diff', ...DIFF]));
    else if (action.paths.length) diffs.push(git(ctx, ['diff', ...DIFF, '--', ...action.paths]));
    if (add) tooLarge ||= scanUntracked(ctx, { ignored: add.force, specs: add.specs }, found, unscannable);
    for (const file of action.files ?? []) {
      try {
        const lines = readFileSync(file, 'utf8').split('\n');
        if (lines.some((l, i) => hit(l, lines[i - 1]))) found.push(`the message file ${basename(file)}`);
      } catch {}
    }
  }
  for (const d of diffs) found.push(...findInDiff(d.text));
  return { found, unscannable, tooLarge: tooLarge || diffs.some((d) => d.tooLarge) };
}

// What a sure upload could send, read as the plain step: a commit's staged and unstaged changes,
// plus untracked files an add earlier on the line takes; a push's commits as pushRevs reads its own
// words (none read: what a plain git push sends). Only a credential there is denied; the rest of
// the scan of everything (other local branches, untracked files no add takes) warns.
const sureScope = (a) => (a.sure === 'commit' ? { kind: 'commit', ctx: a.ctx, all: true, paths: [], files: [], added: a.added } : { kind: 'push', ctx: a.ctx, args: a.args });

function main(input) {
  const command = input.tool_input?.command;
  if (typeof command !== 'string') return;
  const cwd = input.cwd || process.cwd();
  const actions = gitActions(command, cwd);
  if (!actions.length) return;
  let settings = {};
  try {
    settings = JSON.parse(readFileSync(settingsPath(), 'utf8'));
  } catch {}
  const state = readSafety();
  const defs = defaults(settings); // once per run: it reads /setup's record
  const asks = [];
  const warnings = [];
  const inLine = command.split('\n').flatMap((l, i, all) => (hit(l, all[i - 1]) ? ['the command itself'] : []));
  for (const action of actions) {
    const what = action.kind === 'any' ? `this git ${action.sure ?? 'command'} (${action.sure ? 'its arguments or an earlier step in this line' : 'it'} could not be read with certainty, so everything in the repo was scanned)` : `git ${action.kind}`;
    const scopes = scopesFor(action.ctx.dir, action.ctx.env);
    const where = (r) => (r.scope === 'default' ? 'by default' : `in ${r.scope}`);
    const sw = effective(state, 'secret-scan', scopes, defs);
    if (sw.value !== 'off') {
      const { found, unscannable, tooLarge } = scan(action);
      found.unshift(...inLine);
      const say = (where, at) => `onscope secret scan: ${where} would include what looks like a credential at ${at.slice(0, 10).join(', ')}${at.length > 10 ? ` and ${at.length - 10} more` : ''}. Move it to an environment variable or a secret store before it leaves this machine. If it is not a secret, the owner can approve this once.`;
      if (found.length) {
        const text = say(what, found);
        if (sw.value === 'auto') warnings.push(text);
        else {
          asks.push(text);
          // Only a sure commit or push is denied in bypassPermissions: one read with certainty, or
          // literally git commit or git push whose arguments it cannot read (sure), and then only on
          // what it could send. A line that only mentions git (kind any) warns there, as before #223
          // (incident 2026-11-13).
          if (action.kind !== 'any') credentials.push(text);
          else if (action.sure) {
            const sent = [...inLine, ...scan(sureScope(action)).found];
            if (sent.length) credentials.push(say(`this git ${action.sure} (its arguments or an earlier step in this line could not be read with certainty)`, sent));
          }
        }
      }
      if (unscannable.length) asks.push(`onscope secret scan: ${what} would include files it cannot scan: ${unscannable.slice(0, 10).join(', ')}${unscannable.length > 10 ? ` and ${unscannable.length - 10} more` : ''}. Approve only if you know they hold no credentials.`);
      if (tooLarge) asks.push(`onscope secret scan: ${what} is too large to scan in full; approve only if you know it holds no credentials.`);
      if (action.blind) asks.push(`onscope secret scan: ${action.blind}, so ${what} could not be scanned in full. Run it as its own command so it can be scanned.`);
    }
    if (action.kind === 'any') continue;
    const line = effective(state, action.kind, scopes, defs);
    const nativeAsk = action.kind === 'push' && /^git\s+push(\s|$)/.test(action.raw.replace(/^(\w+=\S*\s+)*/, '')) && (settings.permissions?.ask ?? []).includes('Bash(git push *)');
    if (line.value === 'ask' && !nativeAsk) asks.push(`onscope: git ${action.kind} asks first (${action.kind} = ask ${where(line)}). The owner can say "don't ask about ${action.kind} in this repo" to switch it.`);
  }
  // Owner decision (2026-11-02): bypassPermissions means no prompt from onscope either. What would be
  // asked is shown as a warning instead; other modes ask as before. Except a credential hit, which
  // is denied (see credentials above).
  if (credentials.length && input.permission_mode === 'bypassPermissions') denyCredentials();
  else if (asks.length && input.permission_mode === 'bypassPermissions') {
    console.log(JSON.stringify({ systemMessage: `${[...warnings, ...asks].join('\n')} (bypassPermissions: not asked)` }));
  } else if (asks.length) {
    const out = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: asks.join('\n') } };
    if (warnings.length) out.systemMessage = warnings.join('\n');
    console.log(JSON.stringify(out));
  } else if (warnings.length) {
    console.log(JSON.stringify({ systemMessage: `${warnings.join('\n')} (secret-scan = auto: not asked)` }));
  }
}

// The hook runs this file; a test imports gitActions and findInDiff without it reading stdin. Both
// sides are real paths (lib/paths.mjs real), so a symlinked plugin folder still runs the scan.
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  let mode;
  try {
    const input = await readStdin();
    // A safety.mjs preview or set run in this session: preview arms it, set leaves its token.
    try {
      note(input);
    } catch {}
    mode = input.permission_mode;
    main(input);
  } catch (err) {
    if (err instanceof OutOfTime) {
      // Asks rather than blocks: a huge repo should not lock git, but nothing unscanned goes out silently.
      const reason = 'onscope secret scan ran out of time before it finished, so this git command was not fully scanned. Approve only if you know it holds no credentials.';
      if (mode === 'bypassPermissions' && credentials.length) denyCredentials(reason);
      else if (mode === 'bypassPermissions') console.log(JSON.stringify({ systemMessage: `${reason} (bypassPermissions: not asked)` }));
      else console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: reason } }));
    } else if (mode === 'bypassPermissions' && credentials.length) {
      denyCredentials(`onscope secret scan could not finish (${err.code ?? err.name}).`);
    } else if (mode === 'bypassPermissions') {
      console.log(JSON.stringify({ systemMessage: `onscope secret scan could not run (${err.code ?? err.name}); not blocked in bypassPermissions.` }));
    } else {
      // Exit 2 blocks a PreToolUse call on its own, so an unscanned commit or push never slips through.
      console.error(`onscope secret scan could not run (${err.code ?? err.name}: ${String(err.message).split('\n')[0]}), so this git command is blocked. The owner can say "turn the secret scan off in this repo" to bypass it.`);
      process.exit(2);
    }
  }
}

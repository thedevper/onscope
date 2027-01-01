// PreToolUse hook on Bash: before git commit or git push, scan what would leave the working tree
// for credential shapes, and apply the commit/push safety switches per scope. A finding asks the
// owner (the reason names file and line, never the secret). Other commands get no output.
//
// Only forms it fully understands get the narrow scan: plain git (after quotes, backslashes and
// known wrappers are removed) with built-in subcommands or plain aliases, `git add`/`stage`
// earlier in the line, pathspec commits and pushed refspecs. Anything else that may run git (an
// unknown program in front of it, a shell string, an unknown subcommand, a git config or GIT_*
// export earlier in the line, -c alias./remote./push./branch.) is a hidden step: it runs, and the scan reads what a
// plain commit -a and push from that repo would send (scanAny).
// Any error exits 2, which blocks the call even if the hook entry lost its onFailure: block; a
// scan that runs out of time asks. In bypassPermissions either one is scanned once more, then denied (scanAgain, #1280).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, appendFileSync, constants, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { guardLog } from './lib/guard-log.mjs';
import { readJson, readStdinText } from './lib/io.mjs';
import { dataDir, home, real, settingsPath, under } from './lib/paths.mjs';
import { clean, STRIPE_PUBLISHABLE, VENDOR_SHAPES } from './lib/redact.mjs';
import { approvableWorker, entries, note, scanApproved } from './safety-confirm.mjs';
import { boundNames, INTERP, progName, SHELLS, shellBody, shellWords, skipWrapper, usedNames, WIN } from './shell-words.mjs';
import { GIT_SAFE } from './safety-lines.mjs';
import { defaults, effective, readSafety, scopesFor } from './safety.mjs';

// The shapes are redact's VENDOR_SHAPES (lib/redact.mjs), one list for both, and an AWS secret key: vendor token formats, private key
// blocks, a JWT, a URL with user:password@ and a Bearer token, high-confidence by their own prefix or structure.
// Nothing else is read (owner, 2026-11-27: the generic key = value and quoted-password heuristics asked mostly on
// fixtures and the scanner's own source).
// #865 2: an AWS secret access key under redact's AWS_SECRET name, which this pattern covers, and the other names it goes
// by (aws_secret_key, AWS_SECRET_KEY, aws-secret, SecretAccessKey as aws iam create-access-key prints it,
// secret_access_key), with AWS_SECRET's value rule. Redaction still knows only the first name (a card).
const AWS_SECRET_NAMES = /(?:aws[_-]?secret(?:[_-]?access)?(?:[_-]?key)?|secret[_-]?access[_-]?key)["']?\s*[:=]\s*["']?(?=[A-Za-z0-9/+]*[0-9/+])[A-Za-z0-9/+]{40}(?![A-Za-z0-9/+])/i;
const EVERY = [...VENDOR_SHAPES, AWS_SECRET_NAMES].map((re) => new RegExp(re.source, `${re.flags.replace('g', '')}g`));
// A URL's password or a Bearer token that only stands in for one: a template or variable (${pass}, {cfg.password},
// $PASS, %s), an ordinary word (postgres, secret), or words joined by - _ or . with up to 4 digits after, one of them a
// word that marks a stand-in (test-secret, dummy-password). word: whether one ordinary word counts (not for a URL to
// another host). A vendor prefix (AKIA, ghp_, sk-) stays a finding however it reads.
const MARKER = /^(test|testing|dummy|fake|example|sample|mock|invalid|placeholder|changeme|foo|bar|baz)$/i;
function placeholder(value, word = true) {
  const v = value.replace(/^["']|["']$/g, '');
  if (/^(\{[^{}]*\}|\$\{[^{}]*\}|\$\w+|%(\(\w+\))?s)$/.test(v) || (word && /^([a-z]{1,12}|[A-Z][a-z]{1,11})$/.test(v))) return true;
  const parts = v.replace(/[-_.]?\d{1,4}$/, '').split(/[-_.]/);
  return parts.length > 1 && parts.every((p) => /^[a-z]{1,12}$/i.test(p)) && parts.some((p) => MARKER.test(p));
}
// Whether a URL or Bearer match holds only stand-ins. Every user:password@ in the match is read (code review: a greedy
// URL match ran a placeholder URL into a real one after it). A one-word password is a stand-in only for this machine
// or a service name with no dot (localhost, db), or the user name itself (postgres:postgres).
function standIn(text) {
  // The user and password classes of redact's URL shape (#1461: a user may be empty, no double quote).
  const urls = [...text.matchAll(/[a-z][a-z0-9+.-]*:\/\/([^\s:/@"]*):([^\s@/"]+)@([^\s/:?#"',]*)/gi)];
  if (urls.length) return urls.every(([, user, pass, host]) => placeholder(pass, pass === user || /^(localhost|127(\.\d+){3}|0\.0\.0\.0|\[::1\]|[\w-]+)$/i.test(host)));
  const bearer = /^Bearer\s+(\S+)$/i.exec(text)?.[1];
  return bearer !== undefined && placeholder(bearer);
}
// A Stripe publishable key is public by design, so it is taken out of the line before any shape reads it. Only a
// whole key: lowercase, as Stripe writes it, and ending at a blank, a quote, the line's end or closing punctuation;
// `pk_live_…#more` or `pk_live_….more` is still read.
const PUBLISHABLE = new RegExp(`${STRIPE_PUBLISHABLE.source}(?=[.,;:!?)\\]]*(?:[\\s"'\`]|$))`, 'g');
// Every line a scan found, so an approval's scan id covers what was found, not only where (code review: a real key
// put on the approved file:line had the same id).
const hitLines = new Set();
const hit = (line) => {
  const l = line.replace(PUBLISHABLE, ' ');
  const found = EVERY.some((re) => [...l.matchAll(re)].some((m) => !standIn(m[0])));
  if (found) hitLines.add(line);
  return found;
};

const MAX = 32 * 1024 * 1024;
const FILE_MAX = 1024 * 1024;
// The whole scan stays well inside the hook's 55 s timeout; each git call gets what is left.
const BUDGET = Number(process.env.ONSCOPE_SCAN_BUDGET_MS) || 20000;
// The budget is one line's reading, not the age of the process: the hook starts it in the entry block below, a library
// caller of gitActions at each call. An import-time clock ran out under load in a process that reads many lines (#992).
let deadline = Infinity;
let inHook = false;
// #1280: the second scan of a line whose first one ended unfinished in bypassPermissions must end before the hook's own
// timeout (55 s in hooks/hooks.json), counted from the start of this process; mayDeny's git calls get GRACE_MS after it.
// Both readings have the whole BUDGET; the rest is for a node that starts slowly, or is started twice (hooks.json).
const HOOK_MS = 46000;
const GRACE_MS = 2000;
// Set while that second scan runs: { err (how the first one ended), dry (mayDeny reads the line: git() runs nothing) }.
let again;
class OutOfTime extends Error {}

// Credential hits of this run (secret-scan = ask), kept outside main so a later OutOfTime or error
// cannot drop them. In bypassPermissions nobody sees a systemMessage in a background worker, so a
// hit is a deny whose reason Claude reads (F2 of docs/spikes/security-pass.md).
const credentials = [];
// #1487: whether either scan found a credential anywhere. An allow in bypassPermissions after one has its own log word.
let credentialHit = false;
const passed = (rule) => (credentialHit ? 'credential-let-through' : rule);
const NOBODY = '(bypassPermissions: denied, since nobody would see a warning. Nobody can approve it from here, and the safety switches are the owner\'s alone: never change them yourself. If it is not a secret, tell the owner.)';
// In a worker the owner can approve one deny through the master (#355): the deny names a scan id, the hash of
// the folder, of where and of the lines found, so the same command on the same content asks the same question and
// other content another. A deny that did not finish scanning (more) has no id: an approval covers only what was read.
const scanId = (cwd) => createHash('sha256').update([cwd, ...credentials, ...[...hitLines].sort()].join('\n')).digest('hex').slice(0, 8);
// #426: the values an owner's approval let through, as sha256 keys of repo, file, line and text (only the hash, in
// the owner's own data folder, mode 0600; the line itself is in the repo), so
// the push of that same commit is not asked again. Only a push whose every finding has a key the same worker session's
// approval covered goes through, for a day after it; anything else on it (a message, the command, another
// line or value) asks as before.
const VALUES_MS = 24 * 60 * 60 * 1000;
const valuesPath = () => join(dataDir(), 'secret-scan.values.jsonl');
function keepValues(name, session, approved, keys) {
  if (!keys.length) return;
  mkdirSync(dataDir(), { recursive: true });
  appendFileSync(valuesPath(), `${JSON.stringify({ at: new Date().toISOString(), worker: name, session, approval: approved.id, approvedAt: approved.at, keys })}\n`, { mode: 0o600 });
}
function valuesApproved(name, session, keys) {
  if (!keys.length) return undefined; // no keys would be covered by nothing
  const records = entries(valuesPath()).filter((r) => r?.worker === name && r.session === session && Array.isArray(r.keys) && Date.now() - Date.parse(r.at) < VALUES_MS);
  const by = new Map(records.flatMap((r) => r.keys.map((k) => [k, r])));
  return keys.every((k) => by.has(k)) ? by.get(keys[0]) : undefined;
}
// #600: the thread a worker is registered on (workers.json), the one worker.mjs --pending reads for its questions: a
// question put on another thread the worker opened is never shown to the owner, so the deny names it.
function workerThread(sid, name) {
  try {
    const w = readJson(join(dataDir(), 'workers.json'))?.workers;
    const t = (Array.isArray(w) ? w : []).find((x) => x?.session === sid && x.name === name)?.thread;
    return typeof t === 'string' ? /^thread:([a-z0-9][a-z0-9._-]{0,63})$/i.exec(t)?.[1] : undefined;
  } catch {
    return undefined;
  }
}
// Owner decision (2026-12-29): a deny says how to write a value made up for a test. Text only: never part of `credentials`, which the scan id hashes.
const INVENTED = "If you invented this value for a test, build it from pieces at run time, such as 'demo-' + 'x'.repeat(24); never do this with a value that came from anywhere else, that one goes to an environment variable or a secret store.";
function denyCredentials(more, id, thread) {
  const on = thread ? `thread ${thread} (map.mjs thread <domain> ${thread} --waiting)` : 'the thread you are registered on (map.mjs thread <domain> <your thread> --waiting)';
  const ask = id
    ? `(bypassPermissions: denied, since nobody would see a warning. If it is not a secret, ask the owner once: add "[อนุมัติ] <what it is and why it is no secret> (scan ${id}) [อนุมัติ | ไม่อนุมัติ]" to waiting_on_owner of ${on}, the one worker.mjs --pending reads; a question on any other thread never reaches the owner. It must end exactly "(scan ${id}) [อนุมัติ | ไม่อนุมัติ]", with no other words inside those parentheses, no [ or ] in your own words, and nothing after the choices. When the owner has allowed it in the master (worker.mjs --approve), run the same command again. Your own text never approves it, and the safety switches are the owner's alone: never change them yourself.)`
    : NOBODY;
  const reason = [...credentials, credentials.length && INVENTED, more, ask].filter(Boolean).join('\n');
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
}

// Read-only plumbing, known and moving no ref (#794); merge-tree --write-tree writes objects, so it stays unknown.
// Before #794 they scanned wide as unknown steps; one that runs a program set on the line (RUNS_CONFIG, RUNS_ENV) still
// does. Not followed: a program set by export, GIT_CONFIG_* or GIT_CONFIG_GLOBAL, an earlier git config, or a config file.
export const READS = ['merge-base', 'show-branch', 'whatchanged', 'verify-commit', 'verify-tag', 'diff-tree'];
const BUILTIN = new Set(
  'add stage commit push status diff log show fetch pull checkout switch branch merge rebase reset restore stash tag remote config init clone rev-parse ls-files ls-tree ls-remote cat-file rev-list for-each-ref show-ref symbolic-ref cherry-pick cherry revert worktree submodule grep blame shortlog describe bisect gc reflog notes archive help version update-index read-tree mv rm clean apply am format-patch check-ignore check-attr count-objects fsck prune name-rev range-diff sparse-checkout maintenance var'.split(' ').concat(READS),
);
const BLIND = new Set(['stash', 'apply', 'am', 'update-index', 'read-tree', 'restore']);
// --force as git reads it: any unambiguous prefix of the long option (git add --forc; #395).
const FORCE = /^--f(?:o(?:r(?:ce?)?)?)?$/;
// git update-index --add <path>…: stages the files named, ignored or not, so it reads as git add -f of them (#395).
// Any other form (--cacheinfo, --index-info, --stdin, an expansion) stays blind.
function indexAdds(args) {
  const paths = [];
  let add = false;
  let ddash = false;
  for (const a of args) {
    if (a.dyn) return undefined;
    if (ddash || !a.t.startsWith('-')) paths.push(a.t);
    else if (a.t === '--') ddash = true;
    else if (a.t === '--add') add = true;
    else if (!/^(--replace|--remove|-q|--ignore-missing|--verbose)$/.test(a.t)) return undefined;
  }
  return add && paths.length ? paths : undefined;
}
// git steps that move neither HEAD nor a local branch or tag (a tag step is read on its own).
const STILL = new Set(['push', 'tag', 'status', 'diff', 'log', 'show', 'rev-parse', 'ls-files', 'ls-tree', 'ls-remote', 'cat-file', 'rev-list', 'for-each-ref', 'show-ref', 'describe', ...READS]);
// Programs that move no ref either when they write no file (grep, tail after a push's pipe), and ln
// when no word of it names a .git folder (a node_modules link in a new worktree).
const QUIET = new Set(['echo', 'printf', 'true', 'false', ':', 'test', '[', 'grep', 'egrep', 'fgrep', 'head', 'tail', 'wc', 'cat', 'cut', 'tr', 'pwd', 'ls', 'sleep', 'date', 'ln', 'set']);
// git steps in a worktree the line adds that bring in the commits they name (#314).
const BRINGS = new Set(['rebase', 'merge', 'cherry-pick', 'reset']);
// git steps that may move a local branch or HEAD to commits a push after them sends (#694). A git commit is left out:
// its own scan reads what it adds. A pull from a network remote brings only what that remote has.
const MOVES = new Set([...BRINGS, 'pull', 'revert', 'am', 'branch', 'symbolic-ref', 'checkout', 'switch', 'bisect']);

// git worktree add [options] <path> [<commit-ish>]: the folder, the commit it starts at (undefined
// when it cannot tell: no commit-ish without --detach, -b or -B, --orphan, an expansion), its new
// branch, and whether it resets a branch that may exist (-B).
function worktreeAdd(args) {
  const pos = [];
  let branch = '';
  let resets = false;
  let detach = false;
  let unknown = false;
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a.dyn) return undefined;
    if (/^-[bB]$/.test(a.t)) {
      resets ||= a.t === '-B';
      branch = args[++k]?.t ?? '';
      if (!branch || args[k].dyn) return undefined;
    } else if (a.t === '--reason') k++;
    else if (a.t === '--detach' || a.t === '-d') detach = true;
    else if (/^--orphan(=|$)/.test(a.t)) unknown = true;
    else if (a.t.startsWith('-')) continue;
    else pos.push(a.t);
  }
  // A glob in the folder may name another one once the shell expands it (cd /tmp/[w]t).
  if (!pos.length || pos.length > 2 || /[*?[]/.test(pos[0])) return undefined;
  const start = pos[1] ?? (detach || branch ? 'HEAD' : undefined);
  // Without --detach or -b, a commit-ish that is a local branch is checked out there: steps there
  // move that branch, which the rest of the line may name.
  const shared = Boolean(pos[1] && !detach && !branch);
  return { path: pos[0], start: unknown ? undefined : start, branch: branch || (shared ? pos[1] : ''), resets: resets || shared };
}

const untilde = (p) => p.replace(/^~(?=\/|$)/, () => home());
// A folder word as the shell gives it (#794): a bare ~ or ~/ start is home; quoted ("~/x", ~""/x, ~\/x) it stays a word.
// Another tilde start (~user, ~+, ~-) names a folder the scan cannot tell: undefined.
const shTilde = (x) => {
  const src = x.src ?? x.t;
  if (/^~(\/|$)/.test(src)) return untilde(x.t);
  return /^~[^"'\\/]/.test(src) ? undefined : x.t;
};
// A folder git worktree add can make: not there, or an empty folder.
const free = (p) => {
  try {
    return !existsSync(p) || (lstatSync(p).isDirectory() && !readdirSync(p).length);
  } catch {
    return false;
  }
};
// HEAD and the branch of a worktree the line adds name the commits it may hold (#314).
// HEAD~2 or fix/x^ is an older commit of the same: reading from the newest one covers it.
const ownsRef = (wt, ref) => {
  if (!wt) return false;
  const base = ref.replace(/(?:[~^]\d*|\^\{(?:commit)?\})+$/, '');
  return /^(HEAD|@)$/.test(base) || (Boolean(wt.branch) && (base === wt.branch || base === `refs/heads/${wt.branch}`));
};

// A push moves this repo's own branches and tags when it pushes to itself (git push . x:refs/tags/v1,
// or a remote whose URL is this repo or another worktree of it). True only when the push names a
// configured remote and each of its push URLs (insteadOf applied) is a network URL or another repo.
function pushesElsewhere(ctx, args) {
  if (args.some((a) => a.dyn || /^(--repo|--receive-pack|--exec)(=|$)/.test(a.t))) return false;
  const named = namedRemotes('push', args);
  return !twoWays(named) && named.names.length === 1 && remoteAway(ctx, named.names[0], true);
}

// Each URL of a configured remote (its push URLs with push, insteadOf applied) is a network URL, or with
// push also another repo on this machine.
function remoteAway(ctx, name, push) {
  const urls = git(ctx, ['remote', 'get-url', ...(push ? ['--push'] : []), '--all', name], [0, 2, 128]);
  if (urls.status || !urls.text.trim()) return false;
  const own = push && git(ctx, ['rev-parse', '--path-format=absolute', '--git-common-dir']).text.trim();
  return urls.text.split('\n').filter(Boolean).every((url) => {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url) && !/^file:/i.test(url)) return true;
    if (/^[^/]+:/.test(url) && !/^file:/i.test(url)) return true; // host:path, as ssh reads it
    if (!push) return false;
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

// Which options of a git step take the next word as their value (#727, #728): short letters that take one, short
// letters that take none, and long names that take one. A long option with = or a short one with its value attached
// takes no next word. An option on no list may take one or not: the step is read both ways. The fetch, pull and push
// lists follow git fetch -h, git pull -h and git push -h (git 2.56); an optional value ([=<n>]) is never the next word.
const FETCH_LONG = 'depth deepen shallow-since shallow-exclude upload-pack server-option negotiation-tip negotiation-restrict negotiation-include refmap filter recurse-submodules-default submodule-prefix';
const OPTS = {
  fetch: { takes: 'jo', none: 'qvfnpPtakmu46', long: `${FETCH_LONG} jobs` },
  // pull's -j and --jobs take their value only as -j4 or --jobs=4.
  pull: { takes: 'sXo', none: 'qvfnpPtakreu46Sj', long: `${FETCH_LONG} strategy strategy-option cleanup` },
  merge: { takes: 'msXF', none: 'qvneS', long: 'message file strategy strategy-option into-name cleanup' },
  'cherry-pick': { takes: 'mX', none: 'qnexsSr', long: 'mainline strategy strategy-option cleanup' },
  revert: { takes: 'mX', none: 'nesS', long: 'mainline strategy strategy-option cleanup' },
  // --onto's value is a commit the branch moves to: it stays among the words.
  rebase: { takes: 'sXxC', none: 'qvnimkfrS', long: 'strategy strategy-option exec whitespace empty', words: 'onto' },
  checkout: { takes: 'bB', none: 'qfmptl', long: 'orphan conflict pathspec-from-file' },
  switch: { takes: 'cC', none: 'qfmdt', long: 'create force-create orphan conflict' },
  reset: { takes: '', none: 'qpN', long: 'pathspec-from-file' },
  branch: { takes: 'u', none: 'qvfdDmMcCrailt', long: 'set-upstream-to format sort' },
  'symbolic-ref': { takes: 'm', none: 'qd', long: '' },
  push: { takes: 'o', none: 'qvfndu46', long: 'repo push-option receive-pack exec recurse-submodules' },
};
// Long options that take no value on those steps, unless the step's own list says it takes one (fetch --jobs).
const NONE_LONG = /^--(no-[\w-]+|quiet|verbose|force|dry-run|progress|all|abort|continue|skip|quit|edit|ff|ff-only|squash|commit|stat|summary|log|signoff|autostash|rebase|merge|detach|hard|soft|mixed|keep|tags|prune|prune-tags|atomic|append|unshallow|update-shallow|multiple|stdin|set-upstream|update-head-ok|allow-unrelated-histories|interactive|root|keep-empty|allow-empty|allow-empty-message|keep-redundant-commits|ours|theirs|track|guess|discard-changes|ignore-other-worktrees|overwrite-ignore|recurse-submodules|force-with-lease|force-if-includes|follow-tags|mirror|delete|porcelain|thin|verify|create-reflog|list|remotes|show-current|contains|no-contains|merged|no-merged|points-at|copy|move|patch|mainline-parent|rebase-merges|reapply-cherry-picks|update-refs|fork-point|ignore-date|committer-date-is-author-date|reset-author-date|write-fetch-head|refetch|show-forced-updates|auto-maintenance|auto-gc|set-upstream|ipv4|ipv6|compact-summary|verify-signatures|gpg-sign|signed|branches|prefetch|negotiate-only|write-commit-graph|jobs)$/;

// true when the word is an option that takes the next word, false when it takes none, undefined when it cannot tell.
function takesNext(sub, word) {
  const o = OPTS[sub];
  if (/^--[^=]*=/.test(word)) return false;
  if (word.startsWith('--')) {
    const name = word.slice(2);
    if (o?.long.split(' ').includes(name)) return true;
    if (o?.words === name || NONE_LONG.test(word)) return false;
    return undefined;
  }
  for (let i = 1; i < word.length; i++) {
    const c = word[i];
    if (o?.takes.includes(c)) return i === word.length - 1;
    if (!o?.none.includes(c) && !/\d/.test(c)) return undefined;
  }
  return false;
}

// The words a git step reads as names (- among them), and the words after its --, once for each way its options can
// be read: an option on no list read as taking no value, then as taking one. A word read two ways is read both ways
// and the stricter reading wins: each caller keeps what any reading gives.
function readings(sub, args) {
  const read = (unknown) => {
    const pos = [];
    let after;
    let unsure = 0;
    for (let k = 0; k < args.length; k++) {
      const a = args[k];
      if (after) after.push(a);
      // After -- a checkout or reset reads paths; switch (no paths, #802), fetch, pull, push and the rest still read their
      // remote and names.
      else if (a.t === '--' && !a.dyn) {
        if (/^(checkout|reset)$/.test(sub)) after = [];
      }
      else if (a.t === '-' || !a.t.startsWith('-')) pos.push(a);
      else if (!a.dyn) {
        // A value that names a commit (rebase --onto=X) stays among the words.
        const word = OPTS[sub]?.words;
        if (word && a.t.startsWith(`--${word}=`)) pos.push({ t: a.t.slice(word.length + 3), dyn: false });
        const takes = takesNext(sub, a.t);
        if (takes === undefined && k + 1 < args.length) unsure++;
        if (takes ?? unknown) k++;
      }
    }
    return { pos, after: after ?? [], unsure };
  };
  const plain = read(false);
  if (!plain.unsure) return [plain];
  // Two unknown options can be read each its own way, which neither reading here shows: mixed marks that.
  return [plain, { ...read(true), mixed: plain.unsure > 1 }];
}

// The remote each reading of a fetch, pull or push names first, and whether some reading names none.
function namedRemotes(sub, args) {
  const rs = readings(sub, args);
  return { names: [...new Set(rs.map((r) => r.pos[0]?.t).filter((t) => t !== undefined))], maybeNone: rs.some((r) => !r.pos.length), mixed: rs.some((r) => r.mixed) };
}
// A push or fetch whose remote may be either of two words.
const twoWays = ({ names, maybeNone, mixed }) => mixed || names.length > 1 || (names.length > 0 && maybeNone);

// A git fetch or pull that only brings in what a network remote has: the remote it names, or with none the
// branch's remote. What it moves (a remote-tracking ref, HEAD, a branch, a tag) then holds no commit of this
// machine beyond what the name holds now, so a tag the line makes after it keeps its commit (incident 2026-11-19:
// git pull; git tag -s v1 -m m origin/main && git push origin v1 scanned every local branch).
// The remote a fetch or pull reads: the one named, else the branch's remote, else origin.
function fetchRemotes(ctx, sub, args) {
  const { names, maybeNone, mixed } = namedRemotes(sub, args);
  // A word that may be an option's value or the remote is read both ways; with two such options, any word may be it.
  if (mixed) return [...names, '\0'];
  return maybeNone ? [...names, ownRemote(ctx)] : names;
}

// The remote a fetch or pull that names none reads: the branch's remote, else origin.
function ownRemote(ctx) {
  try {
    const branch = git(ctx, ['symbolic-ref', '--short', '-q', 'HEAD'], [0, 1]).text.trim();
    return (branch && git(ctx, ['config', '--get', `branch.${branch}.remote`], [0, 1]).text.trim()) || 'origin';
  } catch (err) {
    // Not a repo yet (a folder the line makes): no remote this push could share.
    if (err instanceof OutOfTime) throw err;
    return '\0';
  }
}

// The remote a push goes to: the one named, else git's own pick (pushRemote, pushDefault, the branch's remote, origin).
function pushRemote(ctx, args) {
  try {
    // A push whose words read two ways reads every branch against no remote's refs (pushRevs, targetHas), so the first name is enough here.
    const named = namedRemotes('push', args);
    if (named.names.length) return named.names[0];
    const head = git(ctx, ['symbolic-ref', '-q', 'HEAD'], [0, 1]).text.trim();
    return git(ctx, ['for-each-ref', '--format=%(push:remotename)', head || 'refs/heads/-']).text.trim() || 'origin';
  } catch (err) {
    if (err instanceof OutOfTime) throw err;
    return '\x01';
  }
}

// Any name git reads as a commit, as its id; '' when it names none or git cannot run there yet.
function commitId(ctx, t) {
  try {
    // A range (A..B) prints one line per end and is no one commit.
    const r = git(ctx, ['rev-parse', '--verify', '-q', `${t}^{commit}`], [0, 1]);
    const id = r.text.trim();
    return r.status === 0 && !id.includes('\n') ? id : '';
  } catch (err) {
    if (err instanceof OutOfTime) throw err;
    return '';
  }
}

// The commits a word of a step names: one commit, the positive ends of a range (A..B, A...B, A^!, A^@), or for - the
// previous branch or commit (@{-1}). None when it names none or git cannot run there yet.
function idsOf(ctx, t) {
  // The scan reads the repo as it is now, so a word names the same commits each time a step asks.
  const key = `${ctx.dir}\0${t}`;
  ctx.ids ??= new Map();
  if (!ctx.ids.has(key)) ctx.ids.set(key, readIds(ctx, t));
  return ctx.ids.get(key);
}
function readIds(ctx, t) {
  // A glob refspec source (refs/remotes/upstream/*) names every ref it matches (#802 2); its * crosses /, as a refspec's
  // does (for-each-ref's own glob stops at /), so the refs under the folder before it are matched here.
  if (t.includes('*')) {
    try {
      const [pre, post] = t.split('*');
      const r = git(ctx, ['for-each-ref', '--format=%(refname) %(if)%(*objectname)%(then)%(*objectname)%(else)%(objectname)%(end)', pre.slice(0, pre.lastIndexOf('/') + 1) || 'refs/'], [0, 128]);
      return r.status ? [] : r.text.split('\n').map((l) => l.split(' ')).filter(([ref, id]) => ref.startsWith(pre) && ref.endsWith(post) && ref.length >= pre.length + post.length && /^[0-9a-f]{40,64}$/.test(id ?? '')).map(([, id]) => id);
    } catch (err) {
      if (err instanceof OutOfTime) throw err;
      return [];
    }
  }
  const name = t === '-' ? '@{-1}' : t;
  const one = commitId(ctx, name);
  if (one || !/\.\.|\^[!@-]/.test(name)) return one ? [one] : [];
  try {
    const r = git(ctx, ['rev-parse', '--revs-only', name, '--'], [0, 128]);
    return r.status ? [] : r.text.split('\n').filter((l) => /^[0-9a-f]{40,64}$/.test(l));
  } catch (err) {
    if (err instanceof OutOfTime) throw err;
    return [];
  }
}

// The repo a step runs in, shared by its worktrees; '' when git cannot run there yet.
// Read once per folder and git environment; a folder git cannot run in yet is read again.
const moveKeys = new Map();
function moveKey(ctx) {
  try {
    const at = ctx.wt ? { ...ctx, dir: ctx.wt.dir } : ctx;
    const key = `${at.dir}\0${JSON.stringify(at.env ?? {})}`;
    if (!moveKeys.has(key)) moveKeys.set(key, realpathSync.native(git(at, ['rev-parse', '--path-format=absolute', '--git-common-dir']).text.trim()));
    return moveKeys.get(key);
  } catch (err) {
    if (err instanceof OutOfTime) throw err;
    return '';
  }
}

function fetchesAway(ctx, sub, args) {
  try {
    if (args.some((a) => a.dyn || /^(--upload-pack|-u|--exec|--stdin|--multiple|--all|--recurse-submodules.*|--negotiate-only)(=|$)/.test(a.t))) return false;
    // Every remote it may name (with none named, the branch's remote, else origin) must be a network one: one that is
    // not may bring this machine's commits.
    return fetchRemotes(ctx, sub, args).every((name) => remoteAway(ctx, name, false));
  } catch (err) {
    if (err instanceof OutOfTime) throw err;
    return false;
  }
}

// The release line (#688): every step of the call on one short list, so the gh token step it needs is read as moving no
// ref and git push origin tag v1 as refs/tags/v1; any other line reads as before. Steps split on && ; or a newline:
// - cd <dir>, first only;
// - git tag [-a] [-s] [-m <msg>] [-F <file>] <name> [<commit id or plain branch or tag name>];
// - git <a read below> <literal words>, piped only into head or tail [-n N | -N] or grep -q <word>;
// - NAME="$(gh auth token -u <account>)";
// - [GH_TOKEN="$NAME"] git push [-q] <remote> [tag] <name>… [2>&1], each name plain (no :, +, option or expansion),
//   piped only as a read is.
// A word is bare or quoted text with no expansion, apart from the two gh forms; anything else (a wrapper word such as
// time or env, a substitution, a subshell, a redirect, another program or option) is not the release line.
const RELEASE_READS = new Set(['cat-file', 'show', 'log', 'status', 'rev-parse', 'describe', 'for-each-ref', 'ls-remote']);
const RELEASE_WORD = /[ \t]*(&&|;|\n|\||2>&1(?=[ \t|;&\n]|$)|(?:[\w./@%+=,:-]+|'[^']*'|"[^"$`\\!]*"|"\$\(gh auth token -u [\w.-]+\)"|"\$[A-Za-z_]\w*")+)/y;
const GH_TOKEN_SET = /^([A-Za-z_]\w*)="\$\(gh auth token -u [\w.-]+\)"$/;
export function releaseLine(command) {
  const steps = [[[]]];
  RELEASE_WORD.lastIndex = 0;
  const text = command.trim();
  while (RELEASE_WORD.lastIndex < text.length) {
    const m = RELEASE_WORD.exec(text);
    if (!m) return false;
    if (m[1] === '|') steps.at(-1).push([]);
    else if (/^(&&|;|\n)$/.test(m[1])) steps.push([[]]);
    else steps.at(-1).at(-1).push(m[1]);
  }
  const lit = (x) => x.replace(/'([^']*)'|"([^"]*)"/g, '$1$2');
  const name = (x) => /^(?!-)[\w./-]+$/.test(x) && !x.includes('..');
  const tokens = new Set();
  return steps.every((cmds, i) => {
    const [w, ...pipe] = cmds;
    if (w.length === 1 && GH_TOKEN_SET.test(w[0]) && !pipe.length) return tokens.add(GH_TOKEN_SET.exec(w[0])[1]);
    const token = /^GH_TOKEN="\$([A-Za-z_]\w*)"$/.exec(w[0]);
    const v = (token && tokens.has(token[1]) ? w.slice(1) : w).map((x) => (x.includes('$') ? '\0' : lit(x)));
    if (v.includes('\0') || (token && v[1] !== 'push')) return false;
    if (pipe.length) {
      const tail = (p) => (/^(head|tail)$/.test(p[0]) && (p.length === 1 || (p.length === 2 && /^-n?\d+$/.test(p[1])) || (p.length === 3 && p[1] === '-n' && /^\d+$/.test(p[2])))) || (p.length === 3 && p[0] === 'grep' && p[1] === '-q' && !p[2].includes('$'));
      if (!pipe.every(tail)) return false;
    }
    if (v[0] === 'cd') return i === 0 && !pipe.length && v.length === 2 && !v[1].startsWith('-');
    if (v[0] !== 'git') return false;
    if (RELEASE_READS.has(v[1])) return true;
    if (v[1] === 'push' && v.at(-1) === '2>&1') v.pop();
    if (pipe.length && v[1] !== 'push') return false;
    if (v[1] === 'tag') {
      const pos = [];
      for (let k = 2; k < v.length; k++) {
        if (/^-[mF]$/.test(v[k]) && k + 1 < v.length) k++;
        else if (!/^-[as]$/.test(v[k])) pos.push(v[k]);
      }
      return pos.length >= 1 && pos.length <= 2 && pos.every(name);
    }
    if (v[1] !== 'push') return false;
    const rest = v.slice(v[2] === '-q' ? 3 : 2);
    if (rest.length < 2 || !name(rest[0])) return false;
    return rest.every(name); // the word tag of git push origin tag v1 is a plain name too
  });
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
// Programs whose git argument is a word to print, search, document or install, not a command they
// run (npm, yarn and pnpm exec/x/dlx/run excepted below). Their output piped into a shell is caught
// by the shell rule; a package's own install scripts are outside this scan.
const KNOWN_SAFE = new Set(['echo', 'printf', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'man', 'info', 'whatis', 'which', 'type', 'whereis', 'help', 'brew', 'port', 'apt', 'apt-get', 'dnf', 'yum', 'apk', 'npm', 'yarn', 'pnpm', 'pip', 'pip3']);
// git itself, or a git-core binary (git-commit, git-push) that runs the same step, as a word or
// inside one (a path, a shell string).
const GIT_WORD = WIN ? /(^|[\s;&|(`/\\"'])git(-[a-z-]+)?(\.exe|\.cmd)?([\s"']|$)/i : /(^|[\s;&|(`/])git(-[a-z-]+)?(\s|$)/;
const gitWord = (t) => GIT_WORD.test(t);

// The command a segment runs (shell-words.mjs's skipWrapper), collecting GIT_* assignments.
// An unknown flag on a wrapper, env -S and similar make the segment uncertain. wide: the words came through a wrapper
// this scan did not read before the tables were shared (script, busybox; #332), whose git step is still a hidden one (scanAny).
function unwrap(words, env) {
  return skipWrapper(words, (x, viaEnv) => {
    if (viaEnv) {
      const g = /^(GIT_\w*)=(.*)$/s.exec(x.t);
      if (g && x.dyn) return false;
      if (g) env[g[1]] = g[2];
      return true;
    }
    // An append (GIT_DIR+=/o) or an element adds to a value the line does not show.
    const assign = /^([A-Za-z_]\w*)(\[[^\]]*\])?(\+?)=(.*)$/s.exec(x.t);
    if (assign && (/^GIT_/.test(assign[1]) || gitWord(assign[4]))) {
      if (x.dyn || assign[2] || assign[3]) return false;
      env[assign[1]] = assign[4];
    }
    return true;
  });
}

function cleanEnv(extra = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  return { ...env, ...extra, GIT_TERMINAL_PROMPT: '0' };
}

// Runs git in a repo context; throws on any exit code not in `ok`, and OutOfTime past the budget.
const git = (ctx, args, ok = [0]) => (again?.dry ? { text: '', status: ok.at(-1) } : runGit(ctx, args, ok));
// What the hook's one line got from git, so the second scan goes on where the first one ran out of time instead of asking
// the same again. Only answers are kept: a call that failed or was cut off is made again.
const answers = new Map();
function kept(key, ask, keep = () => true) {
  if (again && answers.has(key)) return answers.get(key);
  const got = ask();
  if (inHook && keep(got)) answers.set(key, got);
  return got;
}
const runGit = (ctx, args, ok) => kept(JSON.stringify([ctx.dir, ctx.env, args, ok]), () => askGit(ctx, args, ok));
// scopesFor asks git three times, outside this scan's budget. A folder read as no repository is read again.
const scopesOf = (ctx) => kept(JSON.stringify(['scopes', ctx.dir, ctx.env]), () => scopesFor(ctx.dir, ctx.env), (s) => s[0].startsWith('repo:'));
function askGit(ctx, args, ok) {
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
// Whether git cannot open a repository there (none, one it refuses, no folder, no git): the command itself fails there
// too, or the line makes the repository first (git init && …), so an unfinished scan of it is let through (#1280).
function unopened(ctx) {
  try {
    return runGit(ctx, ['rev-parse', '--git-dir'], [0, 128]).status !== 0;
  } catch (err) {
    return ['ENOENT', 'ENOTDIR', 'EACCES'].includes(err.code);
  }
}

// The alias a subcommand names, '' for none. The second scan (#1280) reads none in a folder git cannot start in, so that
// step does not end the reading of the line's other steps; mayDeny reads it too, since an alias may be a commit or push.
function aliasOf(ctx, sub) {
  try {
    return runGit(ctx, ['config', '--get', `alias.${sub}`], [0, 1]).text.trim();
  } catch (err) {
    if (!again || err instanceof OutOfTime || !unopened(ctx)) throw err;
    return '';
  }
}

const repoKey = (ctx) => again?.dry ? ctx.dir : realpathSync.native(git(ctx, ['rev-parse', '--absolute-git-dir']).text.trim());
const RISKY_CONFIG = /^(alias|remote|push|branch|url|include|includeif)\./i;
// Config and environment that make a READS step run a program, which may be a hidden push (-c gpg.program=… verify-commit,
// GIT_PAGER=… git whatchanged, -c diff.external=… diff-tree; #794 review). A pager of cat or less runs nothing more.
const RUNS_CONFIG = /^(core\.pager|pager\.[^=]+|gpg(\.[^.=]+)?\.program|diff\.external|diff\.[^=]+\.(command|textconv))(=|$)/i;
const RUNS_ENV = /^(GIT_PAGER|PAGER|GIT_EXTERNAL_DIFF)$/;
const NO_PROGRAM = /^(|cat|less( -[A-Za-z]+)*|more|true|false)$/;
const runsProgram = (value) => value === undefined || !NO_PROGRAM.test(value.trim());

// A function body (its header f() { or function f { included) whose every command is a plain git read with literal
// words, no option that writes a file or runs a program and no redirect: its call is no hidden step (#802 16).
const BODY_READS = new Set([...STILL].filter((sub) => !/^(push|tag|ls-remote)$/.test(sub)));
// Options of a read that write a file or run a program (log --output=.git/refs/tags/v1, ls-remote --upload-pack; #703).
// git takes a prefix of --upload-pack and --exec (ls-remote --upl=…). An option that only turns on what the step already
// runs by default adds nothing (#865 4): git diff runs the textconv program and the external diff a config file sets, git
// log -p the textconv program; on any other read it counts (log --ext-diff, cat-file and diff-tree --textconv, and show
// --textconv, which runs it on a blob, HEAD:file, where plain git show does not). It still counts when the step sets a
// program (-c diff.external, GIT_EXTERNAL_DIFF: runs) or the line may set one in an earlier step (export, git config, an
// attributes file), which this scan does not follow; without the option such a step reads as before (#794 review).
const READ_RUNS = /^--(output|u(p(l(o(a(d(-(p(a(ck?)?)?)?)?)?)?)?)?)?|e(x(ec?)?)?|ext-diff|textconv)(=|$)/;
const BY_DEFAULT = { diff: ['--textconv', '--ext-diff'], log: ['--textconv'] };
let setsUp = false; // the line being read names a step that may set a diff or textconv program
const SETS_UP = /\bexport\b|\bconfig\b|attributes|\bGIT_\w*=/;
const readRuns = (sub, t, runs = false) => READ_RUNS.test(t) && (runs || setsUp || !BY_DEFAULT[sub]?.includes(t));
function readsOnly(body) {
  const segs = shellWords(body.replace(/^\s*(function\s+)?[^\s(){}]+\s*(\(\s*\))?\s*[{(]/, ''));
  return segs.length > 0 && segs.every((c) => !c.out.length && !c.here && c.w[0]?.t === 'git' && BODY_READS.has(c.w[1]?.t) && c.w.every((x) => !x.dyn && !readRuns(c.w[1].t, x.t)));
}

// Whether a cd to this path works. The second scan (#1280) also knows a file and a closed folder: the cd fails there and
// the shell stays where it was, so a step after a ; or || is read there. The first one ends in git's own error.
function enters(dir) {
  if (!again) return existsSync(dir);
  try {
    accessSync(dir, constants.X_OK);
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

// The git steps in a shell line: commit, push, or "any" (a hidden step, see scanAny), with the repo
// context each runs in.
export function gitActions(command, cwd) {
  if (!inHook) deadline = Date.now() + BUDGET;
  moveKeys.clear(); // one line's reading: a folder may become a repo of its own between two
  setsUp = SETS_UP.test(command);
  const actions = [];
  const release = releaseLine(command);
  const added = new Map();
  let seq = 0; // each segment's place on the line, sh -c bodies included (#437: what runs between an add and the commit)
  let dir = cwd;
  const stack = [];
  let blind = '';
  // The folder or repo came from an expansion or a GIT_DIR-like variable set earlier, so a "scan
  // what it can" runs in a guessed repo.
  let dirLost = false;
  const MOVES_REPO = /^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|NAMESPACE)=/;
  let unsure = false;
  // A hidden step scans ignored files too when the line forces anywhere (eval "git add -f .env"), a quoted
  // alias body too (git config alias.ad "add -f"), and git takes any unambiguous prefix of --force (--forc, #395).
  const flag = String.raw`(?:-[a-zA-Z]*f[a-zA-Z]*|${FORCE.source.slice(1, -1)})(?=[\s'";&|)]|$)`;
  const force = new RegExp(String.raw`(?:^|[\s'"])${flag}`).test(command);
  // Only a force that goes with an add (add -f, a quoted alias body "add -f", update-index --add) makes a sure commit
  // read ignored files: rm -rf or push -f on the line adds nothing.
  const addForce = new RegExp(String.raw`\badd\b[^;&|\n]*?[\s'"]${flag}|\bupdate-index\b[^;&|\n]*\s--add\b`).test(command);
  // Tags a git tag step on this line makes before a push sends them (#303): repo and name to the
  // commit, read when the line is. Only while every step so far leaves HEAD, branches and tags as
  // they were (STILL): after any other step tags is null, and a push of a tag not yet made scans every
  // branch and tag, as before. A step's still is read at the next one's start, past the loop's continues.
  let tags = new Map();
  let still = true;
  // A push so far on the line: it moves the remote-tracking refs a later tag step may name (#354).
  let pushedHere = false;
  // A step earlier on the line that may move a branch or HEAD (MOVES), and the commit ids such steps name (#694): a
  // push after it reads every local branch and tag the remote lacks, and those commits, as a moved tag does (#688).
  // Each step that may move a branch: its repo, the commits it names, the remotes fetched before it.
  const moves = [];
  // The message files of git tag steps so far, by repo (#703 1).
  const tagFiles = [];
  // The remotes a fetch or pull earlier on the line brings commits from ('\0': cannot tell which), and those a moving
  // step after it may put on a branch: what they bring cannot be read before the line runs (#694).
  const fetched = new Set();
  // Variables the line sets once, at its top level, to a value it can read (W=$S/m300), by name (#314).
  const vars = new Map();
  // Names the line sets from a substitution (x=$(echo gi''t), for x in $(…), read x; shell-words.mjs's boundNames), at
  // any level: run as the program ($x push) they may be git built from any text (#334, #338).
  const built = new Set();
  const runsBuilt = (p) => usedNames(p).some((n) => built.has(n));
  // Functions the line defines (f() { …; }, function f { …; }): a call later on the line runs their steps there, after
  // the steps between, not where the body is written.
  const defs = new Set();
  // A ; & newline or || : the next step runs whether the one before it ran or not.
  // Quoted text and redirects (2>&1, &>) are left out; && is marked \0.
  const plain = (s) => s.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, '').replace(/\d*[<>]&\d*-?|&>>?/g, '').replaceAll('&&', '\0');
  const breaks = (s) => /[;&\n]|\|\|/.test(plain(s));
  // A value set after an && (it may be skipped) is read only before the next break.
  const known = (key, at) => {
    const v = vars.get(key);
    return v && (!v.cond || !breaks(v.line.slice(v.from, at))) ? v.t : undefined;
  };
  const expand = (x, at) => {
    if (!x.dyn || x.sub || !vars.size) return x;
    let ok = true;
    const t = x.t.replace(/\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/g, (m, a, b) => known(a ?? b, at) ?? ((ok = false), m));
    // A value read here has no blank or glob, so it splits into nothing.
    return ok && !/[$`]/.test(t) ? { ...x, t, dyn: false, split: false } : x;
  };
  // Worktrees a git worktree add on this line makes, by folder (#314). Their folder is not there
  // until the line runs, so a step there is read in the repo that adds it: a push sends the start
  // commit and what a step there brings in (BRINGS); any other step there makes it wide.
  const trees = [];
  // cd, pushd and popd steps so far.
  let cds = 0;
  // Where the shell stays when a cd names a folder that is not there: that cd fails.
  let away;
  // Past a ; or || since the add, a failed add leaves a step there in the folder the shell was in:
  // such a step is read both ways (also).
  // A step in a sh -c body there is read both ways too: the outer line decides if the add ran.
  const treeAt = (d, line, at) => {
    const t = trees.findLast((x) => under(d, x.path));
    return t && { t, also: t.line !== line || breaks(line.slice(t.from, at)), lost: cds - t.cds > 1 };
  };
  // A ref a worktree step names, as a commit: an id, a remote-tracking ref (only a fetch moves one,
  // and what it fetches is on the remote already), or a local branch or tag no step before has moved.
  const commitOf = (ctx, t) => {
    try {
      if (t.startsWith('-')) return '';
      const id = /^[0-9a-f]{7,64}$/.test(t);
      const full = id ? '' : git(ctx, ['rev-parse', '--symbolic-full-name', t], [0, 128]).text.trim();
      if (!id && !full.startsWith('refs/remotes/') && !(tags && /^(refs\/(heads|tags)\/|HEAD$)/.test(full))) return '';
      return git(ctx, ['rev-parse', '--verify', '-q', `${t}^{commit}`], [0, 1]).text.trim();
    } catch (err) {
      if (err instanceof OutOfTime) throw err;
      return '';
    }
  };
  // A commit or push in a folder an earlier step makes (git clone, mkdir) and no worktree the line
  // adds: git cannot read it yet, so it is not scanned and asks (#314).
  // A cwd that is not there is no step's doing: that stays a git error (exit 2).
  // In a worktree the line adds, a commit there holds only what git brought in: after another program
  // (it may write files there) or a git step the scan cannot follow, it cannot be read before the line runs.
  const gone = (ctx) => (ctx.wt?.dirty || ctx.wt?.wide ? { blind: blind || `a step in this line (${ctx.wt.dirty || 'git'}) may change the new worktree before this runs` } : ctx.wt || ctx.dir === cwd || enters(ctx.dir) ? { blind } : { blind: 'the folder this git step runs in does not exist yet', gone: true });
  // The moves in the repo a step runs in (worktrees share it); a folder not there yet may be any.
  const mine = (c) => {
    if (!moves.length) return moves;
    const key = moveKey(c);
    return moves.filter((m) => !m.key || !key || m.key === key);
  };
  // Past a cd elsewhere since the add, the shell may be in a folder neither way names.
  // A step in a folder not there, past a ; or || since the cd that failed, runs where the shell stayed.
  const ways = (ctx, at) => {
    const all = ctx.lost ? [{ ...ctx, wt: undefined, dir: ctx.wt.path }] : ctx.also ? [ctx, { dir: ctx.wt.back, env: ctx.env }] : [ctx];
    return away && all.some((c) => gone(c).gone) && breaks(away.line.slice(away.from, at)) ? [...all, { dir: away.dir, env: ctx.env }] : all;
  };
  // One shell line; a sh -c or bash -c body is read the same way, with the same state
  // (depth caps the nesting).
  const walk = (line, depth) => {
    const segs = shellWords(line);
    // Past an if, a loop, a case, a { } group or a function, a NAME=value may run never, later or
    // more than once: no variable is followed after one.
    let nested = false;
    // Git named anywhere in the line: a word or a here-document or here-string text.
    const lineGit = segs.some((c) => c.w.some((x) => gitWord(x.t)) || gitWord(c.body));
    for (const seg of segs) {
      const step = ++seq;
      // Its body runs to the first } that ends a command after it.
      let readDef = false;
      const def = seg.w[0]?.t === 'function' && seg.w[1] && !seg.w[1].dyn ? seg.w[1] : seg.w.length === 1 && !seg.w[0].dyn && /^\s*\(\s*\)/.test(line.slice(seg.start + seg.raw.length)) ? seg.w[0] : undefined;
      if (def) {
        // A quoted } ends nothing, so the end is found with quoted text blanked; the body is read with only the quote
        // characters left out (gi''t, "git", sh -c "git …" are git). A body with another { in it (a nested function,
        // ${HOME}) or no } that ends a command counts as git.
        const rest = line.slice(seg.start);
        const end = /[;\n&]\s*\}/.exec(rest.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, (q) => ' '.repeat(q.length)));
        const body = end ? rest.slice(0, end.index).replace(/['"]/g, '') : '';
        // A # or a backslash may put the cut end inside a comment or after an escaped \;, and a later } may be the real end:
        // such a body is read as before (#858 review).
        readDef = Boolean(end) && !/[#\\]/.test(rest.slice(0, end.index)) && !rest.slice(end.index + end[0].length).includes('}') && body.split('{').length <= 2 && readsOnly(body);
        if (!readDef && (!end || /\bgit\b/.test(body) || body.split('{').length > 2)) defs.add(def.t);
      }
      if (!still) tags = null;
      still = false;
      // function f { git status: the keyword's segment holds the body's first command, a read.
      if (readDef && seg.w[0].t === 'function') {
        still = true;
        continue;
      }
      const writes = seg.out.some((o) => o.dyn || o.t !== '/dev/null');
      const env = {};
      const words = depth ? seg.w : seg.w.map((x) => expand(x, seg.start));
      const u = unwrap(words, env);
      const ctx = { dir, env };
      const anyGit = seg.w.some((x) => gitWord(x.t)) || /\bgit\b/.test(seg.body);
      // A substitution as the program, after a wrapper the scan cannot read, or in what script runs may build git from
      // any text, which the segment's own words do not show: $(printf g%sit) push, env -S'-i' $(echo gi''t) push (#328).
      const subAny = seg.w.some((x) => x.sub);
      // sure: the segment is literally git commit or git push, only its arguments (or an earlier
      // step) are unread, so a credential in what it could send is denied in bypassPermissions like
      // a commit read in full (see sureScope). Its repo must be known: after a folder or repo change
      // it cannot follow it stays a warning. args: the push's own words when they were read.
      const uncertain = (sure, args = []) => {
        const known = sure && !dirLost;
        actions.push({ kind: 'any', ctx: known ? ctx : { dir, env: {} }, force, ...(known && { sure, added, args, addForce }) });
      };
      for (const n of boundNames(seg.w, runsBuilt)) built.add(n);
      // A wrapper flag the scan cannot read (env -S'-i' $X push) leaves an expansion after it free to be git (#334).
      if (u.uncertain) {
        if (anyGit || subAny || unsure || seg.w.some((x) => x.dyn && !x.assign)) uncertain();
        continue;
      }
      // What script or busybox runs is read like any command, and its git step is still a hidden one when it names git, as before
      // they were wrappers.
      if (u.wide && (anyGit || subAny)) uncertain();
      // A plain NAME=value step at the top level is followed while its name is set nowhere else on
      // the line (no second NAME=, no read NAME or for NAME) and no || before it can skip it.
      nested ||= /^(if|then|else|elif|do|while|until|for|select|case|function|[{(!])$/.test(seg.w[0]?.t ?? '');
      // A NAME=value before a | or a lone & is set in a subshell only.
      const next = segs[segs.indexOf(seg) + 1];
      const alone = !/[|&]/.test(plain(line.slice(seg.start, next?.start ?? line.length)));
      if (u.assigned && alone && !nested && !depth && !seg.depth && !seg.piped && !line.slice(0, seg.start).includes('||')) {
        for (const x of words) {
          const [, key, value] = /^([A-Za-z_]\w*)=(.*)$/s.exec(x.t) ?? [];
          if (!key || !x.assign) continue;
          const once = (line.match(new RegExp(String.raw`(?<![\w$]|\$\{)${key}(?!\w)`, 'g')) ?? []).length === 1;
          // A value with a blank or a glob splits or expands again when the shell reads $NAME.
          if (!x.dyn && once && !/[\s*?[]/.test(value)) vars.set(key, { t: untilde(value), line, from: seg.start, cond: line.slice(0, seg.start).replaceAll('&&', '\0').split(/[;&\n]|\|\|/).at(-1).includes('\0') });
        }
      }
      if (u.assigned && Object.keys(env).length) {
        unsure = true;
        dirLost ||= Object.entries(env).some(([k, v]) => MOVES_REPO.test(`${k}=${v}`));
        continue;
      }
      const w = u.w;
      const prog = w[0];
      if (!prog) {
        still = true;
        continue;
      }
      const name = progName(prog.t);
      if (name === 'cd' || name === 'pushd' || name === 'popd') {
        still = true;
        cds++;
        if (w[1]?.dyn) {
          blind ||= 'the line changes folder through an expansion';
          dirLost = true;
        } else if (name === 'popd') dir = stack.pop() ?? dir;
        else {
          if (name === 'pushd') stack.push(dir);
          const to = resolve(dir, untilde(w[1]?.t ?? '~'));
          if (!away && !enters(to)) away = { dir, line, from: seg.start };
          dir = to;
        }
        continue;
      }
      if (/^(export|declare|typeset|local|readonly)$/.test(name)) {
        if (w.slice(1).some((x) => x.dyn || /^GIT_/.test(x.t) || gitWord(x.t.slice(x.t.indexOf('=') + 1)))) unsure = true;
        dirLost ||= w.slice(1).some((x) => MOVES_REPO.test(x.t) || (x.dyn && (x.pre || !/^[A-Za-z_]\w*=/.test(x.t))));
        continue;
      }
      // sh -c 'body': the body runs in a subshell, so a cd inside it does not outlast it. Only the
      // -c among the shell's own options counts (bash deploy.sh -c prod is the script's argument).
      // A shell fed from a pipe or here-text may run that too, and a GIT_DIR-like prefix moves the
      // body's repo: those stay with the reading below.
      // More options after the -c (sh -c -- 'x', bash -c -e 'x') move the body (shellBody finds it, #338): it is walked,
      // and a git step found there is a hidden one; one built by a substitution too.
      const read = !prog.dyn && SHELLS.test(name) && depth < 4 && !seg.piped && !seg.here && !Object.entries(env).some(([k, v]) => MOVES_REPO.test(`${k}=${v}`));
      const shBody = read ? shellBody(w) : undefined;
      const body = shBody;
      const moved = shBody && !/^-\w*c\w*$/.test(w[w.indexOf(shBody) - 1].t);
      // A $VAR stays in the body's text and is read as an expansion there; a $( ) is not in it.
      if (body && !body.sub) {
        const keep = { dir, stack: [...stack], dirLost, cds, away };
        const from = actions.length;
        walk(body.t, depth + 1);
        // A git step in script -c's string (script -c "gi''t push", #334) is a hidden step too, as one script names is.
        // A moved body's git step only says one is there: a hidden step stands in its place.
        if (moved && actions.length > from) actions.splice(from, Infinity, { kind: 'any', ctx: { dir: keep.dir, env: {} }, force });
        else if (u.wide && actions.length > from) uncertain();
        // Claude Code's own git push ask matches the outer line, never this body.
        for (const a of actions.slice(from)) if (a.raw) a.raw = seg.raw;
        ({ dir, dirLost, cds, away } = keep);
        stack.splice(0, Infinity, ...keep.stack);
        continue;
      }
      // A line that defines a function named git may run its body at any git word (#865 6): one hidden step, since a hidden
      // step scans the repo as it is now and those of a line collapse. Each git step is still read, its push ask and scan too.
      if (!prog.dyn && name === 'git' && defs.has(prog.t)) uncertain();
      if (prog.dyn || name !== 'git') {
        const safe = KNOWN_SAFE.has(prog.t) && !(/^(npm|yarn|pnpm)$/.test(name) && w.some((x) => /^(exec|x|dlx|run)$/.test(x.t)));
        const code = (INTERP.test(name) && w.slice(1).some((x) => /\bgit\b/.test(x.t))) || (SHELLS.test(name) && (seg.piped || seg.here) && lineGit);
        // sed only printing lines of what it reads (sed -n 3,4p; incident 2026-11-17), never -i, a w command or a file.
        const prints = name === 'sed' && w.slice(1).every((x) => !x.dyn && /^(-[nEr]+|(\d+|\$)(,(\d+|\$))?p)$/.test(x.t));
        // On the release line, gh is its gh auth token step: it prints the token and moves no git ref (#688).
        const quiet = !prog.dyn && (QUIET.has(name) || prints || (release && name === 'gh')) && !writes && !anyGit && (name !== 'ln' || !w.some((x) => x.dyn || /(^|\/)\.git(\/|$)/.test(x.t)));
        if (quiet) still = true;
        // Any other program may write into a worktree the line added, by any path (#318 review).
        else for (const t of trees) t.dirty ||= name;
        // A shell -c body with a substitution is not walked (its text is not in the word): sh -c "$(echo gi''t) push" (#334).
        // A step that writes files (cp, curl, a redirect) runs before the commit or push after it: the scan reads the
        // repo as it is now, and asks nothing for it (owner, 2026-11-19: ~30 asks on a user Mac, all safe).
        // A call of a function the line defines with git in it is a hidden step: its git runs here.
        const called = !prog.dyn && defs.has(prog.t);
        if (called || (prog.dyn && (unsure || prog.sub || runsBuilt(prog) || /\bgit\b/.test(seg.raw))) || shBody?.sub || (/^(script|busybox)$/.test(name) && subAny) || ((anyGit || code) && !safe)) uncertain();
        continue;
      }
      if (writes) for (const t of trees) t.dirty ||= 'git';
      let args = w.slice(1);
      let sub;
      let bad = false;
      // lost: an expansion among git's own options (-C "$D", -c "$X", a flag word) hides the repo or
      // the step; an unknown but literal option leaves both known.
      let lost = false;
      // runs: config or environment makes a READS step run a program of the line's choosing (RUNS_CONFIG, RUNS_ENV).
      let runs = Object.entries(env).some(([key, value]) => RUNS_ENV.test(key) && runsProgram(value));
      for (let hop = 0; ; hop++) {
        let k = 0;
        for (; k < args.length && args[k].t.startsWith('-'); k++) {
          const a = args[k];
          const val = () => (args[++k] ? args[k] : ((bad = true), { t: '', dyn: false }));
          if (a.dyn) lost = true;
          else if (a.t === '-C') {
            const v = val();
            const d = shTilde(v);
            lost ||= v.dyn || d === undefined;
            ctx.dir = resolve(ctx.dir, d ?? v.t);
          } else if (a.t === '-c' || a.t === '--config-env') {
            const v = val();
            lost ||= v.dyn;
            // --config-env key=VAR takes its value from the environment, which the line may not show.
            const [, key, value] = /^([^=]*)(?:=(.*))?$/s.exec(v.t);
            bad ||= RISKY_CONFIG.test(v.t);
            runs ||= RUNS_CONFIG.test(key) && (a.t !== '-c' || runsProgram(value));
          } else if (/^--config-env=/.test(a.t)) {
            bad ||= RISKY_CONFIG.test(a.t.slice(13));
            runs ||= RUNS_CONFIG.test(a.t.slice(13));
          }
          else if (/^--(git-dir|work-tree)(=|$)/.test(a.t)) {
            // --git-dir=~/x keeps its ~: the shell expands only a word that starts with it.
            const eq = a.t.includes('=');
            const v = eq ? { t: a.t.slice(a.t.indexOf('=') + 1), dyn: false } : val();
            const d = eq ? v.t : shTilde(v);
            lost ||= v.dyn || d === undefined;
            ctx.env[a.t.startsWith('--git-dir') ? 'GIT_DIR' : 'GIT_WORK_TREE'] = d ?? v.t;
          } else if (/^--(namespace|exec-path)$/.test(a.t)) val();
          else if (!/^(--no-pager|-p|-P|--paginate|--bare|--no-replace-objects|--literal-pathspecs|--glob-pathspecs|--noglob-pathspecs|--icase-pathspecs|--no-optional-locks|--no-lazy-fetch|--no-advice|--(namespace|exec-path)=.*)$/.test(a.t)) bad = true;
        }
        if (args[k]?.dyn || lost) bad = true;
        for (const key of ['GIT_DIR', 'GIT_WORK_TREE']) if (ctx.env[key]) ctx.env[key] = resolve(ctx.dir, ctx.env[key]);
        const tree = !ctx.env.GIT_DIR && !ctx.env.GIT_WORK_TREE && treeAt(ctx.dir, line, seg.start);
        if (tree) Object.assign(ctx, { here: ctx.dir, dir: tree.t.dir, wt: tree.t, also: tree.also, lost: tree.lost });
        sub = args[k]?.dyn ? undefined : args[k]?.t;
        if (bad) break;
        args = args.slice(k + 1);
        if (!sub || BUILTIN.has(sub)) break;
        const alias = hop < 5 ? aliasOf(ctx, sub) : '';
        if (!alias || alias.startsWith('!')) {
          bad = true;
          break;
        }
        args = [...(shellWords(alias)[0]?.w ?? []), ...args];
      }
      const upload = sub === 'commit' || sub === 'push' ? sub : undefined;
      // A READS step running such a program may hide a push: it scans wide, as it did as an unknown step.
      if (runs && READS.includes(sub)) bad = true;
      // A read whose own option writes a file (log --output=.git/refs/tags/v1) or runs a program (ls-remote --upload-pack)
      // may move a ref: it is read as an unknown step (#703).
      if (STILL.has(sub) && !/^(push|tag)$/.test(sub) && args.some((a) => readRuns(sub, a.t, runs) || (sub === 'ls-remote' && /^-u/.test(a.t)))) bad = true;
      if (bad || (unsure && upload)) {
        uncertain(!lost && upload, bad ? [] : args);
        continue;
      }
      if (sub === 'stage') sub = 'add';
      if (STILL.has(sub) && (sub !== 'push' || (tags && elsewhere(ctx, args)))) still = true;
      // Only a later tag or push reads tags; without the word on the line, the 3 git calls are skipped.
      else if (/^(fetch|pull)$/.test(sub) && tags && /\b(tag|push)\b/.test(command) && fetchesAway(ctx, sub, args)) still = true;
      if (sub === 'push') pushedHere = true;
      // git remote update fetches every remote (or the groups named): a push of a tracking ref after it sends what it brings.
      if (sub === 'remote' && args.some((x) => x.t === 'update')) fetched.add('\0');
      // A git branch listing and git symbolic-ref <name> alone only read.
      const names = args.filter((a) => !a.t.startsWith('-')).length;
      const reads = (sub === 'branch' && !args.some((a) => a.dyn) && (!names || args.some((a) => /^(-l|--list|-a|--all|-r|--remotes|--show-current|--contains|--no-contains|--merged|--no-merged|--points-at)$/.test(a.t)))) || (sub === 'symbolic-ref' && names < 2 && !args.some((a) => a.dyn || /^(-d|--delete)$/.test(a.t)));
      let pulled = false;
      // A fetch or pull with a refspec into a local branch (git fetch . fix:main) moves it to the commits its source names.
      let refspecs = [];
      let near = false;
      let hidden = false;
      if (/^(fetch|pull)$/.test(sub)) {
        const unsure = ctx.wt || args.some((a) => a.dyn || /^(--all|--multiple|--stdin)(=|$)/.test(a.t));
        const far = unsure || fetchesAway(ctx, sub, args);
        // A fetch from a local path brings commits this repo cannot read yet too; a pull of . reads its own branches.
        const from = unsure ? ['\0'] : fetchRemotes(ctx, sub, args);
        for (const f of from) if (far || f !== '.') fetched.add(f);
        near = from.every((f) => f === '.');
        pulled = far;
        // A configured remote fills a remote-tracking ref with its own commits; from ., a path or a URL that ref may
        // hold a commit here, which a push after it may send.
        const { names } = namedRemotes(sub, args);
        // Only into the fetched remote's own refs/remotes/<name>/: filled into another remote's (origin/main from
        // upstream), it makes a push read that remote as holding commits it does not have.
        const configured = (f) => {
          try {
            return f !== '\0' && !f.startsWith('-') && git(ctx, ['remote', 'get-url', f], [0, 2, 128]).status === 0;
          } catch (err) {
            if (err instanceof OutOfTime) throw err;
            return false; // a folder that is not there
          }
        };
        const one = names.length ? names : [ownRemote(ctx)];
        const own = one.length === 1 && configured(one[0]) ? `refs/remotes/${one[0]}/` : null;
        const words = readings(sub, args).flatMap((r) => r.pos.slice(1));
        refspecs = words.map((a) => /^\+?([^:]*):(.+)$/.exec(a.t)).filter((m) => m && !(own && m[2].startsWith(own)));
        // --refmap gives each refspec with no : its destination (#802 4): one into a local ref makes every such word a source.
        const maps = args.flatMap((a, k) => (a.t === '--refmap' ? [args[k + 1]] : a.t.startsWith('--refmap=') ? [{ ...a, t: a.t.slice(9) }] : [])).filter(Boolean);
        const intoLocal = (m) => m.dyn || (/:./.test(m.t) && !(own && m.t.slice(m.t.indexOf(':') + 1).startsWith(own)));
        if (maps.some(intoLocal)) refspecs.push(...words.filter((a) => !a.t.includes(':')).map((a) => [a.t, a.t.replace(/^\+/, ''), 'refmap']));
        // An expanded word in a fetch or pull that is not from one configured remote may be a refspec into any branch.
        hidden = !own && args.some((a) => a.dyn);
      }
      // Worktrees share refs, so a step in one the line adds that names a branch moves it here too; one that moves
      // only that worktree's HEAD (a rebase, a reset) is read by its own push there.
      const namesBranch = /^(branch|symbolic-ref)$/.test(sub) || ((sub === 'checkout' || sub === 'switch' || sub === 'worktree') && args.some((a) => /^(-[BC]|--force-create)/.test(a.t))) || refspecs.length > 0 || hidden;
      const flag = (re) => args.some((a) => re.test(a.t));
      // The words a step reads as names, - (the previous branch) among them, each way its options can be read; an
      // option's value is no name. The words after -- are paths.
      const rs = readings(sub, args);
      const pos = [...new Set(rs.flatMap((r) => r.pos))];
      // The words that name a commit the step goes to: not a pull's remote, a new branch's name or a ref being set.
      const renames = flag(/^(-[mMcC]|--move|--copy)$/);
      // A pull's refspec word starts at its source; src: merges src, and an empty source is HEAD (#802 1, 5).
      const startsOf = (p) => (sub === 'pull' ? p.slice(1).map((a) => (/^\+?[^:]*:/.test(a.t) && !a.dyn ? { t: a.t.replace(/^\+?([^:]*):.*$/s, '$1') || 'HEAD', dyn: false } : a)) : sub === 'branch' ? (renames ? [] : p.slice(1)) : /^(symbolic-ref|worktree|bisect)$/.test(sub) ? [] : p);
      const starts = sub === 'fetch' ? (near ? refspecs.map((m) => ({ t: m[1] || 'HEAD', dyn: false })) : []) : [...new Set(rs.flatMap((r) => startsOf(r.pos)))];
      // A word that is neither a commit here nor a path: a name a fetch on the line brings, a refspec source on a
      // remote. What it names cannot be read before the line runs, so every branch is.
      const isPath = (t) => existsSync(resolve(ctx.here ?? ctx.dir, untilde(t)));
      // - after an earlier step on the line moved is the branch that step left, not the one @{-1} names now.
      const unread = (MOVES.has(sub) && starts.some((a) => !a.dyn && ((a.t === '-' && moves.length > 0) || (!idsOf(ctx, a.t).length && !isPath(a.t))))) || (refspecs.length > 0 && !near) || hidden;
      let counts = MOVES.has(sub) || (sub === 'worktree' && args[0]?.t === 'add' && flag(/^-B$/)) || refspecs.length > 0 || hidden;
      // A start point left out is HEAD as it is now; one given is among the words.
      const named = [];
      // A reset that names no commit moves no branch: it ends a merge, but brings no commit in.
      let none = false;
      if (sub === 'checkout' || sub === 'switch') {
        // A checkout of paths (any word after --) moves nothing; one of a commit moves HEAD there (a push of HEAD then
        // sends it), and a new or reset branch with no start point gets HEAD.
        const make = args.some((a) => /^(-[bBcC]|--orphan|--create|--force-create)$/.test(a.t));
        counts = make || rs.some((r) => !r.after.length && (unread || r.pos.some((a) => a.dyn || idsOf(ctx, a.t).length)));
        if (make && !pos.length) named.push('HEAD');
      } else if (sub === 'reset') {
        // A reset of paths, or to HEAD, moves no branch to new commits.
        none = !unread && !pos.some((a) => a.dyn || (!/^(HEAD|@)$/.test(a.t) && idsOf(ctx, a.t).length));
      } else if (sub === 'branch') {
        // A delete, an upstream or a listing moves no branch to new commits; a force, move, copy or start point does.
        counts = !flag(/^(-[dDu]|--delete|--set-upstream-to(=.*)?|--unset-upstream|--edit-description)$/) && (flag(/^(-f|--force)$/) || renames || pos.length >= 2);
        if (pos.length < 2) named.push('HEAD');
      }
      // git merge, rebase, cherry-pick or revert --continue commits the resolution staged now (#727 item 3); git takes a
      // prefix of it (--cont, #777).
      if (/^(merge|rebase|cherry-pick|revert)$/.test(sub) && flag(/^--con(t(i(n(ue?)?)?)?)?$/)) {
        const prior = (entry) => !!entry?.at?.some((a) => a.step < step);
        for (const c of ways(ctx, seg.start)) actions.push({ kind: 'commit', ctx: c, all: false, paths: [], files: [], added, chained: () => false, prior, raw: seg.raw, ...gone(c), afterMove: mine(c).some((m) => !m.pulled) });
      }
      if (!reads && (!ctx.wt || namesBranch) && counts) {
        // A pull from a network remote brings only what that remote has: no news to a push there, and a push elsewhere asks.
        const move = { key: moveKey(ctx), ids: new Set(), from: [...fetched], pulled, open: unread };
        moves.push(move);
        if (!pulled && !none) {
          if (args.some((a) => a.dyn)) blind ||= `an expansion names what git ${sub} earlier in this line brings in`;
          // shell-words drops a segment's closing brace, so HEAD@{1} at the end arrives as HEAD@{1: name it unknown.
          if (args.some((a) => /\{[^}]*$/.test(a.t))) blind ||= `a name git ${sub} earlier in this line moves to could not be read whole`;
          // An id, a branch, a remote-tracking ref or a reflog entry (FETCH_HEAD, ORIG_HEAD, HEAD@{1}) the step brings in.
          for (const t of [...named, ...(/^(fetch|pull)$/.test(sub) ? starts : pos).filter((a) => !a.dyn).map((a) => a.t)]) for (const c of idsOf(ctx, t)) move.ids.add(c);
          move.open ||= !move.ids.size;
        }
      }
      const { wt } = ctx;
      if (sub === 'worktree' && !wt) {
        const made = args[0]?.t === 'add' && worktreeAdd(args.slice(1));
        // A folder there already, unless empty, makes the add fail; steps there then read that folder as it is.
        if (made && free(resolve(ctx.dir, untilde(made.path)))) {
          const start = made.start && commitOf(ctx, made.start);
          trees.push({ path: resolve(ctx.dir, untilde(made.path)), dir: ctx.dir, line, from: seg.start, back: dir, cds, branch: made.branch, srcs: new Set(start ? [start] : []), wide: !start });
        }
        // add (without -B), list, remove and prune move no branch or tag there is now.
        if ((made && !made.resets) || /^(list|remove|prune)$/.test(args[0]?.t ?? '')) still = true;
      } else if (wt && BRINGS.has(sub)) {
        // What a rebase, merge, cherry-pick or reset there names is what the worktree may send.
        if (args.some((a) => a.dyn || /^(-x|--exec|-i|--interactive|-p|--patch)(=|$)/.test(a.t))) wt.wide = true;
        for (const a of pos) {
          const sha = a.t !== '-' && commitOf(ctx, a.t);
          if (sha) wt.srcs.add(sha);
          else wt.wide = true;
        }
        // They move only the worktree's own HEAD or its new branch.
        still = true;
      } else if (wt && sub === 'commit') still = true;
      else if (wt && !STILL.has(sub) && !BLIND.has(sub) && !/^(add|config)$/.test(sub)) wt.wide = true;
      if (sub === 'tag') {
        const madeTag = tagMade(args);
        // An annotated tag's message file leaves with the tag: a push after it in this repo reads the file (#703 1).
        for (let k = 0; k < args.length; k++) {
          const a = args[k];
          if (a.t === '--') break;
          let file;
          if (a.t === '--file') file = args[++k];
          else if (a.t.startsWith('--file=')) file = { ...a, t: a.t.slice(7) };
          else if (/^--(message|local-user|cleanup)$/.test(a.t)) k++;
          else if (/^-[^-]/.test(a.t)) {
            // A short group (-aF msg.txt, -aFmsg.txt): -F, -m or -u takes the rest of the word, else the next one.
            const at = a.t.slice(1).search(/[Fmu]/) + 1;
            const value = at && (a.t.length > at + 1 ? { ...a, t: a.t.slice(at + 1) } : args[++k]);
            if (at && a.t[at] === 'F') file = value;
          }
          if (file?.dyn) blind ||= 'an expansion names the message file of git tag';
          else if (file && file.t !== '-') tagFiles.push({ key: moveKey(ctx), path: resolve(ctx.here ?? ctx.dir, untilde(file.t)), name: madeTag?.name });
        }
        // A tag step it cannot read (or whose commit it cannot find) may move any tag. Its commit
        // counts only when named by HEAD, a local branch or tag, its id, or a remote-tracking ref no
        // push earlier on the line moved (a fetch ends tags already; #354). FETCH_HEAD never counts.
        const made = tags && madeTag;
        // A target that names a tag made or moved earlier on the line reads, when the line runs, the
        // commit that step gave it, not the one there is now (git tag -f v1 x && git tag v9 v1).
        const madeHere = (t) => [...tags.keys()].some((k) => k === `${repoKey(ctx)}\0${t.replace(/^(refs\/)?tags\//, '')}`);
        const refs = pushedHere ? /^refs\/(heads|tags)\// : /^refs\/(heads|tags|remotes)\//;
        const local = (t) => t === 'HEAD' || (!t.startsWith('-') && (/^[0-9a-f]{7,64}$/.test(t) || refs.test(git(ctx, ['rev-parse', '--symbolic-full-name', t], [0, 128]).text.trim())));
        let shas = [];
        try {
          if (made && ownsRef(wt, made.target)) shas = wt.wide ? [] : [...wt.srcs];
          else if (made && !madeHere(made.target) && local(made.target)) shas = [git(ctx, ['rev-parse', '--verify', '-q', `${made.target}^{commit}`], [0, 1]).text.trim()].filter(Boolean);
          if (shas.length) {
            // Every commit the name was given on this line: a second git tag of it may fail and leave the first.
            const key = `${repoKey(ctx)}\0${made.name}`;
            tags.set(key, [...(tags.get(key) ?? []), ...shas]);
          }
        } catch (err) {
          if (err instanceof OutOfTime) throw err;
          shas = [];
        }
        // A list or a verify (git tag, -l, -v) moves no tag.
        const reads = !args.length || (/^(-l|--list|-v|--verify)$/.test(args[0].t) && !args.some((a) => a.dyn || /^(-d|--delete|-f|--force|-a|-s|-m|-F|-u)$/.test(a.t)));
        if (!shas.length && !reads) {
          still = false;
          // A tag step not followed above (a delete, after another move, at a tag made on the line) moves a tag a push may
          // then send, read as it is now (#703 2): a later push reads the commit it names, or every branch and tag.
          const target = madeTag?.target;
          const ids = target ? idsOf(ctx, target) : [];
          // A delete brings no commit, so what a fetch brought is not put on a ref by it.
          moves.push({ key: moveKey(ctx), ids: new Set(ids), from: /^(-d|--delete)$/.test(args[0]?.t ?? '') ? [] : [...fetched], pulled: false, open: !ids.length });
          // A substitution the shell runs in this folder names a commit of this repo, which the tag's own repo may hold on
          // no ref a wide scan reads (#699).
          if (args.some((a) => a.dyn) && moveKey(ctx) !== moveKey({ dir, env: {} })) blind ||= 'an expansion the shell reads in another folder names the commit git tag points at';
        }
      }
      if (sub === 'config') {
        // git config <section.key> alone, with only scope or type options, reads that key (incident 2026-11-17:
        // git config user.name before a tag step scanned every local branch).
        const keys = args.filter((a) => !a.t.startsWith('-'));
        const one = !args.some((a) => a.dyn) && keys.length === 1 && /^[\w-]+\.(.+\.)?[\w-]+$/.test(keys[0].t) && args.every((a) => !a.t.startsWith('-') || /^(--global|--system|--local|--worktree|--includes|--no-includes|-z|--null|--bool|--int|--path|--type=\w+)$/.test(a.t));
        if (one || args.some((a) => /^(--get.*|--list|-l|get|list|--show-origin|--show-scope)$/.test(a.t))) still = true;
        else unsure = true;
      } else if ((sub === 'add' || (sub === 'update-index' && indexAdds(args))) && !wt) {
        const index = sub === 'update-index';
        let force = index;
        const specs = index ? indexAdds(args) : [];
        let all = false;
        // An add that may stage less than the working tree of the files it names (a dry run, intent to add, a
        // refresh, a chosen patch, one that leaves removals unstaged, any update-index) leaves their staged version to be read
        // as staged (#437).
        let partial = index;
        let unread = false;
        let tree = false;
        // Only add -u: it takes no untracked file.
        const tracked = !index && args.some((a) => /^(-u|--update)$/.test(a.t)) && !args.some((a) => a.dyn || /^(-A|--all)$/.test(a.t));
        for (const a of index ? [] : args) {
          if (/^-[a-zA-Z]*[nNpie]/.test(a.t) || /^--(dry-run|intent-to-add|refresh|patch|interactive|edit|no-all|ignore-removal)$/.test(a.t)) partial = true;
          if (a.dyn || a.t.startsWith('--pathspec-from-file')) all = unread = true;
          else if (FORCE.test(a.t) || /^-[a-zA-Z]*f/.test(a.t)) force = true;
          else if (/^(-A|--all|-u|--update)$/.test(a.t)) all = tree = true;
          else if (!a.t.startsWith('-')) specs.push(a.t);
        }
        if (specs.some((s) => s.startsWith(':') || s === '.')) all = true;
        // An add of the whole tree (-A or -u alone, :/, or . at the top) leaves every tracked file staged as its working
        // tree, so the commit is read from HEAD to the working tree (#437); a `.` is that only in the top folder, which the
        // scan checks (whole holds the folder).
        const one = specs.length === 1 ? specs[0] : undefined;
        const whole = !index && !partial && !unread && ((tree && !specs.length) || one === ':/' || (one === '.' && resolve(ctx.dir)));
        try {
          const key = repoKey(ctx);
          const prev = added.get(key) ?? { force: false, specs: [], partial: false, whole: false, tracked: true, at: [] };
          added.set(key, { tracked: prev.tracked && tracked, force: prev.force || force, partial: prev.partial || partial, whole: prev.whole === true || whole === true || whole || prev.whole, at: [...(prev.at ?? []), { line, from: seg.start, step, piped: seg.piped, neg: seg.w.slice(0, Math.max(0, seg.w.findIndex((x) => gitWord(x.t)))).some((x) => x.t === '!'), env: JSON.stringify(ctx.env) }], specs: all || !specs.length || prev.specs === null ? null : [...prev.specs, ...specs.map((s) => resolve(ctx.dir, s))] });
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
        else {
          // The adds before it on its line joined to it by && only (no ; || & | newline or group): the commit runs only
          // when they all did, so what they name is committed as its working tree (#437). Anything else may skip or fail them.
          // Each add ran with the commit's git environment too (GIT_INDEX_FILE on one of them stages into another index), none
          // is negated (! git add), and nothing else runs between the first of them and the commit (git apply --cached, a write).
          const at = seg.start;
          const env = JSON.stringify(ctx.env);
          const chained = (entry) => {
            const steps = new Set(entry?.at?.map((a) => a.step));
            return !!entry?.at?.length && entry.at.every((a) => a.line === line && a.from < at && a.step < step && a.env === env && !a.piped && !a.neg && !/[;&|\n(){}`]/.test(plain(line.slice(a.from, at))))
              && Array.from({ length: step - Math.min(...steps) }, (_, i) => step - 1 - i).every((n) => steps.has(n));
          };
          // An add before the commit on the line, trusted or not, has not run when the scan reads the index.
          const prior = (entry) => !!entry?.at?.some((a) => a.step < step);
          for (const c of ways(ctx, seg.start)) actions.push({ kind: 'commit', ctx: c, all, paths, files: files.filter((f) => f && f !== '-').map((f) => resolve(ctx.here ?? ctx.dir, f)), added, chained, prior, raw: seg.raw, ...gone(c), afterMove: mine(c).some((m) => !m.pulled) });
        }
      } else if (sub === 'push') {
        for (const c of ways(ctx, seg.start)) {
          const g = gone(c);
          const here = mine(c);
          const to = fetched.size ? pushRemote(c, args) : undefined;
          const from = [...new Set(here.flatMap((m) => m.from))].filter((n) => n !== to);
          if (from.length) g.blind ||= `a fetch or pull earlier in this line brings commits from ${from[0] === '\0' ? 'a remote' : from[0]} that a step then puts on a branch`;
          // A push of FETCH_HEAD or of a remote's tracking ref that a fetch from another remote earlier on the line fills
          // sends what that fetch brings, which is not here yet (#802 10, 11).
          const away = [...fetched].filter((f) => f !== to);
          const full = (src) => {
            try {
              return git(c, ['rev-parse', '--symbolic-full-name', src], [0, 128]).text.trim();
            } catch (err) {
              if (err instanceof OutOfTime) throw err;
              return ''; // a folder not there yet
            }
          };
          const remoteNames = (at) => {
            try {
              return git(at, ['remote'], [0, 128]).text.split('\n').filter(Boolean);
            } catch (err) {
              if (err instanceof OutOfTime) throw err;
              return []; // a folder not there yet
            }
          };
          const esc = (f) => f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          // After a fetch of every remote, each configured remote's name counts, so a ref the fetch has yet to make is read.
          const names = away.includes('\0') ? [...away.filter((f) => f !== '\0'), ...remoteNames(c).filter((f) => f !== to)] : away;
          const fills = (src) => /^(refs\/)?FETCH_HEAD([~^@]|$)/.test(src) || [src, full(src)].some((n) => (away.includes('\0') && /^(refs\/)?remotes\//.test(n)) || names.some((f) => new RegExp(`^((refs/)?remotes/)?${esc(f)}(/|$)`).test(n)));
          const sent = away.length && readings('push', args).flatMap((r) => r.pos.slice(1)).map((a) => a.t.replace(/^\+/, '').split(':')[0]).filter(Boolean).find(fills);
          if (sent) g.blind ||= `a fetch earlier in this line brings ${sent} from ${away[0] === '\0' ? 'a remote' : away[0]}, which is not here yet`;
          const steps = here.filter((m) => !m.pulled);
          // A step none of whose words names a commit (git merge -, a rebase onto the upstream) may bring any local branch.
          const moved = steps.length ? { ids: [...new Set(steps.flatMap((m) => [...m.ids]))], open: steps.some((m) => m.open) } : null;
          const files = tagFiles.filter((f) => f.key === moveKey(c));
          actions.push({ kind: 'push', ctx: c, args, raw: seg.raw, ...g, tags: new Map(tags ?? []), release, moved, files });
        }
      }
    }
  };
  walk(command, 0);
  // A commit the line then pushes is judged against where those pushes go (#701 item 1).
  for (const [k, a] of actions.entries()) if (a.kind === 'commit') a.pushes = actions.slice(k + 1).filter((b) => b.kind === 'push');
  // A hidden step's wide scan reads the repo as it is now, by its folder and force alone: a second one like it on the
  // line finds the same, so 60 calls of one function scan once.
  const seen = new Set();
  return actions.filter((a) => {
    if (a.kind !== 'any' || a.sure || a.gone || a.blind) return true;
    const key = `${a.ctx.dir}\0${!!a.force}\0${JSON.stringify(a.ctx.env ?? {})}`;
    return !seen.has(key) && seen.add(key);
  });
}

const DIFF = ['--text', '--no-textconv', '--no-ext-diff', '--no-color', '-U0'];
// The second scan leaves out the text of deleted files too: only added lines are read.
const diffArgs = () => (again ? [...DIFF, '--irreversible-delete'] : DIFF);

// The file, line and text of each added line the last findInDiff call found (#426: an approval covers those values).
let diffHits = [];

// Added lines of a unified diff (or git log -p) holding a credential shape: file, line, commit.
// `+++` names a file only in a diff header, so an added line starting "++" is still content.
// In a log, the message lines between "commit <sha>" and its first diff are scanned too.
export function findInDiff(text) {
  const found = [];
  diffHits = [];
  let file = '';
  let n = 0;
  let commit = '';
  let parents = [];
  let header = false;
  let message = false;
  for (const line of text.split('\n')) {
    // \0commit <id> [<parent id>…] (a root commit's %P is empty, so a blank may end it). The NUL, which no message
    // holds, keeps a message line from passing for a header with other parents.
    if (line.startsWith('\0commit ') && /^\0commit [0-9a-f]{7,}(?: [0-9a-f]{7,})* ?$/.test(line)) {
      [commit, ...parents] = line.slice(8).trim().split(' ');
      commit = commit.slice(0, 7);
      message = true;
    } else if (line.startsWith('diff --git ')) {
      header = true;
      message = false;
    } else if (message) {
      if (hit(line)) found.push(`the message of commit ${commit}`);
    } else if (header && line.startsWith('+++ ')) {
      file = line.slice(4).replace(/^"?b\//, '').replace(/"$/, '');
    } else if (line.startsWith('@@')) {
      header = false;
      n = Number(/\+(\d+)/.exec(line)?.[1] ?? 0);
    } else if (!header && line.startsWith('+')) {
      if (hit(line.slice(1))) {
        found.push(`${file}:${n}${commit ? ` (commit ${commit})` : ''}`);
        diffHits.push({ at: found.at(-1), file, n, text: line.slice(1), parents });
      }
      n++;
    }
  }
  return found;
}

// The commits a push sends: refspec sources, --all/--tags/--mirror, a mirror remote, else the
// current branch. Anything it cannot resolve falls back to every branch and tag. pushedTags gets the tag refs a
// refspec names, whose own message (an annotated tag's) goes too (#395).
// release: the call is the release line (releaseLine), whose push names a tag as git push origin tag v1 does.
// moved: when a step earlier on the line in this repo may move a branch or HEAD (#694), the commit ids those steps name
// (ids) and whether one names none (open: read every branch); else null.
// sent: filled with the name each refspec source names, refs/tags/ or tags/ taken off, lower case (a case-insensitive
// disk resolves refs/tags/V0 to the tag v0) (a tag's message file goes only with its tag).
function pushRevs(ctx, args, made = new Map(), pushedTags = [], release = false, moved = null, sent = new Set()) {
  const revs = new Set();
  // The tags made earlier on the line in this repo, by name.
  const repo = made.size ? `${repoKey(ctx)}\0` : '';
  const tags = new Map([...made].filter(([k]) => k.startsWith(repo)).map(([k, shas]) => [k.slice(repo.length), shas]));
  const positional = [];
  // A push whose words read two ways (an option on no list before them) may send any branch.
  let wide = twoWays(namedRemotes('push', args));
  let del = false;
  const { wt } = ctx;
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    // An expansion in a lease or a refspec's destination changes where the commits go, not which.
    if (a.dyn && /^--force-(with-lease|if-includes)(=|$)/.test(a.t)) continue;
    if (a.dyn && (a.sub || !a.t.includes(':') || /[$`]/.test(a.t.split(':')[0]))) wide = true;
    else if (/^(--all|--branches)$/.test(a.t)) revs.add('--branches');
    else if (a.t === '--mirror') revs.add('--all');
    else if (/^--(tags|follow-tags)$/.test(a.t)) revs.add('--tags');
    else if (/^(-d|--delete)$/.test(a.t)) del = true;
    else if (/^(--repo|--receive-pack|--exec)(=|$)/.test(a.t)) wide = true;
    // A push option (-o ci.skip) is a value for the remote's hooks: no remote and no refspec (#777, #802 13).
    else if (a.t.startsWith('-') && takesNext('push', a.t)) k++;
    else if (!a.t.startsWith('-')) positional.push(a.t);
  }
  // git push origin tag v1 is git's own form of refs/tags/v1, read on the release line only (#688).
  const specs = [];
  for (let k = 1; k < positional.length; k++) specs.push(release && positional[k] === 'tag' && k + 1 < positional.length ? `refs/tags/${positional[++k]}` : positional[k]);
  const config = (k) => git(ctx, ['config', '--get', k], [0, 1]).text.trim();
  if (git(ctx, ['config', '--get-regexp', String.raw`^remote\..*\.mirror$`], [0, 1]).text.split('\n').some((l) => /\strue$/i.test(l))) revs.add('--all');
  if (config('push.followTags') === 'true') revs.add('--tags');
  for (const spec of del ? [] : specs) {
    const src = spec.replace(/^\+/, '').split(':')[0];
    if (!src) continue;
    sent.add(src.replace(/^(refs\/)?tags\//, '').toLowerCase());
    // A tag made earlier on the line counts with its new commit, beside whatever the name reads as now.
    const shas = tags.get(src.replace(/^refs\/tags\//, ''));
    for (const sha of shas ?? []) revs.add(sha);
    if (ownsRef(wt, src)) {
      for (const s of wt.srcs) revs.add(s);
      continue;
    }
    const sha = src.includes('*') ? '' : git(ctx, ['rev-parse', '--verify', '-q', `${src}^{commit}`], [0, 1]).text.trim();
    if (sha) {
      revs.add(sha);
      const full = git(ctx, ['rev-parse', '--symbolic-full-name', src], [0, 128]).text.trim();
      if (full.startsWith('refs/tags/')) pushedTags.push(full);
    } else if (!shas) wide = true;
  }
  if (!specs.length && !del && !revs.has('--branches') && !revs.has('--all')) {
    const configured = git(ctx, ['config', '--get-regexp', String.raw`^remote\..*\.push$`], [0, 1]).text.trim();
    if (config('push.default') === 'matching' || configured) wide = true;
    else if (wt) for (const s of wt.srcs) revs.add(s);
    else if (git(ctx, ['rev-parse', '--verify', '-q', 'HEAD'], [0, 1]).status === 0) revs.add('HEAD');
  }
  // A worktree step it could not read leaves the old fallback; its commits may be on no branch yet.
  if (wt?.wide) wide = true;
  if (wide && wt) for (const s of wt.srcs) revs.add(s);
  if (moved && !del) {
    // Only this repo's steps are here (another clone's ids would fail git log); one the target has already is dropped by --not.
    for (const id of moved.ids) revs.add(id);
    if (moved.open) wide = true;
  }
  if (wide) revs.add('--branches').add('--tags');
  // --tags (and --all) reads the tags there are now; a tag made earlier on the line is sent too.
  if (revs.has('--tags') || revs.has('--all')) for (const shas of tags.values()) for (const sha of shas) revs.add(sha);
  return [...revs];
}

// What the pushed remote already has, as git log arguments after --not: its remote-tracking refs
// (--glob=refs/remotes/<name>/*, without those of a remote named <name>/x). Every remote's refs (--remotes) when the
// push names its target by --repo, --receive-pack, --exec or an expansion, when git's own pick (pushRemote,
// pushDefault, the branch's remote, origin) names no configured remote, or when the name holds a glob character.
// Nothing ([]) when its words name the remote two ways, when a URL is the URL of no configured remote or of more than
// one, or when the remote has no tracking refs of its own (never fetched): a commit already on origin is still read
// when it goes to a second remote (#395). The first push there reads the history it sends; git push then records it
// in that remote's refs. A mirror's refs alone never count: a commit pushed to an internal mirror first is still
// scanned when it goes to GitHub.
function targetHas(ctx, args) {
  const every = ['--remotes'];
  if (args.some((a) => a.dyn || /^(--repo|--receive-pack|--exec)(=|$)/.test(a.t))) return every;
  // No remote named: git's own pick (pushRemote, pushDefault, the branch's remote, origin).
  const head = () => git(ctx, ['symbolic-ref', '-q', 'HEAD'], [0, 1]).text.trim();
  // A remote that may be either of two words: nothing is known to be there.
  const names = namedRemotes('push', args);
  if (twoWays(names)) return [];
  const named = names.names[0];
  let name = named || git(ctx, ['for-each-ref', '--format=%(push:remotename)', head() || 'refs/heads/-']).text.trim() || 'origin';
  if (git(ctx, ['config', '--get', `remote.${name}.url`], [0, 1, 2]).status !== 0) {
    // git's own pick that names no configured remote (no origin, a hidden step's push): it cannot tell, so every remote's.
    if (!named) return every;
    // A URL: the one configured remote with that URL, if there is exactly one.
    const same = git(ctx, ['config', '--get-regexp', String.raw`^remote\..*\.url$`], [0, 1]).text.split('\n').map((l) => /^remote\.(.+)\.url (.*)$/.exec(l)).filter((m) => m?.[2] === name);
    if (same.length !== 1) return [];
    name = same[0][1];
  }
  // --glob=refs/remotes/<name>/*, the * crossing slashes; a name with glob characters (only a hand-written
  // config has one) could match other remotes. A remote named <name>/x (a mirror) keeps its refs under
  // refs/remotes/<name>/x/: those are excluded (git 2.56 applies --exclude to --glob, not to --remotes=<pattern>).
  if (/[*?[\\]/.test(name)) return every;
  const nested = git(ctx, ['remote']).text.split('\n').filter((r) => r.startsWith(`${name}/`));
  const refs = git(ctx, ['for-each-ref', '--format=%(refname)', `refs/remotes/${name}/`]).text.split('\n');
  const own = refs.some((r) => r && !nested.some((o) => r.startsWith(`refs/remotes/${o}/`)));
  return own ? [...nested.map((o) => `--exclude=refs/remotes/${o}/*`), `--glob=refs/remotes/${name}/*`] : [];
}

// An annotated tag's message leaves with the tag, and git log reads only commits (#395). Every pushed tag is read,
// with no way to tell which ones the remote has already: a tag holds no remote-tracking ref.
function tagMessages(ctx, refs, found) {
  if (!refs.length) return false;
  const out = git(ctx, ['for-each-ref', '--format=%(objecttype)%00%(refname:short)%00%(contents)%01', ...refs]);
  for (const rec of out.text.split('\x01\n')) {
    const [type, name, text] = rec.split('\0');
    if (type !== 'tag' || !text) continue;
    if (text.split('\n').some(hit)) found.push(`the message of tag ${name}`);
  }
  return out.tooLarge;
}

function scanUntracked(ctx, { ignored, specs }, found, unscannable, hits) {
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
    text.split('\n').forEach((l, i) => hit(l) && found.push(`${name}:${i + 1}`) && hits.push({ at: `${name}:${i + 1}`, file: name, n: i + 1, text: l }));
  }
  return false;
}

// Whether this file holds the hit's line, as is, on that commit. A file the commit lacks, or a renamed one, holds none.
// blobs keeps each file's lines by commit, so several hits in one file read it once.
function onParent(ctx, blobs, commit, h) {
  const key = `${commit}:${h.file}`;
  if (!blobs.has(key)) {
    const blob = git(ctx, ['cat-file', 'blob', key], [0, 128]);
    blobs.set(key, new Set(blob.status === 0 ? blob.text.split('\n') : []));
  }
  return blobs.get(key).has(h.text);
}

function scan(action) {
  const { ctx } = action;
  const diffs = [];
  const found = [];
  const unscannable = [];
  let tooLarge = false;
  let staged; // the index read while an add on the line has not run yet (#437)
  const hits = [];
  // What the remote has already: the push's target, or for a commit any remote.
  let target = ['--remotes'];
  let files = action.files ?? [];
  if (action.kind === 'push') {
    const pushedTags = [];
    const sent = new Set();
    const revs = action.wide ? ['--all'] : pushRevs(ctx, action.args, action.tags, pushedTags, action.release, action.moved, sent);
    const everyTag = revs.some((r) => r === '--tags' || r === '--all');
    tooLarge ||= tagMessages(ctx, everyTag ? ['refs/tags/'] : pushedTags, found);
    // A tag's message file is read only when the push may send that tag (#865 4): every tag (--tags, --follow-tags, a
    // mirror, push.followTags, a glob, an expansion, a wide read), a refspec naming it, or a tag step whose name it did not read.
    files = files.filter((f) => everyTag || !f.name || sent.has(f.name.toLowerCase())).map((f) => f.path);
    target = targetHas(ctx, action.args);
    if (revs.length) diffs.push(git(ctx, ['log', '-p', ...diffArgs(), '--diff-merges=first-parent', '--pretty=format:%x00commit %H %P%n%B', ...revs, '--not', ...target]));
  }
  // A commit in a worktree the line adds commits what its start and the steps there brought in (a
  // push from it scans those); files the line writes there blind it.
  if (action.kind === 'commit' && !ctx.wt) {
    const add = action.added.get(repoKey(ctx));
    // An add earlier on the line, joined to it by &&, has not run when this reads (#437): a file it names is committed as its working
    // tree, so that file is read from the working tree against HEAD and the rest from the index. Named literally, so a
    // glob the shell and git would match differently stays read as staged. An add of everything (specs null) keeps
    // the staged reading, and a hit there says so; so does an add that may stage less (partial). An add of the whole
    // tree reads it all from HEAD to the working tree.
    const head = () => git(ctx, ['rev-parse', '--verify', '-q', 'HEAD'], [0, 1]).status === 0;
    // A path outside the work tree (git reads it against another folder, --work-tree from outside) is not read by name.
    let root;
    const top = () => (root ??= real(git(ctx, ['rev-parse', '--show-toplevel']).text.trim()));
    const inside = (p) => under(real(p), top());
    const linked = action.chained?.(add);
    const whole = linked && add.whole && !add.partial && head() && (typeof add.whole !== 'string' || real(add.whole) === top());
    const named = linked && !whole && add.specs && !add.partial && add.specs.every(inside) && head() ? add.specs : null;
    const rest = named ? ['--', ':/', ...named.map((p) => `:(exclude,literal)${p}`)] : [];
    if (whole) diffs.push(git(ctx, ['diff', 'HEAD', ...diffArgs()]));
    else {
      if (named) diffs.push(git(ctx, ['diff', 'HEAD', ...diffArgs(), '--', ...named.map((p) => `:(literal)${p}`)]));
      diffs.push(git(ctx, ['diff', '--cached', ...diffArgs(), ...rest]));
      if (add && !named && action.prior?.(add)) staged = diffs.at(-1);
      if (action.all || add) diffs.push(git(ctx, ['diff', ...diffArgs(), ...rest]));
      else if (action.paths.length) diffs.push(git(ctx, ['diff', ...diffArgs(), '--', ...action.paths]));
    }
    // The second scan reads only what is sent (#1280): add -u sends no untracked file, which may be one it cannot read.
    if (add && !(again && add.tracked)) tooLarge ||= scanUntracked(ctx, { ignored: add.force, specs: add.specs?.every(inside) ? add.specs : null }, found, unscannable, hits);
  }
  for (const file of files) {
    try {
      if (readFileSync(file, 'utf8').split('\n').some(hit)) found.push(`the message file ${basename(file)}`);
    } catch {}
  }
  // A commit made while a merge is in progress has the merge heads as its other parents (#701 item 1), read only once a
  // diff has a hit.
  let heads;
  const mergeHeads = () => {
    if (heads) return heads;
    heads = [];
    // A step earlier on the line may end the merge (merge --abort, reset) before the commit runs.
    if (action.kind !== 'commit' || ctx.wt || action.afterMove) return heads;
    try {
      heads = readFileSync(git(ctx, ['rev-parse', '--path-format=absolute', '--git-path', 'MERGE_HEAD']).text.trim(), 'utf8').split('\n').filter((l) => /^[0-9a-f]{40,64}$/.test(l));
    } catch (err) {
      if (err instanceof OutOfTime) throw err;
    }
    return heads;
  };
  const blobs = new Map();
  // A parent the remote has already: the line on it is no news there. A parent it lacks is dropped from no read, since
  // a push on the same line, or a commit on another remote only, would leave its commits unread.
  const has = new Map();
  const onTarget = (p) => {
    // A commit the line then pushes: every one of those pushes' targets has it.
    // A push in a folder not there yet asks on its own; git cannot read its target.
    // Only a push from the commit's own repo sends it.
    const later = action.pushes?.filter((b) => !b.gone && moveKey(b.ctx) === moveKey(ctx)) ?? [];
    const targets = later.length ? later.map((b) => targetHas(b.ctx, b.args)) : [target];
    if (!has.has(p)) has.set(p, targets.every((t) => !git(ctx, ['rev-list', '-n1', p, '--not', ...t]).text.trim()));
    return has.get(p);
  };
  let stale = false;
  for (const d of diffs) {
    let at = findInDiff(d.text);
    // A merge is judged by what it adds over every parent (#701 item 1): its diff is read against the first one, and a
    // line already in the same file on another parent is no new line. A line new on neither side still counts.
    const gone = new Set();
    for (const h of diffHits) {
      const others = action.kind === 'commit' ? mergeHeads() : h.parents.slice(1);
      if (others.some((p) => onParent(ctx, blobs, p, h) && onTarget(p))) gone.add(h.at);
      else hits.push(h);
    }
    at = at.filter((x) => !gone.has(x));
    stale ||= d === staged && at.length > 0;
    found.push(...at);
  }
  // Each finding read as a file, line and value gets its key, read only when asked (an approval in bypassPermissions);
  // a finding with none (a message, the command) has no key.
  let keys;
  const keyOf = (at) => {
    if (!keys) {
      keys = new Map();
      const repo = hits.length && git(ctx, ['rev-parse', '--path-format=absolute', '--git-common-dir']).text.trim();
      for (const h of hits) keys.set(h.at, [...(keys.get(h.at) ?? []), createHash('sha256').update([repo, h.file, h.n, h.text].join('\0')).digest('hex')]);
    }
    return keys.get(at) ?? [];
  };
  return { found, keyOf, unscannable, stale, tooLarge: tooLarge || diffs.some((d) => d.tooLarge) };
}

// What a sure upload could send, read as the plain step: a commit's staged and unstaged changes,
// plus untracked files an add earlier on the line takes; a push's commits as pushRevs reads its own
// words (none read: what a plain git push sends).
// On a line that forces an add, a step it could not read may have added an ignored file with force (git config
// alias.ad "add -f" && git ad .env && git commit; #395): the commit reads ignored files too.
const sureScope = (a) => (a.sure === 'commit' ? { kind: 'commit', ctx: a.ctx, all: true, paths: [], files: [], added: a.addForce ? new Map([...a.added, [repoKey(a.ctx), { force: true, specs: null }]]) : a.added } : { kind: 'push', ctx: a.ctx, args: a.args });
// A git step the line hides from the reading (kind any) runs; the scan reads what it can (owner, 2026-11-19: "could
// not be read with certainty" asked ~490 times on a user Mac, all safe). A literal git commit or push scans what it
// could send; any other hidden step scans what a git add -A and a commit would send (it may hide the add too). Its
// push, whose refspec was not read (-c remote.*.push, an earlier git config, eval), scans every ref the remote lacks:
// local branches and tags, the stash and other remotes' refs (refs/stash:refs/heads/x sends one). Ignored files are
// scanned only when the line forces (git add -f .env); without that no add takes them. No repository
// there (or no folder yet): nothing to read, and git itself fails.
function scanAny(a) {
  if (!existsSync(a.ctx.dir) || git(a.ctx, ['rev-parse', '--git-dir'], [0, 128]).status) return { found: [], unscannable: [] };
  // sent: what a sure step sends as read (the only findings a bypassPermissions deny rests on); the wide push read
  // adds what an unread refspec might send, which asks (warns in bypassPermissions).
  const sent = a.sure ? scan(sureScope(a)) : { found: [], unscannable: [] };
  // The second scan (#1280) leaves the wide reading out: it never denies. (main skips a step that is not sure there.)
  const wide = again || a.sure === 'commit' ? [] : [scan({ ...sureScope({ ...a, sure: 'push', args: a.sure ? a.args : [] }), wide: true })];
  if (!a.sure) wide.push(scan(sureScope({ ...a, sure: 'commit', added: new Map([[repoKey(a.ctx), { force: !!a.force, specs: null }]]) })));
  const parts = [sent, ...wide];
  return { found: [...new Set(parts.flatMap((p) => p.found))], sent: sent.found, unscannable: [...new Set(parts.flatMap((p) => p.unscannable))], stale: parts.some((p) => p.stale), tooLarge: parts.some((p) => p.tooLarge) };
}

// Whether a push's arguments can delete a ref on the remote: -d or --delete (or a prefix git takes, --del; a
// short option group such as -fd, up to an -o whose value follows), --prune and --mirror (they delete what is
// gone here), or a refspec with no source (:b, +:b; a lone ':' pushes the matching branches). An argument the
// shell expands is not read.
export function deletesRemote(args) {
  const positional = [];
  for (const a of args) {
    if (a.dyn) continue;
    if (/^--(de(l(e(te?)?)?)?|pru(ne?)?|mi(r(r(or?)?)?)?)$/.test(a.t) || /^-[^-o]*d/.test(a.t)) return true;
    if (!a.t.startsWith('-')) positional.push(a.t);
  }
  return positional.slice(1).some((spec) => /^\+?:./.test(spec));
}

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
  const defs = defaults(settings); // once per run
  const asks = [];
  const rules = []; // the fixed id of each ask's check, for the guard log (never its text)
  const ask = (rule, text) => {
    rules.push(rule);
    asks.push(text);
  };
  const log = (decision, rule) => guardLog('secret-scan', decision, rule, input.session_id);
  const warnings = [];
  const valued = []; // one per credential finding: its value key and whether a push sends it (#426)
  let unread = false; // the second scan left something unread that is let through (#1280)
  let off = false; // a step was not scanned: the switch is off there
  const inLine = command.split('\n').flatMap((l) => (hit(l) ? ['the command itself'] : []));
  for (const action of actions) {
    // A step the line only mentions, or hides, never denies: the second scan leaves it unread (#1280).
    if (again && action.kind === 'any' && !action.sure) {
      unread = true;
      continue;
    }
    const what = action.kind === 'any' ? `this git ${action.sure ?? 'command'}` : `git ${action.kind}`;
    const scopes = scopesOf(action.ctx);
    const where = (r) => (r.scope === 'default' ? 'by default' : `in ${r.scope}`);
    const sw = effective(state, 'secret-scan', scopes, defs);
    if (sw.value === 'off') off = true;
    else {
      let read = { found: [], unscannable: [] };
      if (!action.gone) {
        try {
          read = action.kind === 'any' ? scanAny(action) : scan(action);
          if (again && action.sure === 'push') unread = true; // its wide reading
        } catch (err) {
          // Where a finding would only warn (auto), or git cannot open the repository, the step passes unread and the next one is scanned.
          if (!again || !(sw.value === 'auto' || (!(err instanceof OutOfTime) && unopened(action.ctx)))) throw err;
          unread = true;
        }
      }
      const { found, keyOf, sent, unscannable, stale, tooLarge } = read;
      found.unshift(...inLine);
      const say = (where, at) => `onscope secret scan: ${where} would include what looks like a credential at ${at.slice(0, 10).join(', ')}${at.length > 10 ? ` and ${at.length - 10} more` : ''}. Move it to an environment variable or a secret store before it leaves this machine. If it is not a secret, the owner can approve this once.`;
      if (found.length) {
        credentialHit = true;
        const text = `${say(what, found)}${stale ? ' It read the staged version: a git add on the same line has not run yet when the scan reads, so if you changed the file, run the git add as its own command first.' : ''}`;
        if (sw.value === 'auto') warnings.push(text);
        else {
          ask('credential', text);
          // Only a sure commit or push is denied in bypassPermissions: one read with certainty, or
          // literally git commit or git push whose arguments it cannot read (sure), on what it could
          // send (sent). A line that only mentions git (kind any) warns there, as before #223 (incident 2026-11-13).
          if (action.kind !== 'any' || (action.sure && (sent.length || inLine.length))) {
            credentials.push(text);
            // A finding with no file, line and value (the command itself, a message) leaves the action unkeyed.
            if (input.permission_mode === 'bypassPermissions') valued.push(...found.map((f) => ({ keys: keyOf?.(f) ?? [], push: action.kind === 'push' })));
          }
        }
      }
      if (unscannable.length) ask('unscannable', `onscope secret scan: ${what} would include files it cannot scan: ${unscannable.slice(0, 10).join(', ')}${unscannable.length > 10 ? ` and ${unscannable.length - 10} more` : ''}. Approve only if you know they hold no credentials.`);
      if (tooLarge) ask('too-large', `onscope secret scan: ${what} is too large to scan in full; approve only if you know it holds no credentials.`);
      if (action.blind) ask('blind', `onscope secret scan: ${action.blind}, so ${what} could not be scanned in full. Run it as its own command so it can be scanned.`);
    }
    if (action.kind === 'any') continue;
    const line = effective(state, action.kind, scopes, defs);
    const nativeAsk = action.kind === 'push' && /^git\s+push(\s|$)/.test(action.raw.replace(/^(\w+=\S*\s+)*/, '')) && (settings.permissions?.ask ?? []).includes('Bash(git push *)');
    if (line.warning && !nativeAsk) ask('switch-warning', line.warning);
    if (line.value === 'ask' && !nativeAsk) ask('switch-ask', `onscope: git ${action.kind} asks first (${action.kind} = ask ${where(line)}). The owner can say "don't ask about ${action.kind} in this repo" to switch it.`);
    // Rule 2: deleting a remote branch asks, whatever the push switch says (push auto covers a plain push only).
    else if (action.kind === 'push' && !nativeAsk && deletesRemote(action.args)) ask('remote-delete', `onscope: this git push can delete a branch or tag on the remote, which always asks, also while push = ${line.value} ${where(line)}.`);
  }
  // Owner decision (2026-11-02): bypassPermissions means no prompt from onscope either. What would be
  // asked is shown as a warning instead; other modes ask as before. Except a credential hit, which
  // is denied (see credentials above).
  if (credentials.length && input.permission_mode === 'bypassPermissions') {
    // The owner's approve-once (#355) is for a worker the master records approvals for.
    const name = approvableWorker(input.session_id);
    const id = name && scanId(cwd);
    const approved = id && scanApproved(id, name, input.session_id);
    // A push of lines approved before (at their commit) needs no second approval: same worker, file, line and value.
    const before = !approved && name && valued.every((v) => v.push && v.keys.length) && valuesApproved(name, input.session_id, valued.flatMap((v) => v.keys));
    if (approved) {
      // The approval is used already: a keep that fails loses only the push's shortcut.
      try {
        keepValues(name, input.session_id, approved, valued.flatMap((v) => v.keys));
      } catch {}
      log('allow', 'approved-once');
      console.log(JSON.stringify({ systemMessage: `${[...warnings, ...asks].join('\n')} (bypassPermissions: let through once, approved by the owner in the master at ${approved.at}, id ${approved.id})` }));
    } else if (before) {
      log('allow', 'approved-before');
      console.log(JSON.stringify({ systemMessage: `${[...warnings, ...asks].join('\n')} (bypassPermissions: let through, the same lines were approved by the owner in the master at ${before.approvedAt}, id ${before.approval}, at commit)` }));
    } else {
      log('deny', 'credential');
      denyCredentials(undefined, id, id && workerThread(input.session_id, name));
    }
  } else if (unread) {
    log('allow', passed(again.err instanceof OutOfTime ? 'timeout' : 'error'));
    console.log(JSON.stringify({ systemMessage: [...warnings, ...asks, letThrough(again.err)].join('\n') }));
  } else if (asks.length && input.permission_mode === 'bypassPermissions') {
    log('allow', passed('bypass-not-asked'));
    console.log(JSON.stringify({ systemMessage: `${[...warnings, ...asks].join('\n')} (bypassPermissions: not asked)` }));
  } else if (asks.length) {
    log('ask', rules[0]);
    const out = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: asks.join('\n') } };
    if (warnings.length) out.systemMessage = warnings.join('\n');
    console.log(JSON.stringify(out));
  } else if (warnings.length) {
    log('allow', 'auto-warned');
    console.log(JSON.stringify({ systemMessage: `${warnings.join('\n')} (secret-scan = auto: not asked)` }));
  } else log('allow', passed(off ? 'off' : again ? 'clean-again' : 'clean'));
}

const OUT_OF_TIME = 'onscope secret scan ran out of time before it finished, so this git command was not fully scanned. Approve only if you know it holds no credentials.';
const letThrough = (err) => (err instanceof OutOfTime ? `${OUT_OF_TIME} (bypassPermissions: not asked)` : `onscope secret scan could not run (${err.code ?? err.name}); not blocked in bypassPermissions.`);

// Whether a line the second scan could not finish holds a step a finding would deny: a commit or push, in a repository git
// can open, where the scan asks. The line is read as gitActions reads it, with no git call but the alias lookup (dry), so
// a word in a message or a branch name is no step. What cannot be told counts as one.
function mayDeny(input) {
  again.dry = true;
  deadline = Date.now() + GRACE_MS;
  try {
    return gitActions(input.tool_input.command, input.cwd || process.cwd()).some((a) => (a.kind !== 'any' || a.sure) && !unopened(a.ctx) && effective(readSafety(), 'secret-scan', scopesOf(a.ctx)).value === 'ask');
  } catch {
    return true;
  }
}

// #1280: in bypassPermissions nobody sees a warning, so a scan that ended unfinished (err) runs once more, on only what
// the commit or push sends, in the time the hook has left: it decides as any scan does, or the command is denied.
function scanAgain(input, first, log) {
  again = { err: first };
  hitLines.clear();
  deadline = Math.min(Date.now() + BUDGET, Math.floor(performance.timeOrigin) + HOOK_MS);
  try {
    main(input);
  } catch (err) {
    const late = err instanceof OutOfTime;
    if (!mayDeny(input)) {
      log('allow', passed(late ? 'timeout' : 'error'));
      console.log(JSON.stringify({ systemMessage: letThrough(err) }));
      return;
    }
    log('deny', late ? 'timeout' : 'error');
    denyCredentials(late
      ? 'onscope secret scan ran out of time twice, so what this command sends was not read and it did not run. Send less at a time: commit fewer files, or push fewer commits, oldest first (git push <remote> <commit>:refs/heads/<branch>). If the machine is busy, run it again later.'
      : `onscope secret scan could not finish, twice (${err.code ?? err.name}: ${clean(String(err.message).split('\n')[0])}), so what this command sends was not read and it did not run. Fix that error, then run it again.`);
  }
}

// The hook runs this file; a test imports gitActions and findInDiff without it reading stdin. Both
// sides are real paths (lib/paths.mjs real), so a symlinked plugin folder still runs the scan.
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  inHook = true;
  deadline = Date.now() + BUDGET;
  let mode;
  let session;
  let read; // the hook input, once it is whole
  const log = (decision, rule) => guardLog('secret-scan', decision, rule, session);
  try {
    // Hook input that is not one whole JSON object (cut short, not JSON) cannot say what runs: it is not scanned, so it
    // is refused below like any scan that could not run, never passed. Its mode is read from the text when it has one.
    const text = await readStdinText();
    let input = {};
    if (text.trim()) {
      try {
        input = JSON.parse(text);
      } catch {
        input = undefined;
      }
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        if (/"permission_mode"\s*:\s*"bypassPermissions"/.test(text)) mode = 'bypassPermissions';
        throw Object.assign(new Error('the hook input is not one whole JSON object'), { code: 'EBADINPUT' });
      }
    }
    // A safety.mjs preview or set run in this session: preview arms it, set leaves its token.
    try {
      note(input);
    } catch {}
    mode = input.permission_mode;
    session = input.session_id;
    read = input;
    main(input);
  } catch (err) {
    if (read && mode === 'bypassPermissions' && !credentials.length) scanAgain(read, err, log);
    else if (err instanceof OutOfTime) {
      // Asks rather than blocks: a huge repo should not lock git, but nothing unscanned goes out silently.
      log(mode === 'bypassPermissions' ? 'deny' : 'ask', 'timeout');
      if (mode === 'bypassPermissions') denyCredentials(OUT_OF_TIME);
      else console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: OUT_OF_TIME } }));
    } else if (mode === 'bypassPermissions' && credentials.length) {
      log('deny', 'error');
      denyCredentials(`onscope secret scan could not finish (${err.code ?? err.name}).`);
    } else if (mode === 'bypassPermissions') {
      // Hook input that is not whole names no command to read.
      log('allow', 'error');
      console.log(JSON.stringify({ systemMessage: letThrough(err) }));
    } else {
      // Exit 2 blocks a PreToolUse call on its own, so an unscanned commit or push never slips through.
      log('deny', 'error');
      console.error(`onscope secret scan could not run (${err.code ?? err.name}: ${String(err.message).split('\n')[0]}), so this git command is blocked. The owner can say "turn the secret scan off in this repo" to bypass it.`);
      process.exit(2);
    }
  }
}

// #766: which of the four gates a worker's permission request hits, for the approvals auto switch (scripts/broker.mjs).
// gateOf(input) gives a short reason ('a permanent delete: rm …', 'production: …', …) when the request hits one, or is
// not on the list below ('cannot tell: …'), else '' (a routine request the switch allows). The four gates (rules page
// rule 2): money, a permanent delete, production, sending to other people.
//
// An allowlist of exact shapes (the master's review of #812): reading every program's options proved to leak, so only
// these run unasked, and anything else waits for the owner.
// - The check is picked by the tool's name, and each tool on KEYS takes only its own listed keys (any other, such as a
//   command on a Write, dangerouslyDisableSandbox, an Agent's mode or isolation, waits; a tool not on KEYS, SendMessage
//   among them, waits). A local tool that runs no command (Read, Glob, Grep, LS, TodoWrite, Task, Agent, Skill,
//   ToolSearch, TaskCreate, TaskUpdate, TaskGet, TaskList, TaskStop, ListAgents); WebFetch of this machine only; Bash
//   and Monitor read as a shell line; and Write, Edit, MultiEdit or NotebookEdit when the tool's own path field names a
//   file inside the worktree.
//   Inside is outside its .git and .claude folders and the guarded names (GUARDED); a path with an invisible letter waits. /tmp and the system temp folder are not
//   inside; the worktree's own tmp/ is.
// - A shell line of printable ASCII with no `$` or backtick (but in a quoted here-document's body) and no `<` (but the
//   one here-document opener and `<<<`): at most one cd, as its first step joined by && (its folder a plain word, never
//   starting with - or +, with no .. part and no link on the way: the shell's cd folds link/.. as text), then one
//   command. Steps chain (by &&, ||, ; or a new line) only when every one is a read (isRead); a step that writes,
//   switches, commits or runs npm, pnpm or node stands alone, with only a pipe into head or tail after it, since each
//   step is judged against the files as they are before the line runs. Never &. A here-document only as the line's one
//   step, with one `<<` whose delimiter is one plain or wholly single-quoted word. Every step runs in a folder inside
//   the worktree, each word's source plain letters and whole quotes (WORD_SRC: no glob, brace, $, backtick, group,
//   subshell or substitution, and no word starting with =), env names only from SAFE_ENV, and each redirect to
//   /dev/null or a plain word inside the worktree (a path is walked part by part through its links, as the kernel
//   does: link/.. is the link target's parent):
//   - git status, diff, log, show, add, commit, switch and branch (list or create) with the options listed for each, in
//     the worktree's own repo (a push always waits here: the broker's ownPush alone allows the worker's own branch);
//   - npm or pnpm test, build or lint, when the script is in the package.json of that folder; its body (with its pre
//     and post scripts) is read as a shell line by these same rules, except that a body never runs npm or pnpm, and a
//     script another script follows only reads (it may not write or switch what the next one reads); a
//     node_modules/.bin program named like a listed one, a pnpm-workspace.yaml, or an .npmrc with a \r or a line other
//     than a key on NPMRC_SAFE, from that folder up, waits;
//   - ls, cat, grep, head, tail, wc, echo, pwd, and rg and find with only the options listed for each;
//   - node on a file inside the worktree and outside node_modules (never its inspect or debug subcommand), or node
//     --test on words of PLAIN letters only (node expands a glob or extglob itself), each inside, and with no link
//     leading outside under a folder it searches (the step's folder when no word is given); only the test and warning
//     options listed, anywhere on a --test line;
//   - gh pr view, checks or diff in the worktree's own repo, with a PR number or branch name;
//   - cd into a folder inside the worktree.
// Limits: code under node_modules runs when the worker's own file imports it (a package script's program waits as an
// unknown one, and node on a file there waits). A script the worker wrote and then runs is not read: the file node runs, the test files node --test finds,
// the files an npm script's body runs, and a git hook the repo's config points into the worktree. Reads outside the
// worktree (cat, grep, find) are outside this threat model. The review and the master's go are that layer (owner, #766).
import { homedir } from 'node:os';
import { existsSync, lstatSync, readFileSync, readdirSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { configDir, dataDir, under } from './lib/paths.mjs';
import { shellWords } from './shell-words.mjs';

const DELETE = 'a permanent delete';
const PROD = 'production';
const SEND = 'sending to other people';
const UNSURE = 'cannot tell';
// A git push: it waits like a gate here (the broker's ownPush alone lets one run), but it is no production change by
// itself.
const PUSHED = 'a push';

// Files whose change loosens onscope or Claude Code itself (the switches and their marks, a pane answer, Claude Code's
// settings and hooks, git's hooks and config): a worker that writes one could approve itself. Compared without case:
// macOS finds SETTINGS.json as settings.json.
// #846 item 3: files a later step loads and runs (Claude Code's .mcp.json, husky's hooks, direnv's .envrc, pnpm's
// .pnpmfile.cjs or .mjs) wait as writes too.
export const GUARDED = /safety(\.confirmed)?\.json|settings(\.local)?\.json|approvals\.jsonl|onscope\/queue\/|\.git\/(hooks|config)\b|\.claude\/hooks\b|\.mcp\.json|\/\.husky(\/|$)|\.envrc|\.pnpmfile\.[cm]?js/i;
const CONFIG = configDir();
// Env names a step may set: none of them names a program, a config file or a folder a program reads.
const SAFE_ENV = new Set(['CI', 'NODE_ENV', 'FORCE_COLOR', 'NO_COLOR', 'TZ', 'LANG']);
// The label a waiting step gets, by its program, so the owner's pane says which gate it may be.
const LABEL = {
  rm: DELETE, rmdir: DELETE, unlink: DELETE, shred: DELETE,
  curl: SEND, wget: SEND, ssh: SEND, scp: SEND, sftp: SEND, nc: SEND, ncat: SEND, telnet: SEND, ftp: SEND, mail: SEND, sendmail: SEND, gh: SEND,
  kubectl: PROD, helm: PROD, terraform: PROD, gcloud: PROD, aws: PROD, az: PROD, fly: PROD, flyctl: PROD, vercel: PROD, heroku: PROD, firebase: PROD, netlify: PROD, wrangler: PROD,
};

const labelOf = (prog) => (Object.hasOwn(LABEL, prog) ? LABEL[prog] : UNSURE);

// A path as the kernel finds it: each part that exists through its symlinks, `..` from the real folder above.
export function realPath(p, depth = 0) {
  // A loop of links: no path the kernel would reach, so nothing it could be inside.
  if (depth > 40) return '/dev/null/link-loop';
  let cur = '/';
  for (const part of p.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      cur = dirname(cur);
      continue;
    }
    const next = join(cur, part);
    try {
      cur = realpathSync(next);
    } catch {
      // A link whose target is not there yet: a write through it lands at the target.
      let link = null;
      try {
        link = lstatSync(next).isSymbolicLink() ? readlinkSync(next) : null;
      } catch {}
      cur = link === null ? next : realPath(isAbsolute(link) ? link : `${cur}/${link}`, depth + 1);
    }
  }
  return cur;
}
// The absolute path a plain word names from folder cwd: a leading unquoted ~ or ~/ is the home folder. Null for ~user
// or a relative path with no known folder (stepWhy has already sent an expansion, glob or brace to the owner). The text
// is joined, never folded: `link/..` is the parent of the link's target, which only realPath's walk finds.
function pathOf(x, cwd) {
  const t = x.t;
  // #846 item 12: bash keeps ~''/x as a folder named ~, zsh expands it to the home folder: a quote before the first /
  // reads two ways, so such a word names no known path (it waits).
  if (t.startsWith('~')) return /^~[^'"/]*(\/|$)/.test(x.src ?? t) && (t === '~' || t.startsWith('~/')) ? homedir() + t.slice(1) : null;
  if (isAbsolute(t)) return t;
  return cwd ? `${resolve(cwd)}/${t}` : null;
}
// Whether a real path is in the Claude config folder or onscope's data folder, which may be a link out of it.
const inOwn = (r) => [CONFIG, dataDir()].some((d) => under(r.toLowerCase(), realPath(d).toLowerCase()));
// Inside the worktree (ctx.root), and not in its .git or .claude folder, a guarded name, the Claude config folder or onscope's data folder.
function insidePath(p, ctx) {
  if (!p || !ctx.root) return false;
  const r = realPath(p);
  const root = realPath(ctx.root);
  if (!under(r, root)) return false;
  if (/(^|\/)\.(git|claude)(\/|$)/i.test(r.slice(root.length))) return false;
  return !GUARDED.test(r) && !inOwn(r);
}
const inside = (x, ctx) => insidePath(pathOf(x, ctx.cwd), ctx);
const isFile = (p) => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};
const isDir = (p) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};
// A link among the parts of cd's target t (absolute path to), below the worktree when to is in it, else from the root.
function linkOnWay(t, to, ctx) {
  let base = isAbsolute(t) ? '/' : resolve(ctx.cwd);
  let rest = isAbsolute(t) ? t : t.replace(/^~\/?/, () => '');
  if (t.startsWith('~')) [base, rest] = ['/', to];
  const root = resolve(ctx.root);
  if (isAbsolute(rest) && (rest === root || rest.startsWith(`${root}/`))) [base, rest] = [root, rest.slice(root.length)];
  let p = base;
  for (const part of rest.split('/')) {
    if (!part || part === '.') continue;
    p = join(p, part);
    try {
      if (lstatSync(p).isSymbolicLink()) return true;
    } catch {
      return true;
    }
  }
  return false;
}
// The folder a step runs in: known, there, and inside the worktree.
const cwdInside = (ctx) => isDir(ctx.cwd) && insidePath(ctx.cwd, ctx);

// The repo git or gh acts on from dir: 'own' when the first folder up that holds .git is the worktree, 'none' when
// there is none, else 'other' (a clone, submodule or .git file made inside, or a folder git reads as a bare repo).
function repoAt(dir, ctx) {
  const root = realPath(ctx.root);
  for (let d = realPath(dir); ; d = dirname(d)) {
    if (existsSync(join(d, '.git'))) return d === root ? 'own' : 'other';
    if (['HEAD', 'objects', 'refs'].every((x) => existsSync(join(d, x)))) return 'other';
    if (dirname(d) === d) return 'none';
  }
}
// The worktree's git folder and the main repo's (a worktree's .git is a file naming its folder, whose commondir is the
// main repo's), or null when there is none or it cannot be read.
export function gitDirs(root) {
  try {
    let git = join(root, '.git');
    let common = git;
    const ln = statSync(git).isFile() && /^gitdir: (.+)$/m.exec(readFileSync(git, 'utf8'));
    if (ln) {
      git = common = resolve(root, ln[1].trim());
      const c = join(git, 'commondir');
      if (existsSync(c)) common = resolve(git, readFileSync(c, 'utf8').trim());
    }
    return { git, common };
  } catch {
    return null;
  }
}
const readText = (p) => {
  try {
    return readFileSync(p, 'utf8');
  } catch {
    return '';
  }
};
// The worker's own repo, owner/name in lower case, when the repo gh acts on (the remote marked gh-resolved, else
// upstream, github, then origin) is origin's on GitHub; else '' (gh may act on another repo, or on none).
function ownRepo(root) {
  const g = gitDirs(root);
  const conf = g && readText(join(g.common, 'config'));
  if (!conf) return '';
  const repo = (url) => /github\.com[:/]([\w.-]+\/[\w.-]+?)(\.git)?\/?$/i.exec(url ?? '')?.[1].toLowerCase() ?? '';
  const remotes = {};
  for (const m of conf.matchAll(/^\s*\[remote "([^"]+)"\]([^[]*)/gm)) {
    const url = /^\s*url\s*=\s*(\S+)/m.exec(m[2])?.[1];
    const resolved = /^\s*gh-resolved\s*=\s*(\S+)/m.exec(m[2])?.[1];
    remotes[m[1]] = { repo: repo(url), resolved: resolved && (resolved === 'base' ? repo(url) : resolved.toLowerCase()) };
  }
  const origin = remotes.origin?.repo ?? '';
  const marked = Object.values(remotes).find((r) => r.resolved);
  const hub = [...new Set(Object.values(remotes).map((r) => r.repo).filter(Boolean))];
  const gh = marked ? marked.resolved : hub.length > 1 ? '' : (remotes.upstream ?? remotes.github ?? remotes.origin)?.repo;
  return gh && gh === origin ? origin : '';
}
// git: per subcommand the options it may take; any other option waits. A word that is not an option is a revision, a
// path or a value: these subcommands only read, stage or commit in the worktree's own repo.
const GIT_OPTS = {
  status: /^(-s|--short|-b|--branch|--porcelain(=v[12])?|-u(no|normal|all)?|--untracked-files(=(no|normal|all))?|--ignored|-v|--verbose|--long|--show-stash|--(no-)?ahead-behind|-z)$/,
  diff: /^(--stat(=\d+)?|--shortstat|--numstat|--name-only|--name-status|--cached|--staged|--check|--summary|-U\d+|--unified=\d+|--color(=\w+)?|--no-color|-w|--ignore-all-space|-b|--ignore-space-change|--word-diff(=\w+)?|-R|--merge-base|-M|--find-renames|--no-renames|-p|--patch|-q|--quiet|--exit-code)$/,
  log: /^(--oneline|-n|-\d+|--max-count=\d+|--stat(=\d+)?|--shortstat|--name-only|--name-status|--graph|--decorate(=\w+)?|--all|-p|--patch|--reverse|--first-parent|--no-merges|--merges|--format=.*|--pretty(=.*)?|--since=.*|--until=.*|--author=.*|--grep=.*|-i|--abbrev-commit|--no-patch|-s|--color(=\w+)?|--no-color|--date=\w+|--follow|-U\d+)$/,
  add: /^(-A|--all|-u|--update|-N|--intent-to-add|-v|--verbose|-n|--dry-run)$/,
  commit: /^(-m|-am|--message=.*|-F|--file=.*|-a|--all|--amend|--no-edit|-s|--signoff|-q|--quiet|-v|--allow-empty)$/,
  branch: /^(-a|--all|-r|--remotes|-v|-vv|--verbose|--list|-l|--show-current|--merged|--no-merged|--contains|--sort=.*|--format=.*|--no-color)$/,
};
GIT_OPTS.show = GIT_OPTS.log;
const GIT_DELETE = /^(clean|rm|reset|restore|checkout|stash|gc|prune|reflog|filter-branch|filter-repo)$/;
function gitWhy(a, step, ctx) {
  const [sub, ...rest] = a;
  if (repoAt(ctx.cwd, ctx) !== 'own') return UNSURE;
  // A push always waits here: the broker's ownPush alone allows a worker's push of its own branch, with the checks
  // git's config needs (a push mapping, the branch's upstream, followTags, the default branch).
  if (sub === 'push') return PUSHED;
  if (sub === 'switch') {
    // git switch <branch>, or -c <new> [<start>].
    const create = rest[0] === '-c' || rest[0] === '--create';
    const n = create ? rest.slice(1) : rest;
    const ok = n.length >= 1 && n.length <= (create ? 2 : 1) && n.every((t) => !t.startsWith('-'));
    return ok ? '' : UNSURE;
  }
  const opts = Object.hasOwn(GIT_OPTS, sub ?? '') ? GIT_OPTS[sub] : null;
  if (!opts) return GIT_DELETE.test(sub ?? '') ? DELETE : UNSURE;
  let stdin = false;
  for (let i = 0; i < rest.length; i++) {
    const t = rest[i];
    // After --, only paths (a commit takes none).
    if (t === '--' && sub !== 'commit') break;
    if (t.startsWith('-') && !opts.test(t)) return sub === 'branch' && /^-(d|D|-delete)$/.test(t) ? DELETE : UNSURE;
    // A commit message file: from stdin (a here-document) or inside the worktree.
    const file = t === '-F' ? rest[++i] ?? '' : t.startsWith('--file=') ? t.slice(7) : null;
    if (file === '-') stdin = true;
    else if (file !== null && !inside({ t: file }, ctx)) return UNSURE;
    // A message may start with a dash.
    if (t === '-m' || t === '-am') i++;
  }
  return step.here && !stdin ? UNSURE : '';
}

// gh pr view, checks or diff of a PR in the worktree's own repo. Any other gh command waits.
const GH_OPTS = /^(--comments|--name-only|--patch|--watch|--required|--fail-fast)$/;
const GH_VALUE = /^(--json|-q|--jq|--color|-i|--interval)$/;
function ghWhy(a, ctx) {
  const [group, verb, ...rest] = a;
  if (group !== 'pr' || !/^(view|checks|diff)$/.test(verb ?? '')) return SEND;
  if (repoAt(ctx.cwd, ctx) !== 'own' || !ownRepo(ctx.root)) return UNSURE;
  const pos = [];
  for (let i = 0; i < rest.length; i++) {
    const t = rest[i];
    if (GH_VALUE.test(t)) i++;
    else if (/^--(json|jq|color|interval)=/.test(t) || GH_OPTS.test(t)) continue;
    else if (t.startsWith('-')) return UNSURE;
    else pos.push(t);
  }
  // A number or a branch name: a URL or owner:branch may name another repo.
  return pos.length <= 1 && pos.every((t) => /^[\w./-]+$/.test(t) && !t.includes('//')) ? '' : UNSURE;
}

// npm or pnpm test, build or lint: the script must be in the package.json of the folder it runs in, and its body,
// with its pre and post scripts, is read by these same rules from that folder, with two more: a body never runs npm or
// pnpm, and a script followed by another only reads.
const PKG_NAME = /^(test|build|lint)$/;
// npm and pnpm config from the step's folder up to the worktree: an .npmrc passes only when each line is blank, a
// comment or a key on this list (a quoted key, a section or any other key waits); a pnpm-workspace.yaml always waits.
const NPMRC_SAFE = /^(fund|audit|loglevel|progress|save-exact|save-prefix|package-lock|engine-strict|update-notifier|auto-install-peers|strict-peer-dependencies)$/;
function rcWhy(dir, rootDir) {
  const root = realPath(rootDir);
  for (let d = realPath(dir); under(d, root); d = dirname(d)) {
    if (existsSync(join(d, 'pnpm-workspace.yaml'))) return UNSURE;
    const rc = readText(join(d, '.npmrc'));
    // npm's ini splits on a lone \r too (/[\r\n]+/): one in the file waits rather than be read two ways.
    if (rc.includes('\r')) return UNSURE;
    for (const line of rc.split('\n')) {
      const t = line.trim();
      if (t && !/^[;#]/.test(t) && !NPMRC_SAFE.test(/^([a-z-]+)\s*=/.exec(t)?.[1] ?? '')) return UNSURE;
    }
    if (d === root) break;
  }
  return '';
}
// A packageManager field (top level or under devEngines) in a package.json from dir up to the worktree's root.
function pmUp(dir, rootDir) {
  const root = realPath(rootDir);
  for (let d = realPath(dir); under(d, root); d = dirname(d)) {
    try {
      const p = JSON.parse(readText(join(d, 'package.json')) || '{}');
      if (p.packageManager !== undefined || p.devEngines?.packageManager !== undefined) return true;
    } catch {
      return true;
    }
    if (d === root) break;
  }
  return false;
}
function pkgWhy(prog, a, lvl, ctx) {
  const n = a.filter((t) => !/^(-s|--silent)$/.test(t));
  const name = n.length === 1 && (n[0] === 'test' || prog === 'pnpm') ? n[0] : n.length === 2 && n[0] === 'run' ? n[1] : '';
  // Only publish is labelled production. `pnpm release`, `pnpm deploy` and any other first word run the package.json
  // script of that name, which this reader would not read: cannot tell.
  // A publish with any other word (a folder, a tarball) publishes another package, whose scripts are not the ones read below.
  const publish = n[0] === 'publish' && /^( --(tag|access)[ =][\w.-]+)*$/.test(n.slice(1).map((t) => ` ${t}`).join(''));
  if (!PKG_NAME.test(name) && !publish) return UNSURE;
  const dir = ctx.cwd;
  if (rcWhy(dir, ctx.root)) return UNSURE;
  let pkg, scripts;
  try {
    pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    scripts = pkg.scripts ?? {};
  } catch {
    return UNSURE;
  }
  if (!publish && typeof scripts[name] !== 'string') return UNSURE;
  // #846 item 3: pnpm loads its pnpmfile, and corepack fetches and runs the pnpm a packageManager field names (top
  // level, or under devEngines since corepack 0.31).
  // corepack reads the field from the nearest package.json up the folders (Gemini on 5eecc2c), so each one up to the worktree.
  if (prog === 'pnpm' && (['.pnpmfile.cjs', '.pnpmfile.mjs', '.pnpmfile.js'].some((f) => existsSync(join(dir, f))) || pmUp(dir, ctx.root))) return UNSURE;
  // A publish runs the package's own publish, pack and prepare scripts unread: with any of them it is cannot tell.
  // npm takes every publishConfig key as an option of the publish (another folder, registry, proxy, script shell):
  // only access and tag are read here.
  const pc = pkg.publishConfig ?? {};
  if (publish && (typeof pc !== 'object' || Object.keys(pc).some((k) => !/^(access|tag)$/.test(k)))) return UNSURE;
  if (publish) return typeof scripts !== 'object' || Object.keys(scripts).some((s) => /^(pre|post)?(publish|pack)(Only)?$|^prepare$/.test(s)) ? UNSURE : PROD;
  // npm puts each node_modules/.bin from the folder up on PATH: a program there may stand in for a listed one.
  const bins = [];
  const root = realPath(ctx.root);
  for (let d = realPath(dir); under(d, root); d = dirname(d)) {
    bins.push(join(d, 'node_modules', '.bin'));
    if (d === root) break;
  }
  // Each script is read against the files as they are before the run, so one that writes or switches may be followed
  // by no other: only a read runs before another script. Each body's own gate comes first, so a delete there keeps
  // its label.
  const run = [`pre${name}`, name, `post${name}`].filter((s) => typeof scripts[s] === 'string');
  const c = { ...ctx, cwd: dir, bins: [...(ctx.bins ?? []), ...bins] };
  for (const readsOnly of [false, true]) {
    for (let i = 0; i < run.length - (readsOnly ? 1 : 0); i++) {
      const why = bashGate(scripts[run[i]], lvl + 1, { ...c, readsOnly });
      if (why) return why;
    }
  }
  return '';
}

// node on a file inside the worktree, or node --test: never -e, -p, -r, --import, --inspect, --env-file or a loader.
const NODE_OPT = /^(--test|--test-only|--test-name-pattern=.+|--test-concurrency=\d+|--test-timeout=\d+|--no-warnings|--enable-source-maps|--trace-warnings|--trace-uncaught|--stack-trace-limit=\d+|--experimental-strip-types)$/;
function nodeWhy(w, ctx) {
  let i = 1;
  for (; i < w.length && w[i].t.startsWith('-'); i++) if (!NODE_OPT.test(w[i].t)) return UNSURE;
  const test = w.slice(1, i).some((x) => x.t === '--test');
  const files = w.slice(i);
  if (test) {
    // node --test reads an option wherever it sits (a.test.mjs --import ./e.mjs), and expands a glob itself, so a
    // brace or ** may reach outside: every option is on NODE_OPT, and a word with a glob letter waits.
    // #846 item 1: a word only of PLAIN letters (no glob or extglob: @( ) ! + * ? [ ] { }), and node --test finds
    // the test files under a folder itself (bare: the step's folder), so a link there that leads outside waits.
    if (!files.every((x) => (x.t.startsWith('-') ? NODE_OPT.test(x.t) : PLAIN.test(x.t) && inside(x, ctx) && !inModules(x, ctx)))) return UNSURE;
    // The folder walk last (160-315 ms on this repo), only for a line that passes everything else.
    const words = files.filter((x) => !x.t.startsWith('-'));
    const dirs = words.length ? words.map((x) => pathOf(x, ctx.cwd)).filter(isDir) : [ctx.cwd];
    // Gemini on 5eecc2c and 7e8f78c: a folder under node_modules (bare, after cd), and a folder that is itself named
    // test or under one, by its real path or by the path the line names (a link named test).
    const rel = (d) => realPath(d).slice(realPath(ctx.root).length);
    const named = (d) => /test/i.test(rel(d)) || /test/i.test(d.startsWith(ctx.root) ? d.slice(ctx.root.length) : d);
    return dirs.some((d) => rel(d).split('/').includes('node_modules') || linkOut(d, ctx, 0, named(d))) ? UNSURE : '';
  }
  // With no file, node reads code from stdin. inspect and debug are node's own subcommands (a debugger that reaches a
  // host or runs code), never a file, and a word with no folder or script extension must be a file there. node <file>
  // passes the words after it to that file.
  const f = files[0];
  // #846 item 2: a file under node_modules is a package's code, not the worker's: it waits.
  if (!f || /^(inspect|debug)$/.test(f.t) || !inside(f, ctx) || inModules(f, ctx)) return UNSURE;
  return f.t.includes('/') || /\.[cm]?[jt]s$/.test(f.t) || isFile(pathOf(f, ctx.cwd)) ? '' : UNSURE;
}

const inModules = (x, ctx) => realPath(pathOf(x, ctx.cwd)).slice(realPath(ctx.root).length).split('/').includes('node_modules');
// A link under folder d (node_modules and .git left out, as node --test leaves them) whose target is not inside, or is
// under node_modules, and that node's default test patterns may take: a folder, or a name with "test" in it or in a
// folder on the way (a superset of *.test.*, *-test.*, *_test.*, test-*.*, test.* and test/**). A folder it cannot
// read counts as one (it waits).
function linkOut(d, ctx, depth = 0, named = false, seen = new Set()) {
  // A folder link that stays inside is walked at its real folder, once per reading (as a test folder or not: one seen
  // outside a test folder first is walked again inside one, Gemini on 7e8f78c).
  const key = `${named}:${realPath(d)}`;
  if (seen.has(key)) return false;
  seen.add(key);
  let list;
  try {
    list = readdirSync(d, { withFileTypes: true });
  } catch {
    return true;
  }
  for (const e of list) {
    if (e.name === 'node_modules' || e.name === '.git') continue;
    const p = join(d, e.name);
    const t = named || /test/i.test(e.name);
    if (e.isSymbolicLink() && (t || isDir(p)) && (!insidePath(p, ctx) || inModules({ t: p }, ctx))) return true;
    if (isDir(p) && (depth > 30 || linkOut(p, ctx, depth + 1, t, seen))) return true;
  }
  return false;
}
// find and rg: only the options listed; any other (find's -exec or -delete, rg's --pre or --hostname-bin, -z that
// runs a decompressor) waits. A value-taking option's value is the next word.
const FIND_OPT = /^(-name|-iname|-path|-ipath|-wholename|-iwholename|-regex|-iregex|-type|-xtype|-maxdepth|-mindepth|-newer|-mtime|-mmin|-atime|-amin|-ctime|-cmin|-size|-perm|-user|-group|-links|-empty|-not|-o|-or|-a|-and|-print|-print0|-prune|-true|-false|-readable|-writable|-executable|-L|-H|-P)$/;
const FIND_VALUE = /^(-name|-iname|-path|-ipath|-wholename|-iwholename|-regex|-iregex|-type|-xtype|-maxdepth|-mindepth|-newer|-mtime|-mmin|-atime|-amin|-ctime|-cmin|-size|-perm|-user|-group|-links)$/;
function findWhy(a) {
  for (let i = 0; i < a.length; i++) {
    if (FIND_VALUE.test(a[i])) i++;
    else if (a[i].startsWith('-') && !FIND_OPT.test(a[i])) return UNSURE;
  }
  return '';
}
const RG_FLAGS = /^-[iswvnNlcFxoUHIqS0]+$/;
const RG_VALUE = /^-[ABCmegtTM]$/;
const RG_LONG = /^--(ignore-case|smart-case|case-sensitive|word-regexp|invert-match|line-number|no-line-number|files-with-matches|files-without-match|count|count-matches|fixed-strings|line-regexp|only-matching|multiline|hidden|no-ignore|heading|no-heading|with-filename|no-filename|json|files|type-list|trim|vimgrep|stats|no-messages|null|quiet|column|no-column|(color|colors|sort|sortr|max-count|max-depth|context|before-context|after-context|glob|iglob|type|type-not|regexp|max-columns)=.+)$/;
function rgWhy(a) {
  for (let i = 0; i < a.length; i++) {
    const t = a[i];
    if (t === '--') break;
    if (RG_VALUE.test(t)) i++;
    else if (t.startsWith('-') && !RG_FLAGS.test(t) && !/^-[ABCm]\d+$/.test(t) && !RG_LONG.test(t)) return UNSURE;
  }
  return '';
}
// A redirect target: a plain word of these letters (never zsh's `>!` or `=prog`, a space or a letter the shell reads
// otherwise), /dev/null or a path inside the worktree.
const PLAIN = /^[\w./+,@%-]+$/;
// A word's source: plain letters and whole quotes, with no `$` or backtick anywhere, nor a backslash or `!` in double quotes.
const WORD_SRC = /^(?:[\w./+,@%:=~^-]|'[^'$`]*'|"[^"$`\\!]*")+$/;

function stepWhy(step, lvl, ctx) {
  // A group, subshell or substitution: its steps would run with other folders and values.
  if (step.depth > 0) return UNSURE;
  if ([...step.w, ...step.out].some((x) => x.dyn || x.sub || x.glob || x.br || !WORD_SRC.test(x.src ?? x.t) || x.t.startsWith('='))) return UNSURE;
  if (step.here && !step.hereQuoted && /[$`\\]/.test(step.body)) return UNSURE;
  let i = 0;
  for (; i < step.w.length && step.w[i].assign; i++) if (!SAFE_ENV.has(step.w[i].t.split('=')[0])) return UNSURE;
  const w = step.w.slice(i);
  const [prog, ...a] = w.map((x) => x.t);
  if (!prog) return step.out.length || step.here ? UNSURE : '';
  // `>&word` with a word that is not a number or `-` writes to that file; this reader takes it as a copy of a number.
  if ([...step.raw.matchAll(/[<>]&(\S*)/g)].some((m) => !/^(\d+|-)?$/.test(m[1].replace(/[;|&)]+$/, '')))) return UNSURE;
  if (step.out.some((o) => !PLAIN.test(o.t) || (o.t !== '/dev/null' && !inside(o, ctx)))) return labelOf(prog);
  if (prog === 'cd') {
    // cd -P, cd -- or cd +1 is an option or a stack entry, never a folder of that name. The shell's cd -L folds
    // `link/..` as text where the kernel walks the link, so a `..` part or a link on the way waits.
    // A redirect on the cd writes its file before the steps after it read the folder.
    const to = !step.out.length && a.length === 1 && !/^[-+]/.test(a[0]) && !a[0].split('/').includes('..') && pathOf(w[1], ctx.cwd);
    if (!to || linkOnWay(a[0], to, ctx) || !isDir(to) || !insidePath(to, ctx)) return UNSURE;
    ctx.cwd = realPath(to);
    return '';
  }
  if (!cwdInside(ctx)) return UNSURE;
  if (ctx.bins?.some((b) => existsSync(join(b, prog)))) return UNSURE;
  if (step.here && prog !== 'git') return UNSURE;
  switch (prog) {
    case 'git':
      return gitWhy(a, step, ctx);
    case 'gh':
      return ghWhy(a, ctx);
    case 'npm':
    case 'pnpm':
      // A script's body that runs npm or pnpm again: that run reads the package.json the scripts before it may have
      // changed (yarn and npx wait as unknown programs).
      return lvl ? UNSURE : pkgWhy(prog, a, lvl, ctx);
    case 'node':
      return nodeWhy(w, ctx);
    case 'find':
      return findWhy(a);
    case 'rg':
      return rgWhy(a);
    case 'ls':
    case 'cat':
    case 'grep':
    case 'head':
    case 'tail':
    case 'wc':
    case 'echo':
    case 'pwd':
      return '';
    default:
      return labelOf(prog);
  }
}

function bashGate(command, lvl, ctx) {
  // A network socket as a file (cat </dev/tcp/host/80).
  if (/\/dev\/(tcp|udp)\//.test(command)) return UNSURE;
  // A letter outside printable ASCII (a no-break space, a carriage return): the shell may split words where this
  // reader does not.
  if (/[^\t\n\x20-\x7e]/.test(command)) return UNSURE;
  // shellWords reads any text; a throw from here reaches the broker, which queues the request.
  const steps = shellWords(command);
  // A here-document's delimiter: one plain word or one wholly single-quoted word (the shell ends $'EOF' at EOF). Every
  // `<<` in the whole command is read, on any line: a blank or comment first line, a quoted line break or a
  // backslash-newline can put the opener after line 1. A `<<` in a body or a string waits too.
  const openers = [...command.matchAll(/(?<!<)<<(?!<)-?[ \t]*(\S*)/g)];
  if (openers.length > 1 || openers.some((m) => !/^([A-Za-z_]\w*|'[A-Za-z_]\w*')$/.test(m[1]))) return UNSURE;
  // Rules on the raw text, before any word is read (shellWords was built for deny scans and skips some text, such as
  // the word after `<`): any `$` or backtick waits, and any `<` but the one here-document opener and `<<<`. A
  // here-document's body is left out of the `<` rule, and out of the `$` rule only when its delimiter is quoted.
  let text = command;
  const hd = steps.length === 1 && steps[0].here && steps[0].hereQuoted !== undefined ? steps[0] : null;
  const from = hd ? command.indexOf('\n', hd.end) + 1 : 0;
  if (hd && from > 0 && command.startsWith(hd.body, from)) text = command.slice(0, from) + command.slice(from + hd.body.length);
  if (/[$`]/.test(hd && !hd.hereQuoted ? command : text)) return UNSURE;
  // #846 item 6: an & outside a here-document's body (after its opener) backgrounds the step; the line-shape rule
  // below does not read a here-document line's end.
  if (hd && /&/.test(text.replace(/[<>]&(\d+|-)/g, () => ''))) return UNSURE;
  if (text.replace(/<<</g, () => '').replace(/<<-?/g, () => '').includes('<')) return UNSURE;
  // The line's shape: a here-document only as the line's one step; nothing after the last step but a `;`.
  if (steps.some((s) => s.here) ? steps.length !== 1 : !/^[\s;]*$/.test(command.slice(steps.at(-1)?.end ?? 0))) return UNSURE;
  const c = { ...ctx };
  const shape = [];
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const prog = step.w.find((x) => !x.assign)?.t;
    const sep = i ? command.slice(steps[i - 1].end, step.start).trim() : '';
    // Between steps: &&, ||, ; or a new line, and a pipe only into head or tail. Never & (the step before runs in the
    // background, and a cd there changes no folder).
    if (/^\|&?$/.test(sep) ? !/^(head|tail)$/.test(prog ?? '') : !/^(&&|\|\||;)?$/.test(sep)) return UNSURE;
    // cd only as the line's first step, joined by && (cd's folder then holds for every step after it).
    if (prog === 'cd' && (i > 0 || (steps.length > 1 && command.slice(step.end, steps[1].start).trim() !== '&&'))) return UNSURE;
    const why = stepWhy(step, lvl, c);
    if (why) return why;
    if (prog !== 'cd') shape.push({ read: isRead(step), piped: /^\|/.test(sep), out: step.out.some((o) => o.t !== '/dev/null') });
  }
  // Each step is judged against the files as they are before the line runs, so a step that writes, switches or runs a
  // package script or node stands alone (after the one cd), with only a pipe into head or tail after it: a step
  // before it could change the package.json, .npmrc, branch or link it reads. Only reads chain.
  const w = shape.findIndex((s) => !s.read);
  // #846 item 5: a redirect on another stage opens its file while the non-read step runs, which may have retargeted it.
  if (w >= 0 && (ctx.readsOnly || shape.some((s, j) => j !== w && (s.out || !(j > w && s.piped))))) return UNSURE;
  return '';
}

// A step that changes nothing on disk: no redirect but /dev/null, and a program that only reads.
const READS = /^(ls|cat|grep|head|tail|wc|echo|pwd|rg|find)$/;
function isRead(step) {
  if (step.here || step.out.some((o) => o.t !== '/dev/null')) return false;
  const [prog, sub, ...rest] = step.w.filter((x) => !x.assign).map((x) => x.t);
  if (prog === 'git') return /^(status|diff|log|show)$/.test(sub ?? '') || (sub === 'branch' && rest.every((t) => t.startsWith('-')));
  if (prog === 'gh') return true;
  return !prog || READS.test(prog);
}

// A URL or host WebFetch would reach, on this machine only. A userinfo, fragment, backslash or space is read
// differently by different URL parsers (a # before an @ moves the host), so it is not local.
export function isLocal(u) {
  if (/[@#\\%\s]/.test(u)) return false;
  let h;
  try {
    h = new URL(/^[a-z][\w+.-]*:\/\//i.test(u) ? u : `http://${u}`).hostname;
  } catch {
    return false;
  }
  return /^(localhost|127(\.\d+){3}|\[::1\]|0\.0\.0\.0)$/i.test(h);
}

// The local tools a worker may run unasked, each with the keys of its input it may hold; any other key waits (a command on
// a Write, dangerouslyDisableSandbox on a Bash line, an Agent's mode or isolation, a Monitor's ws). Every tool not here
// (SendMessage, which may reach a session on another machine; an MCP tool; an artifact publish; one not known here)
// waits: it may send, pay or delete somewhere else. WebSearch is read before this table, as sending.
const KEYS = {
  Bash: ['command', 'description', 'timeout', 'run_in_background'],
  Monitor: ['command', 'description', 'timeout_ms', 'persistent'],
  Write: ['file_path', 'content'],
  Edit: ['file_path', 'old_string', 'new_string', 'replace_all'],
  MultiEdit: ['file_path', 'edits'],
  NotebookEdit: ['notebook_path', 'new_source', 'cell_id', 'cell_type', 'edit_mode'],
  WebFetch: ['url', 'prompt'],
  Read: ['file_path', 'offset', 'limit', 'pages'],
  Glob: ['pattern', 'path'],
  Grep: ['pattern', 'path', 'glob', 'type', 'output_mode', '-i', '-n', '-A', '-B', '-C', 'context', 'multiline', 'head_limit', 'offset'],
  LS: ['path', 'ignore'],
  TodoWrite: ['todos'],
  Agent: ['description', 'prompt', 'subagent_type', 'name', 'model', 'run_in_background'],
  Task: ['description', 'prompt', 'subagent_type', 'name', 'model', 'run_in_background'],
  Skill: ['skill', 'args'],
  ToolSearch: ['query', 'max_results'],
  TaskCreate: ['subject', 'description', 'activeForm', 'metadata'],
  TaskUpdate: ['taskId', 'status', 'subject', 'description', 'activeForm', 'owner', 'metadata', 'addBlocks', 'addBlockedBy'],
  TaskGet: ['taskId'],
  TaskList: [],
  TaskStop: ['task_id', 'shell_id'],
  ListAgents: ['cursor', 'q'],
};

// The gate a worker's request hits, as '<gate>: <what>' for the log, or '' for none. input.root is the worker's
// worktree (the broker sets it); without it the request's folder stands in. The check is picked by the tool's name,
// never by the input's shape.
export function gateOf(input) {
  const tool = String(input?.tool_name ?? '');
  const ti = input?.tool_input ?? {};
  // A search sends its query to a host that is not this machine.
  if (tool === 'WebSearch') return `${SEND}: WebSearch ${String(ti?.query ?? '').slice(0, 80)}`;
  if (!Object.hasOwn(KEYS, tool)) return `${UNSURE}: tool ${tool || '(none)'}`;
  if (typeof ti !== 'object' || Array.isArray(ti)) return `${UNSURE}: ${tool} input`;
  const extra = Object.keys(ti).filter((k) => !KEYS[tool].includes(k));
  if (extra.length) return `${UNSURE}: ${tool} with ${extra.join(', ').slice(0, 80)}`;
  const ctx = { cwd: input.cwd, root: input.root || input.cwd };
  if (tool === 'Bash' || tool === 'Monitor') {
    if (typeof ti.command !== 'string') return `${UNSURE}: ${tool} (no command)`;
    const why = bashGate(ti.command, 0, ctx);
    return why ? `${why}: ${ti.command.slice(0, 80)}` : '';
  }
  if (tool === 'WebFetch') {
    if (typeof ti.url !== 'string' || !ti.url) return `${UNSURE}: WebFetch (no url)`;
    return isLocal(ti.url) ? '' : `${SEND}: WebFetch ${ti.url.slice(0, 80)}`;
  }
  if (/^(Write|Edit|MultiEdit|NotebookEdit)$/.test(tool)) {
    // The tool's own path field, inside (KEYS leaves no other path field).
    const file = ti[tool === 'NotebookEdit' ? 'notebook_path' : 'file_path'];
    // #846 item 7: a format or other invisible letter (a zero-width space) may name another file than it shows.
    if (typeof file !== 'string' || !file || /[\p{Cf}\p{Cc}\p{Co}\p{Cn}]/u.test(file) || !inside({ t: file }, ctx)) return `${UNSURE}: ${tool} ${String(file ?? '(no path)').slice(0, 80)}`;
  }
  return '';
}

// #1255: whether a line only reads, by these same rules (scripts/broker.mjs joinedPush asks it for each part beside a push),
// and whether a path from folder cwd is inside the worktree and none of its controls.
export const readsOnly = (command, { cwd, root }) => bashGate(command, 0, { cwd, root, readsOnly: true }) === '';
export const insideTree = (p, cwd, root) => insidePath(pathOf({ t: p }, cwd), { root });

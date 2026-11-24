// PreToolUse hook on Bash: commands that send local files or commits out through gh, curl or wget,
// which the secret scan (git commit/push only) never sees. Before such a send it scans the local
// files the command names for credential shapes, treats `gh repo create … --push` and a `gh pr create`
// with no --head on a branch not on the remote at HEAD as a push (the commits it would send are
// scanned and the push switch applies), and asks when the target is not the owner's own
// repo (rule 2). A credential hit in bypassPermissions is a deny with the reason, so the model reads
// it; any other ask there only warns. Other commands get no output.
//
// The shapes: gh repo create --push; gh pr create|new with no --head (a push when it would push);
// gh gist create; gh api writes (-X POST/PUT/PATCH/DELETE, or fields without -X GET); gh issue|pr comment|create|edit|review (with --body-file / -F scanned);
// gh release create|upload (the assets); curl with -d/--data*/--json/-F/--form/-T, -H @file,
// --url-query, --expand-*, --variable and -K (a proxy or --connect-to/--resolve is never loopback);
// wget with --post-*/--body-*. Inside sh -c, bash -lc
// and eval the string is read as a command line; a node -e (or other interpreter) code string that
// names gh, curl or wget cannot be read, so every file the line names is scanned and the send asks.
// The scan and the switch readers are the secret scan's own (scripts/secret-scan.mjs, safety.mjs).
// SHELLS, INTERP and WRAPPERS are shell-words.mjs's, shared with the secret scan and delete-match (#332), and so is
// the loop that takes the wrappers off a command (skipWrapper, #340).
// Any error on an egress command exits 2, which blocks that call.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson, readStdin } from './lib/io.mjs';
import { home, real, settingsPath } from './lib/paths.mjs';
import { BINDERS, boundNames, hereQuoted, INTERP, SHELLS, shellBody, shellWords, skipWrapper, usedNames, WRAPPERS } from './shell-words.mjs';

// The sh wrapper (hooks.json) starts node only for a command that names gh, curl or wget or may build one (#527);
// even then the scan's modules load only for a line main() reads.
let findInDiff, spawnSync, GIT_SAFE, safety;
async function load() {
  ({ findInDiff } = await import('./secret-scan.mjs'));
  ({ spawnSync } = await import('node:child_process'));
  ({ GIT_SAFE } = await import('./safety-lines.mjs'));
  safety = await import('./safety.mjs');
}

const EGRESS_WORD = /(^|[^\w.-])(gh|curl|wget)([^\w.-]|$)/;
const FILE_MAX = 1024 * 1024;
const LOG_MAX = 32 * 1024 * 1024;
// Programs that run another command named in their arguments, read by their own rule below, not as wrappers: the
// WRAPPERS marked runner, and find.
const runner = (name) => name === 'find' || (Object.hasOwn(WRAPPERS, name) && !!WRAPPERS[name]?.runner);
// This machine: curl and the system resolver send *.localhost to loopback too (#558).
const LOOPBACK = /^(([\w-]+\.)*localhost|127(\.\d+){3}|\[::1\]|0\.0\.0\.0)$/i;
const expandHome = (p) => p.replace(/^~(?=\/|$)/, home());
// The path a word names from dir. Only a word whose text starts with an unquoted ~/ (or is ~) has its ~ expanded: bash
// keeps ~"/x" and ~\/x literal where zsh expands them, and never "~/x" or a=@~/x, so any other form stays literal.
const pathOf = (dir, x) => resolve(dir, /^~(\/|$)/.test(x.src ?? '') ? expandHome(x.t) : x.t);
// owner/repo from `owner/repo` or a github.com URL, lowercased.
const repoName = (s) => s.replace(/^(https?:\/\/)?github\.com\//, '').replace(/\.git$/, '').toLowerCase();

// The command a segment runs (shell-words.mjs's skipWrapper, shared with the secret scan), collecting GH_REPO set on
// the line; null (uncertain) when a wrapper flag is unknown, as the secret scan does (env -S, a flag with a value).
function unwrap(words, env) {
  // False for an append or an element (GH_REPO+=x) on a name the scan reads: it adds to a value the line does not show.
  const r = skipWrapper(words, ({ t }) => {
    const m = /^([A-Za-z_]\w*)(\[[^\]]*\])?(\+?)=(.*)$/s.exec(t);
    if ((m?.[2] || m?.[3]) && /^(GH_REPO|GIT_(DIR|WORK_TREE))$|_proxy$/i.test(m[1])) return false;
    if (m?.[1] === 'GH_REPO') env.GH_REPO = m[4];
    if (/^GIT_(DIR|WORK_TREE)$/.test(m?.[1] ?? '')) env.gitDir = true;
    if (/_proxy$/i.test(m?.[1] ?? '')) env.proxy = true;
    return true;
  });
  return r.uncertain ? null : r.w;
}

// Flags of each program that take a value as the next word (attached forms are split below).
const GH_VALUE = {
  api: /^(-X|--method|-f|--raw-field|-F|--field|-H|--header|--input|-q|--jq|-t|--template|--hostname|--cache|-p|--preview)$/,
  gist: /^(-d|--desc|-f|--filename|-a|--add)$/,
  repo: /^(-d|--description|-s|--source|-r|--remote|-g|--gitignore|-l|--license|-t|--team|-p|--template|-h|--homepage)$/,
  release: /^(-R|--repo|-t|--title|-n|--notes|-F|--notes-file|--target|--discussion-category|--notes-start-tag)$/,
  item: /^(-R|--repo|-b|--body|-F|--body-file|-t|--title|-B|--base|-H|--head|-a|--assignee|-l|--label|-m|--milestone|-r|--reviewer|-T|--template|-p|--project|--add-[a-z]+|--remove-[a-z]+)$/,
};
const CURL_VALUE = /^(-d|--data|--data-ascii|--data-binary|--data-raw|--data-urlencode|--json|-F|--form|--form-string|-T|--upload-file|-X|--request|-H|--header|-o|--output|-u|--user|-A|--user-agent|-e|--referer|-b|--cookie|-c|--cookie-jar|-x|--proxy|-m|--max-time|--connect-timeout|-w|--write-out|-K|--config|--url|-r|--range|-E|--cert|--key|--cacert|--resolve|--retry|-C|--continue-at|-Y|-y|--limit-rate|--interface|--oauth2-bearer|--connect-to|--preproxy|--socks4|--socks4a|--socks5|--socks5-hostname|--doh-url|--url-query|--expand-[\w-]+|--variable)$/;
const WGET_VALUE = /^(-O|--output-document|-o|--output-file|-P|--directory-prefix|-U|--user-agent|--header|--method|--user|--password|-t|--tries|-T|--timeout|-e|--execute|--post-data|--post-file|--body-data|--body-file|-i|--input-file|-B|--base)$/;

// [flag, value] pairs and positionals. `--x=v` splits; a short bundle (`-sSd@f`, `-Xv`) gives each
// letter as a flag until one that takes a value, which takes the rest or the next word.
function parse(args, valued) {
  const flags = [];
  const pos = [];
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    const eq = /^(--[\w-]+)=(.*)$/s.exec(a.t);
    if (eq) flags.push([eq[1], { ...a, t: eq[2] }]);
    else if (/^-[A-Za-z]./.test(a.t)) {
      for (let i = 1; i < a.t.length; i++) {
        const f = `-${a.t[i]}`;
        if (!valued.test(f)) flags.push([f, null]);
        else {
          flags.push([f, i + 1 < a.t.length ? { ...a, t: a.t.slice(i + 1) } : (args[++k] ?? { t: '', dyn: true })]);
          break;
        }
      }
    } else if (valued.test(a.t)) flags.push([a.t, args[++k] ?? { t: '', dyn: true }]);
    else if (a.t.startsWith('-') && a.t !== '-') flags.push([a.t, null]);
    else pos.push(a);
  }
  const get = (re) => flags.filter(([f]) => re.test(f)).map(([, v]) => v);
  return { flags, pos, get, has: (re) => get(re).length > 0 };
}

// A value made only by substitutions that print text the line shows (#342): cat of a here-document whose text expands
// nothing (quoted, or no $ or ` in it) or of a here-string, or echo or printf of plain words, none piped or redirected.
// Its text is in the command, which inLine scans; a file it names is not sent.
// Any < left once the here-operators are gone (< f, 0< f, $(< f), <(…)) reads a file in place of the shown text.
const shown = (v) => v.sub && !/</.test((v.src ?? '').replace(/<<<|<<-?/g, '')) && shellWords(v.src ?? '').every((s) => {
  if (!s.depth) return s.w.length === 1 && !/[$`]/.test(s.w[0].t);
  if (s.piped || s.out.length || s.w.some((x) => x.dyn)) return false;
  if (s.here) return s.w.length === 1 && s.w[0].t === 'cat' && (!/[$`]/.test(s.body) || hereQuoted(s.raw));
  return /^(echo|printf)$/.test(s.w[0]?.t ?? '');
});
const dynValue = (vs) => vs.some((v) => v.dyn && !shown(v));

// One send: { what, target, files: [word], stdin, dynData, uncertain, cwd } and how its target is
// judged: own (false: never the owner's), repo (owner/repo or the gh default; null: not a repo),
// urls (curl/wget), push (the folder gh repo create --push pushes; set for gh pr create once it would
// push), prPush (a gh pr create with no --head), dynSource, dirLost (the folder or repo it runs in is
// not known) and gitBefore (a git command earlier in the line may move HEAD or make commits).
function gh(args, cwd) {
  const [sub, verb] = [args[0]?.t, args[1]?.t];
  const rest = args.slice(sub === 'api' ? 1 : 2);
  if (sub === 'repo' && verb === 'create') {
    const p = parse(rest, GH_VALUE.repo);
    if (!p.has(/^--push$/)) return;
    const src = p.get(/^(-s|--source)$/)[0];
    return { what: 'gh repo create --push', target: p.pos[0]?.t ?? 'a new repo', own: true, files: [], push: resolve(cwd, src?.t ?? '.'), dynSource: Boolean(src?.dyn) };
  }
  if (sub === 'gist' && (verb === 'create' || verb === 'new' || verb === 'edit')) {
    const p = parse(rest, GH_VALUE.gist);
    const files = [...p.pos.filter((x) => x.t !== '-' && !/^\d+$|^[0-9a-f]{20,}$/.test(x.t)), ...p.get(/^(-a|--add)$/)];
    return { what: `gh gist ${verb}`, target: 'a gist', own: false, files, stdin: p.pos.some((x) => x.t === '-') || !p.pos.length };
  }
  if (sub === 'api') {
    const p = parse(rest, GH_VALUE.api);
    const method = (p.get(/^(-X|--method)$/).at(-1)?.t ?? '').toUpperCase();
    const fields = p.get(/^(-f|--raw-field|-F|--field)$/);
    const input = p.get(/^--input$/);
    const endpoint = p.pos[0]?.t ?? '';
    const typed = p.get(/^(-F|--field)$/).filter((v) => /^[^=]*=@/.test(v.t)).map((v) => ({ ...v, t: v.t.slice(v.t.indexOf('=@') + 2) }));
    // gh reads -F k=@file and --input for any method; a GET sends them in the query.
    const read = method === 'GET' || method === 'HEAD' || (!method && !fields.length && !input.length);
    if (read && !typed.length && !input.length && !/:\/\//.test(endpoint) && !p.has(/^--hostname$/)) return;
    const files = [...typed, ...input].filter((v) => v.t !== '-');
    const repo = p.has(/^--hostname$/) ? undefined : /^\/?repos\/([^/]+\/[^/]+)/.exec(endpoint)?.[1];
    return { what: `gh api ${method || 'POST'} ${endpoint}`, target: repo ?? endpoint, repo: repo ?? null, files, stdin: [...typed, ...input].some((v) => v.t === '-'), dynData: fields.some((v) => v.dyn) };
  }
  if (sub === 'release' && (verb === 'create' || verb === 'upload')) {
    const p = parse(rest, GH_VALUE.release);
    const assets = p.pos.slice(1).map((v) => ({ ...v, t: v.t.replace(/#.*$/s, '') }));
    const repo = p.get(/^(-R|--repo)$/).at(-1);
    return { what: `gh release ${verb}`, target: repo?.t ?? 'this repo', repo: repo ? repoName(repo.t) : undefined, files: [...assets, ...p.get(/^(-F|--notes-file)$/)].filter((v) => v.t !== '-'), dynData: dynValue(p.get(/^(-n|--notes)$/)) };
  }
  if ((sub === 'issue' || sub === 'pr') && /^(comment|create|new|edit|review)$/.test(verb ?? '')) {
    const p = parse(rest, GH_VALUE.item);
    const bodyFiles = p.get(/^(-F|--body-file)$/);
    const flag = p.get(/^(-R|--repo)$/).at(-1)?.t;
    const url = p.pos.map((v) => /^(?:https?:\/\/)?github\.com\/([^/]+\/[^/]+)\/(?:issues|pull)\//i.exec(v.t)?.[1]).find(Boolean);
    const repo = url ?? flag;
    const dynData = dynValue(p.get(/^(-b|--body|-t|--title)$/));
    // With no --head, gh pr create pushes the current branch when the remote lacks it at HEAD (gh's help).
    const prPush = sub === 'pr' && (verb === 'create' || verb === 'new') && !p.has(/^(-H|--head|-h|--help)$/);
    return { what: `gh ${sub} ${verb}`, target: repo ?? 'this repo', repo: repo ? repoName(repo) : undefined, files: bodyFiles.filter((v) => v.t !== '-'), stdin: bodyFiles.some((v) => v.t === '-'), dynData, prPush };
  }
}

function curl(args) {
  const p = parse(args, CURL_VALUE);
  const files = [];
  let stdin = false;
  const at = (v, rel) => (rel === '-' ? (stdin = true) : files.push({ ...v, t: rel }));
  for (const v of p.get(/^(-d|--data|--data-ascii|--data-binary|--json)$/)) if (v.t.startsWith('@')) at(v, v.t.slice(1));
  for (const v of p.get(/^--data-urlencode$/)) if (/^[^=]*@/.test(v.t)) at(v, v.t.slice(v.t.indexOf('@') + 1));
  for (const v of p.get(/^(-F|--form)$/)) {
    const m = /^[^=]*=[@<]([^;]*)/.exec(v.t);
    if (m) at(v, m[1]);
  }
  for (const v of p.get(/^(-T|--upload-file)$/)) at(v, v.t === '.' ? '-' : v.t);
  // Headers, query parts, expanded data and variables read from @file; a config file (-K) can
  // name more, so the files the line names are scanned too.
  const headers = p.get(/^(-H|--header)$/).filter((v) => v.t.startsWith('@'));
  for (const v of [...headers, ...p.get(/^--expand-data$/)]) if (v.t.startsWith('@')) at(v, v.t.slice(1));
  for (const v of [...p.get(/^--url-query$/), ...p.get(/^--variable$/)]) if (/^[^=]*@/.test(v.t)) at(v, v.t.slice(v.t.indexOf('@') + 1));
  const config = p.get(/^(-K|--config)$/);
  for (const v of config) at(v, v.t);
  const sends = headers.length > 0 || config.length > 0 || p.has(/^(-d|--data|--data-ascii|--data-binary|--data-raw|--data-urlencode|--json|-F|--form|--form-string|-T|--upload-file|--url-query|--expand-data|--variable)$/);
  if (!sends) return;
  // A config file (-K) can name more URLs or a proxy, so it is never loopback either.
  const redirect = p.has(/^(-x|-K|--(expand-)?(proxy|preproxy|socks[\w-]*|connect-to|resolve|doh-url|config))$/);
  return { what: 'curl upload', urls: [...p.pos, ...p.get(/^--url$/), ...p.get(/^--expand-url$/).map((v) => ({ ...v, expand: true }))], files, stdin, redirect, dynData: config.length > 0 || p.flags.some(([, v]) => v?.dyn) };
}

function wget(args) {
  const p = parse(args, WGET_VALUE);
  if (!p.has(/^--(post|body)-(data|file)$/)) return;
  const files = p.get(/^--(post|body)-file$/);
  // wget takes any unique start of a long option (--input=, --exec=); --config can set a proxy.
  const redirect = p.has(/^(-e|-i)$/) || p.flags.some(([f]) => /^--[\w-]{2,}$/.test(f) && ['--execute', '--input-file', '--config'].some((o) => o.startsWith(f)));
  return { what: 'wget upload', redirect, urls: p.pos, files: files.filter((v) => v.t !== '-'), stdin: files.some((v) => v.t === '-'), dynData: p.flags.some(([, v]) => v?.dyn) };
}

const hostOf = (u) => /^(?:[a-z][\w+.-]*:\/\/)?(?:[^@/]*@)?(\[[^\]]*\]|[^/:?#]+)/i.exec(u)?.[1] ?? '';
// The host of a URL word that no expansion can change, else '' (#558). A word with an expansion keeps its host only
// when every expansion is quoted (an unquoted one may split into a second URL) and the host, with any literal port,
// is closed by / ? or # before the first one: in the host or port it can move the host (PORT=1@evil.example).
// {{name}} in --expand-url counts as an expansion. $NAME or ${NAME} of a name in known (literalNames) is its value;
// unquoted only when split is false and the value holds no blank or glob.
function fixedHost(u, known = new Map(), split = true) {
  if (!u.dyn && !(u.expand && u.t.includes('{{'))) return hostOf(u.t);
  const src = (u.src ?? '').replace(/^--[\w-]+=/, '');
  if (!src) return '';
  let lit = '';
  let q = '';
  let done = false;
  for (let k = 0; k < src.length; k++) {
    const c = src[k];
    const ref = c === '$' && /^\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/.exec(src.slice(k));
    // zsh changes an unbraced $H by a modifier or subscript after it ($H:s/a/b/, $H:r, $H[1]): its value is unknown.
    const name = ref && !(ref[2] && /^(\[|:[^\d$/"'])/.test(src.slice(k + ref[0].length))) && (ref[1] ?? ref[2]);
    if (q === "'") {
      if (c === "'") q = '';
      else if (!done) lit += c;
    } else if (name && known.has(name) && (q || (!split && !/[\s*?[\]]/.test(known.get(name))))) {
      if (!done) lit += known.get(name);
      k += ref[0].length - 1;
    } else if (c === '$' || c === '`') {
      if (!q) return '';
      done = true;
    } else if (c === '\\') {
      if (!q) return '';
      // In double quotes only \$ \` \" \\ drop the backslash; the shell keeps it before any other character.
      const n = src[++k] ?? '';
      if (!done) lit += '$`"\\'.includes(n) ? n : `\\${n}`;
    } else if (c === '"') q = q ? '' : '"';
    else if (c === "'" && !q) q = "'";
    else if (!done) lit += c;
    if (u.expand && lit.includes('{{')) done = true;
  }
  // Every expansion known: the whole URL is shown.
  if (!done) return hostOf(lit);
  const m = /^(?:[a-z][\w+.-]*:\/\/)?(?:[^@/?#]*@)?(\[[^\]]*\]|[^/:?#@[{]+)(?::\d+)?[/?#]/i.exec(lit);
  return m?.[1] ?? '';
}

// Names this line surely set to a literal before each segment runs (#558): PORT=8197; curl "localhost:$PORT/x".
// Only a top-level NAME=value or export NAME=value command counts, joined to what runs before it by ; a newline or &&
// (&& only while no ; or newline follows it before the send), with no pipe, || or & on the way. Any command but the few
// in KEEPS drops every name: a keyword's body may run in any order or not at all, and bash and zsh have many builtins
// that set a name (read, printf -v, print -v, zparseopts, wait -p…). A function this line defines, or any other
// assignment of the name, drops it too. A name the shell sets itself ($_ after every command, PWD after cd) is never known.
// The secret scan and delete-match keep their own resolvers of names set earlier on a line; sharing one is card work.
const KEEPS = new Set(['cd', 'echo', 'true', 'false', ':', 'test', '[', 'sleep', 'mkdir', 'pwd', 'ls', 'cat', 'curl', 'wget']);
const SHELL_SET = /^(_|PWD|OLDPWD|REPLY|OPTARG|OPTIND|RANDOM|SRANDOM|SECONDS|LINENO|PPID|UID|EUID|GID|EGID|ERRNO|HISTCMD|MATCH|MBEGIN|MEND|match|mbegin|mend|status|pipestatus|argv|(BASH|ZSH|EPOCH|TTY)\w*)$/;
function literalNames(command, segs) {
  const before = new Map();
  // zsh's ${(P)X::=v} sets the name held in X, which the line never writes: such a line knows no name.
  if (command.includes('${(')) return before;
  const known = new Map();
  // A name the line may set where no NAME= word shows it, in arithmetic ($((H=134744072)) makes H 8.8.8.8, $[H++],
  // a[H=1]=x, ${x:H=1}) or in ${H=x}, ${H:=x} and zsh's ${H::=x}, is never known: the line names more assignments of it
  // than its NAME= words.
  const words = new Map();
  for (const s of segs) for (const x of s.w) if (x.assign) {
    const n = /^[A-Za-z_]\w*/.exec(x.t)[0];
    words.set(n, (words.get(n) ?? 0) + 1);
  }
  const moved = (n) => (command.match(new RegExp(String.raw`(^|[^\w$])${n}\s*(::?|\*\*|<<|>>|[-+*/%&|^])?=(?!=)|(^|\W)${n}\s*(\+\+|--)|(\+\+|--)\s*${n}\b`, 'g')) ?? []).length > (words.get(n) ?? 0);
  // Names set after a &&: they ran only if what came before passed, so a ; or newline before the send drops them.
  let chained = new Set();
  let prev = 0;
  for (const seg of segs) {
    let gap = '';
    let sure = false;
    const first = seg.w[0];
    const assigns = first && !first.dyn && first.t === 'export' ? seg.w.slice(1) : seg.w;
    const setsOnly = assigns.length > 0 && assigns.every((x) => x.assign);
    if (seg.depth === 0) {
      gap = command.slice(prev, seg.start);
      prev = seg.end;
      // A gap with a pipe, ||, & or a ( ) group: this segment may not run, or not in this shell.
      sure = /^(\s|;|&&)*$/.test(gap);
      if (!sure || (first && !KEEPS.has(first.t) && !setsOnly)) known.clear();
      if (/[;\n]/.test(gap)) {
        for (const n of chained) known.delete(n);
        chained = new Set();
      }
    }
    before.set(seg, new Map(known));
    for (const x of seg.w) if (x.assign) known.delete(/^[A-Za-z_]\w*/.exec(x.t)[0]);
    if (sure && setsOnly) {
      for (const x of assigns) {
        const [, n, v] = /^([A-Za-z_]\w*)=(.*)$/s.exec(x.t) ?? [];
        if (!n || x.dyn || SHELL_SET.test(n) || moved(n)) continue;
        known.set(n, v);
        if (/&&/.test(gap)) chained.add(n);
      }
    }
  }
  return before;
}

// A word whose substitution may build gh, curl or wget from any text, which the line's words do not show ($(printf
// g%sh), $(echo g''h), $(echo g)h), as the secret scan's subAny does for git (#335). Two shapes run a literal name: a
// quoted word that is only a substitution and a /name ("$(npm bin)/eslint"; unquoted, its output may split), and a
// plain lookup ("$(which node)", $(command -v python3)) of a name other than gh, curl or wget.
const built = (x) => {
  if (!x?.sub) return false;
  const src = x.src ?? '';
  const look = /^["']?\$\((?:which|command -v)\s+([\w.+-]+)\)["']?$/.exec(src);
  return !/^"\$\([^()`"]*\)\/[\w.+-]+"$/.test(src) && !(look && !EGRESS_WORD.test(look[1]));
};
// A code string or a runner's word whose program is a substitution: "$(printf g%sh) gist create" (#335).
const leadsBuilt = (x) => built(x) && /^["']?\s*(\$\(|`)/.test(x.src ?? '');
// A line that may hold such a word, or a name read, mapfile or printf -v sets from any text (#347), read by sends()
// even when it names no gh, curl or wget.
const SUBST = new RegExp(String.raw`\$\(|` + '`' + String.raw`|[<>]\(|(^|[^\w.-])(${BINDERS.join('|')})(?=[\s<>;&|]|$)`);

// A line that may set a proxy, where curl or wget reads its config (HOME, CURL_HOME, XDG_CONFIG_HOME, WGETRC) or the
// program path: a loopback URL may still go to another host, so nothing on it is loopback (#558).
// zsh's path, cdpath and fpath arrays are tied to PATH and its kin, and HOME[1,-1]=x sets HOME.
const SETS_NAME = [...BINDERS, 'export', 'declare', 'typeset', 'local', 'readonly', 'getopts', 'for', 'select', 'unset', 'print', 'vared', 'zparseopts', 'integer', 'float'];
const REROUTE = new RegExp(String.raw`\b\w*_(proxy|PROXY)\b|(^|[^\w$])(PATH|HOME|CURL_HOME|XDG_CONFIG_HOME|WGETRC|SYSTEM_WGETRC)(\[[^\]]*\])?\s*\+?=|(^|[;&|\n({]\s*|\b(export|declare|typeset|local|readonly)\s+(-\w+\s+)*)(path|cdpath|fpath)(\[[^\]]*\])?\+?=|\b(${SETS_NAME.join('|')})\b[^;&|\n]*\b(PATH|HOME|CURL_HOME|XDG_CONFIG_HOME|WGETRC|SYSTEM_WGETRC)\b`);
// Also read after quote removal (HO""ME=x). A sourced file, a setter whose name word comes from an expansion
// (export "$X=…", printf -v "$X"), or a line that makes curl or wget another program (a function, alias, hash -p) may
// set or run anything.
function rerouted(command, segs) {
  if (REROUTE.test(command) || REROUTE.test(segs.map((s) => s.w.map((x) => x.t).join(' ')).join(';'))) return true;
  if (/\(\s*\)|(^|[\s;&|(])function\s/.test(command)) return true;
  return segs.some(({ w: [first, ...args] }) => {
    const t = first?.t ?? '';
    if (/^(source|\.|alias|hash|enable|disable)$/.test(t)) return true;
    const named = args.some((x) => x.dyn && /[$`]/.test((x.src ?? '').split('=')[0]));
    return named && SETS_NAME.includes(t) && (!/^print/.test(t) || args.some((x) => /^-\w*v/.test(x.t)));
  });
}

// Every send in a command line, with wrapped lines (sh -c, eval) read recursively.
export function sends(command, cwd, depth = 0, outer = false, wrapped = false) {
  const out = [];
  const segs = shellWords(command);
  const reroute = wrapped || rerouted(command, segs);
  const literal = literalNames(command, segs);
  // A line that names IFS may split an unquoted known value into a second URL.
  const split = /\bIFS\b/.test(command);
  const line = outer || segs.some((s) => s.w.some((x) => EGRESS_WORD.test(x.t)) || EGRESS_WORD.test(s.body));
  let dir = cwd;
  let dirLost = false;
  let gitBefore = false;
  // Files the line writes before a send (> and >> targets, tee's files), which do not exist yet when the hook reads (#592).
  const written = new Set();
  // Names this line sets from a substitution, or from such a name (x=$(printf g%sh); $x gist), or by for or read, as
  // the secret scan's built set does for git (#334, #335, #338).
  const names = new Set();
  const runsName = (p) => usedNames(p).some((n) => names.has(n));
  for (const seg of segs) {
    for (const n of boundNames(seg.w, runsName)) names.add(n);
    const env = {};
    const w = unwrap(seg.w, env);
    const tee = w && basename(w[0]?.t ?? '') === 'tee' ? w.slice(1).filter((x) => !x.t.startsWith('-')) : [];
    for (const x of [...seg.out, ...tee]) if (!x.dyn) written.add(pathOf(dir, x));
    const uncertain = (why) => out.push({ what: `this command (${why})`, target: 'an unknown target', own: false, files: [], uncertain: true, cwd: dir });
    if (!w) {
      if (EGRESS_WORD.test(seg.raw) || seg.w.some(built)) uncertain('a wrapper flag it cannot read');
      continue;
    }
    const prog = w[0];
    if (!prog) continue;
    const name = basename(prog.t);
    if (name === 'cd' && w[1] && !w[1].dyn && !w[1].t.startsWith('-')) {
      dir = pathOf(dir, w[1]);
      continue;
    }
    // A folder change it cannot follow (cd "$D", cd -, pushd, popd): the repo a later push reads is unknown.
    if (/^(cd|pushd|popd)$/.test(name)) {
      dirLost = true;
      continue;
    }
    const args = w.slice(1);
    if (prog.dyn) {
      if (line || built(prog) || runsName(prog)) uncertain('its program comes from an expansion');
      continue;
    }
    if (SHELLS.test(name) || name === 'eval') {
      // The -c body as the shell reads it, more options after the -c too (bash -c -e 'x', #338), else any word after a
      // -c word (bash $OPTS -c 'x').
      const codeWord = name === 'eval' ? args[0] : shellBody(w) ?? args.find((a, i) => /^-\w*c\w*$/.test(args[i - 1]?.t ?? ''));
      const code = name === 'eval' ? args.map((a) => a.t).join(' ') : codeWord?.t;
      const mark = { ...(dirLost && { dirLost }), ...(gitBefore && { gitBefore }) };
      if (leadsBuilt(codeWord)) uncertain(`a ${name} whose program comes from a substitution`);
      else if (code !== undefined && depth < 4) out.push(...sends(code, dir, depth + 1, line, reroute).map((s) => ({ ...s, ...mark })));
      else if ((seg.piped || seg.here) && line) uncertain(`a ${name} fed through a pipe or here-document`);
      continue;
    }
    if (INTERP.test(name)) {
      if (args.some((a) => EGRESS_WORD.test(a.t))) uncertain(`a ${name} code string that names gh, curl or wget`);
      continue;
    }
    if (runner(name)) {
      if (args.some((a) => EGRESS_WORD.test(a.t) || leadsBuilt(a))) uncertain(`${name} runs gh, curl or wget`);
      continue;
    }
    if (name === 'git') gitBefore = true;
    const send = name === 'gh' ? gh(args, dir) : name === 'curl' ? curl(args) : name === 'wget' ? wget(args) : undefined;
    if (!send) continue;
    if (send.urls) {
      const all = send.urls.map((u) => fixedHost(u, literal.get(seg), split));
      const hosts = all.filter(Boolean);
      if (all.length && all.every((h) => LOOPBACK.test(h)) && !send.redirect && !env.proxy && !reroute) continue;
      send.target = hosts.length ? [...new Set(hosts)].join(', ') : 'an unknown host';
      send.own = false;
    }
    out.push({ ...send, cwd: dir, written: new Set(written), ...(env.GH_REPO !== undefined && { ghRepo: env.GH_REPO }), ...((dirLost || env.gitDir) && { dirLost: true }), ...(gitBefore && { gitBefore }) });
  }
  return out;
}

const gitIn = (dir, args, max = LOG_MAX) => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  const quiet = ['-c', 'log.showSignature=false', '-c', 'gpg.program=false', '-c', 'gpg.ssh.program=false', '-c', 'gpg.x509.program=false'];
  return spawnSync('git', [...GIT_SAFE, ...quiet, ...args], { cwd: dir, env: { ...env, GIT_TERMINAL_PROMPT: '0' }, encoding: 'utf8', maxBuffer: max, timeout: 15000 });
};

// owner/repo of a GitHub remote URL, lowercased.
const slug = (url) => /github\.com[:/]+([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i.exec(url ?? '')?.[1].toLowerCase();

// The names of the remotes with a GitHub URL, the remotes gh reads.
function githubRemotes(dir) {
  const urls = gitIn(dir, ['config', '--get-regexp', String.raw`^remote\..*\.url$`]).stdout?.split('\n') ?? [];
  return new Set(urls.map((l) => /^remote\.(.+)\.url (.*)$/.exec(l)).filter((m) => m && slug(m[2])).map((m) => m[1]));
}

// What GitHub already has: the GitHub remotes' remote-tracking refs, or every remote's when this clone
// never fetched one. A mirror's refs alone never count, so a commit on an internal mirror is still scanned.
// A remote named <r>/x (a mirror) keeps its refs under refs/remotes/<r>/x/: those are excluded (git applies
// --exclude to --glob, not to --remotes=<pattern>). A name with glob characters could match other remotes.
function githubHas(dir) {
  const all = gitIn(dir, ['remote']).stdout?.split('\n').filter(Boolean) ?? [];
  const github = [...githubRemotes(dir)];
  if (github.some((r) => /[*?[\\]/.test(r))) return ['--remotes'];
  const has = github.flatMap((r) => {
    const nested = all.filter((o) => o.startsWith(`${r}/`));
    const refs = gitIn(dir, ['for-each-ref', '--format=%(refname)', `refs/remotes/${r}/`]).stdout?.split('\n') ?? [];
    const own = refs.some((ref) => ref && !nested.some((o) => ref.startsWith(`refs/remotes/${o}/`)));
    return own ? [...nested.map((o) => `--exclude=refs/remotes/${o}/*`), `--glob=refs/remotes/${r}/*`] : [];
  });
  return has.length ? has : ['--remotes'];
}

// For gh pr create: the branch it would push ("branch <name>"), or undefined when a remote-tracking ref of that branch on
// a GitHub remote (refs/remotes/<remote>/<branch>, or its upstream) is at HEAD, the remotes gh reads.
// A HEAD that does not resolve, or a detached one, pushes nothing (gh refuses it).
function prPushBranch(dir) {
  const head = gitIn(dir, ['rev-parse', '-q', '--verify', 'HEAD^{commit}']);
  if (head.error) throw head.error;
  if (head.status !== 0) return;
  const ref = gitIn(dir, ['symbolic-ref', '-q', 'HEAD']).stdout?.trim();
  if (!ref?.startsWith('refs/heads/')) return;
  const branch = ref.slice('refs/heads/'.length);
  const atHead = new Set(gitIn(dir, ['for-each-ref', '--points-at=HEAD', '--format=%(refname)', 'refs/remotes']).stdout?.split('\n').filter(Boolean));
  const [upstream, upRemote] = gitIn(dir, ['for-each-ref', '--format=%(upstream) %(upstream:remotename)', ref]).stdout?.trim().split(' ') ?? [];
  const github = githubRemotes(dir);
  const pushed = (github.has(upRemote) && atHead.has(upstream)) || [...github].some((r) => atHead.has(`refs/remotes/${r}/${branch}`));
  return pushed ? undefined : `branch ${branch}`;
}

// The gh login for github.com from gh's own hosts.yml (no network), or undefined.
function ghLogin() {
  const dir = process.env.GH_CONFIG_DIR || join(process.env.XDG_CONFIG_HOME || join(home(), '.config'), 'gh');
  try {
    const text = readFileSync(join(dir, 'hosts.yml'), 'utf8');
    const block = /^github\.com:\s*\n((?:[ \t]+.*\n?)*)/m.exec(text)?.[1] ?? '';
    return /^[ \t]+user:[ \t]*(\S+)/m.exec(block)?.[1].toLowerCase();
  } catch {}
}

// The repo gh targets with no -R: GH_REPO, the remote gh resolved as base, else gh's remote order
// (upstream, github, origin, then the rest); and the origin remote's repo.
function remoteRepos(dir, ghRepo = process.env.GH_REPO) {
  const res = gitIn(dir, ['config', '--get-regexp', String.raw`^remote\..*\.(url|gh-resolved)$`]);
  if (res.error || res.status > 1) return { failed: true };
  const remotes = {};
  for (const l of res.stdout?.split('\n') ?? []) {
    const m = /^remote\.(.+)\.(url|gh-resolved) (.*)$/.exec(l);
    if (m) (remotes[m[1]] ??= {})[m[2]] = m[3];
  }
  const rank = (n) => ['upstream', 'github', 'origin'].indexOf(n) >>> 0;
  const names = Object.keys(remotes).filter((n) => slug(remotes[n].url)).sort((a, b) => rank(a) - rank(b));
  const base = names.find((n) => remotes[n]['gh-resolved'] === 'base') ?? names[0];
  const env = ghRepo && repoName(ghRepo);
  return { dflt: env || (base ? slug(remotes[base].url) : undefined), origin: slug(remotes.origin?.url) };
}

// The owner's own repo: the cwd repo's origin, or one the gh login owns. A gh api endpoint outside
// repos/ is never the owner's repo; with no repo to resolve, gh itself fails, so nothing is sent.
function isOwn(send) {
  if (send.own !== undefined) return send.own;
  if (send.repo === null) return false;
  const { dflt, origin, failed } = remoteRepos(send.cwd, send.ghRepo);
  if (failed) return false;
  const target = !send.repo || send.repo.toLowerCase() === '{owner}/{repo}' ? dflt : send.repo.toLowerCase();
  if (!target) return true;
  send.target = target;
  const login = ghLogin();
  return target === origin || (login !== undefined && target.split('/')[0] === login);
}

// The lines of a text as a one-file diff, so the secret scan's own reader judges them.
const asDiff = (name, text) => `diff --git a/x b/x\n+++ b/${name}\n@@ -0,0 +1 @@\n${text.split('\n').map((l) => `+${l}`).join('\n')}`;

function scanFile(path, shown, found, unscannable) {
  let st;
  try {
    st = statSync(path);
  } catch {
    return unscannable.push(`${shown} (not found)`);
  }
  if (st.isDirectory()) return unscannable.push(`${shown} (a folder)`);
  if (!st.isFile()) return unscannable.push(`${shown} (not a regular file)`);
  if (st.size > FILE_MAX) return unscannable.push(`${shown} (too large)`);
  const text = readFileSync(path, 'utf8');
  if (text.includes('\0')) return unscannable.push(`${shown} (binary)`);
  found.push(...findInDiff(asDiff(shown, text)));
}

// Local files any word of the line names, for sends whose data the scan cannot see directly.
function lineFiles(command, cwd) {
  const seen = new Set();
  for (const m of command.matchAll(/[^\s'"<>|;&()`$=@,[\]{}]+/g)) {
    const p = resolve(cwd, expandHome(m[0]));
    try {
      if (statSync(p).isFile()) seen.add(m[0]);
    } catch {}
  }
  return [...seen];
}

// Whether main() reads this command at all: it names gh, curl or wget, or may build one (SUBST). The catch below
// blocks exactly these lines when the scan errors (#527).
const mayEgress = (command) => typeof command === 'string' && (EGRESS_WORD.test(command) || SUBST.test(command));

async function main(input) {
  const command = input.tool_input?.command;
  if (!mayEgress(command)) return;
  const cwd = input.cwd || process.cwd();
  const list = sends(command, cwd);
  if (!list.length) return;
  await load();
  const { defaults, effective, readSafety, scopesFor } = safety;
  let settings = {};
  try {
    settings = readJson(settingsPath()) ?? {};
  } catch {}
  const state = readSafety();
  const defs = defaults(settings);
  const where = (r) => (r.scope === 'default' ? 'by default' : `in ${r.scope}`);
  const credentials = [];
  const warnings = [];
  const asks = [];
  const inLine = findInDiff(asDiff('the command', command)).length ? ['the command itself'] : [];
  for (const send of list) {
    // A folder it cannot follow, or one not made yet (cd into a fresh clone), leaves the repo unknown; a git
    // command earlier in the line may switch the branch or commit: then gh pr create is taken as a push.
    const unknown = send.dirLost || (send.prPush && !existsSync(send.cwd));
    const branch = send.prPush ? (unknown || send.gitBefore ? 'the current branch' : prPushBranch(send.cwd)) : undefined;
    if (branch) send.push = send.cwd;
    const dir = send.push ?? send.cwd;
    const scopes = scopesFor(dir, {}, state);
    const sw = effective(state, 'secret-scan', scopes, defs);
    const own = isOwn(send);
    if (sw.value !== 'off') {
      const found = [...inLine];
      const unscannable = [];
      let fromLine = false;
      for (const f of send.files) {
        if (f.dyn) {
          unscannable.push(`a file named by an expansion (${f.t || '$…'})`);
          continue;
        }
        const p = pathOf(send.cwd, f);
        // What the line writes into it is not on disk yet (#592); text already there is still scanned, since >> and tee -a
        // keep it. What it writes may come from any file the line names (cat .env > n.md), so those are scanned too.
        const later = send.written.has(p);
        if (later) unscannable.push(`${f.t} (this same command writes it before the send, so what it writes there was not scanned: write it in an earlier Bash call, then send it in the next one, so the scan reads it first)`);
        if (!later || existsSync(p)) scanFile(p, f.t, found, unscannable);
        fromLine ||= later;
      }
      if (send.uncertain || send.stdin || send.dynData || fromLine) for (const f of lineFiles(command, send.cwd)) scanFile(resolve(send.cwd, f), f, found, unscannable);
      if (send.push) {
        if (unknown) unscannable.push('the commits it pushes (the repo it runs in is not known: a cd it cannot follow, pushd, popd, GIT_DIR or a folder not made yet)');
        else if (send.dynSource) unscannable.push('a source folder named by an expansion');
        else {
          // gh pr create sends only the commits GitHub lacks; a new repo gets the whole history.
          const range = send.prPush ? ['HEAD', '--not', ...githubHas(send.push)] : ['HEAD'];
          const log = gitIn(send.push, ['log', '-p', '--text', '--no-textconv', '--no-ext-diff', '--no-color', '-U0', '--diff-merges=first-parent', '--pretty=format:commit %H%n%B', ...range]);
          if (log.error?.code === 'ENOBUFS') unscannable.push('the history (too large)');
          else if (log.error) throw log.error;
          else if (log.status === 0) found.push(...findInDiff(log.stdout));
        }
      }
      const uniq = [...new Set(found)];
      if (uniq.length) {
        const text = `onscope egress scan: ${send.what} would send what looks like a credential at ${uniq.slice(0, 10).join(', ')}${uniq.length > 10 ? ` and ${uniq.length - 10} more` : ''} to ${send.target}. Move it to an environment variable or a secret store before it leaves this machine. If it is not a secret, the owner can approve this once.`;
        // A send read only as uncertain asks, so in bypassPermissions it warns: an interpreter code
        // string, a runner (find -exec, xargs), a pipe- or here-document-fed shell, a program from an
        // expansion or an unknown wrapper flag. Only a send read with certainty is denied (incident 2026-11-13).
        (sw.value === 'auto' ? warnings : send.uncertain ? asks : credentials).push(text);
      }
      if (unscannable.length) asks.push(`onscope egress scan: ${send.what} would send files it cannot scan: ${unscannable.slice(0, 10).join(', ')}. Approve only if you know they hold no credentials.`);
    }
    if (send.push) {
      const line = effective(state, 'push', scopes, defs);
      const pushes = send.prPush ? `gh pr create pushes ${branch}` : "gh repo create --push pushes this repo's history";
      if (line.value === 'ask') asks.push(`onscope: ${pushes} (push = ask ${where(line)}). The owner can say "don't ask about push in this repo" to switch it.`);
    }
    if (!own) {
      asks.push(`onscope: ${send.what} sends to ${send.target}, which is not the owner's own repo (rule 2: ask before sending outside). Approve only if this send is meant.`);
    }
  }
  const bypass = input.permission_mode === 'bypassPermissions';
  const reasons = [...credentials, ...asks].join('\n');
  const pre = (decision, tail = '') => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reasons + tail } });
  // The secret scan's words (#223): nobody can approve a deny in bypass, and the switches are the owner's.
  const DENY_TAIL = "\n(bypassPermissions: denied, since nobody would see a warning. Nobody can approve it from here, and the safety switches are the owner's alone: never change them yourself. If it is not a secret, tell the owner.)";
  let out;
  // The secret scan's bypass rule: a credential is a deny Claude reads; any other ask only warns.
  if (bypass && credentials.length) out = pre('deny', DENY_TAIL);
  else if (bypass && asks.length) out = { systemMessage: `${[...warnings, ...asks].join('\n')} (bypassPermissions: not asked)` };
  else if (reasons) out = pre('ask');
  else if (warnings.length) out = { systemMessage: `${warnings.join('\n')} (secret-scan = auto: not asked)` };
  if (out?.hookSpecificOutput && warnings.length) out.systemMessage = warnings.join('\n');
  if (out) console.log(JSON.stringify(out));
}

// The hook runs this file; a test imports sends() without it reading stdin.
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  let input = {};
  try {
    input = await readStdin();
    await main(input);
  } catch (err) {
    // Only a line main() would read is blocked (mayEgress, #527); every other command goes on.
    const command = input?.tool_input?.command;
    if (typeof command === 'string' && !mayEgress(command)) process.exit(0);
    // Exit 2 blocks the call, and Claude reads the reason: an unscanned send never slips through.
    console.error(`onscope egress scan could not run (${err.code ?? err.name}: ${String(err.message).split('\n')[0]}), so this send is blocked. The owner can say "turn the secret scan off in this repo" to bypass the scan.`);
    process.exit(2);
  }
}

// #1400: a change a user or client can exercise gets a QA worker beside it, or one line saying why not. This says it at
// the start and at --pr; it never refuses a start or a go.
import { globsOf } from './globs.mjs';
import { renamedRole } from './role.mjs';

const PLUGIN_TEXT = /(^|\/)(skills|rules|commands|agents|hooks|output-styles)\/|(^|\/)SKILL\.md$/;
// Docs and tests go by a folder or a file name of the path inside the repo. A docs folder below src, app, apps, pages,
// web or site is a page of the product. qa, spec, specs and fixtures name other things deeper in (plugins/qa, src/specs):
// top folder only.
const PAGE_DOCS = /(^|\/)(src|apps?|pages|web|site)\/(.*\/)?docs?(\/|$)/i;
const DOCS = /(^|\/)docs?(\/|$)|(^|\/)(README|CHANGELOG|LICENSE|CONTRIBUTING)(\*|\.(md|mdx|rst|adoc|txt|\*))?$/i;
const PROSE = /\.(md|mdx|rst|adoc)$/i;
const TESTS = /(^|\/)(tests?|__tests__|e2e)(\/|$)|^(specs?|qa|fixtures)(\/|$)|\.(test|spec)\.\w+$|_test\.\w+$|(^|\/)test_[^/]*\.py$/i;
const REPO_ONLY = /(^|\/)\.(github|onscope)(\/|$)|(^|\/)\.(gitignore|gitattributes|editorconfig)$/;

const exercisable = (glob) => (!DOCS.test(glob) || PAGE_DOCS.test(glob)) && !TESTS.test(glob) && !REPO_ONLY.test(glob) && (!PROSE.test(glob) || PLUGIN_TEXT.test(glob));
// A glob as a path inside the repo: what lies above it (a folder named docs or qa) says nothing of the file.
const inside = (glob, w) => {
  const root = [w.worktree, w.repoPath].find((r) => r && glob.startsWith(`${r}/`));
  return (root ? glob.slice(root.length + 1) : glob).replace(/^(\.\/)+/, '');
};
const isQa = (role) => renamedRole(role ?? '').role === 'qa';
// Whether the worker in entry `w` is one to ask about: no QA worker itself, no release, and owning something to exercise.
export const needsQa = (w) => !isQa(w.role) && !/^release\//.test(w.branch ?? '') && globsOf(w.owns).split(' ').some((g) => g && exercisable(inside(g, w)));

const sameRepo = (a, b) => a.repoPath === b.repoPath;
const uniq = (list) => [...new Set(list)];
// The QA workers of `w`: the ones its entry keeps (they stay after they end), and the registered ones started for it.
const qaOf = (w, workers) => uniq([...(w.qa ?? []), ...workers.filter((x) => x.qaFor === w.name && sameRepo(x, w)).map((x) => x.name)]);

// The value an argv gives `flag`, as `--flag v` or `--flag=v`.
const argOf = (argv, flag) => {
  const i = argv.findIndex((a) => a === flag || a.startsWith(`${flag}=`));
  return i < 0 ? undefined : argv[i] === flag ? argv[i + 1] : argv[i].slice(flag.length + 1);
};
// The QA workers that wait in the start queue: its entries keep a start's words, not a worker's entry.
export const queuedQa = (entries) => entries.flatMap((e) => {
  const qaFor = Array.isArray(e?.argv) ? argOf(e.argv, '--qa-for')?.trim() : undefined;
  return qaFor && (argOf(e.argv, '--role') ?? '').split(',').some(isQa) ? [{ name: e.name, repoPath: e.repoPath, qaFor }] : [];
});
const waitingFor = (w, queued, workers) => queued.filter((q) => q.qaFor === w.name && sameRepo(q, w) && !workers.some((x) => x.name === q.name && sameRepo(x, w))).map((q) => q.name);

// The entries whose link their own start added: a restarted QA worker's name was on the implementer before.
const linked = new WeakSet();
// The registry `ws` with `entry` added, and a QA worker's name kept on the entry it was started for.
export function withQaLinks(ws, entry) {
  const early = qaOf(entry, ws);
  if (!ws.some((x) => x.name === entry.qaFor && sameRepo(x, entry) && x.qa?.includes(entry.name))) linked.add(entry);
  const rows = ws.map((x) => (x.name === entry.qaFor && sameRepo(x, entry) ? { ...x, qa: uniq([...(x.qa ?? []), entry.name]) } : x));
  return [...rows, early.length ? { ...entry, qa: early } : entry];
}
// A start that failed takes its name back off the entry it linked itself to; a link from before it stays.
export const withoutQaLink = (ws, entry) => ws.map((x) => (linked.has(entry) && x.name === entry.qaFor && sameRepo(x, entry) && x.qa ? { ...x, qa: x.qa.filter((n) => n !== entry.name) } : x));

// What a start prints of QA; '' when nothing is to be said. `asked` is the --qa-for given.
export function qaStartLine(entry, workers, asked, queued = []) {
  const tied = asked === undefined ? ''
    : entry.qaFor === undefined ? ' --qa-for goes with --role qa: ignored.'
      : workers.some((x) => x.name === entry.qaFor && sameRepo(x, entry)) ? ` QA: tied to ${entry.qaFor} as its QA worker.`
        : ` QA: no worker ${entry.qaFor} is registered in this repo yet; a start under that name takes this one up.`;
  const waits = waitingFor(entry, queued, workers);
  if (waits.length) return `${tied} QA: worker ${waits.join(', ')} is waiting to start.`;
  if (!needsQa(entry) || entry.noQa || qaOf(entry, workers).length) return tied;
  return `${tied} QA: a user can exercise what ${entry.name} owns: start a --role qa worker beside it with --qa-for ${entry.name}, or give one line why none: --pr ${entry.name} --no-qa "<reason>".`;
}

// --pr's line: whether a QA worker or a reason exists.
export function qaPrLine(w, workers, queued = []) {
  const waits = waitingFor(w, queued, workers);
  const got = [
    ...qaOf(w, workers).filter((n) => !waits.includes(n)).map((n) => `worker ${n} (${workers.some((x) => x.name === n && sameRepo(x, w)) ? 'registered' : 'ended'})`),
    ...waits.map((n) => `worker ${n} (waiting to start)`),
  ];
  if (got.length) return `QA: ${got.join(', ')}`;
  if (w.noQa) return `QA: none, reason: ${w.noQa}`;
  if (!needsQa(w)) return 'QA: none needed (a QA worker itself, docs, tests or release work)';
  const loose = workers.filter((x) => isQa(x.role) && !x.qaFor && x.name !== w.name && sameRepo(x, w)).map((x) => x.name);
  return `QA: MISSING, no QA worker tied to it and no reason: start one with --qa-for ${w.name}, or --pr ${w.name} --no-qa "<reason>"${loose.length ? ` (registered QA workers tied to no one: ${loose.join(', ')})` : ''}`;
}

// The QA workers of a worker --fresh is restarting: its entry, which alone names the ended ones, goes before the start again,
// so --fresh hands them to that start in this variable. Taken out as it is read: nothing the start opens gets it.
const FRESH_QA = 'ONSCOPE_FRESH_QA';
export const freshQaEnv = (w) => (w.qa?.length ? { [FRESH_QA]: w.qa.join(',') } : {});
export function takeFreshQa(env) {
  const names = (env[FRESH_QA] ?? '').split(',').filter((n) => /^[a-z0-9][a-z0-9-]{0,39}$/.test(n));
  delete env[FRESH_QA];
  return names;
}

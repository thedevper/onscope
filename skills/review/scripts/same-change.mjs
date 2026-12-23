// Does a review of one head still stand on another, after a rebase (#1279)? Fetch first; the script reads only.
//   node same-change.mjs <reviewed head> <new head> --base <ref>
// The heads are full commit ids; <ref> is the branch the review diffed against, by a name that means one ref.
// Prints one line: `review stands: …` (exit 0) or `review again: <reason>` (exit 3). Exit 2: a read failed or
// the call is wrong, which is never "stands".
// A head's change is what differs from its merge-base with <base>. The review stands only when
//   - both changes are the same files with the same modes and the same blob ids before and after. That is
//     stricter than an equal `git patch-id --stable`, which misses binary files, modes and submodules;
//   - the new head contains <base> as it is now, and adds to it either one non-merge commit (a squash) or the
//     reviewed commits one for one: no merge, the same message, the same files, modes and blobs in each;
//   - <base> never held a commit of the change that it has since dropped, read from this clone's reflog of
//     <base>, which must reach back past the reviewed head's commit;
//   - no commit <base> gained since the reviewed head's merge-base touched a file of the change, a file a
//     changed file names by a relative path, a test of a changed file (its file name ends in that file's name,
//     or it names it) or a file a changed test names.
// Names are matched as text, without extensions, on the side of "review again". Not seen: a base change to a
// file reached through two imports, through an alias or package name that does not end in the file's name, or
// by a path built from pieces. The full test run on the new head is the layer for that.
import { spawnSync } from 'node:child_process';
import { posix } from 'node:path';
import { GIT_SAFE } from '../../../scripts/safety-lines.mjs';

const usage = 'usage: same-change.mjs <reviewed head, full commit id> <new head, full commit id> --base <ref>';
const args = process.argv.slice(2);
const at = args.indexOf('--base');
const [base] = at < 0 ? [] : args.splice(at, 2).slice(1);
const [reviewed, next] = args;
const FULL_ID = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
if (args.length !== 2 || !base || base.startsWith('-') || !args.every((a) => FULL_ID.test(a))) {
  console.error(usage);
  process.exit(2);
}

// Objects and history as they are: no refs/replace entry, graft file or GIT_DIR from the caller's shell.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_(DIR|WORK_TREE|COMMON_DIR|OBJECT_DIRECTORY|INDEX_FILE|NAMESPACE)$/.test(k)));
Object.assign(env, { GIT_GRAFT_FILE: '/dev/null', LC_ALL: 'C' });
const git = (...a) => spawnSync('git', [...GIT_SAFE, '-c', 'core.warnAmbiguousRefs=true', '--no-replace-objects', '--literal-pathspecs', ...a], { encoding: 'utf8', env, maxBuffer: 256 << 20 });
const fail = (what, r) => {
  console.error(`same-change: git ${what}: ${r.stderr?.trim() || r.error?.message || `exit ${r.status}`}`);
  process.exit(2);
};
const again = (reason) => {
  console.log(`review again: ${reason}`);
  process.exit(3);
};
const read = (...a) => {
  const r = git(...a);
  if (/ambiguous/.test(r.stderr ?? '') && /refname/.test(r.stderr)) again(`a name git reads in two ways (${r.stderr.trim().split('\n')[0]})`);
  if (r.status !== 0) fail(a.join(' '), r);
  // Names that are not UTF-8 decode to the same U+FFFD, so two files would be read as one.
  if (r.stdout.includes('\uFFFD')) again('a file name or message that is not UTF-8');
  return r.stdout;
};
const isAncestor = (a, b) => {
  const r = git('merge-base', '--is-ancestor', a, b);
  if (r.status !== 0 && r.status !== 1) fail(`merge-base --is-ancestor ${a} ${b}`, r);
  return r.status === 0;
};

if (read('rev-parse', '--is-shallow-repository').trim() !== 'false') again('shallow clone, so the history cannot be read whole');
const commit = (ref) => read('rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`).trim();
const [oldTip, newTip] = [reviewed, next].map((id) => {
  if (commit(id) !== id) fail(`rev-parse ${id}`, { stderr: 'not a commit id' });
  return id;
});
const full = read('rev-parse', '--verify', '--symbolic-full-name', '--end-of-options', base).trim();
if (!full.startsWith('refs/')) again(`${base} is not a branch or ref name, so its earlier values cannot be read`);
const baseTip = commit(full);

const mergeBase = (tip) => {
  const r = git('merge-base', '--all', baseTip, tip);
  if (r.status === 1) again(`no history in common with ${base}`);
  if (r.status !== 0) fail(`merge-base ${base} ${tip}`, r);
  const all = r.stdout.trim().split('\n');
  if (all.length > 1) again(`more than one merge-base with ${base}`);
  return all[0];
};
const oldBase = mergeBase(oldTip);
// A base that was force-pushed may have held, at review time, commits that now read as part of the change on both
// sides, though the review never saw them. This clone's reflog of <base> holds its earlier values.
const reflog = read('log', '-g', '--date=unix', '--format=%H %gd', '--no-show-signature', '--end-of-options', full, '--')
  .split('\n').filter(Boolean).map((l) => ({ id: l.split(' ')[0], at: Number(/@\{(\d+)\}$/.exec(l)?.[1]) }));
for (const was of new Set(reflog.map((e) => e.id))) {
  if (isAncestor(was, baseTip)) continue;
  const r = git('merge-base', was, oldTip);
  if (r.status === 1) continue;
  if (r.status !== 0) fail(`merge-base ${was} ${oldTip}`, r);
  if (!isAncestor(r.stdout.trim(), baseTip)) again(`${base} once held commits of this change and was rewritten`);
}
const committed = Number(/^committer .* (\d+) [+-]\d{4}$/m.exec(read('cat-file', 'commit', oldTip))?.[1]);
const oldest = reflog.at(-1);
if (!oldest || !(oldest.at <= committed) || !isAncestor(oldest.id, oldBase)) again(`this clone's reflog of ${base} does not reach back past the review`);
const newBase = mergeBase(newTip);

// path → "<old mode> <new mode> <old blob> <new blob> <status>". A rename is a delete and an add.
const rawDiff = (from, to) => read('diff-tree', '-r', '-z', '--no-renames', '--no-abbrev', '--ignore-submodules=none', from, to);
const change = (from, to) => {
  const fields = rawDiff(from, to).split('\0');
  const files = new Map();
  for (let i = 0; i + 1 < fields.length; i += 2) files.set(fields[i + 1], fields[i].slice(1));
  return files;
};
const before = change(oldBase, oldTip);
const after = change(newBase, newTip);
if (!before.size || !after.size) again('an empty change');
for (const path of new Set([...before.keys(), ...after.keys()])) {
  if (before.get(path) !== after.get(path)) again(`the change differs in ${path}`);
}
if (!isAncestor(baseTip, newTip)) again(`the new head does not contain ${base}`);

// The net change hides a commit that adds a file and one that removes it, and both reach the base on a merge
// that keeps the commits.
const commits = (tip) => read('rev-list', '--reverse', '--topo-order', '--parents', `${baseTip}..${tip}`, '--')
  .split('\n').filter(Boolean).map((l) => l.split(' '));
const newCommits = commits(newTip);
if (newCommits.length !== 1 || newCommits[0].length !== 2) {
  const oldCommits = commits(oldTip);
  const whole = ([id, parent]) => {
    const object = read('cat-file', 'commit', id);
    return `${object.slice(object.indexOf('\n\n'))}\0${rawDiff(parent, id)}`;
  };
  const same = newCommits.length === oldCommits.length
    && newCommits.every((c, i) => c.length === 2 && oldCommits[i].length === 2 && whole(c) === whole(oldCommits[i]));
  if (!same) again('the new head is neither one commit on the base nor the reviewed commits one for one');
}

// Every path any gained commit touched, so a change the base later undid counts too.
const gained = new Set(read('log', '--format=', '--name-only', '-z', '--no-renames', '--no-relative', '--diff-merges=separate', '--no-show-signature',
  '--ignore-submodules=none', `${oldBase}..${baseTip}`, '--').split('\0').map((p) => p.replace(/^\n+/, '')).filter(Boolean));

const blob = (rev, path) => {
  const r = git('cat-file', 'blob', `${rev}:${path}`);
  return r.status === 0 ? r.stdout : null;
};
const files = [...after.keys()];
for (const path of files) if (gained.has(path)) again(`${base} gained a commit that touches ${path}`);

// Any quoted relative path counts, so import(), require.resolve and a test's mock are read too.
const RELATIVE = /(['"`])(\.\.?(?:\/[^'"`\n?#]*)?)(?:[?#][^'"`\n]*)?\1/g;
const bare = (p) => p.replace(/(\.d)?\.[^./]+$/, '');
const imports = (text, from, target) => [...text.matchAll(RELATIVE)].some(([, , spec]) => {
  const to = posix.join(posix.dirname(from), spec).replace(/\/$/, '');
  return [to, bare(to)].some((t) => target === t || bare(target) === t || bare(target) === posix.join(t, 'index'));
});
// A test also names a file it runs rather than imports: by its file name, or without the extension.
const names = (text, from, target) => {
  const stem = bare(posix.basename(target)).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return imports(text, from, target) || text.includes(posix.basename(target))
    || (stem !== '' && new RegExp(`[/'"\`]${stem}(\\.[\\w.]+)?['"\`]`).test(text));
};
const isTest = (p) => /(^|\/)(tests?|__tests__|specs?)\//i.test(p) || /(\.(test|spec)\.|_test\.|(^|\/)test_)[^/]*$/i.test(p);
const nameOf = (p) => posix.basename(p).replace(/^test_/, '').replace(/([._](test|spec))?(\.[^.]+)?$/, '');

for (const path of files) {
  if (!/^\d+ 100/.test(after.get(path))) continue; // deleted, a symlink or a submodule: nothing to read
  const text = blob(newTip, path) ?? fail(`cat-file blob ${newTip}:${path}`, { stderr: 'unreadable' });
  const uses = isTest(path) ? names : imports;
  const hit = [...gained].find((g) => uses(text, path, g));
  if (hit) again(`${base} gained a commit that touches ${hit}, which ${path} names`);
}
for (const test of [...gained].filter(isTest)) {
  const text = blob(baseTip, test) ?? blob(oldBase, test) ?? '';
  const of = files.find((f) => `-${nameOf(test)}`.endsWith(`-${nameOf(f)}`) || names(text, test, f));
  if (of) again(`${base} gained a commit that touches ${test}, a test of ${of}`);
}

console.log(`review stands: the same change to ${files.length} file${files.length === 1 ? '' : 's'} at ${newTip.slice(0, 12)} as at ${oldTip.slice(0, 12)}, and ${base} gained nothing it touches, tests or names`);

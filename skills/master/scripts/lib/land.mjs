// worker.mjs --land: the steps after a worker's merge report.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { readRegistry } from '../registry.mjs';
import { changedLines, firstDifference, mergeTree, defaultBase, git, mainTree, uncommitted } from './worktrees.mjs';
import { TAIL_BYTES } from '../../../../scripts/lib/wake.mjs';
import { withLock } from '../../../../scripts/lib/lock.mjs';
import { APPROVALS_FILE, entries as transcriptEntries, record as recordApproval, sameTask } from './approve.mjs';
import { landTask } from './ship.mjs';
import { JUDGED, WATCH } from '../../../../scripts/lib/judge-merges.mjs';

// What worker.mjs holds and these use, set by the call below: this file never imports worker.mjs back.
let afterMerge, D, fail, JOBS_SAID, jobsDone, latestGo, originOf, plain, seenAt, SELF, setReady;
export const landWith = (worker) => {
  ({ afterMerge, D, fail, JOBS_SAID, jobsDone, latestGo, originOf, plain, seenAt, SELF, setReady } = worker);
  return land;
};

// #1278: --land <name>: the steps after a worker's merge report, in one call: a commit on origin's default branch brought
// exactly the reviewed change, no later one took it back out (later commits are listed), the main clone is fast-forwarded, then --reported and --end run as their own commands, with
// their own checks. Everything is read before anything changes, and any doubt ends nothing.
function land(name) {
  const w = (readRegistry().workers ?? []).find((x) => x.name === name);
  if (!w) fail(`no worker named ${name}`);
  let unspent = '';
  const no = (why) => fail(`${name} was not landed: ${why}${unspent}. Nothing was ended`);
  const { go, spent, why } = latestGo(w);
  if (why) no(why);
  // #1305: the guard spends a go on the merge push it sees, never on one inside a merge script. So an unspent go is no
  // refusal by itself: the reads below say whether the reviewed change is on origin's default branch, and only then is
  // the go spent here. A judged go's deploy watch (--after-merge) starts from the guard's own spend: refused, as before.
  if (!spent && go.deploys === JUDGED) no(`its go ${go.id} is not spent, so no merge went through on it`);
  if (!spent) unspent = ` (its go ${go.id} is not spent either: the guard saw no merge push on it)`;
  if (go.reverts) no(`its merge was rolled back (${go.id} reverts ${go.reverts})`);
  if (go.deploys === JUDGED && !transcriptEntries(join(D, APPROVALS_FILE)).some((r) => r?.worker === name && r.kind === WATCH && r.carried === go.id && r.result === 'healthy')) no(`the judge gave its go and no watch of the deploy ended healthy: run ${afterMerge(name)} first`);
  let main;
  let ref;
  let merged;
  // The merge's time, for a hold set before it. The commit's own date is read only for a merge the guard did not see (by hand, by a
  // script): the worker can write that date, and on a merge it did see nothing was held between the go and it.
  let when = go.at;
  let note = '';
  try {
    main = mainTree(w.repoPath ?? w.worktree);
    const at = (...args) => git(['-C', main, ...args]);
    const def = defaultBase(main);
    if (def.failed) no(`git fetch origin failed (${def.failed})`);
    if (def.note || !def.ref.startsWith('origin/')) no(`origin's default branch could not be told (${def.note.trim() || def.ref})`);
    ref = def.ref;
    // The PR's own change: from its merge base, or the one the go recorded when the reviewed commits are on the default
    // branch themselves (a fast-forward, a merge commit). Compared by its changed lines (#1387: changedLines).
    const from = at('merge-base', go.head, ref);
    const held = from === go.head;
    const base = held ? go.mergeBase : from;
    if (!base) no(`${go.head.slice(0, 12)} is on ${ref} already and its go names no merge base to read the PR's change from: check it by hand`);
    const own = changedLines(main, base, go.head);
    const files = [...own.keys()];
    if (!files.length) no(`the reviewed head ${go.head.slice(0, 12)} changes no file against ${base.slice(0, 12)}`);
    const merge = (under, ours, theirs) => {
      try {
        return mergeTree(main, under, ours, theirs);
      } catch (err) {
        return no(`git could not tell where the change is: git merge-tree failed (${plain(String(err.reason ?? err.message).split('\n')[0])}); it needs git 2.40 or newer`);
      }
    };
    // Equal lines do not say where they are: the commit must also be the reviewed head merged into its parent. On the
    // PR's own base that merge is the reviewed tree, so no merge-tree is run.
    const placed = (c) => {
      const tree = at('rev-parse', `${c}^{tree}`);
      if (at('rev-parse', `${c}^1`) === at('rev-parse', base)) return tree === at('rev-parse', `${go.head}^{tree}`);
      const m = merge(base, `${c}^1`, go.head);
      return !m.conflicts.length && m.tree === tree;
    };
    const differs = (c) => firstDifference(own, changedLines(main, `${c}^1`, c)) || (placed(c) ? '' : 'its tree is not the reviewed head merged into its parent');
    const line = at('log', '--first-parent', '--format=%H %T %s', `${base}..${ref}`).split('\n').filter(Boolean).reverse().map((l) => { const [c, tree, ...subject] = l.split(' '); return [c, tree, subject.join(' ')]; }); // oldest first
    const names = (list) => `${list.slice(0, 5).map(plain).join(', ')}${list.length > 5 ? ` and ${list.length - 5} more` : ''}`;
    if (held && line.some(([c]) => c === go.head)) merged = go.head;
    else if (held) {
      // A merge commit: the oldest one on the default branch that holds the head, and it brought the PR's change alone.
      const by = at('rev-list', '--first-parent', '--ancestry-path', `${go.head}..${ref}`).split('\n').at(-1);
      const not = differs(by);
      if (not) no(`the merge commit ${by.slice(0, 12)} did not bring exactly the PR's change (${plain(not)}): compare them by hand`);
      merged = by;
    } else {
      const tree = at('rev-parse', `${go.head}^{tree}`);
      const same = line.filter(([, x]) => x === tree).map(([c]) => c);
      if (same.length) {
        // A squash changes exactly what the PR does; a rebase leaves only the PR's own commits before it. Anything else
        // that landed in between is undone by the reviewed tree, which never held it.
        const others = (c) => (differs(c) ? at('cherry', go.head, c, from).split('\n').filter((l) => l.startsWith('+ ') && l.slice(2) !== c).map((l) => at('log', '-1', '--format=%h %s', l.slice(2))) : []);
        merged = same.find((c) => !others(c).length);
        if (!merged) no(`${names(others(same[0]))} landed before its merge ${same[0].slice(0, 12)} and the reviewed head never held it, so this merge may have undone it: tell the owner, and have ${name} send the fix`);
      } else {
        // #1387: main moved between the review and the merge. The newest commit that changes the same files by the same lines.
        const sameFiles = (c) => git(['-C', main, 'diff-tree', '-r', '-z', '--no-renames', '--name-only', '--ignore-submodules=none', `${c}^1`, c], true).split('\0').filter(Boolean).join('\0') === files.join('\0');
        merged = line.findLast(([c]) => sameFiles(c) && !differs(c))?.[0];
        if (!merged) {
          const named = go.pr && line.findLast(([, , subject]) => subject.endsWith(`(#${go.pr})`))?.[0];
          const why = named ? `its merge ${named.slice(0, 12)} (#${go.pr}) did not bring exactly the PR's change (${plain(differs(named))})` : `no commit in ${from.slice(0, 12)}..${ref} has the tree of the reviewed head ${go.head.slice(0, 12)} or its changed lines`;
          no(`${why}: compare them by hand`);
        }
      }
    }
    if (!spent) when = new Date(Math.max(Date.parse(go.at), 1000 * Number(at('log', '-1', '--format=%ct', merged)))).toISOString();
    const after = (...paths) => git(['-C', main, '--literal-pathspecs', 'log', '--first-parent', '--format=%h %s', `${merged}..${ref}`, ...paths]).split('\n').filter(Boolean);
    // A later commit on the same files is no reason to refuse (#1387), unless it took the change, or part of it, back out:
    // merging the merged change into the default branch again then changes a file, or the file is deleted. A file that
    // conflicts has later edits on the same lines, which this cannot judge: named, to be read.
    const touched = after('--', ...files);
    let edited = [];
    if (touched.length) {
      const has = (rev) => new Set(git(['-C', main, '--literal-pathspecs', 'ls-tree', '-r', '-z', '--full-tree', '--name-only', rev, '--', ...files], true).split('\0').filter(Boolean));
      const [now, then] = [ref, merged].map(has);
      // A commit that is not the whole change by itself (a fast-forward, a rebase) is judged from the PR's base.
      const again = merge(differs(merged) ? base : `${merged}^1`, ref, merged);
      edited = files.filter((f) => again.conflicts.includes(f));
      const back = git(['-C', main, '--literal-pathspecs', 'diff-tree', '-r', '-z', '--no-renames', '--name-only', '--ignore-submodules=none', ref, again.tree, '--', ...files], true).split('\0').filter(Boolean);
      const gone = files.filter((f) => (then.has(f) && !now.has(f)) || (back.includes(f) && !edited.includes(f)));
      if (gone.length) no(`later commit${touched.length > 1 ? 's' : ''} on ${ref} took the change, or part of it, back out of ${names(gone)}, or deleted it: ${names(touched)}: read them first`);
      note += `later on ${ref}, on its files: ${names(touched)}\n`;
    }
    if (edited.length) note += `later commits edit the same lines of ${names(edited)}: check they kept the change\n`;
    const later = after().filter((c) => !touched.includes(c));
    if (later.length) note += `later on ${ref}, on other files: ${names(later)}\n`;
    const dirty = uncommitted(main);
    if (dirty.length) no(`the main clone ${main} has ${dirty.length} uncommitted file${dirty.length > 1 ? 's' : ''} (${dirty.slice(0, 3).join(', ')})`);
    const on = at('branch', '--show-current');
    // #1346: a local branch of another name is as good when its upstream is that very ref.
    if (on !== ref.slice('origin/'.length) && !(on && at('for-each-ref', '--format=%(upstream)', `refs/heads/${on}`) === `refs/remotes/${ref}`)) no(`the main clone ${main} is on ${on || 'no branch'}, not ${ref.slice('origin/'.length)} or a branch that tracks ${ref}`);
    // A branch ahead of the ref would pass the ff merge below as "already up to date", and a diverged one fail it after the go is spent.
    if (at('rev-list', '--count', `${ref}..HEAD`) !== '0') no(`the main clone ${main} is on ${on}, which has commits ${ref} does not`);
    // Spent before anything moves, so the go cannot carry one more push. Read again under the lock the guard spends it in,
    // and recorded as the guard's own spend is (via broker: no decision of the owner's, lastDecision).
    if (!spent) {
      const changed = withLock(join(D, APPROVALS_FILE), () => {
        const now = latestGo(w);
        if (now.go?.id !== go.id) return 'a newer go was recorded while it read';
        if (now.spent) return `the guard spent ${go.id} while it read`;
        recordApproval(D, { at: new Date().toISOString(), worker: name, id: `${Date.now()}-${process.pid}`, kind: 'request', what: `merge ${merged.slice(0, 12)} on ${ref}, pushed out of the guard's sight`, decision: 'allow', by: 'master', via: 'broker', proof: 'go-merge', carried: go.id });
        return '';
      });
      unspent = '';
      if (changed) no(`${changed}: run --land again`);
      unspent = ` (its go ${go.id} is spent now: one more push needs a new go, --land does not)`;
      note += `its go ${go.id} was not spent by a push the guard saw (a merge script), so it is spent now\n`;
    }
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
    git(['-C', main, 'merge', '-q', '--ff-only', ref], false, 120_000, env); // the owner's own config: a filter such as LFS needs it
  } catch (err) {
    no(String(err.stderr || err.message).trim().split('\n')[0].slice(0, 300));
  }
  process.stdout.write(`${name}'s merge is ${merged.slice(0, 12)} on ${ref}, with the change of the reviewed head ${go.head.slice(0, 12)}; ${main} is at ${ref}\n${note}`);
  // #1327: merged, so the ship questions about that branch are over. Any other of its name stays open, and so does one held since the merge.
  // #1201: a hold set since the go and before a merge the guard did not see (`when`) goes with it, and is said.
  let wasHeld;
  const isHeld = (x) => sameTask(x, seenAt(w, { pr: go.pr })) && ((x.own ?? []).includes(go.branch ?? w.branch) || (go.pr !== undefined && x.ready?.pr === go.pr)) && Date.parse(x.heldAt) >= Date.parse(go.at) && Date.parse(x.heldAt) < Date.parse(when);
  const left = setReady((tasks) => landTask((wasHeld = tasks.filter(isHeld), tasks), { repoPath: w.repoPath, github: originOf(w.repoPath), branch: go.branch ?? w.branch, pr: go.pr, at: go.at, merged: when })).filter((x) => sameTask(x, seenAt(w)));
  if (wasHeld.length) process.stdout.write(`it was on hold when it was merged, out of the guard's sight: ${wasHeld.map((x) => `${x.id} ("${plain(x.line || 'held')}", held ${x.heldAt})`).join(', ')}: tell the owner\n`);
  if (left.length) process.stdout.write(`still open under its name, for work not merged: ${left.map((x) => `${x.id} ("${plain(x.line || 'held')}")`).join(', ')}\n`);
  process.stdout.write(jobsDone(w, `merged as ${merged.slice(0, 12)}`, go.at));
  for (const step of ['--reported', '--end']) {
    const r = spawnSync(process.execPath, [SELF, step, name], { encoding: 'utf8', maxBuffer: 2 * TAIL_BYTES, env: { ...process.env, [JOBS_SAID]: '1' } });
    process.stdout.write(step === '--end' ? r.stdout ?? '' : '');
    process.stderr.write(r.stderr ?? '');
    if (r.status !== 0) fail(`${step} ${name} failed (${r.error?.message ?? `exit ${r.status}`}): run it by hand`);
  }
  process.exit(0);
}

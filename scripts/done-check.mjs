#!/usr/bin/env node
// #641: one tree runs a check once on this machine. The uses:
//   node scripts/done-check.mjs [-C <dir>] [-- <command…>]     (default command: npm test)
//     A worker's done-check. On a clean worktree (no change, no untracked file) whose tree has a passing record of the
//     same command, it says so and runs nothing. Otherwise it runs the command in <dir> with no git repo variables in
//     its env (GIT_DIR and the other repo-locating ones), and when the worktree was clean before and is clean on the same tree after, appends the outcome to the
//     ledger (scripts/lib/tested-trees.mjs). A dirty worktree runs as before and records nothing. Exits as the command, or 128+N when done-check itself was stopped by signal N.
//   node scripts/done-check.mjs [-C <dir>] --tested <rev> [--base <rev>] [-- <command…>]
//     The master's read. Exit 0 and one line when <rev>'s tree passed the command, or when <base>'s tree passed it and
//     <rev> differs from <base> only in version fields and release notes (a release PR on a checked main). Exit 1 and
//     one line why when it must run: no record, a newer failed record, an unreadable ledger, or another difference.
//     Exit 2 on a usage error.
//   node scripts/done-check.mjs [-C <dir>] --ci
//     The full npm test by GitHub's CI (#1323): waits for the pull request's run of the pushed, clean HEAD (at most
//     ONSCOPE_CI_WAIT_S seconds, 2700 when unset; a bad value is a usage error), runs here only the tests that run skipped, and records the tree as passed
//     by that run. Exit 1 when CI or a test here failed, with the failed tests; exit 3, recording nothing, when CI cannot
//     vouch for this tree (lib/ci-run.mjs says when): then the full run here, with no --ci, is the way on.
//     A --ci record passes, here and for --tested, only after GitHub is read again for its run, head and tree, and when no
//     newer CI run of that head is red. A red run here of the same tree is named beside the pass, not a veto; what the
//     record says ran here is the worker's own word.
//   node scripts/done-check.mjs [-C <dir>] --mutant <label> [-- <command…>]
//     A mutation probe (#821): on a worktree whose only change is one mutant (an edit to tracked files, uncommitted),
//     runs the command and appends {tree, head, label, diff, exit} to <git common dir>/onscope-mutation-probe, the tree
//     being HEAD's, so `worker.mjs --checks` can total the mutants run on the head. Exit 0 is a mutant that survived.
//     A run that could not start, was stopped by a signal or timed out (exit 124, or 129-159) is not recorded (#898).
// The check's output is passed through as it runs and read for node --test's totals, kept in the record (#821).
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:os';
import { resolve } from 'node:path';
import { GATE, endedRun, failures, gateRepo, localRuns, neededHere, patient, readRun, shownHere, testSources, unread, verify } from './lib/ci-run.mjs';
import { changes, ciOnly, cleanEnv, git, hidesEdits, isClean, ledgerPath, mutantsOf, newestRun, record, recordCi, recordMutant, redHere, releaseOnly, totals, treeOf } from './lib/tested-trees.mjs';

const argv = process.argv.slice(2);
const dash = argv.indexOf('--');
const opts = dash < 0 ? argv : argv.slice(0, dash);
const cmd = dash < 0 ? ['npm', 'test'] : argv.slice(dash + 1);
const usage = (why) => {
  console.error(`done-check: ${why}. Usage: done-check.mjs [-C <dir>] [--ci | --tested <rev> [--base <rev>] | --mutant <label>] [-- <command…>]`);
  process.exit(2);
};
const o = {};
for (let i = 0; i < opts.length; i += 2) {
  if (opts[i] === '--ci' && !o.ci) {
    o.ci = true;
    i--; // it takes no value
    continue;
  }
  const k = { '-C': 'dir', '--tested': 'tested', '--base': 'base', '--mutant': 'mutant' }[opts[i]];
  if (!k || opts[i + 1] === undefined || o[k] !== undefined) usage(`unknown, repeated or empty option ${opts[i]}`);
  o[k] = opts[i + 1];
}
if (!cmd.length) usage('no command after --');
if (o.base && !o.tested) usage('--base needs --tested');
if (o.mutant !== undefined && (o.tested || !o.mutant.trim())) usage('--mutant needs a label and no --tested');
if (o.ci && (o.tested || o.mutant !== undefined || cmd.join(' ') !== GATE.command)) usage(`--ci stands for ${GATE.command} alone, with no --tested or --mutant`);
const waitS = process.env.ONSCOPE_CI_WAIT_S ?? '2700';
// Past 2147483 s a timer fires at once.
if (o.ci && !(Number(waitS) > 0 && Number(waitS) <= 2147483)) usage(`ONSCOPE_CI_WAIT_S=${JSON.stringify(waitS)} is not a number of seconds from above 0 to 2147483`);
const dir = resolve(o.dir ?? '.');
// The key names the folder too: a check in a subfolder is not the check at the top.
let prefix = '';
try {
  prefix = git(dir, 'rev-parse', '--show-prefix').replace(/\/$/, '');
} catch (e) {
  usage(`${dir} is no git worktree (${String(e.stderr || e.message).trim().split('\n')[0]})`);
}
if (o.ci && prefix) usage('--ci runs at the top of the worktree');
const command = prefix ? `cd ${prefix} && ${cmd.join(' ')}` : cmd.join(' ');
const short = (t) => t.slice(0, 7);
const tree = (rev) => {
  try {
    return treeOf(dir, rev);
  } catch {
    usage(`${rev} is no commit in ${dir}`);
  }
};
// The newest record of tree t and command, or null; an unreadable ledger (a folder, no read permission) is named and
// read as no record, so the check runs.
const newest = (t) => {
  try {
    return newestRun(dir, t, command);
  } catch (e) {
    console.log(`done-check: cannot read the ledger (${e.code ?? e.message}); read as no record.`);
    return null;
  }
};
// The newest record of tree t when it passed; a passing record is the one reason to run nothing.
// A --ci record is read as the run it names says on GitHub now: exit 0, or null (no record) when that is no full pass.
const proven = async (t) => {
  const r = newest(t);
  if (!r?.ci) return r;
  try {
    await verify(dir, r);
    return { ...r, exit: 0, by: `CI run ${r.ci.run}, read again now; the tests it skipped ran on the worker's machine by its own record${redHere(dir, t, command)}` };
  } catch (e) {
    console.log(`done-check: a record by CI run ${r.ci.run} does not count: ${e.message}.`);
    return null;
  }
};
const passed = async (t) => {
  const r = await proven(t);
  if (r?.exit === 0) console.log(`done-check: ${command} passed on tree ${short(t)} at ${r.time} (head ${short(r.head ?? '')}${r.by ? `; ${r.by}` : ''}); not run again.`);
  return r;
};

if (o.tested) {
  if (o.tested.startsWith('-') || o.base?.startsWith('-')) usage('a revision cannot start with -');
  const t = tree(o.tested);
  const r = await passed(t);
  if (r?.exit === 0) process.exit(0);
  if (r) {
    console.log(`done-check: the newest ${command} on tree ${short(t)} failed (exit ${r.exit} at ${r.time}); run it.`);
    process.exit(1);
  }
  if (o.base) {
    const bt = tree(o.base);
    const br = await proven(bt);
    if (br?.exit === 0 && releaseOnly(dir, o.base, o.tested)) {
      console.log(`done-check: tree ${short(t)} differs from ${o.base} (${command} passed on tree ${short(bt)} at ${br.time}${br.by ? `; ${br.by}` : ''}) only in version fields and release notes; not run again.`);
      process.exit(0);
    }
  }
  console.log(`done-check: no passing ${command} for tree ${short(t)}${o.base ? ` nor a release-only diff from a passed ${o.base}` : ''}; run it.`);
  process.exit(1);
}

let child; // the check running now
let stoppedBy = null; // the signal that stopped done-check itself (#915 6)
// The command with its output passed through and read for its totals; resolves to {exit, signal, error, counts}.
async function runCheck(argv = cmd, seen = () => {}) {
  for (const out of [process.stdout, process.stderr]) out.on('error', () => {}); // a reader that left (| head) does not stop the run or its record
  child = spawn(argv[0], argv.slice(1), { cwd: dir, env: cleanEnv(), stdio: ['inherit', 'pipe', 'pipe'] });
  // #915 6: done-check stopped by a signal while the check runs passes it on, so the check does not run on as an
  // orphan; the run is not recorded, whatever the check then exits with, and done-check exits 128+N as a process
  // stopped by that signal reads. A signal after the check ended (during the pipe drain or the record write) has
  // no check to stop: the listener is gone after its first call, so the signal is sent again and takes its default
  // action, which stops done-check as it would have been stopped with no listener (#973 3).
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP', 'SIGQUIT']) {
    process.removeAllListeners(sig); // --ci runs two checks in turn: one listener, for the one running
    process.once(sig, () => {
      if (child.exitCode !== null || child.signalCode !== null) return void process.kill(process.pid, sig);
      stoppedBy = sig;
      child.kill(sig);
    });
  }
  const sums = totals();
  for (const [from, to] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
    from.setEncoding('utf8'); // whole characters: a chunk may end inside the ℹ of a totals line
    from.on('data', (b) => {
      to.write(b);
      seen(b);
      if (from === child.stdout) sums.add(b);
    });
  }
  // The check ends at its own exit: 'close' would also wait for a process it left running that still holds the
  // pipes (a daemon, a `sleep &`). After the exit, what is already in the pipes is read for up to a second, then they
  // are let go, as spawnSync with inherited stdio did.
  return new Promise((done) => {
    child.on('error', (error) => done({ exit: 1, error, counts: null }));
    child.on('exit', (status, signal) => {
      const finish = () => {
        clearTimeout(timer);
        child.stdout.destroy();
        child.stderr.destroy();
        done({ exit: status ?? 1, signal, counts: sums.result() }); // a signal is a failure
      };
      const timer = setTimeout(finish, 1000);
      child.on('close', finish);
    });
  });
}
// Exit once our own output is out: on macOS a write to a pipe is async, and process.exit would cut the check's tail.
async function end(code) {
  for (const out of [process.stdout, process.stderr]) await new Promise((r) => out.write('', r));
  process.exit(stoppedBy ? 128 + constants.signals[stoppedBy] : code);
}
// The mutant: the worktree's diff from HEAD, staged or not, and its hash; null when the files equal HEAD's.
const untracked = () => changes(dir).some((l) => l.startsWith('??'));
const diffHash = () => {
  const d = git(dir, 'diff', 'HEAD', '--no-ext-diff', '--binary', '--ignore-submodules=none');
  return d ? createHash('sha1').update(d).digest('hex') : null;
};

if (o.mutant !== undefined) {
  let t, d;
  try {
    t = treeOf(dir, 'HEAD');
    // an untracked file (an uncommitted test) would decide the run but is no part of HEAD's tree the record names
    if (hidesEdits(dir)) usage('--mutant runs with no assume-unchanged or skip-worktree file: its edits would not show in the mutant');
    if (untracked()) usage('--mutant runs with no untracked file: commit or move them, the mutant is an edit to tracked files only');
    d = diffHash();
  } catch (e) {
    usage(`${dir} is no git worktree with a commit (${String(e.stderr || e.message).trim().split('\n')[0]})`);
  }
  if (!d) usage('--mutant needs the mutant as an uncommitted change to tracked files; the worktree has none');
  // a kill counts only against a check that passes without the mutant: a typo'd test path or a red head kills every one
  if ((await proven(t))?.exit !== 0) usage(`--mutant needs a passing ${command} recorded on HEAD's tree ${short(t)} first: run it on the clean worktree (done-check -- <the same command>), then the mutant`);
  const res = await runCheck();
  // #898: timeout(1)'s 124, or 128+N as timeout and a shell report a child stopped by signal N: a timed-out or stopped
  // run says nothing of the mutant, so it counts neither killed nor survived. #915 1: it also clears an earlier run of
  // the label, so a kill recorded before stands no more.
  const stopReason = res.error ? `could not run ${command} (${res.error.message})` : res.signal ? `${command} stopped by ${res.signal}`
    : stoppedBy ? `done-check stopped by ${stoppedBy} (${command} exit ${res.exit})` : res.exit === 124 || (res.exit > 128 && res.exit < 160) ? `${command} exit ${res.exit}: timed out or stopped by a signal` : '';
  const silent = stopReason || (treeOf(dir, 'HEAD') !== t || diffHash() !== d || untracked() ? 'the worktree changed during the run' : '');
  if (silent) {
    let cleared = '';
    try {
      if (mutantsOf(dir, t).some((m) => m.label === o.mutant)) {
        recordMutant(dir, { tree: t, head: git(dir, 'rev-parse', 'HEAD'), label: o.mutant, diff: d, command, exit: null, counted: false }); // no integer exit: an older reader skips the line, never reads a kill
        cleared = '; its earlier run on this tree no longer counts';
      }
    } catch (e) {
      cleared = `; cannot clear its earlier run (${e.code ?? e.message})`;
    }
    console.log(`done-check: ${silent}; mutant not recorded${cleared}.`);
  } else {
    const how = `${res.exit ? 'killed' : 'survived'} (${command} exit ${res.exit})`;
    try {
      recordMutant(dir, { tree: t, head: git(dir, 'rev-parse', 'HEAD'), label: o.mutant, diff: d, command, exit: res.exit });
      console.log(`done-check: mutant "${o.mutant}" ${how}, recorded for tree ${short(t)}.`);
    } catch (e) {
      console.log(`done-check: mutant "${o.mutant}" ${how}; cannot write the probe file (${e.code ?? e.message}), not recorded.`);
    }
  }
  await end(res.exit);
}

let t0 = null; // the tree of a clean worktree; null when dirty
try {
  t0 = isClean(dir) ? treeOf(dir, 'HEAD') : null;
} catch (e) {
  usage(`${dir} is no git worktree with a commit (${String(e.stderr || e.message).trim().split('\n')[0]})`);
}
if (t0 && (await passed(t0))?.exit === 0) process.exit(0);
if (o.ci) {
  const none = async (why) => {
    console.log(`done-check: ${why}; nothing recorded. The full run here is the way on: node scripts/done-check.mjs`);
    await end(3);
  };
  if (!t0) await none('the worktree has uncommitted or untracked files, which CI never saw');
  const until = Date.now() + Number(waitS) * 1000, say = (s) => console.log(`done-check: ${s}`);
  const head = git(dir, 'rev-parse', 'HEAD');
  let repo, ci, need, sources;
  try {
    repo = gateRepo(dir, t0);
    const refs = await patient(() => {
      try {
        return git(dir, 'ls-remote', '--heads', 'origin');
      } catch (e) {
        throw unread(`cannot read origin (${String(e.stderr || e.message).trim().split('\n')[0]})`);
      }
    }, { until, say });
    if (!refs.split('\n').some((l) => l.startsWith(`${head}\t`))) throw new Error(`head ${short(head)} is not pushed: no branch on origin is at it`);
    const id = await endedRun(repo, head, { until, say });
    ci = await patient(() => readRun(repo, id, { head, tree: t0 }), { until, say });
    sources = testSources(dir, t0);
    need = neededHere(sources, ci.skips);
  } catch (e) {
    if (!e.failed) await none(e.message);
    console.log(`done-check: ${e.message}; nothing recorded. Its failed tests:\n${e.failed.join('\n')}`);
    await end(1);
  }
  console.log(`done-check: CI run ${ci.run} passed on tree ${short(t0)} (${ci.parts} parts, ${ci.pass} pass, ${ci.skips.length} skipped); running here what it skipped.`);
  let text = '';
  for (const args of localRuns(need)) {
    const r = await runCheck([process.execPath, GATE.runner, ...args], (b) => (text += b));
    if (r.exit || r.error || stoppedBy) {
      // Their names on this line: a caller that cuts the output keeps its end (#1436).
      const failed = failures(text.replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/));
      console.log(`done-check: the tests CI skipped did not pass here (exit ${r.exit})${failed.length ? `: ${failed.join(', ')}` : ''}; nothing recorded.`);
      await end(r.exit || 1);
    }
  }
  let here;
  try {
    here = shownHere(ci.skips, need, text, sources);
  } catch (e) {
    await none(e.message);
  }
  if (!isClean(dir) || treeOf(dir, 'HEAD') !== t0) await none('the worktree changed during the run');
  try {
    recordCi(dir, { command, tree: t0, head, ci: { repo, run: ci.run, attempt: ci.attempt, parts: ci.parts, pass: ci.pass, files: [...need.whole, ...need.named].sort(), ...here } });
  } catch (e) {
    await none(`cannot write the ledger ${ledgerPath(dir)} (${e.code ?? e.message})`);
  }
  console.log(`done-check: ${command} recorded as passed for tree ${short(t0)}: CI run ${ci.run}, and here ${here.ran} of the ${here.ran + here.skipped.length} tests it skipped${here.skipped.length ? `; skipped here too: ${here.skipped.join('; ')}` : ''}${ciOnly(here)}${redHere(dir, t0, command)}.`);
  await end(0);
}
const res = await runCheck();
const { exit } = res;
if (res.error) console.log(`done-check: could not run ${command} (${res.error.message}); not recorded.`);
else if (res.signal) console.log(`done-check: ${command} stopped by ${res.signal}; not recorded.`);
else if (stoppedBy) console.log(`done-check: stopped by ${stoppedBy}; ${command} exit ${exit} not recorded.`);
else if (!t0) console.log(`done-check: the worktree has uncommitted or untracked files; ${command} exit ${exit} not recorded.`);
else if (!isClean(dir) || treeOf(dir, 'HEAD') !== t0) console.log(`done-check: the worktree changed during the run; ${command} exit ${exit} not recorded.`);
else {
  try {
    record(dir, { command, exit, tree: t0, head: git(dir, 'rev-parse', 'HEAD'), counts: res.counts });
    console.log(`done-check: ${command} exit ${exit} recorded for tree ${short(t0)}.`);
  } catch (e) {
    console.log(`done-check: cannot write the ledger ${ledgerPath(dir)} (${e.code ?? e.message}); ${command} exit ${exit} not recorded.`);
  }
}
await end(exit);

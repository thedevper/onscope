#!/usr/bin/env node
// #641: one tree runs a check once on this machine. Two uses:
//   node scripts/done-check.mjs [-C <dir>] [-- <command…>]     (default command: npm test)
//     A worker's done-check. On a clean worktree (no change, no untracked file) whose tree has a passing record of the
//     same command, it says so and runs nothing. Otherwise it runs the command in <dir> with no git repo variables in
//     its env (GIT_DIR and the other repo-locating ones), and when the worktree was clean before and is clean on the same tree after, appends the outcome to the
//     ledger (scripts/lib/tested-trees.mjs). A dirty worktree runs as before and records nothing. Exits as the command.
//   node scripts/done-check.mjs [-C <dir>] --tested <rev> [--base <rev>] [-- <command…>]
//     The master's read. Exit 0 and one line when <rev>'s tree passed the command, or when <base>'s tree passed it and
//     <rev> differs from <base> only in version fields and release notes (a release PR on a checked main). Exit 1 and
//     one line why when it must run: no record, a newer failed record, or another difference. Exit 2 on a usage error.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { cleanEnv, git, isClean, latest, record, releaseOnly, treeOf } from './lib/tested-trees.mjs';

const argv = process.argv.slice(2);
const dash = argv.indexOf('--');
const opts = dash < 0 ? argv : argv.slice(0, dash);
const cmd = dash < 0 ? ['npm', 'test'] : argv.slice(dash + 1);
const usage = (why) => {
  console.error(`done-check: ${why}. Usage: done-check.mjs [-C <dir>] [--tested <rev> [--base <rev>]] [-- <command…>]`);
  process.exit(2);
};
const o = {};
for (let i = 0; i < opts.length; i += 2) {
  const k = { '-C': 'dir', '--tested': 'tested', '--base': 'base' }[opts[i]];
  if (!k || opts[i + 1] === undefined || o[k] !== undefined) usage(`unknown, repeated or empty option ${opts[i]}`);
  o[k] = opts[i + 1];
}
if (!cmd.length) usage('no command after --');
if (o.base && !o.tested) usage('--base needs --tested');
const dir = resolve(o.dir ?? '.');
// The key names the folder too: a check in a subfolder is not the check at the top.
let prefix = '';
try {
  prefix = git(dir, 'rev-parse', '--show-prefix').replace(/\/$/, '');
} catch (e) {
  usage(`${dir} is no git worktree (${String(e.stderr || e.message).trim().split('\n')[0]})`);
}
const command = prefix ? `cd ${prefix} && ${cmd.join(' ')}` : cmd.join(' ');
const short = (t) => t.slice(0, 7);
const tree = (rev) => {
  try {
    return treeOf(dir, rev);
  } catch {
    usage(`${rev} is no commit in ${dir}`);
  }
};
// The newest record of tree t when it passed; a passing record is the one reason to run nothing.
const passed = (t) => {
  const r = latest(dir, t, command);
  if (r?.exit === 0) console.log(`done-check: ${command} passed on tree ${short(t)} at ${r.time} (head ${short(r.head ?? '')}); not run again.`);
  return r;
};

if (o.tested) {
  if (o.tested.startsWith('-') || o.base?.startsWith('-')) usage('a revision cannot start with -');
  const t = tree(o.tested);
  const r = passed(t);
  if (r?.exit === 0) process.exit(0);
  if (r) {
    console.log(`done-check: the newest ${command} on tree ${short(t)} failed (exit ${r.exit} at ${r.time}); run it.`);
    process.exit(1);
  }
  if (o.base) {
    const bt = tree(o.base);
    const br = latest(dir, bt, command);
    if (br?.exit === 0 && releaseOnly(dir, o.base, o.tested)) {
      console.log(`done-check: tree ${short(t)} differs from ${o.base} (${command} passed on tree ${short(bt)} at ${br.time}) only in version fields and release notes; not run again.`);
      process.exit(0);
    }
  }
  console.log(`done-check: no passing ${command} for tree ${short(t)}${o.base ? ` nor a release-only diff from a passed ${o.base}` : ''}; run it.`);
  process.exit(1);
}

let t0 = null; // the tree of a clean worktree; null when dirty
try {
  t0 = isClean(dir) ? treeOf(dir, 'HEAD') : null;
} catch (e) {
  usage(`${dir} is no git worktree with a commit (${String(e.stderr || e.message).trim().split('\n')[0]})`);
}
if (t0 && passed(t0)?.exit === 0) process.exit(0);
const res = spawnSync(cmd[0], cmd.slice(1), { cwd: dir, env: cleanEnv(), stdio: 'inherit' });
const exit = res.status ?? 1; // a signal or a spawn error is a failure
if (res.error) console.log(`done-check: could not run ${command} (${res.error.message}); not recorded.`);
else if (res.signal) console.log(`done-check: ${command} stopped by ${res.signal}; not recorded.`);
else if (!t0) console.log(`done-check: the worktree has uncommitted or untracked files; ${command} exit ${exit} not recorded.`);
else if (!isClean(dir) || treeOf(dir, 'HEAD') !== t0) console.log(`done-check: the worktree changed during the run; ${command} exit ${exit} not recorded.`);
else {
  record(dir, { command, exit, tree: t0, head: git(dir, 'rev-parse', 'HEAD') });
  console.log(`done-check: ${command} exit ${exit} recorded for tree ${short(t0)}.`);
}
process.exit(exit);

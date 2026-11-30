#!/usr/bin/env node
// The `claude` a scenario finds first on its sandbox PATH when the requirements name a Claude Code plugin
// (cli-plugin:). claude runs a paid session headless whenever its stdout is not a terminal, with or without -p, so
// every call is a session unless its first word is a known free one (FREE, and `plugin` with a free subcommand): it counts against the run's session cap
// and gets --print (the budget and no-saved-session flags work only with it), the plugin loaded unless the call names
// its own --plugin-dir, no saved session, and one --max-budget-usd: the call's own lowest if at most the cap, else the
// cap, so the report's "at most" holds. Nothing after a `--` is read or changed. A free call goes through as it is.
// The real claude is the one qa.mjs found on the PATH it was started with (QA_REAL_CLAUDE).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const env = process.env;
const real = env.QA_REAL_CLAUDE;
if (!real || !existsSync(real)) {
  process.stderr.write('qa-cli: Claude Code (claude) is not installed on this machine, so no headless session can run\n');
  process.exit(127);
}
const FREE = new Set(['auth', '--version', '-v', '--help', '-h']);
// `claude plugin` subcommands that start no model session. `plugin eval` runs eval cases (paid, and no --print or
// budget flag of ours applies to it) and any subcommand not listed here is refused, not passed.
const PLUGIN_FREE = new Set(['validate', 'list', 'details', 'configure', 'enable', 'disable', 'install', 'i', 'uninstall',
  'remove', 'update', 'marketplace', 'prune', 'autoremove', 'tag', 'init', 'new', 'test', 'help', '--help', '-h']);
if (args[0] === 'plugin' || args[0] === 'plugins') {
  if (!PLUGIN_FREE.has(args[1])) {
    process.stderr.write(`qa-cli: claude ${args[0]} ${args[1] ?? ''} can start paid sessions the shim cannot cap, so a scenario cannot run it\n`);
    process.exit(97);
  }
  FREE.add(args[0]);
}
const end = args.indexOf('--');
const flags = end < 0 ? args : args.slice(0, end);
const rest = end < 0 ? [] : args.slice(end);
const has = (...names) => flags.some((a) => names.some((n) => a === n || a.startsWith(`${n}=`)));
let call = args;
if (!FREE.has(args[0])) {
  const max = Number(env.QA_SESSIONS_MAX ?? 0);
  // A session is a file claimed with O_EXCL, numbered 0 to the cap: two calls at once never take the same one, so
  // calls run side by side cannot pass the cap.
  const dir = env.QA_SESSIONS_DIR;
  let fd = null;
  if (dir) mkdirSync(dir, { recursive: true });
  for (let n = 0; dir && fd === null && n < max; n++) {
    try {
      fd = openSync(join(dir, String(n)), 'wx');
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  }
  if (fd === null) {
    process.stderr.write(`qa-cli: this run's cap of ${max} headless Claude Code session${max === 1 ? '' : 's'} is reached (cli-sessions:), so this call did not start\n`);
    process.exit(97);
  }
  writeSync(fd, `${new Date().toISOString()} ${process.cwd()}\n`);
  // Every --max-budget-usd the call gives (`X` or `=X`) is taken out; one goes back in.
  const kept = [];
  const own = [];
  for (let i = 0; i < flags.length; i++) {
    if (flags[i] === '--max-budget-usd') own.push(Number(flags[++i]));
    else if (flags[i].startsWith('--max-budget-usd=')) own.push(Number(flags[i].slice('--max-budget-usd='.length)));
    else kept.push(flags[i]);
  }
  const cap = Number(env.QA_BUDGET_USD);
  const low = Math.min(...own);
  const budget = own.length && own.every((v) => v > 0) && low <= cap ? low : cap;
  const extra = ['--print', '--max-budget-usd', String(budget)];
  if (env.QA_PLUGIN_DIR && !has('--plugin-dir')) extra.push('--plugin-dir', env.QA_PLUGIN_DIR);
  if (!has('--no-session-persistence')) extra.push('--no-session-persistence');
  call = [...extra, ...kept, ...rest];
}
const r = spawnSync(real, call, { stdio: 'inherit' });
if (r.error) {
  process.stderr.write(`qa-cli: claude did not start: ${r.error.message}\n`);
  process.exit(127);
}
process.exit(r.status ?? 1);

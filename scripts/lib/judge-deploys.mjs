// docs/judge.md, the production row: the deploys the owner declared (broker.json judge.deploys) and what the code checks
// of one before the approvals judge may allow it: the commit is the default branch's head as the remote itself says, the
// tests passed on its files (the done-check ledger), a rollback and a health check are declared, and the scripts are the ones the owner pinned. A worker cannot declare a
// deploy: broker.json is an owner control.
//   node scripts/lib/judge-deploys.mjs --pin '<declaration, JSON>'
//     Prints the declaration with its sha256, read from the HEAD of its "repo", for the owner's broker.json.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, posix } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gitDirs } from '../gate.mjs';
import { GIT_SAFE } from '../safety-lines.mjs';
import { claudePointer } from './claude-types.mjs';
import { cleanEnv, newestRun } from './tested-trees.mjs';

// Objects as they are: a refs/replace entry, which a worker can write, would show another commit under a merged id.
export const GIT_TRUE = [...GIT_SAFE, '--no-replace-objects', '--literal-pathspecs'];
// One git read (or, for the backup, a git write into the backup's own folder) that ends by `deadline`; its stdout, or a throw.
export function gitOut(dir, args, { deadline = Infinity, input } = {}) {
  const timeout = Math.min(30_000, deadline - Date.now());
  if (timeout < 50) throw new Error('no time left');
  const r = spawnSync('git', [...GIT_TRUE, '-C', dir, ...args], { encoding: 'utf8', env: { ...cleanEnv(), GIT_TERMINAL_PROMPT: '0' }, input, timeout, maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args.find((a) => !a.startsWith('-'))} ${r.error?.code ?? `exited ${r.status}`}`);
  return r.stdout;
}

// The commands a declaration may hold: plain words, one space apart, in a form whose script this file finds.
const PLAIN = /^[\w.][\w./:@+,-]*(?: [\w./:@+,=-]+)*$/;
export const PLAIN_URL = /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?(\/[\w./~+-]*)?$/;
const KEYS = ['repo', 'command', 'tests', 'rollback', 'health', 'files', 'sha256'];
export function formOf(command) {
  if (typeof command !== 'string' || command.length > 200 || !PLAIN.test(command)) return null;
  const w = command.split(' ');
  if (/^(npm|pnpm)$/.test(w[0])) return w.length === 3 && w[1] === 'run' && /^\w[\w:.-]*$/.test(w[2]) ? { script: w[2], words: [] } : null;
  if (/^(bash|sh|node)$/.test(w[0])) return w[1] && !w[1].startsWith('-') ? { file: w[1], words: w.slice(1) } : null;
  if (w[0].startsWith('./')) return { file: w[0], words: w };
  // kubectl: a path the pin cannot hold (the whole repo, one outside it) or one stuck to a short option (-fx) is refused.
  if (w[0] !== 'kubectl' || w.some((x) => /^-[A-Za-z]./.test(x) || x.split(/[=,]/).some((p) => p && !repoPath(p)))) return null;
  return { words: w.slice(1) };
}
// A path of the repo as git names it, or '' for the repo itself or a path out of it.
export const repoPath = (p) => {
  const n = posix.normalize(p).replace(/\/$/, '');
  return isAbsolute(p) || n === '.' || n === '..' || n.startsWith('../') ? '' : n;
};

// broker.json judge.deploys, checked: a value of the wrong kind throws, which stops the judge. `pinned`: false for --pin.
export function checkDeploys(list, pinned = true) {
  const bad = (why) => {
    throw new Error(`broker.json judge.deploys ${why}`);
  };
  if (!Array.isArray(list) || list.length > 50) bad('must be a list of at most 50 deploys');
  const seen = new Set();
  return list.map((d) => {
    if (!d || typeof d !== 'object' || Array.isArray(d)) bad('must hold objects');
    const extra = Object.keys(d).find((k) => !KEYS.includes(k));
    if (extra) bad(`has a key it does not know (${extra})`);
    const { repo, command, tests = 'npm test', rollback, health, files = [], sha256 } = d;
    if (typeof repo !== 'string' || !isAbsolute(repo)) bad('repo must be the absolute path of the main clone');
    for (const [k, v] of Object.entries({ command, rollback })) if (!formOf(v)) bad(`${k} must be npm run <name>, pnpm run <name>, a script file of the repo (./x, bash x, sh x, node x) or kubectl, in plain words`);
    if (!formOf(health) && !(typeof health === 'string' && PLAIN_URL.test(health))) bad('health must be a command in the same forms or a plain http or https URL');
    if (rollback === command || health === command) bad('rollback and health must not be the deploy itself');
    if (typeof tests !== 'string' || !/^[\x20-\x7e]{1,200}$/.test(tests)) bad('tests must be the command the done-check runs, one line');
    if (!Array.isArray(files) || files.length > 100 || files.some((f) => typeof f !== 'string' || !f || repoPath(f) !== f)) bad('files must be a list of paths from the root of the repo');
    if (pinned && !/^[0-9a-f]{64}$/.test(sha256 ?? '')) bad('sha256 must be the pin judge-deploys.mjs --pin prints');
    const key = `${repo}\n${command}`;
    if (seen.has(key)) bad(`declares ${command} twice for one repo`);
    seen.add(key);
    return { repo, command, tests, rollback, health, files, sha256 };
  });
}

const real = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
};
// The declared deploy a request is: its exact command, with no other option of the call, from the worktree's root, in
// a worktree of the declared repo. Else undefined.
export function deployOf(input, worktree, deploys) {
  const call = input?.tool_input;
  if (!deploys.length || input?.tool_name !== 'Bash' || !worktree || Object.keys(call ?? {}).some((k) => !['command', 'description', 'timeout'].includes(k))) return undefined;
  const root = real(worktree);
  if (!root || real(String(input.cwd ?? '')) !== root) return undefined;
  const common = (dir) => real(gitDirs(dir)?.common ?? '');
  const here = common(root);
  return here ? deploys.find((d) => d.command === call.command && common(d.repo) === here) : undefined;
}

// Whether a call that runs a command (Bash or Monitor) is one of the owner's declared deploys or spends (`list`), or names
// a script of one. Such a call is allowed only as the declared one, with its checks: never by the switch, whatever the
// gate reads, and never as anything else. Read wide, in any repo and any letter case, so a `cat` of a script waits too:
// the command itself; the name of its npm script beside npm, pnpm or yarn; a listed file's name (beside node, which adds the
// extension, also without it); beside node a listed folder's name, also as a folder of the call's cwd.
export function namesDeclared(input, list) {
  if (!list.length || !['Bash', 'Monitor'].includes(input?.tool_name)) return false;
  const command = String(input.tool_input?.command ?? '');
  const text = command.replace(/['"\\]/g, '').toLowerCase();
  const names = new Set(text.split(/[^\p{L}\p{N}_.@+-]+/u));
  const words = new Set(text.split(/[\s;&|()<>]+/));
  const cwd = new Set(String(input.cwd ?? '').toLowerCase().split('/'));
  const node = names.has('node');
  const pm = ['npm', 'pnpm', 'yarn'].some((w) => names.has(w));
  return list.some((d) => {
    if (d.command === command) return true;
    const { script } = formOf(d.command) ?? {};
    if (script && pm && words.has(script.toLowerCase())) return true;
    return d.files.some((f) => {
      const name = posix.basename(f).toLowerCase();
      if (isFolder(join(d.repo, f))) return node && (names.has(name) || cwd.has(name));
      return names.has(name) || (node && names.has(posix.basename(name, posix.extname(name))));
    });
  });
}
export const isFolder = (path) => Boolean(statSync(path, { throwIfNoEntry: false })?.isDirectory());

// Files npm and pnpm read by themselves, which can change what a script runs.
export const PM_FILES = ['.npmrc', 'pnpm-workspace.yaml', '.pnpmfile.cjs', '.pnpmfile.mjs', '.pnpmfile.js'];
// The pin of a declaration at dir's HEAD, and what keeps it from being one. The pin covers package.json's scripts,
// config and packageManager, PM_FILES, and the declared files (a folder by its tree). `problems`: a script or file a command names that
// is not there, a tracked file a command or a script it runs names that the declaration does not list, a path they name that is
// on disk and not in the commit, a file git does not track in a listed folder (ignored or not), and a link, whose target no pin holds.
export function pinOf(dir, d, deadline) {
  const ids = new Map();
  for (const l of gitOut(dir, ['ls-tree', '-r', '-t', '-z', '--full-tree', 'HEAD'], { deadline }).split('\0')) {
    const [meta, path] = l.split('\t');
    if (path !== undefined) ids.set(path, meta);
  }
  const pkg = ids.has('package.json') ? JSON.parse(gitOut(dir, ['show', 'HEAD:package.json'], { deadline })) : {};
  const scripts = pkg?.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {};
  const problems = [];
  for (const f of d.files) if (!ids.has(f)) problems.push(`${f} is not in the commit`);
  for (const f of PM_FILES) if (!ids.has(f) && existsSync(join(dir, f))) problems.push(`${f} is not committed`);
  for (const [p, meta] of ids) if (/^1[26]0000 /.test(meta) && [...d.files, ...PM_FILES].some((f) => f === p || p.startsWith(`${f}/`))) problems.push(`${p} is a link or a submodule, whose content the pin does not hold`);
  if (d.files.length) for (const p of gitOut(dir, ['ls-files', '--others', '--full-name', '-z', '--', ...d.files], { deadline }).split('\0').filter(Boolean)) problems.push(`${p} is not in the commit`);
  const onDisk = (p) => {
    try {
      return Boolean(lstatSync(join(dir, p)));
    } catch (err) {
      if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return false;
      throw err;
    }
  };
  const listed = (p) => d.files.some((f) => f === p || p.startsWith(`${f}/`));
  const named = (word) => {
    const p = repoPath(word);
    for (const x of p ? [p, `${p}.js`] : []) {
      if (!ids.has(x) && onDisk(x)) problems.push(`${x} is named by a declared command and is not in the commit`);
      else if (ids.has(x) && !listed(x)) problems.push(`${x} is run or read by a declared command and is not in files`);
    }
  };
  const run = new Set();
  const reach = (name) => {
    for (const s of [`pre${name}`, name, `post${name}`]) {
      if (run.has(s) || typeof scripts[s] !== 'string') continue;
      run.add(s);
      const words = (text) => text.split(/[\s"'`;&|()<>=,$]+/).filter(Boolean);
      for (const word of words(scripts[s])) if (Object.hasOwn(scripts, word)) reach(word);
      // The name in `npm run build` is a script, not the folder build.
      words(scripts[s].replace(/\b(npm|pnpm|yarn)\s+run\s+[\w:.-]+/g, ' ')).forEach(named);
    }
  };
  for (const c of [d.command, d.rollback, d.health].filter((x) => x !== undefined && !PLAIN_URL.test(x))) { // a spend has a command alone
    const form = formOf(c);
    if (form.script && typeof scripts[form.script] !== 'string') problems.push(`package.json has no script ${form.script} (${c})`);
    if (form.script) reach(form.script);
    if (form.file && !ids.has(repoPath(form.file))) problems.push(`${form.file} is not in the commit (${c})`);
    // A word such as --filename=k8s/app.yaml names a path after its =.
    form.words.flatMap((w) => [w, ...w.split(/[=,]/)]).filter(Boolean).forEach(named);
  }
  const held = [scripts, pkg?.config ?? null, pkg?.packageManager ?? null, PM_FILES.map((f) => ids.get(f) ?? null), [...d.files].sort().map((f) => [f, ids.get(f) ?? null])];
  return { sha256: createHash('sha256').update(JSON.stringify(held)).digest('hex'), problems: [...new Set(problems)], scripts: Object.fromEntries([...run].map((s) => [s, scripts[s]])) };
}

// Whether a worktree is clean, as tested-trees.mjs isClean but with a time limit (`git`: a read of it that ends by the
// deadline): no change, no untracked file (the tsconfig.json Claude Code writes aside, #1386), no file git is told to skip.
export function cleanTree(git) {
  const top = git('rev-parse', '--show-toplevel').trim();
  const changed = git('status', '--porcelain', '-z', '--untracked-files=all', '--ignore-submodules=none').split('\0').some((l) => l && !(l.startsWith('?? ') && claudePointer(top, l.slice(3))));
  return !changed && !git('ls-files', '-v', '-z').split('\0').some((l) => /^([a-z]|S) /.test(l));
}

// The newest recorded run of the declared tests on a commit's tree: { exit, time, … }, { none: why } for a --ci record
// (#1323) that GitHub does not bear out now, or null. A --ci record is read by done-check.mjs --tested, in a process of its
// own because that read waits on GitHub and the judge does not; `by` is the line it says.
export const DONE_CHECK = fileURLToPath(new URL('../done-check.mjs', import.meta.url));
export function testsRun(worktree, { head, tree }, tests, deadline) {
  const ran = newestRun(worktree, tree, tests);
  if (!ran?.ci) return ran;
  const left = Math.min(120_000, deadline - Date.now());
  const r = left > 0 ? spawnSync(process.execPath, [DONE_CHECK, '-C', worktree, '--tested', head, '--', ...tests.split(' ')], { encoding: 'utf8', env: cleanEnv(), timeout: left }) : {};
  const said = String(r.stdout ?? '').trim().split('\n').map((l) => l.replace(/^done-check: /, ''));
  return r.status === 0 ? { ...ran, exit: 0, by: said.at(-1) } : { none: said[0] || `CI run ${ran.ci.run} could not be read in time` };
}

// What the code checked of a declared deploy, in the worktree it runs from: { missing } naming each fact that does not
// hold, or { text }, the facts as both models are shown them. The same state always gives the same text (the broker
// compares two readings).
export function deployFacts(d, worktree, deadline) {
  if (!d) return { missing: 'production needs tests, a rollback and a health check the code can check, and this command is no deploy the owner declared (broker.json judge.deploys)' };
  const git = (...args) => gitOut(worktree, args, { deadline });
  const missing = [];
  const head = git('rev-parse', '--verify', 'HEAD').trim();
  const tree = git('rev-parse', '--verify', 'HEAD^{tree}').trim();
  const clean = cleanTree(git);
  const ran = clean ? testsRun(worktree, { head, tree }, d.tests, deadline) : null;
  if (!clean) missing.push('tests (the worktree has changes that are not committed, so no test run covers what would be deployed)');
  else if (!ran || ran.none) missing.push(`tests (no run of "${d.tests}" is recorded for commit ${head.slice(0, 12)}: run it through done-check.mjs${ran ? `; ${ran.none}` : ''})`);
  else if (ran.exit !== 0) missing.push(`tests (the newest "${d.tests}" on commit ${head.slice(0, 12)} failed)`);
  const pin = pinOf(worktree, d, deadline);
  if (pin.problems.length) missing.push(`the declared scripts (${pin.problems.slice(0, 3).join('; ')})`);
  else if (pin.sha256 !== d.sha256) missing.push('the declared scripts (they changed since the owner declared this deploy, or the pin is of another version)');
  // The remote's own answer, asked from the owner's declared clone; a local remote-tracking branch is only what was last fetched.
  let main = '';
  try {
    main = /^([0-9a-f]{40,64})\tHEAD$/m.exec(gitOut(d.repo, ['ls-remote', 'origin', 'HEAD'], { deadline }))?.[1] ?? '';
  } catch (err) {
    missing.push(`the default branch's head (it could not be read from the remote: ${err.message})`);
  }
  if (main !== head && !missing.at(-1)?.startsWith('the default')) missing.push(`a merged commit (${head.slice(0, 12)} is not the head of the default branch on the remote${main ? `, ${main.slice(0, 12)}` : ''})`);
  if (missing.length) return { missing: `production needs ${missing.join(' and ')}` };
  return {
    text: [
      `tests: "${d.tests}" passed on exactly these files (commit ${head}, tree ${tree}, at ${ran.time}${Number.isInteger(ran.pass) ? `, ${ran.pass} passed, ${ran.fail} failed, ${ran.skipped} skipped` : ''}${ran.by ? `; ${ran.by}` : ''}); the worktree is clean`,
      `rollback, declared by the owner: ${d.rollback}`,
      `health check, declared by the owner: ${d.health}`,
      `scripts, unchanged since the owner declared the deploy: ${JSON.stringify(pin.scripts)}`,
      'the commit is the head of the default branch, as the remote itself says',
    ].join('\n'),
  };
}

if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    if (process.argv[2] !== '--pin' || process.argv.length !== 4) throw new Error('usage: judge-deploys.mjs --pin \'<declaration, JSON, without sha256>\'');
    const [d] = checkDeploys([JSON.parse(process.argv[3])], false);
    const pin = pinOf(d.repo, d);
    if (pin.problems.length) throw new Error(pin.problems.join('; '));
    process.stdout.write(`${JSON.stringify({ ...d, sha256: pin.sha256 }, null, 2)}\n`);
    process.stderr.write(`scripts it runs: ${JSON.stringify(pin.scripts, null, 2)}\n`);
  } catch (err) {
    process.stderr.write(`judge-deploys: ${err.message}\n`);
    process.exit(1);
  }
}

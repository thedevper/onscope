// docs/judge.md, the delete row: what the broker's own backup holds, that it restores, and when it is refused.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { judgeGate } from '../scripts/gate.mjs';
import { KEEP_DAYS, makeBackup, planBackup, planText, sweepBackups } from '../scripts/lib/judge-backup.mjs';

const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const temp = () => (dirs.push(realpathSync(mkdtempSync(join(tmpdir(), 'onscope-backup-test-')))), dirs.at(-1));
// A fake trash first on PATH: these tests put nothing in the real one.
const BIN = temp();
const TRASHED = temp();
writeFileSync(join(BIN, 'trash'), `#!/bin/sh\nmv "$1" "${TRASHED}/"\n`);
chmodSync(join(BIN, 'trash'), 0o755);
process.env.PATH = `${BIN}:${process.env.PATH}`;
const git = (dir, ...a) => {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8' });
  assert.equal(r.status, 0, `${a.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const write = (dir, files) => {
  for (const [p, text] of Object.entries(files)) (mkdirSync(join(dir, p, '..'), { recursive: true }), writeFileSync(join(dir, p), text));
};
function setup() {
  const wt = temp();
  git(wt, 'init', '-q', '-b', 'main');
  write(wt, { 'a.txt': 'a1\n', 'src/b.txt': 'b1\n', '.gitignore': '*.log\n' });
  git(wt, 'add', '.');
  git(wt, 'commit', '-q', '-m', 'one');
  git(wt, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const dir = join(temp(), 'backups');
  const read = (command, cwd = wt) => {
    const seen = judgeGate({ tool_name: 'Bash', tool_input: { command }, cwd, root: wt });
    assert.ok(seen.del, `${command}: ${seen.stop}`);
    return seen.del;
  };
  const opts = () => ({ dir, worktree: wt, worker: 'w 1', command: 'x', deadline: Date.now() + 30_000 });
  const backup = (command, cwd) => makeBackup(read(command, cwd), opts());
  // The command is really run, as after an allow.
  const run = (command, cwd = wt) => assert.equal(spawnSync('/bin/sh', ['-c', command], { cwd, env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' } }).status, 0, command);
  return { wt, dir, read, opts, backup, run, text: (p) => readFileSync(join(wt, p), 'utf8') };
}
const restore = (at, wt) => cpSync(join(at, 'files'), wt, { recursive: true, verbatimSymlinks: true });

test('backup: rm of files, folders and links is copied exactly, privately, and restores', () => {
  const s = setup();
  write(s.wt, { 'data/x/1.txt': 'one', 'data/run.sh': '#!/bin/sh\n', '.env.local': 'S=1' });
  chmodSync(join(s.wt, 'data/run.sh'), 0o755);
  chmodSync(join(s.wt, '.env.local'), 0o600);
  mkdirSync(join(s.wt, 'data/empty'));
  symlinkSync('../a.txt', join(s.wt, 'data/link'));
  symlinkSync('data', join(s.wt, 'way'));
  const at = s.backup('rm -rf data .env.local way');
  s.run('rm -rf data .env.local way');
  assert.ok(!existsSync(join(s.wt, 'data')));
  restore(at, s.wt);
  assert.deepEqual([s.text('data/x/1.txt'), readlinkSync(join(s.wt, 'data/link')), readlinkSync(join(s.wt, 'way')), s.text('.env.local')], ['one', '../a.txt', 'data', 'S=1']);
  assert.ok(existsSync(join(s.wt, 'data/empty')));
  for (const p of ['.', 'files', 'files/data', 'files/data/x']) assert.equal(statSync(join(at, p)).mode & 0o777, 0o700, p);
  assert.deepEqual([statSync(join(at, 'files/.env.local')).mode & 0o777, statSync(join(at, 'files/data/run.sh')).mode & 0o777], [0o600, 0o755]);
  const m = JSON.parse(readFileSync(join(at, 'manifest.json'), 'utf8'));
  assert.deepEqual([m.worktree, m.files.length], [s.wt, 8]);
  // The models get names, counts and bytes.
  write(s.wt, { 'k.txt': 'secret words' });
  assert.doesNotMatch(planText(planBackup(s.read('rm k.txt'), s.wt, Date.now() + 9000)), /secret words/);
});

test('backup: a path is taken from the step\'s folder', () => {
  const s = setup();
  write(s.wt, { 'src/old.txt': 'old', 'old.txt': 'other' });
  assert.equal(readFileSync(join(s.backup('cd src && rm old.txt'), 'files/src/old.txt'), 'utf8'), 'old');
});

test('backup: git clean keeps the untracked files under its paths, ignored ones with -x', () => {
  const s = setup();
  write(s.wt, { 'n/1.txt': '1', 'src/2.txt': '2', 'src/3.log': '3' });
  const files = (command, cwd) => readdirSync(join(s.backup(command, cwd), 'files'), { recursive: true }).filter((p) => /\.\w+$/.test(p)).sort();
  assert.deepEqual(files('git clean -fd n src'), ['n/1.txt', 'src/2.txt']);
  assert.deepEqual(files('git clean -fdx src'), ['src/2.txt', 'src/3.log']);
  assert.deepEqual(files('git clean -fdx', join(s.wt, 'src')), ['src/2.txt', 'src/3.log']);
});

test('backup: a hard reset gives back its working files, staged versions and commits', () => {
  const s = setup();
  write(s.wt, { 'a.txt': 'a2\n' });
  git(s.wt, 'commit', '-q', '-am', 'two');
  const two = git(s.wt, 'rev-parse', 'HEAD');
  write(s.wt, { 'src/b.txt': 'staged\n' });
  git(s.wt, 'add', 'src/b.txt');
  write(s.wt, { 'src/b.txt': 'working\n' });
  const before = git(s.wt, 'count-objects', '-v');
  const at = s.backup('git reset --hard HEAD~1');
  assert.equal(git(s.wt, 'count-objects', '-v'), before, 'nothing is written to the worker\'s repo');
  s.run('git reset --hard HEAD~1');
  assert.equal(s.text('src/b.txt'), 'b1\n');
  restore(at, s.wt);
  assert.equal(s.text('src/b.txt'), 'working\n');
  assert.equal(readFileSync(join(at, 'staged/src/b.txt'), 'utf8'), 'staged\n');
  // The commits, into a clone that never had them.
  const other = temp();
  git(other, 'init', '-q');
  git(other, 'fetch', '-q', s.wt, 'main');
  git(other, 'fetch', '-q', join(at, 'commits.bundle'), 'refs/backup/*:refs/restored/*');
  assert.equal(git(other, 'show', `${two}:a.txt`), 'a2');
  assert.ok(!existsSync(join(at, 'tmp.git')));
});

test('backup: a staged file whose name holds a tab keeps its staged version', () => {
  const s = setup();
  write(s.wt, { 'a\tb\tc.txt': 'staged\n' });
  git(s.wt, 'add', '.');
  write(s.wt, { 'a\tb\tc.txt': 'working\n' });
  const at = s.backup('git reset --hard');
  assert.equal(readFileSync(join(at, 'staged', 'a\tb\tc.txt'), 'utf8'), 'staged\n');
  assert.equal(readFileSync(join(at, 'files', 'a\tb\tc.txt'), 'utf8'), 'working\n');
});

test('backup: staged versions count toward the limits on bytes and files', () => {
  const s = setup();
  const plan = () => planBackup(s.read('git reset --hard'), s.wt, Date.now() + 60_000);
  // Staged big, small in the worktree: only the staged version is over the limit.
  writeFileSync(join(s.wt, 'a.txt'), Buffer.alloc(201 * 1024 * 1024));
  git(s.wt, 'add', 'a.txt');
  write(s.wt, { 'a.txt': 'small\n' });
  assert.throws(plan, /more than 200 MB/);
  git(s.wt, 'reset', '-q', '--hard');
  // 2600 staged versions and 2600 files: each is under 5000, together they are not.
  const id = git(s.wt, 'rev-parse', 'HEAD:a.txt');
  mkdirSync(join(s.wt, 'm'));
  for (let i = 0; i < 2600; i++) writeFileSync(join(s.wt, 'm', String(i)), 'a1\n');
  const input = Array.from({ length: 2600 }, (_, i) => `100644 ${id} 0\tm/${i}\n`).join('');
  assert.equal(spawnSync('git', ['-C', s.wt, 'update-index', '--index-info'], { input }).status, 0);
  assert.throws(plan, /more than 5000 files/);
  // The same versions staged with their files gone, and 2600 untracked files: found after the staged ones are counted.
  rmSync(join(s.wt, 'm'), { recursive: true });
  mkdirSync(join(s.wt, 'u'));
  for (let i = 0; i < 2600; i++) writeFileSync(join(s.wt, 'u', String(i)), '');
  assert.throws(() => planBackup(s.read('git clean -fd u'), s.wt, Date.now() + 60_000), /more than 5000 files/);
});

test('backup: a deleted branch and every stash entry are in the bundle', () => {
  const s = setup();
  git(s.wt, 'switch', '-q', '-c', 'feat/x');
  write(s.wt, { 'x.txt': 'x' });
  git(s.wt, 'add', '.');
  git(s.wt, 'commit', '-q', '-m', 'x');
  const x = git(s.wt, 'rev-parse', 'HEAD');
  git(s.wt, 'switch', '-q', 'main');
  for (const v of ['s0', 's1']) (write(s.wt, { 'a.txt': v }), git(s.wt, 'stash', 'push', '-q'));
  const ids = [git(s.wt, 'rev-parse', 'stash@{0}'), git(s.wt, 'rev-parse', 'stash@{1}')];
  for (const command of ['git branch -D feat/x', 'git stash clear']) {
    const heads = git(s.wt, 'bundle', 'list-heads', join(s.backup(command), 'commits.bundle')).split('\n');
    for (const l of [`${x} refs/backup/heads/feat/x`, `${ids[0]} refs/backup/stash/0`, `${ids[1]} refs/backup/stash/1`]) assert.ok(heads.includes(l), `${command}: ${l}`);
  }
});

test('backup: an untracked or ignored file a named revision would overwrite is kept', () => {
  const s = setup();
  git(s.wt, 'switch', '-q', '-c', 'feat/y');
  write(s.wt, { 'out.log': 'tracked there', 'dir/f.txt': 'f' });
  git(s.wt, 'add', '-f', '.');
  git(s.wt, 'commit', '-q', '-m', 'y');
  git(s.wt, 'switch', '-q', 'main');
  write(s.wt, { 'out.log': 'mine', 'free.log': 'not in the way', dir: 'a file where a folder goes' });
  for (const command of ['git checkout feat/y', 'git reset --hard feat/y', 'git restore --source=feat/y out.log']) assert.deepEqual(readdirSync(join(s.backup(command), 'files')).sort(), ['dir', 'out.log'], command);
  git(s.wt, 'update-ref', 'refs/remotes/origin/feat/z', 'feat/y');
  assert.ok(existsSync(join(s.backup('git checkout feat/z'), 'files/out.log')), 'a branch only the remote has');
  assert.deepEqual(readdirSync(join(s.backup('git checkout main'), 'files')), []);
});

test('backup: what cannot be copied whole is refused', () => {
  const s = setup();
  const plan = (command) => () => planBackup(s.read(command), s.wt, Date.now() + 9000);
  assert.throws(plan('rm gone.txt'), /gone\.txt is not there/);
  spawnSync('mkfifo', [join(s.wt, 'pipe')]);
  assert.throws(plan('rm pipe'), /no file, folder or link/);
  write(s.wt, { 'big.bin': '' });
  truncateSync(join(s.wt, 'big.bin'), 201 * 1024 * 1024);
  assert.throws(plan('rm big.bin'), /more than 200 MB/);
  assert.throws(() => planBackup(s.read('rm a.txt'), s.wt, Date.now() - 1), /no time left/);
  git(s.wt, 'update-index', '--skip-worktree', 'a.txt');
  assert.throws(plan('git reset --hard'), /told to skip/);
  git(s.wt, 'update-index', '--no-skip-worktree', 'a.txt');
  git(s.wt, 'update-index', '--add', '--cacheinfo', `160000,${git(s.wt, 'rev-parse', 'HEAD')},sub`);
  assert.throws(plan('git reset --hard'), /submodule/);
});

test('backup: what git finds by itself is found too: the index, a stash entry, a remote branch by its short name', () => {
  const s = setup();
  const kept = (command) => readdirSync(join(s.backup(command), 'files'), { recursive: true });
  // A file only the index has, replaced by a folder of untracked files.
  write(s.wt, { n: 'staged' });
  git(s.wt, 'add', 'n');
  rmSync(join(s.wt, 'n'));
  write(s.wt, { 'n/mine.txt': 'mine' });
  assert.ok(kept('git checkout -- n').includes('n/mine.txt'));
  rmSync(join(s.wt, 'n'), { recursive: true });
  git(s.wt, 'reset', '-q', '--hard');
  // A stash that holds a file now ignored.
  write(s.wt, { 'env.log': 'old' });
  git(s.wt, 'add', '-f', 'env.log');
  git(s.wt, 'stash', 'push', '-q');
  write(s.wt, { 'env.log': 'mine' });
  assert.ok(kept('git stash pop').includes('env.log'));
  // A branch only the remote has, with a + in its name.
  git(s.wt, 'update-ref', 'refs/remotes/origin/f+1', 'stash@{0}');
  assert.ok(kept('git checkout f+1').includes('env.log'));
});

test('backup: a file behind a link, a tree:path word, a remote-tracking branch and a redirect are refused', () => {
  const s = setup();
  const plan = (command) => () => planBackup(s.read(command), s.wt, Date.now() + 9000);
  assert.throws(plan('git checkout HEAD:src -- b.txt'), /not read as a revision/);
  assert.throws(plan('git restore --source=HEAD:src b.txt'), /not read as a revision/);
  assert.throws(plan('git branch -r -D origin/main'), /remote-tracking branch/);
  assert.match(judgeGate({ tool_name: 'Bash', tool_input: { command: 'rm a.txt > src/b.txt' }, cwd: s.wt, root: s.wt }).stop, /redirect/);
  const out = temp();
  write(out, { 'b.txt': 'not the worker\'s' });
  rmSync(join(s.wt, 'src'), { recursive: true });
  symlinkSync(out, join(s.wt, 'src'));
  assert.throws(plan('git reset --hard'), /behind a link/);
});

test('backup: never in a folder a git repo would commit, and an unfinished one goes to the Trash', () => {
  const s = setup();
  const home = temp();
  git(home, 'init', '-q');
  const dir = join(home, 'onscope', 'backups');
  assert.throws(() => makeBackup(s.read('rm a.txt'), { ...s.opts(), dir }), /does not ignore it/);
  writeFileSync(join(home, '.gitignore'), '*\n!*/\n!**/*.json\n');
  assert.throws(() => makeBackup(s.read('rm a.txt'), { ...s.opts(), dir }), /does not ignore it/, 'a list that lets the manifest through');
  writeFileSync(join(home, '.gitignore'), '/*\n');
  assert.ok(existsSync(join(makeBackup(s.read('rm a.txt'), { ...s.opts(), dir }), 'files/a.txt')));
  write(s.wt, { 'locked.txt': 'x' });
  chmodSync(join(s.wt, 'locked.txt'), 0);
  const n = readdirSync(TRASHED).length;
  assert.throws(() => s.backup('rm locked.txt'), /EACCES/);
  assert.deepEqual([readdirSync(s.dir), readdirSync(TRASHED).length], [[], n + 1]);
});

test('backup: old ones go to the Trash, newer ones and other files stay', () => {
  const s = setup();
  const day = 86_400_000;
  const now = Date.now();
  const names = [`${now - (KEEP_DAYS + 1) * day}-1-w`, `${now - (KEEP_DAYS - 1) * day}-1-w`, 'notes'];
  for (const n of names) mkdirSync(join(s.dir, n), { recursive: true });
  assert.deepEqual(sweepBackups(s.dir, now - 1, now), [], 'no time left: none is started');
  assert.equal(readdirSync(s.dir).length, 3);
  assert.deepEqual(sweepBackups(s.dir, now + 60_000, now), []);
  assert.deepEqual(readdirSync(s.dir).sort(), names.slice(1).sort());
  assert.ok(existsSync(join(TRASHED, names[0])));
});

// #1313: the shell, git and pathOf each read a ~ their own way, so the backup could be of another folder than the delete's.
test('backup: a delete with a ~ the shell may expand waits, quoted or not', () => {
  const s = setup();
  const home = process.env.HOME;
  process.env.HOME = join(s.wt, '..');
  try {
    const at = `~/${s.wt.split('/').at(-1)}`;
    write(s.wt, { 'data/f.log': 'mine', [`${at}/data/f.log`]: 'another' });
    const seen = (command) => judgeGate({ tool_name: 'Bash', tool_input: { command }, cwd: s.wt, root: s.wt });
    for (const command of [
      `git clean -fdx ${at}/data`, `git clean -fdx '${at}/data'`, `git clean -fdx -- "${at}/data"`, `git clean -fdx src ${at}/data`,
      `rm -rf ${at}/data`, `rm -rf '${at}/data'`, `rm -rf "${at}/data"`, `rm -rf x=${at}/data`, `rm -rf x:${at}/data`, `rmdir '${at}/data'`, `unlink "${at}/data/f.log"`,
      `cd src && rm -rf '${at}/data'`, `git rm -r ${at}/src`, `git checkout -- ${at}/a.txt`, `git restore '${at}/a.txt'`,
    ]) assert.match(seen(command).stop ?? 'shown', /a delete with a ~/, command);
    // A ~ inside a word is no home folder, and a cd is read by its source text.
    for (const command of ['git reset --hard HEAD~1', 'rm a.txt~', `cd ${at} && git clean -fdx data`]) assert.ok(seen(command).del, command);
  } finally {
    process.env.HOME = home;
  }
});

test('backup: git clean of a path that is there, but under which git lists nothing, is refused', () => {
  const s = setup();
  const plan = (command) => planBackup(s.read(command), s.wt, Date.now() + 9000);
  write(s.wt, { 'n/1.txt': '1', 'n/2.log': '2' });
  assert.throws(() => plan('git clean -fd n src'), /src is there, but git lists nothing/);
  assert.throws(() => plan('git clean -fd n/2.log'), /n\/2\.log is there, but git lists nothing/);
  // The path is taken from the step's folder: the root has no logs.
  write(s.wt, { 'src/logs/3.log': '3' });
  assert.throws(() => plan('cd src && git clean -fd logs'), /logs is there, but git lists nothing/);
  assert.deepEqual(plan('git clean -fd n gone').files.map((e) => e.rel), ['n/1.txt']);
  assert.deepEqual(plan('git clean -fdx n').files.map((e) => e.rel), ['n/1.txt', 'n/2.log']);
});

test('backup: git clean -X waits in every spelling: it removes a whole ignored folder for a path inside it', () => {
  const s = setup();
  write(s.wt, { '.git/info/exclude': 'ign/\n', 'ign/i1.txt': '1', 'ign/deep/i2.txt': '2' });
  const seen = (command, cwd = s.wt) => judgeGate({ tool_name: 'Bash', tool_input: { command }, cwd, root: s.wt });
  // The reason, from git itself; a dry run.
  assert.match(git(s.wt, 'clean', '-ndX', 'ign/deep/'), /^Would remove ign\/$/);
  for (const command of ['git clean -fdX ign/deep/', 'git clean -Xfd ign/i1.txt', 'git clean -f -X ign/gone', 'git clean -X -f -d ign/deep', 'git clean -f ign/deep -X', 'git clean ign/deep -fdX', 'git clean -fX -- ign/deep', 'git clean -fdxX ign/deep']) assert.match(seen(command).stop ?? 'shown', /-\w*X\w* is not an option/, command);
  assert.match(seen('git clean -fdX', join(s.wt, 'ign/deep')).stop ?? 'shown', /-\w*X\w* is not an option/);
  assert.deepEqual(planBackup(s.read('git clean -fdx ign/deep'), s.wt, Date.now() + 9000).files.map((e) => e.rel), ['ign/deep/i2.txt']);
  assert.match(git(s.wt, 'clean', '-ndx', 'ign/deep'), /^Would remove ign\/deep\/$/);
});

// git with one step of its own: `script` runs (sh, with git's arguments) in place of a call whose arguments hold `word`.
const REAL = spawnSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
function withGit(word, script, fn) {
  writeFileSync(join(BIN, 'git'), `#!/bin/sh\ncase " $* " in *" ${word} "*) ${script};; *) exec "${REAL}" "$@";; esac\n`);
  chmodSync(join(BIN, 'git'), 0o755);
  try {
    fn();
  } finally {
    rmSync(join(BIN, 'git'));
  }
}
// A worktree with an unpublished commit, a staged file and an untracked one: each step of a git delete's backup runs.
function busy() {
  const s = setup();
  write(s.wt, { 'a.txt': 'a2\n' });
  git(s.wt, 'commit', '-q', '-am', 'two');
  write(s.wt, { 'src/b.txt': 'staged\n', 'n/1.txt': 'one' });
  git(s.wt, 'add', 'src/b.txt');
  return s;
}

test('backup: a source that changes, or a file that appears, while it is copied is refused', () => {
  for (const [script, why] of [['printf two > n/1.txt', /copy of n\/1\.txt is not the same/], ['printf x > n/2.txt', /changed while they were copied/]]) {
    const s = busy();
    // Between the copy and the check, git makes the bundle's repo.
    withGit('init', `(cd "${s.wt}" && ${script}); exec "${REAL}" "$@"`, () => assert.throws(() => s.backup('git clean -fd n'), why));
  }
});

test('backup: a staged version or a bundle that is not whole is refused', () => {
  const s = busy();
  withGit('--batch-check=%(objectsize)', 'echo other', () => assert.throws(() => s.backup('git reset --hard'), /size of a staged file/));
  withGit('blob', 'echo other', () => assert.throws(() => s.backup('git reset --hard'), /staged src\/b\.txt was not copied whole/));
  withGit('unbundle', 'exit 0', () => assert.throws(() => s.backup('git reset --hard'), /is not in the bundle/));
  // The bundle's last byte is part of its checksum: flipped, as a fixed byte is the one already there 1 run in 256.
  withGit('create', `"${REAL}" "$@" && for f in "${s.dir}"/*/commits.bundle; do n=$(wc -c < "$f"); o=$(printf %o $(( $(tail -c 1 "$f" | od -An -tu1) ^ 1 ))); head -c $((n - 1)) "$f" > "$f.x"; printf "\\\\$o" >> "$f.x"; mv "$f.x" "$f"; done`, () => assert.throws(() => s.backup('git reset --hard'), /git .*exited/));
  assert.ok(s.backup('git reset --hard'));
});

test('backup: a name that is not UTF-8 is refused, never taken as a deleted file', () => {
  // macOS makes no such file, so git's answer is the fake: caf\\351 is Latin-1.
  const s = busy();
  withGit('--others', "printf 'n/1.txt\\0n/caf\\351.txt\\0'", () => assert.throws(() => s.backup('git clean -fd n'), /not UTF-8/));
  withGit('--name-only', "printf 'caf\\351.txt\\0'", () => assert.throws(() => s.backup('git reset --hard'), /not UTF-8/));
  // In a folder rm takes: the wrongly decoded name can also be another file's.
  write(s.wt, { 'n/caf\uFFFD.txt': 'x' });
  assert.throws(() => s.backup('rm -rf n'), /not UTF-8/);
  symlinkSync(Buffer.from('caf\xe9', 'latin1'), join(s.wt, 'way'));
  assert.throws(() => s.backup('rm way'), /not UTF-8/);
});

test('backup: an unfinished merge, a grafts file, too many files and names that differ only by case are refused', () => {
  const s = setup();
  const plan = (del) => () => planBackup(del, s.wt, Date.now() + 20_000);
  const reset = s.read('git reset --hard');
  const id = git(s.wt, 'rev-parse', 'HEAD:a.txt');
  const index = (input) => assert.equal(spawnSync('git', ['-C', s.wt, 'update-index', '--index-info'], { input }).status, 0);
  index(`0 ${'0'.repeat(40)}\ta.txt\n100644 ${id} 1\ta.txt\n100644 ${id} 2\ta.txt\n`);
  assert.throws(plan(reset), /a merge is not finished/);
  git(s.wt, 'reset', '-q', '--hard');
  write(s.wt, { '.git/info/grafts': '' });
  assert.throws(plan(reset), /grafts/);
  rmSync(join(s.wt, '.git/info/grafts'));
  if (existsSync(join(s.wt, 'A.TXT'))) {
    index(`100644 ${id} 0\tnew.txt\n100644 ${id} 0\tNEW.txt\n`);
    assert.throws(() => s.backup('git reset --hard'), /EEXIST/);
  }
  mkdirSync(join(s.wt, 'many'));
  for (let i = 0; i < 5000; i++) writeFileSync(join(s.wt, 'many', String(i)), '');
  assert.throws(plan({ prog: 'rm', args: [], words: [], paths: [join(s.wt, 'many')], cwd: s.wt }), /more than 5000 files/);
});

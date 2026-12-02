// The test isolation both entry points share: npm test (isolated.mjs) and any `node --import ./tests/lib/preload.mjs --test`
// run (npm run test:node, one file). It makes a throwaway HOME and CLAUDE_CONFIG_DIR, set up as if from a master session
// whose data folder is the throwaway one, drops the caller's ONSCOPE_* and, at the end, fails when any test wrote that data
// folder. So a test that reaches for the user's real onscope data instead of its own temp dir fails here, never in the
// user's files (2026-11-04: a run overwrote the real master settings with lines naming the repo copy).
// It also fails the run when a process the suite started is still alive at the end (#468: a test's detached fake claude
// was left looping forever, 94 of them over a day of runs, several GB): see leftovers() below.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A killed run never reaches finish(), so its HOME stays in the real temp dir: an onscope- folder whose top-level mtime is
// over 6 hours old is taken for such a leftover and removed. tests/helpers.mjs runs this sweep on its tmpdir() when it
// loads; inside a run that is this run's own temp dir (TMPDIR below), so isolate() sweeps the real one.
// #816: a live run's root was removed mid-run. Its top-level mtime stays at its start, so age alone does not tell a live
// root from a leftover: a root holds the pid of the run that made it (PID_FILE), and is kept while that pid is alive.
// A dead run's pid reused by another process keeps its root until that process ends too: a leak, never a live root lost.
export const PID_FILE = 'run.pid';
const running = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM'; // alive, someone else's
  }
};
function live(dir) {
  let pid;
  try {
    pid = Number(readFileSync(join(dir, PID_FILE), 'utf8'));
  } catch {
    return false; // no pid file: a test's temp dir, or a root from before #816
  }
  return Number.isInteger(pid) && pid > 0 && running(pid);
}
export function sweepStale(dir) {
  let names;
  try {
    names = readdirSync(dir).filter((n) => n.startsWith('onscope-'));
  } catch {
    return; // no temp dir to sweep
  }
  for (const name of names) {
    try {
      const st = statSync(join(dir, name));
      if (st.isDirectory() && Date.now() - st.mtimeMs > 6 * 3600e3 && !live(join(dir, name))) rmSync(join(dir, name), { recursive: true, force: true });
    } catch {
      // gone meanwhile, or not ours to remove
    }
  }
}

// Set in the isolated env; a process that already has it (a test file node --test spawns) is inside a run's isolation.
export const MARK = 'ONSCOPE_TEST_ISOLATED';

export function isolate() {
  sweepStale(tmpdir());
  const home = mkdtempSync(join(tmpdir(), 'onscope-suite-'));
  writeFileSync(join(home, PID_FILE), String(process.pid));
  const config = join(home, 'config');
  const desk = join(home, 'desk');
  // Both data folders a test could reach: CLAUDE_CONFIG_DIR's and the default one under HOME.
  const sentinels = [join(config, 'onscope'), join(home, '.claude', 'onscope')].map((data) => {
    mkdirSync(data, { recursive: true });
    const text = JSON.stringify({ env: { ONSCOPE_MASTER: data, ONSCOPE_CWD: desk }, permissions: { allow: ['Bash(node /sentinel/worker.mjs:*)'] } });
    writeFileSync(join(data, 'master-settings.json'), text);
    return { data, text };
  });
  mkdirSync(desk);
  // Every temp dir a test makes (os.tmpdir()) lands inside the throwaway HOME, so a process a test starts names this
  // run's folder in its argv or env (HOME, CLAUDE_CONFIG_DIR, a script path) when the test gave it a clean env with a
  // temp HOME or path. One started with an empty env and no temp path is not seen.
  const tmp = join(home, 'tmp');
  mkdirSync(tmp);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ONSCOPE_')));
  // ONSCOPE_HEAVY_SLOTS 0: a check a test starts (a role check, a nested suite) takes no heavy-check slot, so it never
  // waits behind the run's own slot or writes a slot file into this throwaway data folder (#481).
  Object.assign(env, { HOME: home, CLAUDE_CONFIG_DIR: config, ONSCOPE_MASTER: sentinels[0].data, ONSCOPE_CWD: desk, ONSCOPE_HEAVY_SLOTS: '0', [MARK]: home, TMPDIR: tmp });

  // Checks the sentinels and the leftover processes, removes the throwaway HOME and returns the run's exit code (1 when
  // a test wrote a data folder or left a process running).
  function finish(code) {
    // #613: a run that had already failed says so on each isolation line, so the last line of a cut log is not read as
    // the only failure of a run that passed.
    const failed = code ? `the run had already failed: exit ${code}` : '';
    const left = leftoverCheck(home, failed);
    code = code || left; // the first failure's own exit code is kept
    for (const { data, text } of sentinels) {
      const file = join(data, 'master-settings.json');
      const problems = existsSync(data) ? readdirSync(data, { recursive: true }).filter((f) => f !== 'master-settings.json').map((f) => `new ${f}`) : ['the folder was removed'];
      if (!existsSync(file) || readFileSync(file, 'utf8') !== text) problems.unshift('master-settings.json changed');
      if (problems.length) {
        process.stderr.write(`\nonscope test isolation: the suite wrote the onscope data folder it was given (${data}): ${problems.join('; ')}${failed && ` (${failed})`}\nA test must give every script it runs its own temp HOME and CLAUDE_CONFIG_DIR.\n`);
        code = code || 1;
      }
    }
    rmSync(home, { recursive: true, force: true, maxRetries: 3 });
    return code;
  }
  return { env, finish };
}

// The processes still alive that name `root` (the run's throwaway HOME, either spelling of its path) in their command
// line or environment: { pid, command }. This process and the lister itself are left out. Linux reads /proc; any other
// system asks ps, whose -E (macOS, BSD) appends each process's environment to its command. Throws when the list
// cannot be read: a failed read is no "none left" (never an empty list for it).
function leftovers(root) {
  const names = [...new Set([root, realpathSync.native(root)])];
  const hit = (text) => names.some((n) => text.includes(n));
  const found = [];
  if (process.platform === 'linux') {
    for (const pid of readdirSync('/proc').filter((n) => /^\d+$/.test(n)).map(Number)) {
      if (pid === process.pid) continue;
      let command, environ;
      try {
        command = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').join(' ').trim();
        environ = readFileSync(`/proc/${pid}/environ`, 'utf8');
      } catch {
        continue; // gone meanwhile, or another user's
      }
      if (command && (hit(command) || hit(environ))) found.push({ pid, command });
    }
    return found;
  }
  // The lister gets a bare env and no path of the run, so it never names the run itself.
  const ps = (flags) => {
    const r = spawnSync('ps', [...flags, '-ww', '-A', '-o', 'pid=,command='], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin' }, maxBuffer: 64 * 1024 * 1024 });
    if (r.error || r.status !== 0) throw new Error(`ps ${flags.join(' ')} failed: ${r.error?.message ?? r.stderr.trim()}`);
    return new Map(r.stdout.split('\n').map((l) => /^\s*(\d+) (.*)$/.exec(l)).filter(Boolean).map((m) => [Number(m[1]), m[2]]));
  };
  const matched = [...ps(['-E'])].filter(([pid, line]) => pid !== process.pid && hit(line));
  if (!matched.length) return found; // the clean run's case: one ps call, not two
  const plain = ps([]); // the command alone, without the environment -E appended
  for (const [pid] of matched) if (plain.has(pid)) found.push({ pid, command: plain.get(pid) });
  return found;
}

// 1 (after naming and ending each) when a process the run started is still alive, else 0. Only a process seen twice,
// 1 s apart, counts: one that was already exiting at the end is no leftover.
function leftoverCheck(root, failed) {
  let left;
  try {
    const first = leftovers(root);
    if (first.length) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
      const again = new Map(leftovers(root).map((p) => [p.pid, p.command]));
      left = first.filter((p) => again.get(p.pid) === p.command);
    } else left = [];
  } catch (e) {
    process.stderr.write(`\nonscope test isolation: could not list the processes left after the run (${e.message}), so leftovers are unchecked.\n`);
    return 1;
  }
  if (!left.length) return 0;
  for (const { pid } of left) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // gone already
    }
  }
  const list = left.map((p) => `  pid ${p.pid}: ${p.command.length > 300 ? `${p.command.slice(0, 300)}…` : p.command}`).join('\n');
  process.stderr.write(`\nonscope test isolation: ${left.length} process(es) the suite started were still running after it ended (now ended${failed && `; ${failed}`}):\n${list}\nA test must end every process it starts, detached ones too (#468).\n`);
  return 1;
}

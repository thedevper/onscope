// The test isolation both entry points share: npm test (isolated.mjs) and any `node --import ./tests/lib/preload.mjs --test`
// run (npm run test:node, one file). It makes a throwaway HOME and CLAUDE_CONFIG_DIR, set up as if from a master session
// whose data folder is the throwaway one, drops the caller's ONSCOPE_* and, at the end, fails when any test wrote that data
// folder. So a test that reaches for the user's real onscope data instead of its own temp dir fails here, never in the
// user's files (2026-11-04: a run overwrote the real master settings with lines naming the repo copy).
// It also fails the run when a process the suite started is still alive at the end (#468: a test's detached fake claude
// was left looping forever, 94 of them over a day of runs, several GB): see leftovers() below.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A killed run never reaches finish(), so its HOME stays in the real temp dir: an onscope- folder whose top-level mtime is
// over 6 hours old is taken for such a leftover and removed. tests/helpers.mjs runs this sweep on its tmpdir() when it
// loads; inside a run that is this run's own temp dir (TMPDIR below), so isolate() sweeps the real one.
// #816: a live run's root was removed mid-run. Its top-level mtime stays at its start, so age alone does not tell a live
// root from a leftover: a root holds the pid of the run that made it (PID_FILE), and is kept while that pid is alive.
// A dead run's pid reused by another process keeps its root until that process ends too: a leak, never a live root lost.
// Limit (#845): the pid only protects a root from a sweeper that reads it. A runner on a branch from before #816 sweeps
// by age alone, so it can still remove a live root of this code, and its own roots carry no pid file (swept by age).
// What made a live root look 6 hours old is still unknown (#816), so each removal appends one line to SWEEP_LOG in the
// swept folder: the sweeper's clock and pid, the root, its mtime and birthtime (about when its run started) and its
// pid file's text. A run whose own root is gone at the end names that log (finish() below).
export const PID_FILE = 'run.pid';
export const SWEEP_LOG = 'onscope-sweep.log';
const running = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM'; // alive, someone else's
  }
};
// The text of a root's pid file, null when it has none (a test's temp dir, or a root from before #816).
function pidText(dir) {
  try {
    return readFileSync(join(dir, PID_FILE), 'utf8');
  } catch {
    return null;
  }
}
const live = (text) => {
  const pid = Number(text);
  return Number.isInteger(pid) && pid > 0 && running(pid); // no file: Number(null) is 0
};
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
      if (!st.isDirectory() || Date.now() - st.mtimeMs <= 6 * 3600e3) continue;
      const pid = pidText(join(dir, name));
      if (live(pid)) continue;
      const line = { at: new Date().toISOString(), sweeper: process.pid, root: join(dir, name), mtime: st.mtime.toISOString(), birthtime: st.birthtime.toISOString(), pid };
      try {
        rmSync(join(dir, name), { recursive: true }); // no force: a root another sweeper already removed throws ENOENT
      } catch (e) {
        if (e.code === 'ENOENT' && !existsSync(join(dir, name))) continue; // its remover logs it
        line.failed = e.code ?? String(e); // part of it may be gone: the line still says so
      }
      try {
        appendFileSync(join(dir, SWEEP_LOG), `${JSON.stringify(line)}\n`);
      } catch {
        // a log that cannot be written loses that line only
      }
    } catch {
      // gone meanwhile, or not ours to remove
    }
  }
}

// Set in the isolated env; a process that already has it (a test file node --test spawns) is inside a run's isolation.
export const MARK = 'ONSCOPE_TEST_ISOLATED';

export function isolate() {
  const realTmp = tmpdir();
  sweepStale(realTmp);
  const home = mkdtempSync(join(realTmp, 'onscope-suite-'));
  const names = [...new Set([home, realpathSync.native(home)])]; // both spellings, read while it exists (#845)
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
    // #845: a root swept while its run lived (#816) is named, with the log that says who removed it and when.
    // Its data folders went with it, so the sentinels are not blamed on a test; the leftover check still runs.
    const gone = pidText(home) !== String(process.pid); // removed, or removed and partly made again by a test
    if (gone) process.stderr.write(`\nonscope test isolation: this run's HOME (${home}) was removed while the run lived; each sweep removal is logged in ${join(realTmp, SWEEP_LOG)}${failed && ` (${failed})`}.\n`);
    const left = leftoverCheck(names, failed);
    code = code || left || (gone ? 1 : 0); // the first failure's own exit code is kept
    for (const { data, text } of gone ? [] : sentinels) {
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

// The processes still alive that name one of `names` (the run's throwaway HOME, both spellings of its path) in their command
// line or environment: { pid, command }. This process and the lister itself are left out. Linux reads /proc; any other
// system asks ps, whose -E (macOS, BSD) appends each process's environment to its command. Throws when the list
// cannot be read: a failed read is no "none left" (never an empty list for it).
export function leftovers(names) {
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
function leftoverCheck(names, failed) {
  let left;
  try {
    const first = leftovers(names);
    if (first.length) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
      const again = new Map(leftovers(names).map((p) => [p.pid, p.command]));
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

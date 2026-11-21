// Whether a pid is still the process a record names: Claude Code's sessions/<pid>.json (its procStart), a worktree
// lock, a master's own claude. A record can outlive its process, and the pid be given out again since, so a pid alone
// may be another program's by now. One rule for every reader (wake.mjs, master-start nameLines, restart.mjs, worker.mjs,
// liveSessions): the start time `ps -o lstart=` prints, read in UTC with the C locale as Claude Code writes procStart,
// words joined by one space. No imports: the pane loads wake.mjs in the engine, which runs no node modules, so the
// caller runs ps (psStartArgv) and passes its output in.

// One spacing for a start time (ps pads a one-digit day with a space; a record may not).
export const startWords = (t) => String(t ?? '').trim().split(/\s+/).join(' ');

// ps for the start times of `pids`, one row each: "<pid> <lstart>". A pid not running has no row (ps exits 1 only when
// none runs, so the rows are read, not the exit code).
export const psStartArgv = (pids) => ['/usr/bin/env', 'TZ=UTC0', 'LC_ALL=C', '/bin/ps', '-o', 'pid=', '-o', 'lstart=', '-p', pids.join(',')];

// ps's rows as a Map of pid to start time.
export function parseStarts(stdout) {
  const starts = new Map();
  for (const l of String(stdout ?? '').split('\n')) {
    const m = /^\s*(\d+)\s+(\S.*)$/.exec(l);
    if (m) starts.set(Number(m[1]), startWords(m[2]));
  }
  return starts;
}

// Is `pid` still the process started at `procStart`? true when ps gives it that start, false when another (the pid
// given out again), undefined when it cannot tell: no start recorded, or none read for that pid (ps failed, or the
// process ended). `starts` is parseStarts' Map. Each caller says what an undefined means for it.
export function sameStart(pid, procStart, starts) {
  const want = typeof procStart === 'string' ? startWords(procStart) : '';
  const now = starts.get(pid);
  if (!want || !now) return undefined;
  return now === want;
}

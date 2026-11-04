// The Claude Code session a script runs under, read from its process: the command line of the nearest
// ancestor whose program is claude (split on spaces), or [] when none is found within 12 hops.
import { spawnSync } from 'node:child_process';
import { basename } from 'node:path';

export function claudeArgv() {
  let pid = process.ppid;
  for (let hop = 0; hop < 12 && pid > 1; hop++) {
    const r = spawnSync('ps', ['-ww', '-o', 'ppid=', '-o', 'command=', '-p', String(pid)], { encoding: 'utf8' });
    const m = /^\s*(\d+)\s+(.*)$/.exec((r.stdout ?? '').trim());
    if (!m) return [];
    const argv = m[2].split(/\s+/);
    if (basename(argv[0]) === 'claude' || /\/claude\/versions\//.test(argv[0])) return argv;
    pid = Number(m[1]);
  }
  return [];
}

// The Claude Code session a script runs under, read from its process: the command line of the nearest
// ancestor whose program is claude, or [] when none is found within 12 hops.
import { spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';

// ps prints the command line with its quoting lost, so a claude installed under a path with a space reads
// as several words. The program is the shortest start of the line that names claude (…/claude or
// …/claude/versions/<v>): taken as it is when it has no space (as before: a version file an update has since
// removed, a relative ./claude), and only when it is a file on disk when it has one; the rest splits on
// spaces (the flags read from it carry none). `isFile` is a test seam.
const fileOnDisk = (p) => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};
export function splitCommand(line, isFile = fileOnDisk) {
  const re = /(?:^|\/)claude(?:\/versions\/[^/\s]+)?(?=\s|$)/g;
  for (let m; (m = re.exec(line)); ) {
    const program = line.slice(0, m.index + m[0].length);
    if (!/\s/.test(program) || (program.startsWith('/') && isFile(program))) return [program, ...line.slice(program.length).split(/\s+/).filter(Boolean)];
  }
  return null;
}

export function claudeArgv() {
  let pid = process.ppid;
  for (let hop = 0; hop < 12 && pid > 1; hop++) {
    const r = spawnSync('ps', ['-ww', '-o', 'ppid=', '-o', 'command=', '-p', String(pid)], { encoding: 'utf8' });
    const m = /^\s*(\d+)\s+(.*)$/.exec((r.stdout ?? '').trim());
    if (!m) return [];
    const argv = splitCommand(m[2]);
    if (argv) return argv;
    pid = Number(m[1]);
  }
  return [];
}

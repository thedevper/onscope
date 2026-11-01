// The project a per-project write goes to: the nearest folder above dir (or the cwd) holding
// .git, so a subfolder shares its repo's settings and answers. With no .git found, only an
// explicit dir counts. The home folder is never a project. Throws with the reason.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

export function projectRoot(dir) {
  const start = resolve(dir ?? process.cwd());
  let root = start;
  for (let d = start; ; d = dirname(d)) {
    if (existsSync(join(d, '.git'))) {
      root = d;
      break;
    }
    if (dirname(d) === d) {
      if (dir === undefined) throw new Error('no .git above the current folder: pass --dir <project root>');
      break;
    }
  }
  if (root === resolve(process.env.HOME || homedir())) throw new Error(`${root} is the home folder, not a project: pass --dir <project root>`);
  return root;
}

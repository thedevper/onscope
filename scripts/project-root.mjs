// The project a per-project write goes to: the nearest folder above dir (or the cwd) holding
// .git, so a subfolder shares its repo's settings and answers. The walk stops below HOME, so a
// dotfiles repo at HOME is never the project. With no .git found, an explicit dir is the
// project. HOME itself, or a link to it, never is. Throws with the reason.
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

export const real = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};

export function projectRoot(dir) {
  const home = real(process.env.HOME || homedir());
  let root = dir === undefined ? undefined : resolve(dir);
  for (let d = resolve(dir ?? process.cwd()); real(d) !== home; d = dirname(d)) {
    if (existsSync(join(d, '.git'))) {
      root = d;
      break;
    }
    if (dirname(d) === d) break;
  }
  if (root === undefined) throw new Error('no .git found below the home folder: pass --dir <project root>');
  if (real(root) === home) throw new Error(`${root} is the home folder, not a project: pass --dir <project root>`);
  return root;
}

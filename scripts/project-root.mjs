// The project a per-project write goes to: the nearest folder above dir (or the cwd) holding
// .git, so a subfolder shares its repo's settings and answers. The walk stops below HOME, so a
// dotfiles repo at HOME is never the project. With no .git found, an explicit dir is the
// project. HOME itself, a link to it, or a folder holding it (such as /) never is. Throws with
// the reason.
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';

export const real = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};

export function projectRoot(dir) {
  const home = real(process.env.HOME || homedir());
  const start = resolve(dir ?? process.cwd());
  const underHome = real(start).startsWith(home + sep);
  let root = dir === undefined ? undefined : start;
  for (let d = start; real(d) !== home; d = dirname(d)) {
    if (existsSync(join(d, '.git'))) {
      root = d;
      break;
    }
    if (dirname(d) === d) break;
  }
  if (root === undefined) throw new Error(`no .git found ${underHome ? 'below the home folder' : 'above this folder'}: pass --dir <project root>`);
  const r = real(root);
  if (r === home) throw new Error(`${root} is the home folder, not a project: pass --dir <project root>`);
  // "/" or any folder that holds HOME is far too wide to be one project.
  if (dirname(r) === r || home.startsWith(r.endsWith(sep) ? r : r + sep)) throw new Error(`${root} holds the home folder, not a project: pass --dir <project root>`);
  return root;
}

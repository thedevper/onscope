// node, git and claude, found on PATH when a script needs one. No full path is recorded: a node upgrade
// removed a recorded versioned path and workers could not start (2026-11-05).
import { accessSync, constants, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { missingTool } from './install.mjs';
import { atOrAboveHome, real, under } from './paths.mjs';

export { missingTool };

// A terminal's per-window wrapper shim (cmux puts <app data>/cmux-cli-shims/<window id> first on PATH) is not
// the tool: it disappears with its window and adds the terminal's own --settings and hooks to every call.
const SHIM_DIR = /(^|\/)cmux-cli-shims(\/|$)/;

// The first executable file `name` on PATH (absolute entries only), as found there. Throws missingTool when
// there is none, and refuses one that is, or links to, a file inside the working folder `cwd`: a repo could
// plant its own `git` or `node` there. A cwd that is HOME, above it or / is no repo: every install place is
// inside it (~/.local/bin/claude, /usr/bin/git), so it is not checked.
export function which(name, { path = process.env.PATH, cwd = process.cwd() } = {}) {
  const hit = (path || '').split(':').filter((d) => isAbsolute(d) && !SHIM_DIR.test(d)).map((d) => join(d, name)).find((p) => {
    try {
      accessSync(p, constants.X_OK);
      return statSync(p).isFile();
    } catch {
      return false;
    }
  });
  if (!hit) throw new Error(missingTool(name));
  return refuseInside(name, hit, cwd);
}

// `p` itself, unless it is, or links to, a file inside the working folder `cwd` (not checked for HOME, above
// it or /). Also for a binary already running, such as process.execPath. Its folder is resolved as well: a
// link planted in the folder may lead outside it (node_modules/.bin/node -> the real node), and a cwd may be
// spelt through a link (/var for /private/var).
export function refuseInside(name, p, cwd = process.cwd()) {
  const here = real(cwd);
  if (!atOrAboveHome(here) && [p, real(p), join(real(dirname(p)), basename(p))].some((q) => under(q, here) || under(q, cwd))) throw new Error(`${name} on PATH is ${p}, inside the working folder ${here}; onscope does not run a tool from there. Take that folder off PATH`);
  return p;
}

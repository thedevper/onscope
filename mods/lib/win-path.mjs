// Windows paths as the mods read them. Plain JS, so evals/guard-replay loads the safety guard with it as it is.

// Whether a path names a drive or a share, which no path of macOS or Linux from absDir() (paths.ts) does.
export const isWin = (path) => /^(?:[a-z]:|[\\/]{2})/i.test(path);

// A path given to a tool on Windows, with / between its parts and its drive as C: (Git Bash's /c/x is C:/x, as Claude
// Code's own tools read it).
export const winSlash = (path) => path.replace(/\\/g, '/').replace(/^\/(?:cygdrive\/)?([a-z])(?=\/|$)/i, '$1:');

// The file Edit, Write and NotebookEdit open for a path as it was given, on any system: without the white space around
// it, ~ as `home` (kept when there is none), . and .. resolved by the text alone and no slash twice or at the end, as
// the tools do before they open it. So /d/safety.json/x/.. is /d/safety.json. A relative path stays relative.
// Windows also takes the dots and spaces off the end of each name, so safety.json. is safety.json there. Only to refuse
// more: a program may open such a name as it is written.
export function toolPath(given, win, home) {
  const typed = given.trim();
  const full = home && /^~(?=[\\/]|$)/.test(typed) ? home + typed.slice(1) : typed;
  const path = win ? winSlash(full) : full;
  const top = (win ? /^(?:[a-z]:|\/\/[^/]+\/[^/]+)?\/*/i : /^\/*/).exec(path)[0];
  const names = [];
  for (const part of path.slice(top.length).split('/')) {
    const n = win ? part.replace(/[. ]+$/, '') || part.trimEnd() : part;
    if (n === '' || n === '.') continue;
    if (n !== '..' || (!top && (!names.length || names.at(-1) === '..'))) names.push(n);
    else names.pop();
  }
  return top.replace(/\/+$/, '/') + names.join('/');
}

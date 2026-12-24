// #1323: finished PRs that wait on a teammate's merge, one list with their age (worker.mjs --teammate, --teammates).
// D/teammate.json is apart from ready.json: a held PR waits for the owner, one here for a colleague. Nothing here
// writes to GitHub.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeJsonAtomic } from '../../../../scripts/lib/io.mjs';
import { withLock } from '../../../../scripts/lib/lock.mjs';

export const TEAMMATE_FILE = 'teammate.json';
const DAY = 86_400_000;

// No file is no row; one that cannot be read is an error, never an empty list.
export function teammateRows(dir) {
  const file = join(dir, TEAMMATE_FILE);
  if (!existsSync(file)) return [];
  let rows;
  try {
    rows = JSON.parse(readFileSync(file, 'utf8'))?.rows;
  } catch {
    rows = undefined;
  }
  if (!Array.isArray(rows)) throw new Error(`${file} could not be read as the teammate list`);
  return rows;
}

export const setTeammateRows = (dir, fn) => withLock(join(dir, TEAMMATE_FILE), () => {
  const rows = fn(teammateRows(dir));
  writeJsonAtomic(join(dir, TEAMMATE_FILE), { version: 1, rows });
  return rows;
});

export const samePr = (a, b) => a.github === b.github && a.pr === b.pr;

// The rows as GitHub has them now, oldest PR first. `read(row)` gives the PR or throws: a failed read keeps the row.
// `gone` are the merged and closed ones, for the caller to take off.
export function teammateView(rows, { read, start, clean = String, now = Date.now() }) {
  const age = (at) => (Number.isFinite(Date.parse(at)) ? `open ${Math.max(0, Math.floor((now - Date.parse(at)) / DAY))} days` : 'age unknown');
  const gone = [];
  const lines = [];
  for (const r of [...rows].sort((a, b) => Date.parse(a.opened) - Date.parse(b.opened) || 0)) {
    let p;
    let why;
    try {
      p = read(r);
    } catch (err) {
      why = clean(String(err.message).split('\n')[0]).slice(0, 200);
    }
    const lead = `${clean(r.worker)} PR #${r.pr} https://github.com/${r.github}/pull/${r.pr} | ${clean(r.repo)} | ${clean(p?.title ?? r.title) || '(no title)'} | ${age(p?.created_at ?? r.opened)}`;
    if (p && p.state !== 'open') {
      gone.push(r);
      lines.push(`${lead} | ${p.merged ? 'merged' : 'closed'} on GitHub: off the list now`);
      continue;
    }
    const base = clean(p?.base?.ref ?? r.base);
    const state = why ? `READ FAILED, kept on the list: ${why}` : p.mergeable === true ? `merges cleanly into ${base}` : p.mergeable === false ? `CONFLICTS with ${base}` : 'GitHub does not say yet whether it merges cleanly';
    lines.push(`${lead} | ${state}\n  when the teammate is ready: ${start({ ...r, base: p?.base?.ref ?? r.base })}`);
  }
  return { lines, gone };
}

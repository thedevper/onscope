// The bug reports a reader of qa/bugs does not read (#1347): every BUG-*.md, in any letter case, under the reports
// folder or a bug-test folder, other than the ones directly in the reports folder named REPORT_NAME.
// None is left out silently: each is named, with why and what to rename it to.
import { readdirSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

export const REPORT_NAME = /^BUG-\d+.*\.md$/;

// `skipped` is [{ file, why }], with paths from `root`: each report not read, told a number of its own, and each entry
// that could not be read at all (a link loop, no permission), so the command never fails over one. `next` is the free
// number after every report found and every number offered.
export function scanBugs(root, reports, ...testDirs) {
  const rel = (p) => relative(root, p).replaceAll('\\', '/') || '.';
  const seen = new Set();
  const found = [];
  const unreadable = [];
  const failed = (path, e) => unreadable.push({ file: rel(path), why: `could not be read: ${e.code ?? e.message}` });
  const walk = (dir) => {
    let names;
    try {
      // Not existsSync: it calls a link loop missing.
      if (!statSync(dir, { throwIfNoEntry: false })) return;
      const real = realpathSync(dir);
      if (seen.has(real)) return;
      seen.add(real);
      names = readdirSync(dir).sort();
    } catch (e) {
      failed(dir, e);
      return;
    }
    const folders = [];
    for (const name of names) {
      const path = join(dir, name);
      try {
        if (statSync(path, { throwIfNoEntry: false })?.isDirectory()) folders.push(path);
        else if (/^bug-.*\.md$/i.test(name)) found.push({ path, name });
      } catch (e) {
        failed(path, e);
      }
    }
    // Files first, then folders, so a symlink back to a folder already walked adds nothing.
    for (const f of folders) walk(f);
  };
  for (const dir of [reports, ...testDirs]) walk(dir);
  const first = Math.max(0, ...found.map((f) => Number(/^bug-(\d+)/i.exec(f.name)?.[1] ?? 0))) + 1;
  const unread = found.filter((f) => dirname(f.path) !== reports || !REPORT_NAME.test(f.name));
  const renames = unread.map((f, i) => {
    const why = [
      dirname(f.path) !== reports && `not directly in ${rel(reports)}/`,
      !REPORT_NAME.test(f.name) && 'its name is not BUG-<number>…md (BUG and md in that case)',
    ].filter(Boolean).join('; ');
    return { file: rel(f.path), why: `${why}. Move it to ${rel(reports)}/BUG-${first + i}-<slug>.md and set its id: to BUG-${first + i}` };
  });
  const skipped = [...renames, ...unreadable].sort((a, b) => (a.file < b.file ? -1 : 1));
  return { next: first + unread.length, skipped };
}

// The same list as a section of a PR comment; no lines when nothing was skipped.
export const skippedSection = (skipped) => (skipped.length
  ? ['', '### Bug reports not read', '', 'These reports are not counted here. Fix each, then run QA again.', '', ...skipped.map((s) => `- \`${s.file}\`: ${s.why}`)]
  : []);

// The shell line that installs catalog skills from a git clone, built from plain strings. Its one
// import is the shared quote() (scripts/lib/quote.mjs, which has none): scripts/recommend.mjs prints
// the line, and the safety-guard mod's tests run it through the guard, so what /setup runs "as printed" is
// what the guard is tested on (issue #1).
import { quote } from './lib/quote.mjs';

export { quote };

// Written into each skill folder onscope installs, so a same-named folder from elsewhere
// never counts as this item.
export const MARK = '.onscope-source';

// One subshell: the temp clone goes on any exit, a target that exists is skipped and reported,
// and every value is quoted. Skills are pinned to `ref`. `names` are the folder names under
// `dest`; a skill path "." is the whole repo.
// The clone folder `clone` is a literal path, not $(mktemp -d), so the line reads the same every time it
// is printed. Plain mkdir refuses it if it already exists, and only then is the trap
// set, so the chain never removes a folder it did not make. No glob outside a read either: a
// pattern under a temp folder whose path holds "claude" counts as one that may name the data folder.
export function skillInstall({ source, ref, skills, names }, dest, clone) {
  const d = quote(clone);
  const to = quote(dest);
  const steps = [`mkdir -m 700 ${d}`, `trap ${quote(`rm -rf ${d}`)} EXIT`, `git clone -q -- ${quote(source)} ${d}`, `git -C ${d} checkout -q --detach ${quote(ref)}`, `mkdir -p ${to}`];
  skills.forEach((p, k) => {
    const target = `${to}/${quote(names[k])}`;
    // The author's licence travels with the copy, unless the skill folder already has one.
    const copy = p === '.' ? `mkdir ${target} && git -C ${d} archive HEAD | tar -x -C ${target}` : `cp -R ${d}/${quote(p)} ${target} && { ls ${target}/LICENSE* >/dev/null 2>&1 || { git -C ${d} archive HEAD -- 'LICENSE*' 2>/dev/null | tar -x -C ${target} && ls ${target}/LICENSE* >/dev/null 2>&1; }; }`;
    const mark = `printf '%s %s\\n' ${quote(source)} ${quote(ref)} > ${target}/${MARK}`;
    steps.push(`if [ -e ${target}/${MARK} ]; then echo skipped ${target}: already installed by onscope; elif [ -e ${target} ] || [ -L ${target} ]; then echo skipped ${target}: exists, not from onscope; else ${copy} && ${mark}; fi`);
  });
  return `(${steps.join(' && ')})`;
}

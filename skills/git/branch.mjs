// The git skill's branch rule as code: the "Check a name" regex of SKILL.md beside this file, read at the first call,
// so the skill and worker.mjs cannot disagree.
import { readFileSync } from 'node:fs';

const SKILL = new URL('./SKILL.md', import.meta.url);
const read = () => /## Check a name\s+`([^`]+)`/.exec(readFileSync(SKILL, 'utf8'))?.[1] ?? fail();
const fail = () => { throw new Error(`${SKILL.pathname} has no branch rule under "## Check a name" (a regex in backticks)`); };
let rule;
export const branchOk = (name) => (rule ??= new RegExp(read())).test(name);

// The branch names the guard reads in the merge push `git push origin <branch>:main` (scripts/broker.mjs), shared with
// worker.mjs --go (#1322), so a go never names a push the guard cannot read.
export const BRANCH = String.raw`(?!-)[\w./-]+`;
export const RESERVED = /^(?:main|master|HEAD)$|^(?:refs|heads|tags|remotes)\//;
export const canMergePush = (branch) => new RegExp(`^${BRANCH}$`).test(branch) && !RESERVED.test(branch);

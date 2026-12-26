// #1400: one expected time in the start line, read from the job list's closed jobs of the same repo (lib/jobs.mjs): from
// the time a job was given to a worker to the time it was closed as done by a merge. A job closed with none (a trial, a
// read-only report) takes minutes and says nothing of a change. Fewer than MIN_JOBS: no time and no guess. The review
// depth of a job is not stored, so the shortest and longest are said beside the median.
const MIN_JOBS = 3;

const said = (ms) => {
  const min = Math.max(1, Math.round(ms / 60_000));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
};

// A job ended in a merge: a PR of it was seen merged, or its `how` is one worker.mjs writes for a merge (--go's
// landing, a PR seen merged, the end after a done report).
const MERGE_HOW = /^merged as [0-9a-f]{7,}$|^PR #\d+ is merged$|ended after its done report, its PR merged$/;
const merged = (j) => Boolean(j.merged?.length) || MERGE_HOW.test(j.closed.how ?? '');

export function expectedTime(jobs, repoPath) {
  const took = jobs
    .filter((j) => j.repoPath === repoPath && j.closed?.as === 'done' && merged(j))
    .map((j) => Date.parse(j.closed.at) - Date.parse(j.linked)) // a job closed with no worker has no linked: NaN, left out
    .filter((ms) => ms > 0)
    .sort((a, b) => a - b);
  if (took.length < MIN_JOBS) return '';
  const mid = took.length >> 1;
  const median = took.length % 2 ? took[mid] : (took[mid - 1] + took[mid]) / 2;
  return ` Expected time to the finished job: about ${said(median)}, from ${said(took[0])} to ${said(took.at(-1))}, ${took.length} merged jobs of this repo.`;
}

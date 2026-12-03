// #821: does a worker's PR body carry the Checks block `worker.mjs --checks` printed for the PR's own head?
//   node checks-head.mjs <pr number or URL> [-R <owner/repo>]
// Prints one line and exits 0: `checks: …` saying the block's head matches the PR head, or names it stale or missing
// (a finding for the review: truthful-report). Exit 2 when gh cannot read the PR: never a clean pass.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { NO_RUN } from '../../../scripts/lib/tested-trees.mjs';

// The block's head: the line right after the "### Checks" heading, as worker.mjs --checks prints it.
const BLOCK = /^### Checks[ \t]*\r?\nHead `([0-9a-f]{7,64})`/m;
export function blockHead(body) {
  return BLOCK.exec(String(body ?? ''))?.[1] ?? null;
}

// The verdict for a PR body and its head commit.
export function verdict(body, head) {
  const h = blockHead(body);
  if (!h) return 'checks: no Checks block from worker.mjs --checks in the PR body: every count in it was typed by hand (truthful-report)';
  if (!head.startsWith(h)) return `checks: stale: the Checks block names ${h}, the PR head is ${head.slice(0, 7)}: the worker reruns its done-check and pastes a new block (truthful-report)`;
  const block = body.slice(body.search(BLOCK)).split(/\n(?=#{1,6} )/)[0]; // up to the next heading
  if (block.split('\n').some((l) => l.startsWith(`- ${NO_RUN}`))) return `checks: the Checks block names the PR head ${h} but no check ran on it: the worker runs its done-check and pastes a new block (truthful-report)`;
  // any exit in the block counts, on any line: a command printed over two lines (an older block) still shows its exit
  if (!/` exit \d+/.test(block)) return `checks: the Checks block names the PR head ${h} but lists no check run: it was cut or typed by hand; the worker pastes the block worker.mjs --checks prints (truthful-report)`;
  const red = /` exit (?!0\b)\d+/.test(block);
  return `checks: the Checks block names the PR head ${h}${red ? '; a check in it exited non-zero: read it before the go' : ''}`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const ok = (args.length === 1 || (args.length === 3 && args[1] === '-R')) && !args[0].startsWith('-');
  if (!ok) {
    console.error('usage: checks-head.mjs <pr number or URL> [-R <owner/repo>]');
    process.exit(2);
  }
  const r = spawnSync('gh', ['pr', 'view', args[0], ...args.slice(1), '--json', 'body,headRefOid'], { encoding: 'utf8' });
  let pr;
  try {
    if (r.status !== 0) throw new Error((r.stderr || r.error?.message || 'failed').trim().split('\n')[0]);
    pr = JSON.parse(r.stdout);
  } catch (e) {
    console.error(`checks-head: gh pr view ${args[0]}: ${e.message}`);
    process.exit(2);
  }
  console.log(verdict(pr.body, pr.headRefOid));
}

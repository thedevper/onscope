// R17: a PR handed to a team outside the owner gets one separate reviewer and one real run at every depth, and
// security-review runs only when the diff touches the one security list. Both rules are text Claude follows, so these
// tests pin the text and that no other loaded file says it differently; they do not show that a session obeys it.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.mjs';

const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const SKILL = 'skills/review/SKILL.md';
const REVIEWERS = 'skills/review/references/reviewers.md';
const MASTER_REVIEW = 'skills/review/references/master-review.md';
const lineOf = (p, start) => read(p).split('\n').find((l) => l.startsWith(start)) ?? '';
// Every Markdown file a session loads. tune-notes.md is the dated history of past wordings.
const loaded = ['skills', 'agents', 'rules', 'output-styles', 'plugins'].flatMap((dir) => readdirSync(join(ROOT, dir), { recursive: true })
  .map((f) => join(dir, f)).filter((f) => f.endsWith('.md') && !f.includes('node_modules') && !f.endsWith('tune-notes.md')));

test('AC17.1 a hand-over gets the lens and a real run on the PR head at every depth', () => {
  const pointer = lineOf(SKILL, '**Hand-over**');
  assert.match(pointer, /a repo where a colleague merges/);
  assert.match(pointer, /at every depth, 0 included, the master in its review of a worker's PR \(with no master, the session itself\) first does `references\/master-review\.md`'s \*\*Hand-over\*\*: one separate lens, one real run\./);
  assert.match(pointer, /A worker's self-check does and claims neither\./);
  const rule = lineOf(MASTER_REVIEW, '- **Hand-over**');
  assert.match(rule, /at every depth, even where `review-start\.mjs` prints `reviewers: none at depth 0`/);
  assert.match(rule, /before the hand-over the master \(with no master, the session itself\) starts one separate `onscope:review-lens` agent/);
  assert.match(rule, /the page, endpoint, command or job the PR changes/);
  assert.match(rule, /once as its user would, on the PR head, never on production\./);
  assert.match(rule, /for a docs-only PR the built page or rendered doc, read as its reader/);
  assert.match(rule, /The hand-over is the master's report to the owner that the PR is finished; a worker's `gh pr ready` is not it\./);
  assert.match(rule, /in the worker's own worktree while that is clean and on the PR head, else in a throwaway copy of the head .*"no checkout here" is no reason for `none`\./);
  assert.match(rule, /At depth 0 no prompt file is written: start the lens yourself, as a depth 1 run, with the destination, the diff command and the PR link\./);
  // The places that say "no lens at depth 0" let the hand-over through.
  assert.match(lineOf(SKILL, 'First run `node'), /no reviewer or lens except a hand-over's/);
  assert.match(lineOf(REVIEWERS, '- **Lens agent**'), /^- \*\*Lens agent\*\* \(depths 1 and 2, and every hand-over\)/);
});

test('AC17.2 the report names the real run, and a PR without one is not called ready', () => {
  const rule = lineOf(MASTER_REVIEW, '- **Hand-over**');
  assert.match(lineOf(SKILL, '**Hand-over**'), /With no run, the PR is not called ready\./);
  assert.match(rule, /`Real run: <what was run, what was seen>` or `Real run: none: <why>`/);
  assert.match(rule, /`none` is no run: the PR is not called ready or finished, the master tells the owner why in one line, and the owner decides\./);
  assert.match(read(SKILL).split('## 5. Report')[1].split('\n## ')[0], /a hand-over's `Real run:` line/);
  assert.match(lineOf('skills/master/references/done.md', '- **A PR a teammate reviews and merges:**'), /On `Real run: none` \(the review skill's \*\*Hand-over\*\*\) tell the owner why in one line, call it neither ready nor finished, and the owner decides: on a yes to hand it over without a run, the same steps follow, and the report says it was not run; on a no, the worker stays and the run is done first\. Once its review has a real run that was done, report/);
  assert.match(lineOf('skills/master/SKILL.md', '- Where a colleague merges:'), /once its review has a real run that was done \(`none` is not one\), report .*`references\/done\.md`/);
});

test('AC17.3 one place holds the security list, and doubt counts as touched', () => {
  const list = lineOf(SKILL, '**Security list:**');
  for (const row of ['login, passwords, permissions, sessions, tokens, secrets;', 'money', 'personal data of customers',
    'SQL, shell or paths built from outside input', 'files, HTML, URLs or webhooks from outside',
    'migrations and deletes of user data', 'deploy and production config', 'guards, approvals, merge rights']) {
    assert.ok(list.includes(row), row);
  }
  assert.match(list, /`security-review` runs only when the diff touches one of these, at any depth; in doubt, it does: login,/);
  assert.deepEqual(loaded.filter((f) => read(f).includes('personal data of customers')), [SKILL]);
});

test('AC17.4 every text that says when security-review runs points to the list, none to depth 2', () => {
  assert.match(lineOf(SKILL, "**A worker's own review**"), /`security-review` when the diff touches the security list/);
  assert.match(lineOf(REVIEWERS, '  - **Change in this working tree**'), /\(3\) `security-review`, only for the security list\./);
  assert.match(read('skills/review/references/other-targets.md'), /at depth 2, or when the diff touches the security list \(SKILL\.md step 2\), do the manual pass/);
  assert.match(read('skills/master/references/worker-rules.md'), /`security-review` only when the diff touches its security list/);
  for (const f of loaded) assert.doesNotMatch(read(f), /`security-review` (?:\()?(?:at )?depth 2|depth 2: `Reviewers: self-check, security-review/, f);
});

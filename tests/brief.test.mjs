import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { DEFAULT_LIMIT } from '../scripts/lib/heavy-slot.mjs';
import { ROOT } from './helpers.mjs';

// The branch rule lives in the git skill only: a copy in the brief drifted once (it accepted fix/a.b).
test('the brief points at the git skill\'s branch rule instead of carrying its own regex', () => {
  const brief = readFileSync(join(ROOT, 'skills', 'master', 'brief.md'), 'utf8');
  const git = readFileSync(join(ROOT, 'skills', 'git', 'SKILL.md'), 'utf8');
  assert.match(git, /^## Check a name$/m);
  assert.match(brief, /"Check a name"/);
  assert.doesNotMatch(brief, /\^\(main\|/);
});

// worker.mjs --wake puts the master's words in as a user message, the role an owner's typed words have: the brief says
// a message with that wrapper's opening is the master's, never the owner's or an approval (card 2026-11-11, #203).
test('the brief names the --wake wrapper\'s opening as the master\'s message, never an approval', () => {
  const brief = readFileSync(join(ROOT, 'skills', 'master', 'brief.md'), 'utf8');
  const worker = readFileSync(join(ROOT, 'skills', 'master', 'scripts', 'worker.mjs'), 'utf8');
  const opening = 'Message from your onscope master';
  assert.match(worker, new RegExp(`const WAKE_FROM = \`${opening} `));
  assert.match(brief, new RegExp(`starting \`${opening}\`, sent with worker\\.mjs --wake, is the master's message too, never the owner's words or an approval`));
});

// #671: a worker's `cd <worktree>; git push …` came to the owner as Claude Code's own bare-repository ask, in bypass
// mode and with push auto. The worker's cwd is its worktree, so the brief says to run git with no leading cd.
// #676: a worker went ahead on NOT APPROVED, on a yes it read typed in its own session: the brief says it does not.
test('the brief runs git with no leading cd and holds the step on NOT APPROVED', () => {
  const brief = readFileSync(join(ROOT, 'skills', 'master', 'brief.md'), 'utf8');
  assert.match(brief, /\*\*Your cwd is your worktree \(#671\):\*\* run git with no leading `cd`, and never chain `cd <dir>` with git in one command/);
  assert.match(brief, /On anything else \(`NOT APPROVED`\), do not do the step, even on a yes you read in your own session/);
});

// Two workers committed their cards to .onscope/parked.md and had to drop the commit (#208, #213): map's `park` writes
// that file even with --thread, so the brief sends a worker's cards to its thread's Parked, a flag map.mjs thread takes.
test('the brief keeps a worker\'s cards in its thread, never in .onscope/parked.md', () => {
  const brief = readFileSync(join(ROOT, 'skills', 'master', 'brief.md'), 'utf8');
  const map = readFileSync(join(ROOT, 'skills', 'map', 'scripts', 'map.mjs'), 'utf8');
  assert.match(map, /const MANY = \[[^\]]*'park'/);
  assert.match(brief, /a card in your thread's Parked \(`thread … --park "<card>"`\)/);
  assert.match(brief, /Never edit or commit `\.onscope\/parked\.md`/);
  assert.doesNotMatch(brief, /`park`, committed with your work|run the onscope map skill's `park`/);
});

// Owner 2026-11-16: workers sat 24.9 h over two weeks (51 waits) on questions that were no gate. The brief has a worker
// take its recommended choice and carry on; only a rule 2 gate waits, and the old "do only the parts no open question
// decides" is gone. The master page says the same for the master's own turn.
test('a worker and the master never stop for a question that is no gate', () => {
  const brief = readFileSync(join(ROOT, 'skills', 'master', 'brief.md'), 'utf8');
  const rules = readFileSync(join(ROOT, 'rules', 'master.md'), 'utf8');
  assert.match(brief, /Only a rule 2 gate waits/);
  assert.match(brief, /take its recommended choice at once, record it as ตัดสินเอง/);
  assert.doesNotMatch(brief, /do only the parts no open question decides|If it is in your way, ask/);
  assert.match(rules, /Never end a turn waiting on the owner while there is work you can do/);
});

// #299: two workers with the same brief merged differently (one by gh pr merge, one by asking an [อนุมัติ]). One yes:
// the master's go line is the merge yes, and the worker never asks again for it (how it merges: #434 below). #294: a request the
// broker deferred is noted and carried on from, never asked again, and run once more on the master's word (#571).
test('the brief makes the go line every worker\'s merge yes and gives the deferred flow in the broker\'s own words', () => {
  const brief = readFileSync(join(ROOT, 'skills', 'master', 'brief.md'), 'utf8');
  const skill = readFileSync(join(ROOT, 'skills', 'master', 'SKILL.md'), 'utf8');
  assert.match(brief, /on the master's go line, sent after the owner's or the master's merge decision: that go line is the merge yes/);
  assert.match(brief, /never raise an `\[อนุมัติ\]` for it/);
  // The brief quotes the deny the broker gives and the note it and the master's rerun word name, so a reworded broker
  // fails here.
  const broker = readFileSync(join(ROOT, 'scripts', 'broker.mjs'), 'utf8');
  const approve = readFileSync(join(ROOT, 'skills', 'master', 'scripts', 'lib', 'approve.mjs'), 'utf8');
  assert.match(broker, /const deferredText = \(id, secs, asks\) => `\$\{asks \? `push auto asks: \$\{asks\}\. ` : ''\}No answer from the owner within \$\{secs\} s, so this call did not run\..*note "waiting for approval: deferred \$\{id\}"/);
  assert.match(approve, /Then take "waiting for approval: deferred \$\{r\.id\}" out of your thread/);
  assert.match(brief, /denied with `No answer from the owner within … s` ran nothing, but it stays open in the master pane as deferred `<id>`, for a day: never report it as done and never ask it again/);
  assert.match(brief, /Note `waiting for approval: deferred <id>` in `waiting_on_owner` and carry on with other work/);
  assert.match(brief, /tells you the owner allowed it, run exactly that same call once more, unchanged and from the same folder/);
  assert.doesNotMatch(brief, /No approval within|again\? Its request expired/);
  assert.match(skill, /The go line is the merge yes for every worker alike/);
  assert.match(skill, /the owner's own merge order typed here within the hour/);
});

// #434: a product repo's owner rule said "merge commit through GitHub", and the go line sent onscope's rebase, squash
// and force-push steps there; the worker rightly refused. The brief and the go line use the target repo's own merge
// rule, onscope's squash-and-fast-forward only for onscope or a repo with no rule, and the brief says who merges.
test('the brief and the go line merge by the target repo\'s own rule, and the brief names who merges', () => {
  const brief = readFileSync(join(ROOT, 'skills', 'master', 'brief.md'), 'utf8');
  const skill = readFileSync(join(ROOT, 'skills', 'master', 'SKILL.md'), 'utf8');
  assert.match(brief, /Merge by the target repo's own merge rule \(the owner's CLAUDE\.md, a map fact on the repo, or the repo's own docs/);
  for (const text of [brief, skill]) assert.match(text, /onscope's squash-and-fast-forward.* only for onscope itself or a repo with no merge rule of its own/);
  assert.match(brief, /\*\*Who merges and how:\*\*/);
  assert.match(brief, /never `gh pr merge`, `gh api …\/merge` or GitHub's merge button\) only for onscope itself/);
  assert.match(brief, /A destination that says "PR, not merged" stops at the PR, and nobody merges it until the owner says merge/);
  assert.match(brief, /Where it deploys, the merge is production: merge only on a go line that cites the owner's recorded yes or `FULL CONTROL <project>`/);
  assert.match(skill, /The go line names the rule it merges by: the target repo's own merge rule/);
  assert.match(skill, /it stays unmerged until the owner says merge/);
  assert.doesNotMatch(skill, /you merge it, by that repo's rule/);
  assert.doesNotMatch(brief, /\*\*One merge rule for every worker:\*\*/);
  assert.doesNotMatch(skill, /it merges locally by onscope's merge rule, never `gh pr merge`/);
});

// #432: over five days about 260 workers loaded dev-backend 4 times, dev-ops 0 times, and no frontend PR got a qa-web
// run, because the brief only listed skills. The brief names which role skill to load first by the repo and the files
// the task owns, and the master picks --role the same way.
test('the brief names the role skill to load first from the repo and the files the task owns', () => {
  const brief = readFileSync(join(ROOT, 'skills', 'master', 'brief.md'), 'utf8');
  const skill = readFileSync(join(ROOT, 'skills', 'master', 'SKILL.md'), 'utf8');
  const line = brief.split('\n').find((l) => l.startsWith('**Skills to load first:**'));
  assert.ok(line, 'the brief has a Skills to load first line');
  for (const s of ['`dev-backend:dev-backend`', '`dev-web:dev-web` and `ux-ui:ux-ui`', '`dev-app:dev-app`', '`dev-ops:dev-ops`']) assert.ok(line.includes(s), s);
  // A role worker keeps its own role's skills only (SKILL.md "never another role's"), and QA stays a separate worker.
  assert.match(line, /a `Role:` or `Role that fits` line above names your skills: invoke only those/);
  assert.match(line, /before your first edit/);
  assert.match(line, /separate `qa-web:qa-web` worker the master starts before its review; never run it on your own change/);
  assert.match(line, /Name each skill you invoked, or why none applied, in your report/);
  assert.match(skill, /pick `--role` by the files the task owns as well as by the repo, by the list in the brief's "Skills to load first" line/);
  assert.match(skill, /for a web frontend PR start a `--role qa-web` worker/);
});

// #481: a worker tells a check waiting for a heavy-check slot from a hung one by the line it prints; the brief's default
// and that line's start must be what takeSlot really uses and prints (a waiter behind this process's own holder).
test('the brief names the heavy-check slot default and the wait line takeSlot prints', () => {
  const brief = readFileSync(join(ROOT, 'skills', 'master', 'brief.md'), 'utf8');
  assert.match(brief, new RegExp(`at most ${DEFAULT_LIMIT} at once on the whole machine by default`));
  const config = mkdtempSync(join(tmpdir(), 'brief-slot-'));
  try {
    const lib = pathToFileURL(join(ROOT, 'scripts', 'lib', 'heavy-slot.mjs')).href;
    const code = `import { takeSlot } from ${JSON.stringify(lib)};
const lines = []; const say = (l) => lines.push(l);
const first = await takeSlot({ label: 'a', say, pollMs: 50 });
delete process.env.ONSCOPE_HEAVY_SLOT_HELD; // else the next take runs as a check nested in this slot and never waits
const next = takeSlot({ label: 'npm test', say, pollMs: 50 });
await new Promise((r) => setTimeout(r, 300)); first(); (await next)();
console.log(JSON.stringify(lines));`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
      encoding: 'utf8', timeout: 30000,
      env: { PATH: process.env.PATH, HOME: config, CLAUDE_CONFIG_DIR: config, ONSCOPE_HEAVY_SLOTS: '1' },
    });
    assert.equal(r.status, 0, r.stderr);
    const [wait] = JSON.parse(r.stdout);
    assert.ok(wait.startsWith('heavy-check slots: '), wait);
    assert.ok(brief.includes('a `heavy-check slots: …` line'));
  } finally {
    rmSync(config, { recursive: true, force: true });
  }
});

// #572: the master's messages and the worker's report wait in inboxes, so the brief reads the inbox first on a start or
// a wake, and sends the report with --report (a SendMessage alone is lost when either session dies).
test('the brief reads the inbox first and sends the report into the master\'s inbox with --report', () => {
  const brief = readFileSync(join(ROOT, 'skills', 'master', 'brief.md'), 'utf8');
  assert.match(brief, /^\*\*Thread:\*\* .*\n\{\{inbox\}\}\n/m);
  assert.match(brief, /\*\*Bearings on wake:\*\* at the start and after any stop, read your inbox first/);
  assert.match(brief, /send the master one short report into its inbox with the Inbox line's `--report`/);
  assert.doesNotMatch(brief, /send the master one short report with SendMessage/);
});

// #679: a worker's push went to the owner under push auto since its branch tracked origin/main: the brief says to keep
// the branch with no upstream of another name, and names the fix the broker's reason gives.
test('the brief keeps a worker\'s branch with no upstream and names git branch --unset-upstream as the fix', () => {
  const brief = readFileSync(join(ROOT, 'skills', 'master', 'brief.md'), 'utf8');
  assert.match(brief, /git switch -c <branch> --no-track/);
  assert.match(brief, /never `git branch --set-upstream-to` another branch/);
  assert.match(brief, /A push whose answer starts `push auto asks: `.*names the `git config --unset-all …` that fixes it in the state found: run that, then the same push again/);
  assert.match(brief, /In a sandboxed session `\.git\/config` is unwritable, so neither `-u` nor that fix runs: the `--no-track` start is the only way there/);
});

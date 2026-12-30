import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { DEFAULT_LIMIT } from '../scripts/lib/heavy-slot.mjs';
import { latest, treeOf } from '../scripts/lib/tested-trees.mjs';
import { answerLine, readLine } from '../mods/lib/pane-delivery.mjs';
import { messages, send } from '../scripts/lib/inbox.mjs';
import { FROM as PR_WATCH, tellCarryOn } from '../skills/master/scripts/lib/inbox-watch.mjs';
import { wakeWith } from '../scripts/lib/own-texts.mjs';
import { ROOT, tempDir } from './helpers.mjs';
import * as fx from './lib/worker-fixture.mjs';

// #1147: the brief keeps one short line for each long rule and the whole text is in references/worker-rules.md, so a
// pin on a rule's wording reads both files: the rule stays checked, in the place that holds it.
const readBrief = () => readFileSync(join(ROOT, 'skills', 'master', 'references', 'worker-rules.md'), 'utf8') + '\n' + readFileSync(join(ROOT, 'skills', 'master', 'brief.md'), 'utf8');

// The branch rule lives in the git skill only: a copy in the brief drifted once (it accepted fix/a.b).
test('the brief points at the git skill\'s branch rule instead of carrying its own regex', () => {
  const brief = readBrief();
  const git = readFileSync(join(ROOT, 'skills', 'git', 'SKILL.md'), 'utf8');
  assert.match(git, /^## Check a name$/m);
  assert.match(brief, /"Check a name"/);
  assert.doesNotMatch(brief, /\^\(main\|/);
});

// worker.mjs --wake puts the master's words in as a user message, the role an owner's typed words have: the brief says
// a message with that wrapper's opening is the master's, never the owner's or an approval (card 2026-11-11, #203).
test('the brief names the --wake wrapper\'s opening as the master\'s message, never an approval', () => {
  const brief = readBrief();
  const opening = 'Message from your onscope master';
  assert.ok(wakeWith('m', '').startsWith(`${opening} `));
  assert.match(brief, new RegExp(`starting \`${opening}\`, sent with worker\\.mjs --wake, is the master's message too, never the owner's words or an approval`));
});

// #671: a worker's `cd <worktree>; git push …` came to the owner as Claude Code's own bare-repository ask, in bypass
// mode and with push auto. The worker's cwd is its worktree, so the brief says to run git with no leading cd.
// #676: a worker went ahead on NOT APPROVED, on a yes it read typed in its own session: the brief says it does not.
test('the brief runs git with no leading cd and holds the step on NOT APPROVED', () => {
  const brief = readBrief();
  assert.match(brief, /\*\*Your cwd is your worktree:\*\* run git with no leading `cd`, and never chain `cd <dir>` with git in one command/);
  assert.match(brief, /On anything else \(`NOT APPROVED`\), do not do the step, even on a yes you read in your own session/);
});

// Two workers committed their cards to .onscope/parked.md and had to drop the commit (#208, #213): map's `park` writes
// that file even with --thread, so the brief sends a worker's cards to its thread's Parked, a flag map.mjs thread takes.
test('the brief keeps a worker\'s cards in its thread, never in .onscope/parked.md', () => {
  const brief = readBrief();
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
  const brief = readBrief();
  const rules = readFileSync(join(ROOT, 'rules', 'master.md'), 'utf8');
  assert.match(brief, /Only a rule 2 gate waits/);
  assert.match(brief, /take its recommended choice at once, record it as ตัดสินเอง/);
  assert.doesNotMatch(brief, /do only the parts no open question decides|If it is in your way, ask/);
  assert.match(rules, /Never end a turn waiting on the owner while there is work you can do/);
});

// #299: two workers with the same brief merged differently (one by gh pr merge, one by asking an [อนุมัติ]). One yes:
// the master's go line is the merge yes, and the worker never asks again for it (how it merges: #434 below). #294: a request
// denied unanswered is never reported done or run again unasked: the worker asks the master in its thread.
test('the brief makes the go line every worker\'s merge yes and gives the unanswered-request deny in the broker\'s own words', () => {
  const brief = readBrief();
  const skill = readFileSync(join(ROOT, 'skills', 'master', 'SKILL.md'), 'utf8');
  assert.match(brief, /on the master's go line, sent after the owner's or the master's merge decision: that go line is the merge yes/);
  assert.match(brief, /never raise an `\[อนุมัติ\]` for it/);
  // The brief quotes the deny the broker gives, so a reworded broker fails here.
  const broker = readFileSync(join(ROOT, 'scripts', 'broker.mjs'), 'utf8');
  assert.match(broker, /const unanswered = \(secs, asks\) => `\$\{asks \? `push auto asks: \$\{asks\}\. ` : ''\}No answer from the owner within \$\{secs\} s, so this call did not run\. Do not run it again unasked: ask the master in your thread/);
  assert.match(brief, /denied with `No answer from the owner within … s` ran nothing: never report it as done and never run it again unasked; ask the master in your thread/);
  assert.doesNotMatch(brief, /No approval within|again\? Its request expired/);
  assert.match(skill, /The go line is the merge yes for every worker alike/);
  assert.match(skill, /the owner's own merge order typed here within the hour/);
});

// #434: a product repo's owner rule said "merge commit through GitHub", and the go line sent onscope's rebase, squash
// and force-push steps there; the worker rightly refused. The brief and the go line use the target repo's own merge
// rule, onscope's squash-and-fast-forward only for onscope or a repo with no rule, and the brief says who merges.
test('the brief and the go line merge by the target repo\'s own rule, and the brief names who merges', () => {
  const brief = readBrief();
  const skill = readFileSync(join(ROOT, 'skills', 'master', 'SKILL.md'), 'utf8');
  assert.match(brief, /Merge by the target repo's own merge rule \(the owner's CLAUDE\.md, a map fact on the repo, or the repo's own docs/);
  for (const text of [brief, skill]) assert.match(text, /onscope's squash-and-fast-forward.* only for onscope itself or a repo with no merge rule of its own/);
  assert.match(brief, /\*\*Who merges and how:\*\* When the master's go line comes, you run the merge it names yourself, at once: that line is your permission to push <your branch> to the default branch/);
  assert.match(brief, /or push to the default branch on your own \(the push a master go line names is the one exception\)/);
  // #1278: --send fills the ready line's rule (#1128) and sends it, only once the go is recorded.
  assert.match(skill, /with `--send "<merge rule>"`: once the go is recorded it sends the go line/);
  assert.match(brief, /never `gh pr merge`, `gh api …\/merge` or GitHub's merge button\) only for onscope itself/);
  assert.match(brief, /A destination that says "PR, not merged" stops at the PR, and nobody merges it until the owner says merge/);
  assert.match(brief, /Where it deploys, the merge is production: merge only on a go line that cites the owner's recorded yes or `FULL CONTROL <project>`/);
  assert.match(skill, /The go line names the rule it merges by: the target repo's own merge rule/);
  assert.match(skill, /it stays unmerged until the owner says merge/);
  assert.doesNotMatch(skill, /you merge it, by that repo's rule/);
  assert.doesNotMatch(brief, /\*\*One merge rule for every worker:\*\*/);
  assert.doesNotMatch(skill, /it merges locally by onscope's merge rule, never `gh pr merge`/);
});

// #432: over five days about 260 workers loaded the server role 4 times, dev-ops 0 times, and no frontend PR got a QA
// run, because the brief only listed skills. The brief names which role skill to load first by the repo and the files
// the task owns, and the master picks --role the same way.
test('the brief names the role skill to load first from the repo and the files the task owns', () => {
  const brief = readBrief();
  const skill = readFileSync(join(ROOT, 'skills', 'master', 'SKILL.md'), 'utf8');
  const line = brief.split('\n').find((l) => l.startsWith('**Skills to load first:**'));
  assert.ok(line, 'the brief has a Skills to load first line');
  // The merged roles (2026-12-08): one dev skill on the surface in play, product for layout and flows, dev-ops.
  for (const s of ['`dev:dev`, on the surface in play (backend, web, app)', 'a user flow `product:product` too', '`dev-ops:dev-ops`']) assert.ok(line.includes(s), s);
  assert.doesNotMatch(line, /qa-web|dev-web|dev-backend|dev-app|ux-ui|po-pm/);
  // A role worker keeps its own role's skills only (SKILL.md "never another role's"), and QA stays a separate worker.
  assert.match(line, /a `Role:` or `Role that fits` line above names your skills: invoke only those/);
  assert.match(line, /before your first edit/);
  assert.match(line, /separate `qa:qa` worker the master starts before its review; never run it on your own change/);
  assert.match(line, /Name each skill you invoked, or why none applied, in your report/);
  assert.match(skill, /pick `--role` by the files the task owns as well as by the repo, by the list in the brief's "Skills to load first" line/);
  assert.match(skill, /for any PR whose behaviour a user or client can exercise .* start a `--role qa` worker/);
  assert.match(skill, /the files the task owns pick the surface \(`web`, `backend`, `app`, `cli`\)/);
});

// #481: a worker tells a check waiting for a heavy-check slot from a hung one by the line it prints; the brief's default
// and that line's start must be what takeSlot really uses and prints (a waiter behind this process's own holder).
test('the brief names the heavy-check slot default and the wait line takeSlot prints', () => {
  const brief = readBrief();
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
  const brief = readBrief();
  assert.match(brief, /^\*\*Thread:\*\* .*\n\{\{inbox\}\}\n/m);
  assert.match(brief, /\*\*Bearings on wake:\*\* at the start and after any stop, read your inbox first/);
  assert.match(brief, /send the master one short report into its inbox with the Inbox line's `--report`/);
  assert.doesNotMatch(brief, /send the master one short report with SendMessage/);
});

// #679: a worker's push went to the owner under push auto since its branch tracked origin/main: the brief says to keep
// the branch with no upstream of another name, and names the fix the broker's reason gives.
test('the brief keeps a worker\'s branch with no upstream and names git branch --unset-upstream as the fix', () => {
  const brief = readBrief();
  assert.match(brief, /git switch -c <branch> --no-track/);
  assert.match(brief, /never `git branch --set-upstream-to` another branch/);
  assert.match(brief, /A push whose answer starts `push auto asks: `.*names the `git config --unset-all …` that fixes it in the state found: run that, then the same push again/);
});

// #674: a merge that deployed went live on a go the owner had not said yes to; the yes is a press in the pane the go
// cites. #831: a lost disk lost workers' committed work that was never pushed. #842: a worker refused the squash's
// force-with-lease push of its own PR branch, reading the go as no lift of "no force push".
test('the brief raises a deploying merge in the pane, pushes as it goes behind a draft PR, and names the go\'s one force-with-lease', () => {
  const brief = readBrief();
  const skill = readFileSync(join(ROOT, 'skills', 'master', 'SKILL.md'), 'utf8');
  assert.match(brief, /where a merge deploys or you cannot tell, say so in your report and, once the PR is open, raise `\[อนุมัติ\] merge PR #<n> into <default> \(deploys to live\) \[merge \| not yet\]`/);
  // #1138, #1135: the brief names what --go reads as the merge yes, and how a later window is named.
  assert.match(brief, /the first choice is `merge`, alone or with only plain words after it .*; any other wording \(`merge and deploy`, `merge when I confirm`, `not yet`\) is no yes and asks the owner again, so offer `merge` first; for a later window, name its end in the question as `until YYYY-MM-DD HH:MM` or a range `HH:MM-HH:MM`/);
  assert.match(skill, /--go <worker> <reviewed head>`, which goes by the rule, or says none is fresh.* Add `--deploys <approval id>\|full-control\|ship\|judged` only for a yes the rule does not name/);
  assert.match(skill, /An unknown deploy path gets no go until a read settles it/);
  assert.match(brief, /\*\*Push as you go \(#831\):\*\* commit on <your branch> in steps and push it after each commit; at the first push open the PR as a draft \(`gh pr create --draft`, through the gh rule above\)/);
  assert.match(brief, /In a repo that is not the owner's own .* that first push and the draft are sending to other people: raise them as an `\[อนุมัติ\]`/);
  assert.match(brief, /mark the PR ready \(`gh pr ready`, through the gh rule above;/);
  // dotclaude#156: a worker ran plain gh and bypassed the account wrapper the user's own CLAUDE.md requires.
  assert.match(brief, /\*\*A gh write goes through the user's gh rule:\*\* a `gh` command that changes GitHub .*runs through the gh wrapper or account rule the user's own CLAUDE\.md names when it names one, and as plain `gh` only when it names none/);
  assert.match(brief, /`gh run rerun <run id> --failed` \(through the gh rule above\)/);
  assert.match(skill, /a draft is work in progress, never reviewed or swept as finished/);
  assert.match(brief, /A go line that names squash-and-fast-forward is the yes for its one `git push --force-with-lease origin <your branch>` of your own PR branch \(#842\)/);
  assert.match(brief, /Sync with the default branch by rebase, never by merging it in/);
});

// #1011: "Fewer, bigger calls" invited workers to chain a push, a commit or a sed with checks in one Bash call; the
// push in such a line waited 600 s for the owner. The brief says next to that advice that each goes as its own call.
test('#1011: next to "Fewer, bigger calls" the brief says a push, a commit and a file edit each go as their own call', () => {
  const brief = readBrief();
  const line = brief.split('\n').find((l) => l.startsWith('- **Fewer, bigger calls:**'));
  assert.ok(line, 'the Fewer, bigger calls line');
  assert.ok(line.includes('Batch reads only: a git push, a git commit and a file edit each go as their own Bash call, with no pipe, `;` or `&&` joining them to other steps (`| tail -N` on the push\'s output is fine), and a text change uses the Edit tool, never `sed -i` (#1011).'), line);
});

// #1074: workers still chained the push with a cd, a sleep, a trash or a read; the push step had "alone" mid-sentence.
// It now holds one short rule of its own, in bold, naming the one shape that runs unasked and what may not join it.
test('#1074: the push step says in one short rule that a push is its own Bash call', () => {
  const brief = readBrief();
  const line = brief.split('\n').find((l) => l.startsWith('- When the destination is met:'));
  assert.ok(line, 'the When the destination is met line');
  assert.ok(line.includes('**A push is its own Bash call (#1074):** `git push [-u] origin <branch> 2>&1 | tail -N` and nothing else, no `cd`, `sleep`, `trash`, read or check before it and no `;`, `&&` or other command after it; that call runs without asking, and a push joined with anything waits for the owner.'), line);
});

// One full review per PR (owner, 2026-12-11): the local review log showed the master kept finding what a worker's full
// review missed, so a worker runs a self-check and the master's review is the one full stack; the master reads the
// lens's Runs: line instead of redoing its checks, and simplify (never the only check with a real finding) runs at depth 2.
test('a worker runs only the review self-check and the master review is the one full review', () => {
  const brief = readBrief();
  const review = readFileSync(join(ROOT, 'skills', 'review', 'SKILL.md'), 'utf8');
  const rules = readFileSync(join(ROOT, 'rules', 'rules.md'), 'utf8');
  const line = brief.split('\n').find((l) => l.startsWith('- When the destination is met:')) ?? '';
  assert.match(line, /the review skill's worker self-check .*`security-review` at depth 2; no lens, `simplify`, `code-review` or Gemini/);
  assert.match(review, /\*\*A worker's own review\*\* .*no lens, `simplify`, `code-review` or Gemini, .* A session with no master runs the rows in full\./);
  assert.match(review, /read its `Runs:` and `Samples:` lines instead of running them again\. Re-run one yourself only when a merge decision rests on it or the line is missing/);
  assert.match(review, /\(1\) `simplify` \(depth 2 only\)/);
  assert.match(rules, /^11\. .*The `review` skill picks the depth/m); // rule 11 is one line since 2026-12-19: the worker/master split lives in the review skill (asserted above)
});

// #1133: a worker ran two 6-7 GB speech-recognition jobs at once and froze the Mac. AC13.6: the brief, at a start and a
// rebrief (the two fills), tells it to run each heavy command through heavy-slot.mjs run by a full path that works, and
// never two at once.
test('AC13.6 the brief names heavy-slot.mjs run by a working full path, and says never two heavy commands at once', () => {
  const s = fx.setup();
  const line = /^- \*\*Heavy checks and jobs take turns \(#1133\):\*\* .*whisper.*ffmpeg.*as `node (\/\S+\/scripts\/lib\/heavy-slot\.mjs) run --label "<what>" -- <command> <args…>`, one at a time/m;
  const started = line.exec(fx.briefOf(s, 'heavy-a'));
  assert.ok(started, 'the started brief has the line with the full path');
  assert.ok(existsSync(started[1]), started[1]);
  assert.equal(fx.start(s, 'heavy-b', ['--thread', 'shop-demo/heavy-b']).code, 0);
  assert.equal(fx.run(s, ['--rebrief', 'heavy-b']).code, 0);
  assert.equal(line.exec(readFileSync(join(s.data, 'briefs', 'heavy-b.md'), 'utf8'))?.[1], started[1], 'a rebrief fills it too');
  // The named command runs a job in a slot and passes its exit code back.
  const config = tempDir();
  const r = spawnSync(process.execPath, [started[1], 'run', '--label', 'asr', '--', process.execPath, '-e', 'process.exit(4)'], {
    encoding: 'utf8', timeout: 30000, env: { PATH: process.env.PATH, HOME: config, CLAUDE_CONFIG_DIR: config, ONSCOPE_HEAVY_FLOOR: '0' },
  });
  assert.equal(r.status, 4, r.stderr);
});

// #1147: every byte of the brief is read again by each tool call of a worker, and a fresh restart rereads it whole: a
// ceiling keeps it from growing back silently. Raise it only with a line cut elsewhere.
test('the brief template stays under its size ceiling and keeps the context rule', () => {
  const brief = readFileSync(join(ROOT, 'skills', 'master', 'brief.md'), 'utf8');
  assert.ok(Buffer.byteLength(brief) <= 11100, `brief.md is ${Buffer.byteLength(brief)} bytes, over 11100: cut a line before adding one`);
  assert.match(brief, /\*\*Context is your budget \(#1147\):\*\* read docs, ledgers and logs by `grep -n` or a line range, never a whole long file/);
});

// #1177: a press sends only the choice label, so a choice that asks for typed text never gets it.
test('the brief says a choice is a complete answer, never an instruction to type (#1177)', () => {
  assert.match(readBrief(), /Choices are whole answers, never "type …"/);
});

// #1217: a trim of the brief dropped --exit-status, so a red CI run read as green.
test('the brief keeps gh run watch with --exit-status', () => {
  assert.match(readBrief(), /`gh run watch <run id> --exit-status`/);
});

// Owner, 2026-12-25: reviewers found real defects, called them minor, and the merge bar parked them, so they shipped.
// AC12.9, AC12.10: the started brief sends a worker to the repo's rules and the check table, and no text parks a defect.
test('a worker\'s own defect is fixed before ready, its PR says what was tried, and the merge bar parks only what harms no user and older bugs', () => {
  const text = (...p) => readFileSync(join(ROOT, ...p), 'utf8');
  const brief = fx.briefOf(fx.setup(), 'refund');
  assert.match(brief, /before the first edit read the repo's own rule files \(CLAUDE\.md, AGENTS\.md [^\n]*CONTRIBUTING, rules folders, the PR template\) and any plan or spec/);
  assert.match(brief, /fix every true defect of the change[^\n]*review the fixed lines once more, fill the check table of its `self-check\.md` in a code PR's body, push as its own Bash call \(only `2>&1 \| tail -N` after it: no other pipe or redirect, no joined step, else an owner ask\), mark the PR ready/);
  const rules = text('skills', 'master', 'references', 'worker-rules.md');
  assert.match(rules, /^- When the destination is met:[^\n]*Fix every true defect of the change[^\n]*review the fixed lines once more and fill the check table[^\n]*mark the PR ready/m);
  assert.match(rules, /^- \*\*Know first\.\*\*[^\n]*the repo's rule files and plan or spec read/m);
  const table = text('skills', 'review', 'references', 'self-check.md').split('## Check table')[1] ?? '';
  for (const row of ['normal path', 'each error path', 'retry or repeat', 'data an existing user already has', 'the other side of an API or file format', 'sibling screens or callers', 'real data', 'the real app or command opened', 'the repo\'s own rules read']) assert.ok(table.includes(row), row);
  const step4 = text('skills', 'review', 'SKILL.md').split('## 4. Fix or card')[1].split('## 5.')[0];
  assert.match(step4, /whatever level a reviewer gave it/);
  assert.match(step4, /a text that states false behaviour to a user or caller\), and a test that stays green when the behaviour the change claims is broken\. A stale comment, a surviving mutant elsewhere, missing extra tests and wording hold no merge/);
  assert.match(step4, /Harm sorts findings; it decides no merge\./);
  assert.match(step4, /"Rare", "documented in the PR" and "not verified" never lower it/);
  assert.doesNotMatch(step4, /too big for this task/);
  const bar = text('skills', 'master', 'SKILL.md').split('\n').find((l) => l.startsWith('- **Merge bar**')) ?? '';
  assert.match(text('skills', 'master', 'SKILL.md'), /^- \*\*Before the go, on the PR head:\*\*[^\n]*; every result is in, and no line says `READ FAILED`/m);
  const [back, rest] = bar.split('The rest holds none:');
  assert.match(back, /a true defect of its own whatever its level [^\n]*a text that states false behaviour to a user or caller, a test that stays green when the behaviour the PR claims is broken\)[^\n]*a reviewer's harm call alone holds no merge/);
  assert.match(rest ?? '', /^ a stale comment, a surviving mutant elsewhere, missing extra tests and wording go [^\n]*an older bug in code the change does not reach gets its own issue\.$/);
  assert.doesNotMatch(text('rules', 'master.md'), /only a real bug that ships gets its own issue/);
});

// #1217: a worker that passes 150k soon after its start does not ask for another fresh restart.
test('the brief tells a worker past 150k within 30 min of its start to carry on, not restart', () => {
  assert.match(readBrief(), /Past it within 30 min of start: no restart, carry on, cut screenshots, big reads\./);
});

// #1211: a worker waited on its own check with a `pgrep -f <name>` loop. The rule sits in the Checks section of
// worker-rules.md, read at the done-check step; the brief is at its size ceiling, so it gets no line of its own.
test('the worker rules say to wait on a worker\'s own check by task notice or pid, never a pgrep -f loop (#1211)', () => {
  const rules = readFileSync(join(ROOT, 'skills', 'master', 'references', 'worker-rules.md'), 'utf8');
  assert.match(rules, /run it with `run_in_background` and wait for its task notice, or wait by pid \(`wait <pid>`, or `while kill -0 <pid>`\)\. Never a `pgrep -f <name>` loop/);
  assert.doesNotMatch(readBrief(), /while pgrep -f/);
});

// #1235 step 8: while approvals is judge, a worker runs what the judge can allow itself instead of raising an [อนุมัติ].
// It runs in bypassPermissions, where only an ask rule of its settings makes a call a request: words with no rule behind
// them would let a gate call run with nobody asked. So the words, the rules and the registry come from one list.
const PUSH_RULES = ['Bash(git push *)', 'Bash(git -C * push *)', 'Bash(gh pr merge)', 'Bash(gh pr merge *)', 'Bash(gh api *pulls/*/merge*)', 'Bash(gh api graphql *mergePullRequest*)', 'Bash(gh api graphql *PullRequestAutoMerge*)'];
const CLEAN_RULES = ['Bash(git clean *)', 'Bash(git -C * clean *)'];
const JUDGE = /^- \*\*Approvals are on `judge`.*\n/m;
function approvalsTo(s, to, { marked = true } = {}) {
  const at = new Date(Date.now() - 60_000).toISOString();
  const change = { scope: 'global', line: 'approvals', to, request: 'req-judge' };
  writeFileSync(join(s.data, 'safety.json'), JSON.stringify({ version: 1, switches: { global: { approvals: to.split(/[ ;]/)[0] } }, log: [{ ...change, from: 'ask', by: 'owner yes', at }] }));
  writeFileSync(join(s.data, 'safety.confirmed.json'), JSON.stringify({ marks: marked ? [{ ...change, at, used: true, usedAt: at }] : [] }));
}
const judgeConfig = (s, judge) => {
  const file = join(s.data, 'broker.json'); // the fixture's own holds the registered repos
  writeFileSync(file, JSON.stringify({ ...(existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}), judge }));
};
const deployOf = (repo, command) => ({ repo, command, rollback: 'npm run rollback', health: 'https://shop.example.com/healthz', sha256: 'a'.repeat(64) });
const asksIn = (s, name) => JSON.parse(readFileSync(join(s.data, 'worker-settings', `${name}.json`), 'utf8')).permissions.ask;
const briefFile = (s, name) => readFileSync(join(s.data, 'briefs', `${name}.md`), 'utf8');
const startOne = (s, name) => {
  const r = fx.start(s, name, ['--thread', `shop-demo/${name}`]);
  assert.equal(r.code, 0, r.stderr);
};

test('approvals judge: the brief names the judge\'s calls, the worker\'s settings ask for exactly those, and nothing else changes', () => {
  const s = fx.setup();
  approvalsTo(s, 'ask');
  const off = fx.briefOf(s, 'refund');
  assert.doesNotMatch(off, /`judge`|\{\{/);
  approvalsTo(s, 'judge; money: 12; send: a test result comment');
  judgeConfig(s, { hosts: ['hooks.example.com'], deploys: [deployOf(s.repo, 'npm run deploy'), deployOf('/somewhere/else', 'npm run ship')], spends: [{ repo: s.repo, command: 'npm run render', maxUsd: 1, sha256: 'b'.repeat(64) }] });
  const on = fx.briefOf(s, 'refund');
  const line = JUDGE.exec(on)?.[0];
  assert.ok(line, 'the judge line is in the brief');
  assert.equal(on.replace(JUDGE, ''), off, 'the judge line is the only difference');
  for (const form of ['npm run deploy', 'npm run render', 'curl … hooks.example.com…', 'wget --max-redirect=0 … hooks.example.com…', 'git clean -f -d <path>']) assert.ok(line.includes(`\`${form}\``), form);
  assert.doesNotMatch(line, /npm run ship/, 'another repo\'s deploy');
  // Measured: `npm run deploy --silent` raises no request, so a word added to a declared command runs unseen.
  assert.match(line, /word for word \(only a `…` or `<path>` takes words of yours; the path is never the whole worktree\)/);
  assert.match(line, /with a word added, by a script, a wrapper, an env prefix or another tool is not seen by the judge: it stays an `\[อนุมัติ\]`, as does every other gate and any other new spend/);
  startOne(s, 'refund');
  assert.deepEqual(asksIn(s, 'refund'), [...PUSH_RULES, 'Bash(npm run deploy)', 'Bash(npm run render)', 'Bash(curl *hooks.example.com*)', 'Bash(wget *hooks.example.com*)', ...CLEAN_RULES]);
});

test('approvals judge: with nothing declared only git clean moves; a listed host needs a send pattern and a declared spend a monthly line', () => {
  const s = fx.setup();
  approvalsTo(s, 'judge');
  judgeConfig(s, { hosts: ['hooks.example.com'], spends: [{ repo: s.repo, command: 'npm run render', maxUsd: 1, sha256: 'b'.repeat(64) }] });
  startOne(s, 'refund');
  assert.deepEqual(asksIn(s, 'refund'), [...PUSH_RULES, ...CLEAN_RULES]);
  assert.doesNotMatch(briefFile(s, 'refund'), /hooks\.example\.com|npm run render/);
});

test('approvals judge by default: only git clean moves, whatever broker.json declares', () => {
  const s = fx.setup();
  judgeConfig(s, { hosts: ['hooks.example.com'], deploys: [deployOf(s.repo, 'npm run deploy')], merges: [{ ...deployOf(s.repo), command: undefined, deploys: 'the host builds main', rollback: 'revert' }], spends: [{ repo: s.repo, command: 'npm run render', maxUsd: 1, sha256: 'b'.repeat(64) }] });
  startOne(s, 'refund');
  assert.deepEqual(asksIn(s, 'refund'), [...PUSH_RULES, ...CLEAN_RULES]);
  assert.match(briefFile(s, 'refund'), JUDGE);
  assert.doesNotMatch(briefFile(s, 'refund'), /npm run deploy|hooks\.example\.com|npm run render|A merge that deploys, while approvals/);
});

test('approvals ask, auto, an unconfirmed judge or a broken judge config keep today\'s brief and ask rules', () => {
  const s = fx.setup();
  approvalsTo(s, 'ask');
  const off = fx.briefOf(s, 'refund');
  const same = (why) => assert.equal(fx.briefOf(s, 'refund'), off, why);
  approvalsTo(s, 'auto');
  same('auto');
  approvalsTo(s, 'judge', { marked: false });
  same('judge with no yes of the owner');
  approvalsTo(s, 'judge');
  judgeConfig(s, { hosts: 'not a list' });
  same('a config that stops the judge');
  startOne(s, 'refund');
  assert.deepEqual(asksIn(s, 'refund'), PUSH_RULES);
});

// #1288: half the refused merges of a repo with no CI only lacked this record. The line is there at a start and a rebrief, and
// the command in it, run as printed in the worker's worktree, makes the record the judge reads.
test('a worker of a repo declared with `tests` is given the exact command that records them, and any other repo no line', () => {
  const s = fx.setup();
  const line = /^- \*\*The recorded test run \(#1288\):\*\* .*run exactly this: `(.+?)`\./m;
  const declare = (o) => judgeConfig(s, { merges: [{ repo: s.repo, deploys: 'the host builds main', rollback: 'revert', health: 'https://app.example.com/healthz', sha256: 'a'.repeat(64), ...o }] });
  const none = fx.briefOf(s, 'refund');
  assert.doesNotMatch(none, line);
  declare({ checks: ['build'] });
  assert.equal(fx.briefOf(s, 'refund'), none, 'declared with CI checks alone');
  declare({ tests: 'node --version' });
  const command = line.exec(fx.briefOf(s, 'refund'))?.[1];
  assert.ok(command);
  startOne(s, 'late');
  declare({ tests: 'node -v' });
  assert.equal(fx.run(s, ['--rebrief', 'late']).code, 0);
  assert.match(line.exec(briefFile(s, 'late'))[1], / -- node -v$/, 'a rebrief reads the declaration of now');
  const dir = realpathSync(tempDir());
  const git = (...a) => spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgSign=false', ...a], { encoding: 'utf8' });
  git('init', '-q');
  assert.equal(git('commit', '-q', '--allow-empty', '-m', 'one').status, 0);
  const config = tempDir();
  const r = spawnSync('/bin/sh', ['-c', command], { cwd: dir, encoding: 'utf8', timeout: 60_000, env: { PATH: process.env.PATH, HOME: config, CLAUDE_CONFIG_DIR: config, ONSCOPE_HEAVY_FLOOR: '0' } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(latest(dir, treeOf(dir, 'HEAD'), 'node --version')?.exit, 0, r.stdout);
});

test('approvals judge: a later start keeps each worker\'s own ask rules, and --rebrief never gives judge words to a session started without them', () => {
  const s = fx.setup();
  approvalsTo(s, 'ask');
  startOne(s, 'before');
  approvalsTo(s, 'judge');
  startOne(s, 'during');
  assert.deepEqual(asksIn(s, 'before'), PUSH_RULES, 'no rule its brief does not name');
  approvalsTo(s, 'ask');
  startOne(s, 'after');
  assert.deepEqual(asksIn(s, 'during'), [...PUSH_RULES, ...CLEAN_RULES], 'its brief still says to run these');
  approvalsTo(s, 'judge');
  judgeConfig(s, { deploys: [deployOf(s.repo, 'npm run deploy')] });
  assert.equal(fx.run(s, ['--rebrief', 'all']).code, 0);
  assert.doesNotMatch(briefFile(s, 'before'), JUDGE);
  assert.match(briefFile(s, 'during'), JUDGE);
  assert.doesNotMatch(briefFile(s, 'during'), /npm run deploy/, 'declared after its start: no rule asks for it');
  approvalsTo(s, 'ask');
  assert.equal(fx.run(s, ['--rebrief', 'all']).code, 0);
  assert.doesNotMatch(briefFile(s, 'during'), JUDGE);
});

test('the worker rules quote the judge line as the brief prints it', () => {
  const s = fx.setup();
  approvalsTo(s, 'judge');
  const opening = /^- \*\*(.+?)\*\*/.exec(JUDGE.exec(fx.briefOf(s, 'refund'))[0])[1];
  assert.ok(readFileSync(join(ROOT, 'skills', 'master', 'references', 'worker-rules.md'), 'utf8').includes(opening), opening);
});

test('approvals judge: an adopted session gets no judge line, since no ask rule of ours is in its settings', () => {
  const s = fx.setup();
  approvalsTo(s, 'judge');
  fx.ownSession(s);
  const res = fx.adopt(s, 'mbp-own');
  assert.equal(res.code, 0, res.stderr);
  assert.doesNotMatch(briefFile(s, 'refund'), JUDGE);
  assert.equal(fx.workers(s)[0].judgeForms, undefined);
});

test('approvals judge: the shared settings file of a worker from before #580 takes no judge rules', () => {
  const s = fx.setup();
  startOne(s, 'pre');
  rmSync(join(s.data, 'worker-settings', 'pre.json'));
  const legacy = join(s.data, 'worker-settings.json');
  writeFileSync(legacy, '{}');
  approvalsTo(s, 'judge');
  startOne(s, 'next');
  assert.deepEqual(asksIn(s, 'next'), [...PUSH_RULES, ...CLEAN_RULES]);
  assert.deepEqual(JSON.parse(readFileSync(legacy, 'utf8')).permissions.ask, PUSH_RULES);
});

test('a malformed judgeForms in the registry gives no rules and no line, one word on stderr, and never a throw', () => {
  const s = fx.setup();
  startOne(s, 'odd');
  approvalsTo(s, 'judge');
  const good = { form: 'git clean -f -d <path>', rules: CLEAN_RULES };
  const shapes = ['abc', null, {}, 7, [null], ['abc'], [{ form: 'x' }], [{ rules: CLEAN_RULES }], [{ form: '', rules: CLEAN_RULES }], [{ form: 'x', rules: [] }], [{ form: 'x', rules: 'Bash(x)' }], [{ form: 'x', rules: [null] }], [{ form: 'x', rules: [''] }], [good, null]];
  const setForms = (judgeForms) => {
    const reg = JSON.parse(readFileSync(s.registry, 'utf8'));
    reg.workers.find((w) => w.name === 'odd').judgeForms = judgeForms;
    writeFileSync(s.registry, JSON.stringify(reg));
  };
  const said = /judgeForms of odd in workers\.json are malformed/g;
  for (const shape of shapes) {
    setForms(shape);
    const r = fx.run(s, ['--rebrief', 'odd']);
    assert.equal(r.code, 0, JSON.stringify(shape) + r.stderr);
    assert.equal(r.stderr.match(said)?.length, 1, JSON.stringify(shape));
    assert.doesNotMatch(briefFile(s, 'odd'), JUDGE, JSON.stringify(shape));
  }
  const next = fx.start(s, 'next', ['--thread', 'shop-demo/next']); // the settings' reader, on the last shape
  assert.equal(next.code, 0, next.stderr);
  assert.equal(next.stderr.match(said)?.length, 1);
  assert.deepEqual(asksIn(s, 'odd'), PUSH_RULES);
  setForms([good]);
  const r = fx.run(s, ['--rebrief', 'odd']);
  assert.doesNotMatch(r.stderr, said);
  assert.match(briefFile(s, 'odd'), JUDGE);
});

test('a start reads the registry under the settings lock, so a worker registered while it waits keeps its judge rules', async () => {
  const s = fx.setup();
  const dir = join(realpathSync(s.data), 'worker-settings');
  mkdirSync(dir, { recursive: true });
  const lock = join(dir, 'files.lock');
  writeFileSync(lock, `${process.pid} test`);
  const child = spawn(process.execPath, [fx.WORKER, '--repo', s.repo, '--name', 'late', ...fx.BASE], { env: { ...s.env, ONSCOPE_LOCK_WAIT_MS: '60000' }, cwd: s.cwd, stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  child.stderr.on('data', (d) => { err += d; });
  const exited = new Promise((r) => child.on('exit', r));
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    while (!fx.workers(s).some((w) => w.name === 'late') && child.exitCode === null) await pause(20);
    await pause(1500); // until it waits at the lock; too short only makes the test easier, never red
    const reg = JSON.parse(readFileSync(s.registry, 'utf8'));
    reg.workers.push({ ...reg.workers[0], name: 'other', judgeForms: [{ form: 'git clean -f -d <path>', rules: CLEAN_RULES }] });
    writeFileSync(s.registry, JSON.stringify(reg));
    writeFileSync(join(dir, 'other.json'), '{}');
  } finally {
    rmSync(lock, { force: true });
  }
  assert.equal(await exited, 0, err);
  assert.deepEqual(asksIn(s, 'other'), [...PUSH_RULES, ...CLEAN_RULES]);
});

// #1413: brief.md filled the fix/hotfix first step with any branch, so a feat worker was told "On a `fix/` or `hotfix/`
// branch (feat/x)". Only those two branch types get that line, at a start and a rebrief. On every branch the skill comes
// first for a flaky failure, and otherwise only for a bug that resisted, never for every bug (evals/root-cause-vs-none-2).
test('the brief sends a flaky failure and a resisting bug to root-cause, and states the proof of a fix on a fix/ or hotfix/ branch', () => {
  const s = fx.setup();
  const proof = /show the cause with something that ran before the fix, and a test that fails before it/;
  const resists = /a flaky failure \(a test or bug that fails now and then, a race, a timing bug\) goes through `onscope:root-cause` before any edit, even when the cause looks clear from reading; so does a bug that resists \(a first fix failed, or it cannot be reproduced\), but not an ordinary reproducible bug/i;
  const every = /first step before any edit|any bug or failing test goes through/i;
  for (const type of ['feat', 'fix', 'hotfix']) {
    const name = `rc-${type}`;
    assert.equal(fx.start(s, name, ['--type', type, '--thread', `shop-demo/${name}`]).code, 0);
    const check = (when) => {
      const brief = readFileSync(join(s.data, 'briefs', `${name}.md`), 'utf8');
      assert.match(brief, resists, `${type} ${when}`);
      assert.doesNotMatch(brief, every, `${type} ${when}`);
      if (type === 'fix' || type === 'hotfix') {
        assert.match(brief, proof, `${type} ${when}`);
        assert.ok(brief.includes(`branch (${type}/${name}), show the cause`), `${type} ${when} names the branch`);
      } else {
        assert.doesNotMatch(brief, proof, `${type} ${when}`);
        assert.doesNotMatch(brief, /`hotfix\/` branch/, `${type} ${when}`);
      }
    };
    check('start');
    assert.equal(fx.run(s, ['--rebrief', name]).code, 0);
    check('rebrief');
    // With the old brief gone, the branch comes from the worker's registry entry.
    rmSync(join(s.data, 'briefs', `${name}.md`));
    assert.equal(fx.run(s, ['--rebrief', name]).code, 0);
    // Twice: the second reads the words the first wrote where it had no branch.
    for (const when of ['rebrief with no old brief', 'the rebrief after it']) {
      if (when === 'the rebrief after it') assert.equal(fx.run(s, ['--rebrief', name]).code, 0);
      const again = readFileSync(join(s.data, 'briefs', `${name}.md`), 'utf8');
      assert.equal(proof.test(again), type === 'fix' || type === 'hotfix', `${type} ${when}`);
      assert.match(again, resists, `${type} ${when}`);
      assert.match(again, /Work on branch your current branch,/, `${type} ${when}`);
    }
  }
});

// #1432: --rebrief keeps the start's destination and Out of scope words, so after an inbox message ordered what they
// exclude, the new brief contradicted the order and said nothing. It names the master's messages by id (never their
// words), says a later one wins and how to read them, and names each inbox that cannot be read.
test('a rebriefed brief says which master messages win over the start\'s Destination and Out of scope lines', () => {
  const s = fx.setup();
  assert.equal(fx.start(s, 'moved', ['--out-of-scope', 'the export page']).code, 0);
  // A live session, so --rebrief prints the words the master sends it.
  s.session(process.pid, { sessionId: fx.workers(s)[0].session, kind: 'bg', name: 'moved', cwd: fx.workers(s)[0].worktree, status: 'idle' });
  const box = join(s.data, 'inbox', 'moved.jsonl');
  const ended = join(s.data, 'inbox', 'ended');
  const line = /^\*\*Newer orders.*$/m; // the heading alone counts as the line
  const points = /follow it from now on; an order the master sent after your start wins over .*: read the brief's Newer orders line and do what it says before you go on\.$/m;
  let told = '';
  const rebrief = () => {
    const r = fx.run(s, ['--rebrief', 'moved']);
    assert.equal(r.code, 0, r.stderr);
    told = r.stdout;
    return briefFile(s, 'moved');
  };
  const ids = () => messages(s.data, 'moved').filter((m) => m.from === 'onscope-master').map((m) => m.id);
  const shown = (said) => spawnSync('sh', ['-c', /`(grep [^`]*)`/.exec(said)[1]], { encoding: 'utf8' }).stdout;
  const none = (brief, why) => {
    assert.doesNotMatch(brief, line, why);
    assert.match(brief, /\*\*Out of scope:\*\* the export page\.\n(?!\n)/, `${why}, and no empty line in its place`);
  };
  none(briefFile(s, 'moved'), 'a start has no newer order');
  none(rebrief(), 'no message, no line');
  // The watches' rows (one quotes GitHub text) and the pane's answers, one of them withdrawn, are no orders.
  tellCarryOn(s.data, 'moved');
  send(s.data, 'moved', { from: PR_WATCH, text: 'a row of the PR watch' });
  const at = Date.now();
  for (const id of ['m-1-kept', 'm-2-withdrawn']) writeFileSync(box, answerLine({ id, at, text: `a row of ${id}`, question: [id] }), { flag: 'a' });
  writeFileSync(box, readLine({ id: 'm-2-withdrawn', at }), { flag: 'a' });
  none(rebrief(), 'no order, no line');
  assert.match(told, /follow it from now on; your work and destination stay as they are\.$/m);

  // --wake puts each order in, --inbox marks the first read (it stays in the file).
  fx.run(s, ['--wake', 'moved', 'build the export page too']);
  assert.equal(fx.run(s, ['--inbox', 'moved']).code, 0);
  fx.run(s, ['--wake', 'moved', 'and its CSV button']);
  assert.equal(ids().length, 2);
  assert.ok(messages(s.data, 'moved').find((m) => m.id === ids()[0]).read, 'the first was read');
  const brief = rebrief();
  assert.match(told, points);
  assert.match(brief, /\*\*Out of scope:\*\* the export page\./, 'the start\'s words stay');
  const said = line.exec(brief)?.[0] ?? '';
  assert.ok(said.includes(`oldest first: ${ids().join(', ')}. Where`), `both ids, oldest first, no other: ${said}`);
  assert.match(said, /a later one wins/);
  assert.doesNotMatch(brief, /build the export page|CSV button|a row of/, 'never a message\'s words');
  // --fresh reads the start's destination back from the line --rebrief wrote.
  assert.match(brief, /^\*\*Destination \(the owner's words\):\*\* the latest Destination line in your thread \(at your start: .*\)$/m);
  // The command prints the orders only, read ones too, and one sent after the brief, which the line calls an order.
  fx.run(s, ['--wake', 'moved', 'no, drop the CSV button']);
  assert.match(shown(said), /build the export page too[\s\S]*and its CSV button[\s\S]*no, drop the CSV button/);
  assert.doesNotMatch(shown(said), /a row of|onscope-watch/);
  assert.ok(!said.includes(ids()[2]));
  assert.match(said, /one it prints that is newer than those named here is an order too, and wins/);
  assert.doesNotMatch(said, /replaced by a later answer/);

  // A box set aside by --end (a --fresh does that) is named when it holds orders, not another worker's or one without;
  // one that cannot be read is said and hides neither it nor the live inbox.
  mkdirSync(ended, { recursive: true });
  writeFileSync(join(ended, 'moved-1795533233459.jsonl'), readFileSync(box));
  writeFileSync(join(ended, 'moved-1795533233460.jsonl'), answerLine({ id: 'm-3-x', at, text: 'x', question: ['x'] }));
  writeFileSync(join(ended, 'moved-on-1795533233459.jsonl'), readFileSync(box));
  mkdirSync(join(ended, 'moved-1795533233461.jsonl'));
  const after = line.exec(rebrief())[0];
  assert.ok(after.includes(ids().join(', ')), after);
  assert.match(after, /set aside then .*: \S*ended\/moved-1795533233459\.jsonl\. Could not be read, .*: \S*ended\/moved-1795533233461\.jsonl \(/);
  assert.doesNotMatch(after, /moved-on-|moved-1795533233460/);

  // The live inbox unreadable: said, never silence, and the printed words still hold.
  rmSync(ended, { recursive: true });
  rmSync(box);
  mkdirSync(box);
  assert.match(line.exec(rebrief())?.[0] ?? '', /^\*\*Newer orders \(#1432\):\*\* Could not be read, .*moved\.jsonl \(.*Ask the master/);
  assert.match(told, points);
});

// A narrower description (#1452) left a flaky test to be fixed from reading the code: no probe ran and the test left
// behind waited for luck. The description is all the model sees when it picks a skill.
test('the root-cause skill names a flaky failure as a first step, and its test forces the bad order', () => {
  const skill = readFileSync(join(ROOT, 'skills/root-cause/SKILL.md'), 'utf8');
  const description = skill.match(/^description: (.*)$/m)[1];
  assert.match(description, /^Use first for any flaky failure - a test or bug that fails now and then, a race, a timing bug - even when the cause looks clear from reading/);
  assert.match(description, /a first fix failed, or it cannot be reproduced\. Not the first step of an ordinary reproducible bug\./);
  assert.match(description, /เทสต์พังบ้างไม่พังบ้าง/);
  assert.match(skill, /^For a flaky failure .* even when the cause looks clear from reading/m);
  assert.match(skill, /forces the bad order itself on every run, never one that waits for luck/);
});

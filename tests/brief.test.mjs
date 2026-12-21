import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { DEFAULT_LIMIT } from '../scripts/lib/heavy-slot.mjs';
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
  const worker = readFileSync(join(ROOT, 'skills', 'master', 'scripts', 'worker.mjs'), 'utf8');
  const opening = 'Message from your onscope master';
  assert.match(worker, new RegExp(`const WAKE_FROM = \`${opening} `));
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
  assert.match(skill, /Send the ready `This is your go line: …` text `--go` prints \(#1128\), after replacing its `<RULE>` placeholder/);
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
  assert.match(brief, /the first choice starts with `merge` and says no no, sets no condition and waits on no later word \(`merge หลัง #11` and `merge in window` pass; `not yet`, `merge when I confirm` and `merge without deploying` do not\); for a later window, name its end in the question as `until YYYY-MM-DD HH:MM` or a range `HH:MM-HH:MM`/);
  assert.match(skill, /--go <worker> <reviewed head> --deploys no\|<approval id>\|full-control/);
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

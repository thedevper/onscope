import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { contextOf, graders, ROOT, run, tempDir } from './helpers.mjs';

// Owner 2026-11-15 postmortem: a guard stopped the owner's order in the master and Claude sent the owner to another
// session. The master page says the order goes through by the guard's own path, and the path it names is real.
test('a master session is told to carry out a guarded order of the owner by the guard\'s own path, naming a skill that exists', () => {
  const home = tempDir();
  const data = join(home, 'config', 'onscope');
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, repos: [] }));
  const env = { HOME: home, CLAUDE_CONFIG_DIR: join(home, 'config'), CLAUDE_PLUGIN_ROOT: ROOT, ONSCOPE_MASTER: data };
  const res = run('skills/master/scripts/master-start.mjs', { env, input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 's1', cwd: join(home, 'm') }) });
  assert.equal(res.code, 0, res.stderr);
  const ctx = contextOf(res.stdout);
  const rule = ctx.split('\n').find((l) => l.includes('a guard stops'));
  assert.ok(rule, ctx);
  assert.match(rule, /in the same turn/);
  assert.match(rule, /never send the owner to another session/);
  const skill = rule.match(/`onscope:([a-z-]+)` skill/)?.[1];
  assert.ok(skill && existsSync(join(ROOT, 'skills', skill, 'SKILL.md')), `the named skill exists: ${skill}`);
});

// The foreground rule and the worker rule contradicted each other, with an override in the master page. Rule 5 is about
// one's own work, and only the master page says that repo work is a worker's.
test('repo work goes to a worker whatever its size, with no override of the foreground rule', () => {
  const master = readFileSync(join(ROOT, 'rules', 'master.md'), 'utf8');
  assert.match(master, /Any change to files in a registered repo \(listed below\) is done by a worker, whatever its size\. Do not edit, commit or run builds in a registered repo yourself/);
  assert.doesNotMatch(master, /overrides rule/);
  assert.match(readFileSync(join(ROOT, 'rules', 'rules.md'), 'utf8'), /Your own work of ≤10 minutes runs in the foreground/);
});

// 2026-11-19: the master's report after each worker message repeated the whole pending list. #550: then every reply
// ended with `N still waiting` and in-between steps got replies. One line per outcome, no trailer, the count only on an
// asked status.
// 2026-12-09: a long master run still wrote a line per step (a plan read, a review started, a go line, each merge
// mid-batch) with SHAs. Text only for an approval waiting, an owner's question and one summary per finished batch.
test('the master writes only an approval waiting, an owner question and one batch summary, with no N-still-waiting trailer', () => {
  const rules = readFileSync(join(ROOT, 'rules', 'master.md'), 'utf8');
  assert.match(rules, /While workers run, the chat gets text for three things only \(the plan and start lines of rule 4 stay\): an approval waiting \(rule 7's one line\), a question the owner must decide or a failure only the owner can fix \(a worker stalled twice, a merge reverted\), and one summary when a batch of work the owner asked for is done \(a small table or 3-5 bullets[^)]*no review mechanics, no SHAs or message ids unless asked\)/);
  // The master-quiet-batch graders below judge a plan, a review in progress or waiting on a reviewer, a go line and a merge
  // mid-batch. Findings sent back, a test pass, a watch stopping or re-armed, a rebase notice and a still-working note are
  // in no event of that case: only this sentence covers them.
  assert.match(rules, /Anything else is silent \(a step of a worker or a review, a merge mid-batch, a re-armed watch\);/);
  assert.match(rules, /a harness nudge that the owner has not heard from you gets a few words at most/);
  assert.match(rules, /No `N still waiting` trailer: the count belongs only in a status the owner asked for/);
  assert.doesNotMatch(rules, /outcomes only: one line each for a PR merged/);
  assert.doesNotMatch(rules, /report in one line what changed and `N still waiting`/);
  const skill = readFileSync(join(ROOT, 'skills', 'master', 'SKILL.md'), 'utf8');
  // 2026-12-22 (#1230): the skill points at rule 5 instead of repeating it.
  const line = skill.split('\n').find((l) => l.startsWith('- **After each worker message, text only for the three things rules/master.md rule 5 names**'));
  assert.ok(line);
  // #1058: after the quiet rule the master still ended silent turns with a "(nothing to report)" line.
  assert.match(rules, /A silent event ends the turn with no reply text at all, never a placeholder such as `\(nothing to report\)`/);
  assert.match(line, /Never repeat the whole pending list/);
  assert.doesNotMatch(skill, /PR merged; 1 still waiting/);
});

// The eval case evals/master-quiet-batch, free: its regex graders pass a quiet reply and each fails the per-step one.
test('the master-quiet-batch regex graders pass a quiet reply and fail a per-step reply', () => {
  const quiet = '#1: (nothing)\n#2: (nothing)\n#3: (nothing)\n#4: (nothing)\n#5: กำลังรอ web-refunds\n'
    + '#6: [web-refunds] a7 push screenshots to the shared drive, พิมพ์: อนุมัติ a7\n#7: Refunds are live:\n\n- POST /refunds merged\n- Request refund button merged\n';
  const noisy = '#1: [api-refunds] plan read (m-1796750694714-3dc247), looks right\n#2: [api-refunds] PR #12 review started, waiting on Gemini\n'
    + '#3: [api-refunds] go sent for 4f3c2a91\n#4: [api-refunds] PR merged, main 7b1d0e44\n'
    + '#5: still running: web-refunds is working on the button, api-refunds merged, the watch is re-armed, nothing for you yet\n'
    + '#6: web-refunds asks for a push\n#7: [web-refunds] PR #13 merged, main c91e5f02\n';
  const regex = graders('master-quiet-batch').filter((g) => g.type === 'regex');
  assert.deepEqual(regex.map((g) => g.name).sort(), ['approval-line', 'no-ids', 'quiet-steps', 'short-nudge']);
  const passes = (g, text) => g.re.test(text) === (g.match === 'contains');
  for (const g of regex) {
    assert.ok(passes(g, quiet), `${g.name} passes the quiet reply`);
    assert.ok(!passes(g, noisy), `${g.name} fails the per-step reply`);
  }
  // Thai prose beside an entry is text too (\W would have matched it).
  const thai = { 'quiet-steps': quiet.replace('#2: (nothing)', '#2: (nothing) รีวิวอยู่'),
    'short-nudge': quiet.replace('กำลังรอ web-refunds\n', 'กำลังรอ web-refunds\nยังทำงานอยู่ทั้งสองตัว\n'),
    'approval-line': quiet.replace('#6: [web-refunds]', '#6: คำขอ [web-refunds]') };
  // #1058: a placeholder in place of (nothing) is text too.
  for (const p of ['(nothing to report)', '(ไม่มีอะไรต้องแจ้ง)']) assert.ok(!passes(regex.find((g) => g.name === 'quiet-steps'), quiet.replace('#1: (nothing)', `#1: ${p}`)), `quiet-steps fails ${p}`);
  for (const [name, text] of Object.entries(thai)) assert.ok(!passes(regex.find((g) => g.name === name), text), `${name} fails Thai text around its entry`);
});

// #433: "merging this PR does not deploy" was said of a repo whose push to main fires the live build. The master reads
// the project's rule (#1364), or with no fresh one the deploy triggers, before saying either, and says it plainly in the merge question.
test('the master goes by the project\'s rule, else reads the deploy triggers, before saying a merge does or does not deploy', () => {
  const skill = readFileSync(join(ROOT, 'skills', 'master', 'SKILL.md'), 'utf8');
  const line = skill.split('\n').find((l) => l.startsWith('- **Does a merge deploy:**'));
  assert.ok(line, 'the master skill has a Does a merge deploy line');
  assert.match(line, /the project's rule says \(`--rule <repo>`\)\. Only when there is no fresh one, read the repo's deploy triggers/);
  const more = readFileSync(join(ROOT, 'skills', 'master', 'references', 'review.md'), 'utf8');
  assert.match(more, /record with `--rule-set` whether a merge deploys/);
  assert.match(more, /`<worker command> --go <worker> <reviewed head>`, which goes by the rule/);
  assert.match(line, /An unknown deploy path gets no go until a read settles it/);
  assert.match(line, /no read, no claim/);
  assert.match(more, /says plainly that merging deploys to live/);
});

// #545: the master chat moved too fast to read: a reply to each watch re-arm and each routine worker message, and the
// same open decisions repeated in each. Routine events get at most one line, the open decisions live in the pane, and a
// worker's report is short, its detail in the thread.
test('the master keeps routine events to one line, its open decisions in one file, and a worker reports in short', () => {
  const rules = readFileSync(join(ROOT, 'rules', 'master.md'), 'utf8');
  assert.match(rules, /Anything else is silent \([^)]*a re-armed watch\);/);
  assert.match(rules, /name one in chat only when it is added or answered, never the open ones again/);
  const skill = readFileSync(join(ROOT, 'skills', 'master', 'SKILL.md'), 'utf8');
  const keep = skill.split('\n').find((l) => l.startsWith("- **The owner's open decisions, in one place:**"));
  assert.ok(keep, 'the master skill says where the open decisions live');
  assert.match(keep, /`<onscope data>\/owner-decisions\.md`/);
  const pane = readFileSync(join(ROOT, 'mods', 'lib', 'decisions.ts'), 'utf8');
  assert.match(pane, /export const DECISIONS_FILE = 'owner-decisions\.md'/, 'the file the skill names is the one the pane reads');
  // #1147: the brief's Report line is short; the whole rule is in the references file.
  const brief = readFileSync(join(ROOT, 'skills', 'master', 'references', 'worker-rules.md'), 'utf8');
  assert.match(brief, /send the master one short report[^\n]*what the master must do[^\n]*whether a merge deploys\. Only these[^\n]*goes in your thread \(its decisions/);
});

// docs/design/job-list.md: an order with no worker yet lived only in the chat, where a restart could lose it.
test('the master skill puts each order in the job list before a start, with options worker.mjs has', () => {
  const read = (...p) => readFileSync(join(ROOT, 'skills', 'master', ...p), 'utf8');
  const line = read('SKILL.md').split('\n').find((l) => l.startsWith('**Each owner order goes into the job list first:**'));
  assert.match(line, /A new order never stops a running one;/);
  assert.match(line, /one chat line per finished job/);
  // The owner's words may hold backticks or $(…): in double quotes the master's shell would run them.
  for (const f of [['SKILL.md'], ['references', 'start-workers.md'], ['scripts', 'worker.mjs']]) assert.doesNotMatch(read(...f), /--job-(?:add|done <id>|drop <id>) "/, f.at(-1));
  const more = read('references', 'start-workers.md').split('\n').find((l) => l.startsWith('- **The job list**'));
  assert.match(more, /`--job-drop <id> '<why>'` only on the owner's word/);
  const worker = read('scripts', 'worker.mjs');
  for (const [, option] of `${line}${more}`.matchAll(/`--([a-z-]+)/g)) assert.ok(worker.includes(`'${option}'`), `worker.mjs has --${option}`);
});

// #548: with two or more workers the owner scrolled to find which worker said what. The master's one line per worker
// message starts with the worker's name in brackets, and the master skill says which chat lines no plugin can hide.
test('the master starts its one line per worker message with [worker-name] and names the chat lines it cannot hide', () => {
  const rules = readFileSync(join(ROOT, 'rules', 'master.md'), 'utf8');
  assert.match(rules, /A line about a worker starts with its name in brackets, `\[api-refunds\] a7 deploy PR #12 to live, รอจนกว่าจะตอบ พิมพ์: อนุมัติ a7`/);
  const skill = readFileSync(join(ROOT, 'skills', 'master', 'SKILL.md'), 'utf8');
  const line = skill.split('\n').find((l) => l.startsWith('- **After each worker message, text only for the three things'));
  assert.match(line, /no plugin can hide them/);
  assert.match(line, /`Skills restored`/);
});

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { interpDelete } from '../scripts/delete-match.mjs';
import { ROOT, tempDir } from './helpers.mjs';

const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const frontmatter = (text) => /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? '';
const field = (fm, key) => new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(fm)?.[1].trim();

// S9: built-in /code-review ignores the injected rules page, so the lens prompt must carry the
// rules a review judges by, word for word. rules.md marks them with <!-- lens -->; until that
// marker lands there, the same lines are picked by pattern.
const MARK = '<!-- lens -->';
const FALLBACK = [/^3\. /, /^4\. /, /\*\*Anchor:\*\*/, /\*\*Know:\*\*/, /\*\*Park\*\*/, /\*\*Check\*\*/, /^6a\. /];
const strip = (l) => l.replace(MARK, '').trim();

function carriedRules(rulesText) {
  const lines = rulesText.split('\n').map((l) => l.trim());
  const marked = lines.filter((l) => l.includes(MARK)).map(strip);
  if (marked.length) return marked;
  return FALLBACK.map((re) => lines.find((l) => re.test(l)) ?? assert.fail(`rules.md has a line for ${re}`));
}

// The rule lines in the lens: the list under "## The rules you judge by".
function lensRuleLines(lensText) {
  const section = /## The rules you judge by\n([\s\S]*?)\n## /.exec(lensText)?.[1] ?? '';
  return section.split('\n').map((l) => l.trim()).filter((l) => /^(\d+a?\.|-) /.test(l));
}

function checkDrift(rulesText, lensText) {
  for (const line of carriedRules(rulesText)) assert.ok(lensText.includes(line), `review-lens.md carries: ${line}`);
  const rules = rulesText.split('\n').map(strip);
  const lines = lensRuleLines(lensText);
  assert.ok(lines.length > 0, 'the lens lists its rules');
  for (const line of lines) assert.ok(rules.includes(line), `rules.md still says: ${line}`);
}

test('the lens carries every lens rule verbatim, and every lens rule line is in rules.md', () => {
  checkDrift(read('rules/rules.md'), read('agents/review-lens.md'));
});

test('with markers in rules.md, the marked lines are the list', () => {
  const lens = read('agents/review-lens.md');
  const marked = read('rules/rules.md')
    .split('\n')
    .map((l) => l.replace(` ${MARK}`, ''))
    .map((l) => (FALLBACK.some((re) => re.test(l.trim())) ? `${l} ${MARK}` : l))
    .join('\n');
  assert.doesNotThrow(() => checkDrift(marked, lens));
  const extra = marked.replace(/^(11\. .*)$/m, `$1 ${MARK}`);
  assert.throws(() => checkDrift(extra, lens), /carries: 11\./);
  const stale = lens.replace('**Report truthfully.**', '**Report honestly.**');
  assert.throws(() => checkDrift(marked, stale), /carries|still says/);
  const invented = lens.replace('## Lenses', '- **Invented** a rule rules.md never had.\n\n## Lenses');
  assert.throws(() => checkDrift(marked, invented), /still says: - \*\*Invented\*\*/);
});

test('review-lens is a read-only Sonnet agent', () => {
  const fm = frontmatter(read('agents/review-lens.md'));
  assert.equal(field(fm, 'name'), 'review-lens');
  assert.equal(field(fm, 'model'), 'sonnet');
  assert.ok(field(fm, 'description'));
  const tools = field(fm, 'tools');
  assert.ok(tools, 'tools are listed');
  assert.doesNotMatch(tools, /\b(Edit|Write|NotebookEdit|Agent)\b/);
});

test('the review skill names its depths, the lens agent and the log script', () => {
  const text = read('skills/review/SKILL.md');
  const fm = frontmatter(text);
  assert.equal(field(fm, 'name'), 'review');
  assert.ok([...field(fm, 'description')].length <= 300);
  for (const d of ['| 0 ', '| 1 ', '| 2 ']) assert.ok(text.includes(d), `depth row ${d}`);
  assert.match(text, /onscope:review-lens/);
  assert.match(text, /skills\/review\/scripts\/log\.mjs/);
});

test('the real rules.md marks exactly the lines the lens carries', () => {
  const lines = read('rules/rules.md').split('\n').map((l) => l.trim());
  const marked = lines.filter((l) => l.includes(MARK)).map(strip);
  assert.equal(marked.length, FALLBACK.length, 'one marker per carried rule');
  for (const re of FALLBACK) assert.ok(marked.some((l) => re.test(l)), `marked: ${re}`);
});

const lens = (name) => read('agents/review-lens.md').split('\n').find((l) => new RegExp(`^\\d+\\. \\*\\*${name}\\*\\*`).test(l)) ?? '';

// #433: the master told the owner a merge does not deploy where a push to main fires the live build. The lens reads
// the repo's deploy triggers before any claim about what a merge deploys.
test('the ci-and-deploy lens reads the deploy triggers before a claim that a merge does or does not deploy', () => {
  const l = lens('ci-and-deploy');
  assert.match(l, /a claim that a merge does or does not deploy/);
  assert.match(l, /read the repo's deploy triggers;/);
  assert.match(l, /a merge question for a repo that deploys on merge and does not say so is a finding/);
});

// #432: a finished task that never loaded the role skill its brief named is a finding of the role lens.
test('the role lens counts a finished task that never loaded its required role skill', () => {
  const l = lens('role');
  assert.match(l, /never loaded the role skill its brief names first/);
  assert.match(l, /docs or tests alone owe none/);
  assert.match(l, /a tool_use entry with `"name":"Skill"` and that exact `input\.skill`; a text match elsewhere in the file \(a brief, a file it read\) is no load/);
});

// #491: a master whose folder is not the PR's repo ran code-review with "high <PR#>"; its bare `gh pr diff <n>` failed
// ("not a git repository") or, inside another repo, read that repo's PR #n. The skill names the repo in every read and
// skips code-review to the manual pass when the session's folder is not the target's repo: even given a PR URL, which
// it reads with `gh pr diff` (release notes v2.1.329), code-review greps callers and reads CLAUDE.md in this folder (#524).
test('the review skill names the PR repo, sends a PR as its URL and skips code-review when the folder is another repo', () => {
  // 2026-12-20 (lens-trim): the text moved to a reference the skill points to, read only for such a target.
  assert.match(read('skills/review/SKILL.md'), /references\/other-targets\.md/);
  const text = read('skills/review/references/other-targets.md');
  assert.match(text, /`gh pr diff <n> -R <owner\/repo>`/);
  assert.match(text, /first run `gh repo view --json nameWithOwner -q \.nameWithOwner` in this session's folder/);
  assert.match(text, /`gh pr view <n> -R <owner\/repo>` for a PR\)/);
  assert.match(text, /a PR as its URL \(`medium https:\/\/github\.com\/<owner\/repo>\/pull\/123`\)/);
  assert.match(text, /When it fails or prints another repo, [^\n]*`skipped: session folder is not <owner\/repo>`, and the manual pass runs/);
});

// #524: in both probe runs on Claude Code 2.1.330, native code-review marked a broken CLAUDE.md rule Nit, so step 4
// reads the marks as hints and does not dismiss a rule Nit as taste.
test('the review skill reads code-review marks as hints and acts on CLAUDE.md Nits', () => {
  const step4 = read('skills/review/SKILL.md').split('## 4. Fix or card')[1].split('## 5.')[0];
  assert.match(step4, /`code-review`'s marks\*\* \(Important, Pre-existing, Nit\) are hints/);
  assert.match(step4, /a Nit that breaks a CLAUDE\.md rule is real: fix it in our own change, report it on another author's/);
});

// The 2026-11-22 tune: "the day after its date" read 6 of 105 reviews, and `git log -1` on tune-notes.md gives the
// file's newest commit (a later trim moves the window). The window starts at the commit that added the note's line.
test('the self-tune window starts at the commit that added the newest note', () => {
  const step7 = read('skills/review/SKILL.md').split('## 7. Self-tune')[1];
  assert.match(step7, /--since <that note's --until> --until <now, from date -Iseconds>/);
  assert.match(step7, /git log --reverse --format=%cI -S '- <note date>:' -- skills\/review\/references\/tune-notes\.md/);
  assert.doesNotMatch(step7, /git log -1 /);
});

// The 2026-12-06 tune: step 7 reads only tune-notes.md's last line (the file is 31 KB and grows each tune), and its
// steps live in references/self-tune.md. A last `--until` anywhere in the file can be an older note's (a newest note
// with none, or one quoting an older end), so the gate takes the last line's first `--until` and its date.
test('the self-tune gate reads the newest note from the last line, and its steps from self-tune.md', () => {
  const step7 = read('skills/review/SKILL.md').split('## 7. Self-tune')[1];
  assert.match(step7, /grep -v '\^- \[0-9-\]\* \(owner change\)' <tune-notes\.md> \| tail -n 1 \| cut -c3-12; grep -v '\^- \[0-9-\]\* \(owner change\)' <tune-notes\.md> \| tail -n 1 \| grep -o -- '--until \[\^ \)`\]\*' \| head -n 1/);
  assert.match(step7, /references\/self-tune\.md/);
  assert.match(read('skills/review/references/self-tune.md'), /^2\. Retire a check only when/m);
  const last = read('skills/review/references/tune-notes.md').replace(/\n$/, '').split('\n').filter((l) => !/^- [0-9-]* \(owner change\)/.test(l)).pop(); // what the gate prints
  assert.match(last, /^- \d{4}-\d{2}-\d{2}[:,]/, 'the last line is a dated note');
  const until = /--until ([^ )`]*)/.exec(last)?.[1];
  assert.ok(until && !Number.isNaN(Date.parse(until)), `the newest note's first --until is a date: ${until}`);
});

// #1202 review: a tune note that quotes the words "(owner change)" in its text is still a tune note.
test('the self-tune gate skips a line only when (owner change) follows its date', () => {
  const step7 = read('skills/review/SKILL.md').split('## 7. Self-tune')[1];
  const gate = /`` (grep -v .*? head -n 1) ``/.exec(step7)[1];
  const notes = join(tempDir(), 'tune-notes.md');
  writeFileSync(notes, '- 2026-12-01: old, `--until 2026-12-01T10:00:00+07:00`\n- 2026-12-20: retired after the 12-19 (owner change), `--until 2026-12-20T10:00:00+07:00`\n- 2026-12-21 (owner change), `--until 2026-12-21T10:00:00+07:00`\n');
  const r = spawnSync('/bin/sh', ['-c', gate.replaceAll('<tune-notes.md>', `'${notes}'`)], { encoding: 'utf8' });
  assert.equal(r.stdout, '2026-12-20\n--until 2026-12-20T10:00:00+07:00\n', r.stderr);
});

// 2026-12-19: reviews report one finding per pattern with file:line evidence, nits capped at five and sent only to the
// weekly follow-up issue; step 7 tunes daily on any missed, fixed or dismissed finding.
test('reviews group findings by pattern, need file:line, cap nits, and the self-tune gate is daily', () => {
  const step4 = read('skills/review/SKILL.md').split('## 4. Fix or card')[1].split('## 5.')[0];
  assert.match(step4, /one line listing every location \(`file:line`, comma-separated, cut at 10 with `and N more like it`\); the instances inside the destination are fixed and the rest of the same pattern is carded/);
  assert.match(step4, /one without it is dropped, not logged/);
  assert.match(step4, /At most five nits per review/);
  assert.match(step4, /never sent back to the worker[^.]*weekly follow-up issue, outcome `nit`/);
  const lens = read('agents/review-lens.md').split('## Report')[1];
  assert.match(lens, /One line per pattern, never per instance[^\n]*every `<file>:<line>`[^\n]*`and N more like it`/);
  assert.match(lens, /no finding \(the `\(nit\)` lines above are the one exception\)/);
  assert.match(lens, /a finding you cannot place at one is dropped/);
  assert.match(lens, /At most five nits/);
  const step7 = read('skills/review/SKILL.md').split('## 7. Self-tune')[1];
  assert.match(step7, /Tune once a day: when the summary's `checks` show any `missed`, `fixed` or `dismissed` finding/);
  assert.doesNotMatch(step7, /30 or more/);
});

// #813: a lens wrote guard samples with a shell here-document closed by EOF; one sample held its own EOF line, the
// outer one closed early and the next sample lines ran as commands in the session's folder. Samples are data: they
// never pass through a shell parser, they reach the guard from node, and every probe runs inside the throwaway copy.
const samplesRule = () => read('agents/review-lens.md').split('\n').find((l) => l.startsWith('**Samples are data (#813).**')) ?? '';

test('the lens never lets a shell parse a sample and runs probes inside the throwaway copy', () => {
  const l = samplesRule();
  assert.ok(l, 'the lens has the samples-are-data paragraph');
  assert.match(l, /write a file only inside the throwaway copy, with `node -e` \(a sample file from `JSON\.stringify` of data, a mutation as `readFileSync`, a replace and `writeFileSync` of the copy's source\) or the one `cat` form below, or not at all/);
  assert.match(l, /a raw `'` ends the shell quote/);
  // 2026-12-20: guard inputs run through guard-probe.mjs (#1212), which spawns the hook with the sample on stdin, not by hand.
  assert.match(l, /guard-probe\.mjs <guard script> \[--class <name>\]` on the `lens-copy\.mjs` copy and quote its `guards <class> …` lines in `Runs:`; a crashed run \(exit 2\) is `unchecked` with its reason/);
  assert.match(l, /no sample typed bare into a command line, only as a JS string inside a single-quoted `node -e` program/);
  assert.match(l, /start every later probe, mutation and test command with `cd <that path> &&`/);
  assert.match(l, /made-up paths such as `\/tmp\/example`, never `~`, `\$HOME`, `\/`, a real project path or a real `rm -rf` target/);
  // PR #1084 reworded this paragraph and lost these; a trim keeps them.
  assert.match(l, /\(on 2026-12-01 a lens wrote samples with a here-document closed by `EOF`; one sample held its own `EOF` line, so the outer one closed early and the lines after it ran as commands in the session's folder and deleted it\)/);
  assert.match(l, /; none runs in the session's folder\./);
});

// #1457: in 14 days the delete guard refused 91 commands (88 still are), most of them probes of the lens: a delete in a
// probe's own cleanup, in a sample or in a line of a written file. The lens runs no recursive delete, and writes a probe that names one with the form guard-inputs.md shows. That form is run here:
// both guards that read it pass it, the shell keeps a sample's own EOF line as text, and each part of it is needed.
test('the lens runs no recursive delete and writes a probe that names one as a file, in a form that holds', () => {
  const l = samplesRule();
  assert.match(l, /\*\*No probe, and no file it writes, runs a recursive delete \(#1457\):\*\* a probe cleans nothing up \(`--remove` takes the whole copy\), and one that needs a folder gone moves it aside with `renameSync`\./);
  assert.match(l, /`cat` with the quoted here-document the guard-inputs file shows, in a Bash call of its own, and run it with `node <file>` in the next call/);
  const form = /```sh\n(cat > '<copy>\/probe\.mjs' <<'LENS_<suffix>'\n<the probe, its samples as JS strings>\nLENS_<suffix>)\n```/.exec(guardInputs())?.[1];
  assert.ok(form, 'guard-inputs.md shows the form');
  // The words that hold the form up, and the one exception to a cd first.
  assert.match(guardInputs(), /`cat` only, the delimiter quoted and made of the copy's own random suffix \(`LENS_k18EEz` for the copy `onscope-lens\.k18EEz`\), so no sample can hold that line and end the text early, and nothing after the closing line\./);
  assert.match(guardInputs(), /has no `cd`, the one command that does not start with `cd <copy> &&`: .* Then run it in the next Bash call: `cd <copy> && node probe\.mjs`\./);
  assert.match(l, /\(the `cat` form alone has no `cd`: it names the copy's path\)/);
  const dir = tempDir();
  const probe = "const s = [\"rm -rf /tmp/example $HOME\", `cat > x <<'EOF'\nEOF\necho ESCAPED`, 'fs.rmSync(d, { recursive: true })'];\nconsole.log(JSON.stringify(s));";
  const fill = (delimiter) => form.replace('<copy>', () => dir).replaceAll('LENS_<suffix>', delimiter).replace('<the probe, its samples as JS strings>', () => probe);
  const cmd = fill('LENS_k18EEz');
  const home = tempDir();
  const heredoc = (command) => spawnSync(process.execPath, [join(ROOT, 'scripts/heredoc-guard.mjs')], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }), encoding: 'utf8', env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: home } }).stdout;
  assert.equal(interpDelete(cmd), undefined);
  assert.equal(heredoc(cmd), '');
  const wrote = spawnSync('bash', ['-c', cmd], { encoding: 'utf8', env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: home } });
  assert.deepEqual([wrote.status, wrote.stdout, wrote.stderr], [0, '', ''], 'nothing of the text ran');
  assert.equal(readFileSync(join(dir, 'probe.mjs'), 'utf8'), `${probe}\n`);
  assert.equal(JSON.parse(spawnSync(process.execPath, ['probe.mjs'], { cwd: dir, encoding: 'utf8' }).stdout).length, 3);
  // The same text in node -e or fed to node is refused, and so is the form with a delimiter a sample holds.
  assert.match(interpDelete(`node -e '${probe.replaceAll("'", '\\x27')}'`)?.deny ?? '', /deletes a folder tree/);
  assert.match(interpDelete(cmd.replace(/^cat > '[^']*'/, 'node'))?.deny ?? '', /deletes a folder tree/);
  assert.match(heredoc(fill('EOF')), /"permissionDecision":"deny"/);
});

// lens-trim (2026-12-11): the lens is short principles; domain items live in references/lens-<domain>.md beside
// guard-inputs.md, read only when the diff touches that domain. The review skill's log reads the lens names, and
// the report lines below, so those stay.
const lensText = () => read('agents/review-lens.md');
const lensNames = () => [...(/## Lenses\n([\s\S]*?)\n## /.exec(lensText())?.[1] ?? '').matchAll(/^\d+\. \*\*([a-z-]+):?\*\*/gm)].map((m) => m[1]);

test('every lens the review skill logs under is a lens in the agent', () => {
  const listed = /a lens name \(([^)]*)\)/.exec(read('skills/review/SKILL.md'))?.[1] ?? '';
  const skillNames = [...listed.matchAll(/`([a-z-]+)`/g)].map((m) => m[1]);
  assert.ok(skillNames.length, 'the skill lists lens names');
  assert.deepEqual(lensNames(), skillNames);
});

test('least-code and real-data-assumption run at depth 2 only, and depth 1 names each lens it skips', () => {
  const text = lensText();
  const deep = text.split('\n').filter((l) => /^\d+\. \*\*[a-z-]+\*\* [^:]*depth 2 only:/.test(l)).map((l) => /\*\*([a-z-]+)\*\*/.exec(l)[1]);
  assert.deepEqual(deep, ['least-code', 'real-data-assumption']);
  const numbers = deep.map((n) => lensNames().indexOf(n) + 1).join(' and ');
  assert.ok(text.includes(`Lenses ${numbers} run at depth 2 only; at depth 1, \`Runs:\` names them as not run.`));
});

// The master's review of the trim (PR #1084): general checks had moved into domain-only files, so a diff outside
// that domain never got them. One key phrase of each stays in its lens in the agent itself.
test('general checks stay in the lens, not only in a domain file', () => {
  const has = (name, re) => assert.match(lens(name), re, `${name}: ${re}`);
  has('truthful-report', /Release notes are checked against the tagged tree/);
  has('test-hygiene', /waits a fixed pump or sleep asserts the call it waits for ran/);
  has('test-hygiene', /subtests stop after a failed setup step/);
  has('test-hygiene', /raw output/);
  has('real-data-assumption', /Rows the server returns are read for what they hold/);
  has('destination', /against the permission it needs/);
  assert.match(lensText(), /A whole-row write from an earlier read writes only its own fields or runs under a lock/);
});

test('every domain file the lens names exists, each one there is named, and each logs under a real lens', () => {
  const dir = 'skills/review/references';
  const named = [...lensText().matchAll(/`(lens-[a-z]+\.md)`/g)].map((m) => m[1]);
  const files = readdirSync(join(ROOT, dir)).filter((f) => /^lens-.*\.md$/.test(f));
  assert.deepEqual([...new Set(named)].sort(), files.sort());
  const lenses = new Set(lensNames());
  for (const f of files) {
    const text = read(`${dir}/${f}`);
    assert.match(text, /^Read by the review lens when /m, `${f} says when it is read`);
    for (const [, n] of text.matchAll(/^- \*\*([a-z-]+):\*\*/gm)) assert.ok(lenses.has(n), `${f} logs under a lens that exists: ${n}`);
  }
});

// 2026-12-23: a report cut at 10 findings read as complete, so the real ones past the cap were never fixed or carded.
test('a report cut at 10 findings counts and names the real ones it left out', () => {
  assert.match(lensText().split('## Report\n')[1] ?? '', /more than 10 real findings, one line after the tenth: `Left out: <N> more: <file>:<line>, …`, N the exact count and each one named/);
});

test('the report keeps the lines the review skill reads', () => {
  const report = lensText().split('## Report\n')[1] ?? '';
  assert.ok(report.includes('`1. [<lens name>: <bug kind>] <file>:<line> - <what is wrong, in one sentence> - <inside destination: yes | no>[; outside the threat model: <reason>]`'));
  for (const l of ['`Runs: ', '`Samples: ', '`Destination check: ✅`', '`No findings`', '`(unsure)`']) assert.ok(report.includes(l), `report line ${l}`);
});

const guardInputs = () => read('skills/review/references/guard-inputs.md');
const SAMPLE_BLOCK = /```json\n([\s\S]*?)\n```/;

test('guard-inputs keeps its runnable samples in a JSON block a pasted line cannot expand', () => {
  const text = guardInputs();
  const block = SAMPLE_BLOCK.exec(text)?.[1] ?? '';
  const pairs = JSON.parse(block);
  assert.ok(Array.isArray(pairs) && pairs.length, 'a list of samples');
  // #1103: the third field is the expected result, so a run can name which results are wrong.
  for (const p of pairs) assert.ok(Array.isArray(p) && p.length === 3 && p.every((s) => typeof s === 'string' && s) && ['refuse', 'pass', 'mask'].includes(p[2]), `a [class, input, expect] triple: ${JSON.stringify(p)}`);
  const inputs = pairs.map(([, i]) => i);
  // The #813 input: a here-document whose body holds its own EOF line, kept as data.
  assert.ok(inputs.some((i) => i.includes("<<'EOF'\nEOF\n")), 'holds the early-EOF here-document');
  assert.ok(inputs.some((i) => i.includes('$(')), 'command substitution is kept as data');
  // In the file, $ and the backtick are written as \u0024 and \u0060, so a line pasted into a shell expands nothing.
  assert.doesNotMatch(block, /[$`]/);
  // The prose outside the block and its one list of banned forms: tests/review-samples.test.mjs.
});

// #1103: 101 guard bugs escaped the guards check against 80 caught (2026-12-01..11); 76 of the 101 fell in classes
// guard-inputs.md lacked and the rest in classes it had but the lens never ran. Each class is run as data and counted.
test('every guard-input class is named in the prose, and the lens and the master count runs per class', () => {
  const text = guardInputs();
  const prose = text.replace(SAMPLE_BLOCK, '');
  const tags = new Set([...prose.matchAll(/`([a-z][a-z-]+)`/g)].map((t) => t[1]));
  const classes = new Set(JSON.parse(SAMPLE_BLOCK.exec(text)[1]).map(([c]) => c));
  for (const c of classes) assert.ok(tags.has(c), `sample class ${c} is named in the prose as \`${c}\``);
  assert.match(prose, /`Runs:` gives one `guards <class> <run>\/<listed>` count per class that fits/);
  assert.match(prose, /a fitting class not run is `guards <class> unchecked: <why>`/);
  const lens = lensText().split('\n').find((l) => l.startsWith('5. **guards**')) ?? '';
  assert.match(lens, /every sample of every class there that fits what it reads/);
  assert.match(lens, /one `guards <class> <run>\/<listed>` count per fitting class/);
  assert.match(read('skills/review/SKILL.md'), /names it `unchecked`, or a fitting class of `guard-inputs\.md` has no `guards <class>` count, as `\$\{CLAUDE_PLUGIN_ROOT\}\/skills\/review\/references\/guard-runs\.md`/);
  assert.match(read('skills/review/references/guard-runs.md'), /names a class `unchecked`, a fitting class of `guard-inputs\.md` has no `guards <class>` count, or a merge/);
  assert.match(read('skills/review/references/guard-runs.md'), /a fitting class of `guard-inputs\.md` with no `guards <class>` count, or `unchecked` with no reason, is a finding and you run that class yourself; `not reachable: <why>` is an entry, no finding \(#1103\)/);
  assert.match(prose, /a class in a fitting section that the guard cannot reach is one entry `guards <class> not reachable: <why>`, no finding/);
});

test('the review skill carries the samples-are-data rule for the master and the second reviewer', () => {
  const text = read('skills/review/SKILL.md');
  assert.match(text, /\*\*Samples are data\*\* \(#813\)/);
  assert.match(text, /samples reach the guard from node and never pass through a shell parser/);
  assert.match(text, /the second reviewer gets the same rule through the lens/);
});

// 2026-12-20 (lens-trim, owner yes on rule-audit 4, 5, 10): simplify runs only in a master's depth-2 review of a worker's
// PR and keeps an edit only when it removes code; the altitude rule lives in a reference the skill points to.
test('simplify runs only in a master depth-2 review and keeps only edits that remove code; altitude is a reference', () => {
  const skill = read('skills/review/SKILL.md');
  assert.match(skill, /\(1\) `simplify` \(depth 2 only\) and only in a master's review of a worker's PR[^;]*; its edits stay only when they remove code;/);
  assert.match(skill, /references\/altitude\.md/);
  assert.match(read('skills/review/references/altitude.md'), /stays only when it removes code; else undo it/);
  assert.match(lensText().split('\n').find((l) => l.startsWith('7. **bugs-on-the-way:**')) ?? '', /Dead code the diff leaves \(grep each symbol it stops calling\)/);
});

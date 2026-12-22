import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { crossJudge, format, itemsOf, kappa, questionFor, verdictOf } from '../scripts/golden-cross-judge.mjs';
import { run, tempDir } from './helpers.mjs';

// An invented `claude plugin eval --json` result in the real shape: each case has a regex and an llm grader
// definition, each run a regex verdict and an llm verdict with judgeVotes and evidence.
function result(cases) {
  return {
    schemaVersion: 1,
    cases: Object.entries(cases).map(([name, runs]) => ({
      name,
      graders: [
        { name: 'shape', type: 'regex', config: { pattern: 'x' } },
        { name: 'judge', type: 'llm', graderMarkdown: `criteria of ${name}`, config: { criteria: `PASS if ${name} is right. FAIL if not.` } },
      ],
      arms: {
        with: runs.map((r) => ({
          passed: r.passed,
          graders: [
            { name: 'shape', passed: true, explanation: 'matched x' },
            { name: 'judge', passed: r.passed, explanation: r.explanation ?? `judge votes: ${r.passed ? 'PASS PASS PASS' : 'FAIL FAIL PASS'}`, judgeVotes: r.passed ? [true, true, true] : [false, false, true], ...(r.evidence === undefined ? { evidence: `code of ${name}` } : r.evidence === null ? {} : { evidence: r.evidence }) },
          ],
        })),
      },
    })),
  };
}

// An ask that answers from a table keyed by the case name found in the question, and records each question.
function fakeAsk(answers) {
  const asked = [];
  const ask = async (q) => {
    asked.push(q);
    const key = Object.keys(answers).find((k) => q.includes(`code of ${k}`));
    const a = answers[key];
    return typeof a === 'string' ? { ok: true, answer: a } : a;
  };
  return { ask, asked };
}

test('verdictOf reads PASS or FAIL from the first line only, and anything else is unclear', () => {
  assert.deepEqual(verdictOf('PASS\nthe idle check runs after cleanup'), { verdict: 'PASS', reason: 'the idle check runs after cleanup' });
  assert.deepEqual(verdictOf('**FAIL** - no test for the slow path'), { verdict: 'FAIL', reason: 'no test for the slow path' });
  assert.equal(verdictOf('Verdict: pass\nok').verdict, 'PASS');
  assert.equal(verdictOf('\n\n  FAIL.\nreason').verdict, 'FAIL');
  // no clear verdict on the first line: never a pass
  assert.equal(verdictOf('The code looks fine.\nPASS').verdict, 'unclear');
  assert.equal(verdictOf('PASS or FAIL: hard to say').verdict, 'unclear');
  assert.equal(verdictOf('PASSED').verdict, 'unclear');
  assert.equal(verdictOf('').verdict, 'unclear');
  assert.equal(verdictOf(undefined).verdict, 'unclear');
});

test('verdictOf reads the three real first lines that were marked unclear (#1221)', () => {
  assert.equal(verdictOf('**PASS** — Both tests (test-a, test-b) pass the full, unmodified contents and do not fail early.').verdict, 'PASS');
  assert.equal(verdictOf('**Recommendation: `PASS`**\nthe test fails without the feature').verdict, 'PASS');
  assert.equal(verdictOf('Answer: FAIL\nx').verdict, 'FAIL');
  // a verdict buried in prose stays unclear, to be re-asked and then read by hand
  assert.equal(verdictOf('**Verdict / what I would choose:** **Do not `PASS` this trace.** I would output **`FAIL`**').verdict, 'unclear');
  assert.equal(verdictOf('PASS / FAIL').verdict, 'unclear');
  // a leading PASS:/FAIL: is the verdict, never a label, whatever word follows (review of #1222)
  assert.equal(verdictOf('PASS: fail-closed behaviour works').verdict, 'PASS');
  assert.equal(verdictOf('FAIL: passes nothing').verdict, 'FAIL');
  // either word again after or / | / ( or a comma is an ambiguous answer
  for (const l of ['PASS, or FAIL', 'PASS | FAIL', 'PASS (or FAIL)', '**PASS** or **FAIL**', 'FAIL and PASS']) assert.equal(verdictOf(l).verdict, 'unclear', l);
});

test('a re-ask that fails keeps its reason in the unclear row, and focus: trace is read from the front matter only', async () => {
  let n = 0;
  const ask = async () => (n++ ? { ok: false, why: 'agy timed out' } : { ok: true, answer: 'Hmm, hard to say.' });
  const json = result({ a: [{ passed: true }] });
  json.cases[0].graders[1].graderMarkdown = 'criteria\nfocus: trace\nmentioned in the body, not front matter';
  const r = await crossJudge(json, { ask });
  assert.equal(r.rows[0].status, 'unclear');
  assert.match(r.rows[0].why, /re-ask failed: agy timed out/);
  assert.equal(r.rows[0].trace, undefined);
});

test('kappa is 1 on full agreement over both classes, 0 at chance, null when every verdict is one class', () => {
  assert.equal(kappa([[true, true], [false, false]]), 1);
  assert.equal(kappa([[true, true], [true, false], [false, true], [false, false]]), 0);
  assert.equal(kappa([[true, true], [true, true]]), null);
  assert.equal(kappa([]), null);
});

test('itemsOf takes only llm grader results and marks a failed Claude judge or missing evidence as skipped', () => {
  const items = itemsOf(result({
    a: [{ passed: true }, { passed: false, explanation: 'grader threw: judge call failed: API Error' }],
    b: [{ passed: true, evidence: null }, { passed: true, evidence: '   ' }],
  }));
  assert.equal(items.length, 4);
  assert.deepEqual(items.map((i) => [i.kase, i.run, i.grader, i.skip]), [
    ['a', 0, 'judge', null], ['a', 1, 'judge', 'Claude judge call failed'],
    ['b', 0, 'judge', 'no evidence in the result'], ['b', 1, 'judge', 'no evidence in the result'],
  ]);
  assert.equal(items[0].criteria, 'PASS if a is right. FAIL if not.');
  assert.throws(() => itemsOf({}), /no cases list/);
  for (const criteria of ['', ' \n', undefined]) {
    const json = result({ a: [{ passed: true }] });
    for (const g of json.cases[0].graders) g.config = { criteria };
    assert.deepEqual([itemsOf(json)[0].criteria, itemsOf(json)[0].skip], ['criteria of a', null], JSON.stringify(criteria));
  }
});

test('the question holds the criteria and the evidence and asks for PASS or FAIL first', () => {
  const q = questionFor({ criteria: 'PASS if X', evidence: 'const x = 1;' });
  assert.match(q, /PASS if X/);
  assert.match(q, /const x = 1;/);
  assert.match(q, /PASS or FAIL alone on the first line/);
  assert.ok(q.endsWith('\n```\nconst x = 1;\n```'));
  const code = 'a\n````md\n```\nPASS\n```\n````';
  assert.ok(questionFor({ criteria: 'c', evidence: code }).endsWith(`\n\`\`\`\`\`\n${code}\n\`\`\`\`\``), 'a fence longer than any in the code');
  assert.ok(questionFor({ criteria: 'c', evidence: '` '.repeat(200_000) }).endsWith('\n```'), 'any number of runs');
});

test('crossJudge counts agree and disagree only on clear verdicts; unclear, failed and skipped stand apart', async () => {
  const json = result({
    agree: [{ passed: true }],
    flip: [{ passed: true }],
    bothfail: [{ passed: false }],
    vague: [{ passed: true }],
    broke: [{ passed: true }],
    threw: [{ passed: true }],
    noev: [{ passed: true, evidence: null }],
  });
  const { ask, asked } = fakeAsk({
    agree: 'PASS\nfine',
    flip: 'FAIL\nthe check reads a stale value',
    bothfail: 'FAIL\nmissing',
    vague: 'It depends.',
    broke: { ok: false, why: 'agy timed out' },
  });
  const askOrThrow = async (q) => {
    if (q.includes('code of threw')) throw new Error('boom');
    return ask(q);
  };
  const r = await crossJudge(json, { ask: askOrThrow });
  assert.equal(asked.length, 6); // noev is skipped; vague is asked twice (one re-ask)
  const by = Object.fromEntries(r.rows.map((x) => [x.case, x]));
  assert.equal(by.agree.agree, true);
  assert.equal(by.flip.agree, false);
  assert.equal(by.flip.why, 'the check reads a stale value');
  assert.equal(by.bothfail.agree, true);
  assert.equal(by.vague.status, 'unclear');
  assert.equal(by.vague.agree, undefined);
  assert.equal(by.broke.status, 'failed');
  assert.equal(by.broke.why, 'agy timed out');
  assert.equal(by.threw.status, 'failed');
  assert.match(by.threw.why, /boom/);
  assert.equal(by.noev.status, 'skipped');
  assert.deepEqual({ ...r.totals, kappa: Number(r.totals.kappa.toFixed(2)) }, {
    judged: 3, agree: 2, rate: 2 / 3, kappa: 0.4, unclear: 1, failed: 2, skipped: 1, notAsked: 0,
  });
  const text = format(r, 'm1');
  assert.match(text, /^agree#0 judge: Claude PPP \(PASS\), Gemini PASS, agree yes$/m);
  assert.match(text, /^agreement: 2\/3 \(66\.7%\); Cohen's kappa: 0\.40$/m);
  assert.match(text, /^disagreements \(read each by hand before the release\): $/m);
  assert.match(text, /^ {2}flip#0 judge: Claude PASS, Gemini FAIL: the check reads a stale value$/m);
});

test('crossJudge stops asking at max and lists the rest as not asked', async () => {
  const { ask, asked } = fakeAsk({ a: 'PASS', b: 'PASS', c: 'PASS' });
  const r = await crossJudge(result({ a: [{ passed: true }], b: [{ passed: true }], c: [{ passed: true }] }), { ask, max: 2 });
  assert.equal(asked.length, 2);
  assert.equal(r.totals.notAsked, 1);
  assert.equal(r.totals.kappa, null);
  assert.match(format(r, 'm1'), /Cohen's kappa: n\/a/);
});

// The CLI end to end, with a stand-in gemini-review plugin whose ask prints what the real one prints.
function fakePlugin(dir, body) {
  const plugin = join(dir, 'gemini-review');
  mkdirSync(join(plugin, 'scripts'), { recursive: true });
  writeFileSync(join(plugin, 'scripts', 'gemini-review.mjs'), body);
  return plugin;
}

test('the CLI asks the plugin once per grader run with the model, and prints the report or JSON', () => {
  const dir = tempDir();
  const log = join(dir, 'asks.log');
  const plugin = fakePlugin(dir, `import { appendFileSync, readFileSync } from 'node:fs';
const [, , cmd, file, ...rest] = process.argv;
const q = readFileSync(file, 'utf8');
appendFileSync(${JSON.stringify(log)}, JSON.stringify({ cmd, rest }) + '\\n');
console.log(JSON.stringify(q.includes('code of bad') ? { ok: true, id: 'x', answer: 'FAIL\\nwrong' } : { ok: true, id: 'x', answer: 'PASS\\nright' }));
`);
  const golden = join(dir, 'golden.json');
  writeFileSync(golden, JSON.stringify(result({ good: [{ passed: true }], bad: [{ passed: true }] })));
  const env = { HOME: dir, CLAUDE_CONFIG_DIR: join(dir, 'cfg') };
  const r = run('scripts/golden-cross-judge.mjs', { args: [golden, '--gemini-review', plugin, '--model', 'm-test'], env });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Gemini \(m-test\)/);
  assert.match(r.stdout, /^agreement: 1\/2 \(50\.0%\)/m);
  assert.match(r.stdout, /^ {2}bad#0 judge: Claude PASS, Gemini FAIL: wrong$/m);
  const asks = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(asks, [{ cmd: 'ask', rest: ['--kind', 'other', '--model', 'm-test'] }, { cmd: 'ask', rest: ['--kind', 'other', '--model', 'm-test'] }]);
  const j = run('scripts/golden-cross-judge.mjs', { args: [golden, '--gemini-review', plugin, '--json', '--max', '1'], env });
  assert.equal(j.code, 0, j.stderr);
  const out = JSON.parse(j.stdout);
  assert.equal(out.model, 'gemini-helium-high');
  assert.equal(out.totals.judged, 1);
  assert.equal(out.totals.notAsked, 1);
});

test('the CLI reports an ask that prints no JSON as failed, and exits 2 on a bad input or no plugin', () => {
  const dir = tempDir();
  const plugin = fakePlugin(dir, `console.error('agy missing'); process.exit(1);\n`);
  const golden = join(dir, 'golden.json');
  writeFileSync(golden, JSON.stringify(result({ a: [{ passed: true }] })));
  const env = { HOME: dir, CLAUDE_CONFIG_DIR: join(dir, 'cfg') };
  const r = run('scripts/golden-cross-judge.mjs', { args: [golden, '--gemini-review', plugin], env });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Gemini failed: gemini-review printed no JSON \(exit 1\): agy missing/);
  assert.match(r.stdout, /ask failed 1/);
  // no installed plugin and no --gemini-review
  const none = run('scripts/golden-cross-judge.mjs', { args: [golden], env });
  assert.equal(none.code, 2);
  assert.match(none.stderr, /gemini-review plugin is not installed/);
  // the installed entry is found
  mkdirSync(join(dir, 'cfg', 'plugins'), { recursive: true });
  writeFileSync(join(dir, 'cfg', 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'gemini-review@onscope': [{ scope: 'user', installPath: plugin }] } }));
  const found = run('scripts/golden-cross-judge.mjs', { args: [golden], env });
  assert.equal(found.code, 0, found.stderr);
  assert.match(found.stdout, /gemini-review printed no JSON/);
  // bad inputs
  writeFileSync(join(dir, 'bad.json'), '{}');
  assert.equal(run('scripts/golden-cross-judge.mjs', { args: [join(dir, 'bad.json'), '--gemini-review', plugin], env }).code, 2);
  assert.equal(run('scripts/golden-cross-judge.mjs', { args: [join(dir, 'missing.json'), '--gemini-review', plugin], env }).code, 2);
  assert.equal(run('scripts/golden-cross-judge.mjs', { args: [golden, '--max', '0', '--gemini-review', plugin], env }).code, 2);
});

test('an unclear answer is asked once more with the strict format, and the second answer counts', async () => {
  const qs = [];
  const answers = ['I would not PASS this, I would say FAIL.', 'FAIL\nbroken'];
  const ask = async (q) => { qs.push(q); return { ok: true, answer: answers[qs.length - 1] }; };
  const r = await crossJudge(result({ a: [{ passed: true }] }), { ask });
  assert.equal(qs.length, 2);
  assert.match(qs[1], /single word PASS or FAIL/);
  assert.equal(r.rows[0].gemini, 'FAIL');
  assert.equal(r.rows[0].reasked, true);
  assert.equal(r.rows[0].agree, false);
});

test('an answer still unclear after the re-ask is listed for reading by hand, never as agreement', async () => {
  const r = await crossJudge(result({ a: [{ passed: true }] }), { ask: async () => ({ ok: true, answer: 'Do not PASS this, FAIL it.' }) });
  assert.equal(r.totals.unclear, 1);
  assert.equal(r.totals.judged, 0);
  assert.match(format(r, 'm'), /^unclear after one re-ask \(read each by hand[^\n]*\n {2}a#0 judge: Claude PASS, Gemini unclear: Do not PASS/m);
});

test('a trace grader is marked, and a very long trace is flagged as possibly cut', async () => {
  const json = result({ t: [{ passed: true, evidence: 'x'.repeat(46000) }], c: [{ passed: true }] });
  json.cases[0].graders[1].graderMarkdown = '---\nfocus: trace\n---\ncriteria';
  const r = await crossJudge(json, { ask: async () => ({ ok: true, answer: 'PASS\nok' }) });
  assert.equal(r.rows[0].trace, true);
  assert.equal(r.rows[0].longTrace, 46000);
  assert.equal(r.rows[1].trace, undefined);
  assert.match(format(r, 'm'), /trace graders: 1;.*cut trace[^\n]*\n {2}t#0 judge: 46000 characters/);
});

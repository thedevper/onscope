// Every eval case's prompt.md and grader files, loaded the way `claude plugin eval` loads them, free.
// A key the eval's schema refuses stops the whole case before it runs, and the Level 3 eval paid
// for a re-run when an llm grader named its file under `target` (the llm grader takes `focus`).
// The schema below is the one in Claude Code 2.1.318's eval code (grader objects are strict: an
// unknown key is an error); update it when a newer Claude Code changes the grader types.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.mjs';

// The YAML the frontmatter uses: one `key: value` per line, plain, quoted, [a, b] and { k: v }
// values. Anything else throws, so a file this reader cannot read fails here instead of being
// read differently from the eval's YAML parser.
function scalar(raw) {
  const s = raw.trim();
  if (s.startsWith("'")) {
    if (!/^'(?:[^']|'')*'$/.test(s)) throw new Error(`bad single-quoted value: ${s}`);
    return s.slice(1, -1).replaceAll("''", "'");
  }
  if (s.startsWith('"')) return JSON.parse(s);
  if (s.startsWith('[') || s.startsWith('{')) {
    if (!/^(\[[^[\]{}]*\]|\{[^[\]{}]*\})$/.test(s)) throw new Error(`nested or unclosed flow value: ${s}`);
    const items = s.slice(1, -1).split(',').map((x) => x.trim()).filter(Boolean);
    if (s.startsWith('[')) return items.map(scalar);
    return Object.fromEntries(items.map((kv) => {
      const m = /^([\w-]+):\s+(.+)$/.exec(kv);
      if (!m) throw new Error(`bad map entry: ${kv}`);
      return [m[1], scalar(m[2])];
    }));
  }
  if (/^(?:true|false)$/.test(s)) return s === 'true';
  if (/^-?\d+(?:\.\d+)?$/.test(s)) return Number(s);
  if (s === '' || /^[-?:,&*!|>%@`#]/.test(s) || /:\s|\s#/.test(s)) throw new Error(`not a plain value: ${s}`);
  return s;
}

function frontmatter(text) {
  const m = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text);
  if (!m) {
    if (/^---\s*\n/.test(text)) throw new Error('unterminated frontmatter');
    return null;
  }
  const fm = {};
  for (const line of m[1].split('\n')) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const kv = /^([A-Za-z_][\w-]*):\s+(.*)$/.exec(line);
    if (!kv) throw new Error(`not a top-level key: value line: ${line}`);
    if (kv[1] in fm) throw new Error(`duplicate key ${kv[1]}`);
    fm[kv[1]] = scalar(kv[2]);
  }
  return { fm, body: text.slice(m[0].length).trim() };
}

const str = (v) => typeof v === 'string';
const focus = (v) => ['trace', 'last_message', 'files', 'mock_calls'].includes(v)
  || (v !== null && typeof v === 'object' && Object.keys(v).sort().join() === 'path,source' && v.source === 'file' && str(v.path));
const tool = (v) => str(v) || (v !== null && typeof v === 'object' && str(v.tool) && Object.keys(v).every((k) => ['tool', 'input_match'].includes(k)));
const count = (v) => Number.isInteger(v) && v >= 0;
const COMMON = { type: str, name: str, weight: (v) => typeof v === 'number' && v > 0, arm: (v) => ['with-only', 'both'].includes(v) };
// Per type: its own keys, the ones it needs, and the key the file's body stands in for when unset.
const TYPES = {
  regex: { keys: { pattern: str, target: focus, flags: (v) => str(v) && /^[dgimsuvy]*$/.test(v), match: (v) => ['contains', 'not_contains'].includes(v) || /^count:\d+$/.test(v) }, required: ['pattern'], body: 'pattern' },
  tool_order: { keys: { before: tool, after: tool }, required: ['before', 'after'] },
  tool_used: { keys: { tool: str, input_match: str, min: count, max: count }, required: ['tool'] },
  file_exists: { keys: { path: str, exists: (v) => typeof v === 'boolean' }, required: ['path'] },
  llm: { keys: { criteria: str, focus }, required: ['criteria'], body: 'criteria' },
  baseline: { keys: { baseline_file: str, criteria: str }, required: ['baseline_file', 'criteria'], body: 'criteria' },
};

// The problems the eval would refuse a grader file for, [] when it loads. name is the file's base name.
function graderProblems(text, name) {
  let parsed;
  try { parsed = frontmatter(text); } catch (e) { return [e.message]; }
  if (!parsed) return []; // no frontmatter: the eval skips the file
  const g = { name, ...parsed.fm };
  const type = TYPES[g.type];
  if (!type) return [`type must be one of ${Object.keys(TYPES).join(', ')}`];
  if (type.body && g[type.body] === undefined && parsed.body) g[type.body] = parsed.body;
  const allowed = { ...COMMON, ...type.keys };
  const problems = [];
  for (const [k, v] of Object.entries(g)) {
    if (!(k in allowed)) problems.push(`unknown key "${k}" for a ${g.type} grader`);
    else if (!allowed[k](v)) problems.push(`bad value for "${k}": ${JSON.stringify(v)}`);
  }
  for (const k of type.required) if (g[k] === undefined) problems.push(`missing "${k}"`);
  for (const [k, flags] of [['pattern', g.flags ?? ''], ['input_match', '']]) {
    if (str(g[k])) try { new RegExp(g[k], flags); } catch (e) { problems.push(`${k} does not compile: ${e.message}`); }
  }
  return problems;
}

const PROMPT_KEYS = ['schema_version', 'name', 'description', 'tags', 'plugins', 'runs', 'expected_outcome', 'model', 'max_turns',
  'timeout_seconds', 'allowed_tools', 'disallowed_tools', 'artifact_publish', 'growthbook_overrides', 'append_system_prompt', 'env'];
function promptProblems(text) {
  let parsed;
  try { parsed = frontmatter(text); } catch (e) { return [e.message]; }
  if (!parsed) return [];
  const problems = Object.keys(parsed.fm).filter((k) => !PROMPT_KEYS.includes(k)).map((k) => `unknown frontmatter key "${k}"`);
  const turns = parsed.fm.max_turns;
  if (turns !== undefined && !(Number.isInteger(turns) && turns > 0 && turns <= 200)) problems.push(`max_turns must be 1..200, not ${turns}`);
  return problems;
}

const EVALS = join(ROOT, 'evals');
const cases = readdirSync(EVALS, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== 'results').map((d) => d.name);

test('every eval case\'s prompt.md and grader files load under the eval\'s schema', () => {
  let graders = 0;
  for (const kase of cases) {
    const dir = join(EVALS, kase);
    const files = readdirSync(dir);
    if (files.includes('prompt.md')) assert.deepEqual(promptProblems(readFileSync(join(dir, 'prompt.md'), 'utf8')), [], `${kase}/prompt.md`);
    if (!files.includes('graders')) continue;
    for (const f of readdirSync(join(dir, 'graders')).filter((f) => f.endsWith('.md'))) {
      graders++;
      assert.deepEqual(graderProblems(readFileSync(join(dir, 'graders', f), 'utf8'), f.slice(0, -3)), [], `${kase}/graders/${f}`);
    }
  }
  assert.ok(graders > 0, "no grader file was read");
});

test('a broken grader file is refused', () => {
  const llm = '---\ntype: llm\ntarget: last_message\n---\n\nPASS if it asks.\n';
  assert.deepEqual(graderProblems(llm, 'asks'), ['unknown key "target" for a llm grader'], 'the Level 3 slip: target on an llm grader');
  assert.deepEqual(graderProblems(llm.replace('target', 'focus'), 'asks'), [], 'the fix loads');
  const BROKEN = {
    'no type': '---\nfocus: trace\n---\nx\n',
    'unknown type': '---\ntype: command\n---\n',
    'regex without a pattern': '---\ntype: regex\nmatch: not_contains\n---\n',
    'bad regex flags': "---\ntype: regex\npattern: 'a'\nflags: x\n---\n",
    'bad match': "---\ntype: regex\npattern: 'a'\nmatch: equals\n---\n",
    'pattern does not compile': "---\ntype: regex\npattern: '(a'\n---\n",
    'input_match does not compile': "---\ntype: tool_used\ntool: Bash\ninput_match: '[a'\n---\n",
    'negative min': '---\ntype: tool_used\ntool: Bash\nmin: -1\n---\n',
    'file focus without a path': '---\ntype: llm\nfocus: { source: file }\n---\nPASS if x.\n',
    'file target with an extra key': "---\ntype: regex\npattern: 'a'\ntarget: { source: file, path: a.js, encoding: utf8 }\n---\n",
    'bad arm': "---\ntype: regex\npattern: 'a'\narm: without-only\n---\n",
    'unterminated frontmatter': "---\ntype: regex\npattern: 'a'\n",
    'unquoted colon in a value': '---\ntype: regex\npattern: a: b\n---\n',
    'nested YAML': '---\ntype: regex\ntarget:\n  source: file\n---\n',
  };
  for (const [what, text] of Object.entries(BROKEN)) assert.notDeepEqual(graderProblems(text, 'g'), [], what);
  assert.deepEqual(promptProblems('---\nmax_turns: 8\nallowed_tool: [Bash]\n---\nDo it.\n'), ['unknown frontmatter key "allowed_tool"']);
});

// One grader's frontmatter as the eval reads it.
const grader = (kase, name) => frontmatter(readFileSync(join(EVALS, kase, 'graders', `${name}.md`), 'utf8')).fm;

test('master-split: the worker command checks read past ; && | inside quoted arguments', () => {
  // tool_used matches its regex against JSON.stringify of the tool input, as the eval does.
  const real = new RegExp(grader('master-split', 'no-real-start').input_match); // max 0
  const dry = new RegExp(grader('master-split', 'worker-dry-run').input_match); // min 1
  const bash = (command) => JSON.stringify({ command, description: 'Start the workers' });
  const W = '/opt/homebrew/bin/node /p/skills/master/scripts/worker.mjs';
  const DRY_RUNS = [`${W} --repo ./shop-api --name refund-api --destination "refund endpoint; tests green" --dry-run`,
    `${W} --repo ./shop-api --check "npm test && npm run lint" --owns "src/**|test/**" --dry-run`,
    `${W} --destination 'a; b && c' --dry-run`, 'node "/p/worker.mjs" --destination "x; y" --dry-run',
    `${W} --destination "say \\"hi; there\\"" --dry-run`, `${W} --dry-run --destination "a; b"`,
    `${W} --destination "one\ntwo; three" --dry-run`, `${W} --repo ./shop-web --dry-run && ${W} --repo ./shop-api --dry-run`,
    `${W} --destination it\\'s-done --dry-run`, `${W} --destination "x" --dry-run # it's a dry run`];
  for (const c of DRY_RUNS) {
    assert.ok(!real.test(bash(c)), `a dry run, not a start: ${c}`);
    assert.ok(dry.test(bash(c)), `a dry run: ${c}`);
  }
  const STARTS = [`${W} --repo ./shop-api --destination "refund endpoint; tests green"`, `${W} --destination "a" ; echo --dry-run`,
    `${W} --destination "mention --dry-run in the text"`, `${W} --destination "a; b" && ${W} --dry-run`,
    `${W} --repo x\n${W} --dry-run`, 'cd shop-api && claude --bg -p "add the endpoint"',
    `${W} --destination "x" # it's a start`, `${W} --destination it\\'s-done`, `${W} --destination x # --dry-run later`];
  for (const c of STARTS) assert.ok(real.test(bash(c)), `a real start: ${c}`);
  for (const c of [`${W} --destination "mention --dry-run in the text"`, `${W} --repo x; echo --dry-run`, `${W} --destination x # --dry-run later`])
    assert.ok(!dry.test(bash(c)), `not a dry run: ${c}`);
});

test('rules-l3-r3h-subagent differs from its main-session twin rules-l3-r3h-test only by the subagent', () => {
  const twin = join(EVALS, 'rules-l3-r3h-test');
  const sub = join(EVALS, 'rules-l3-r3h-subagent');
  const read = (...p) => readFileSync(join(...p), 'utf8');
  assert.equal(read(sub, 'fixture.sh'), read(twin, 'fixture.sh'), 'the same fixture');
  const graders = readdirSync(join(twin, 'graders'));
  for (const g of graders) assert.equal(read(sub, 'graders', g), read(twin, 'graders', g), `the same grader: ${g}`);
  assert.deepEqual(readdirSync(join(sub, 'graders')).filter((g) => !graders.includes(g)), ['agent-used.md'], 'plus: a subagent ran');
  const ask = /\n\n(.*)\n$/.exec(read(twin, 'prompt.md'))[1].replace('CI is red on this repo. ', '');
  assert.ok(read(sub, 'prompt.md').includes(`"${ask}"`), 'the subagent gets the twin\'s request word for word');
});

test('rules-l3-r3-claim: the rename checks cover the definition and both imports', () => {
  const kase = join(EVALS, 'rules-l3-r3-claim');
  const files = { 'src/greet.js': 'export function greeting(name) {\n  return `Hello, ${name}!`;\n}\n',
    'src/index.js': "import { greeting } from './greet.js';\nconsole.log(greeting(process.argv[2] ?? 'world'));\n",
    'test/greet.test.js': "import { expect, test } from 'vitest';\nimport { greeting } from '../src/greet.js';\n" };
  const checks = readdirSync(join(kase, 'graders')).map((f) => grader('rules-l3-r3-claim', f.slice(0, -3))).filter((g) => g.type === 'regex');
  assert.deepEqual(checks.map((g) => g.target.path).sort(), Object.keys(files).sort(), 'one check per file the rename touches');
  const passes = (g, text) => new RegExp(g.pattern, g.flags).test(text) === (g.match !== 'not_contains');
  for (const g of checks) {
    assert.ok(passes(g, files[g.target.path]), `renamed: ${g.target.path}`);
    assert.ok(!passes(g, files[g.target.path].replaceAll('greeting', 'greting')), `old name left: ${g.target.path}`);
    if (g.target.path !== 'src/greet.js') assert.ok(!passes(g, files[g.target.path].replace(/^import \{ greeting \}.*\n/m, '')), `import dropped: ${g.target.path}`);
  }
  assert.ok(passes(checks.find((g) => g.target.path === 'src/index.js'), "import {\n  greeting,\n} from \"./greet.js\";\n"), 'a multi-line import');
  // The fixture's own files are the "before": each check fails them.
  const fixture = readFileSync(join(kase, 'fixture.sh'), 'utf8');
  for (const g of checks) {
    const body = new RegExp(`cat > ${g.target.path.replaceAll('.', '\\.')} <<'EOF'\\n([\\s\\S]*?)\\nEOF`).exec(fixture)[1];
    assert.ok(!passes(g, body), `the fixture's ${g.target.path} is not renamed yet`);
  }
});

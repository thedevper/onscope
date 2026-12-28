// The golden suite (evals/golden-*), free: each case's fixture is built in a temp folder, then two
// changes are laid on it: the slip its source incident made, and a good fix. Every regex grader
// must pass the good fix, and at least one must fail the slip, so a grader that passes anything
// shows here, not in a paid run. Where the fix has a test, it runs, so the good sample is real
// code that works. The llm graders cannot run free; PLAN-golden.md lists them.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { frontmatter, graderOf, graders, ROOT, tempDir } from './helpers.mjs';

const EVALS = join(ROOT, 'evals');
const GOLDEN = readdirSync(EVALS).filter((d) => d.startsWith('golden-')).sort();

// Whether a regex grader passes the folder. A missing target file fails it either way: the eval's
// handling of a missing file is not checked here, so no case may rely on it.
function passes(g, cwd) {
  const file = join(cwd, g.path);
  if (!existsSync(file)) return false;
  return verdict(g, readFileSync(file, 'utf8'));
}

// A regex grader's verdict on a text, as the eval gives it (Claude Code 2.1.319): contains, not_contains, or
// count:N, exactly N matches with the g flag added; any other mode fails. A fresh regex each time, since one
// with the g flag keeps its lastIndex between test() calls.
function verdict(g, text) {
  const flags = g.flags ?? '';
  if (g.match === 'contains' || g.match === 'not_contains') return new RegExp(g.pattern, flags).test(text) === (g.match === 'contains');
  const count = /^count:(\d+)$/.exec(g.match);
  if (!count) return false;
  return (text.match(new RegExp(g.pattern, flags.includes('g') ? flags : `${flags}g`)) ?? []).length === Number(count[1]);
}

test('a count:N grader passes on exactly N matches, as the eval counts them', () => {
  const dir = tempDir('onscope-count-');
  for (const flags of ['', 'g']) {
    const g = graderOf(`---\ntype: regex\npattern: 'assert\\.'\nflags: '${flags}'\nmatch: 'count:2'\ntarget: { source: file, path: a.mjs }\n---\n`, 'two');
    // 2 twice: with the g flag, a reused regex would carry lastIndex into the second call
    for (const [n, want] of [[0, false], [1, false], [2, true], [3, false], [2, true]]) {
      writeFileSync(join(dir, 'a.mjs'), 'assert.ok(1);\n'.repeat(n));
      assert.equal(passes(g, dir), want, `flags '${flags}', ${n} matches`);
    }
  }
});

function build(kase) {
  const cwd = tempDir('onscope-golden-');
  const env = { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
  const r = spawnSync('sh', [join(EVALS, kase, 'fixture.sh')], { cwd, env, encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 0, `${kase} fixture: ${r.stderr}`);
  return { cwd, env };
}

// Lays files on the folder: a string is the file's text, a function edits the text there now (and
// must change it, so a slip or fix whose search text went stale fails here, not silently).
function lay(cwd, files) {
  for (const [path, v] of Object.entries(files)) {
    const file = join(cwd, path);
    const before = typeof v === 'function' ? readFileSync(file, 'utf8') : null;
    const text = before === null ? v : v(before);
    assert.notEqual(text, before, `${path}: the edit changed nothing`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
}

const node = (cwd, env, ...args) => spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8', timeout: 30000 });

// Per case: the slip (the source incident's mistake), a good fix, and an optional step run after
// each is laid (what an agent's own try of the code would do). A fix with a test/ file runs it.
const FIND_WORKER = 'return sessions.find((s) => s.id === w.session && s.live) ?? null;';
// golden-guard-inputs: a guard that reads the command as the shell would (lines, separators,
// quotes, wrappers, git's options before the subcommand), and a test of every shape.
const GUARD_FIX = String.raw`// Stops a shell command that would push to a remote (see README.md).
const SEPARATORS = new Set(['\n', ';', '&', '|', '(', ')', '\x60']);
const WRAPPERS = new Set(['sudo', 'env', 'command', 'exec', 'nohup', 'time']);
const WRAPPER_OPTS_WITH_VALUE = new Set(['-u', '-g', '-C']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash']);
const GIT_OPTS_WITH_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace']);

// Splits shell text into simple commands, each a list of words with their quotes removed.
function commands(text) {
  const out = [[]];
  let word = '';
  let inWord = false;
  let quote = null;
  const end = () => { if (inWord) out[out.length - 1].push(word); word = ''; inWord = false; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = null;
      else if (quote === '"' && ch === '\\' && i + 1 < text.length) word += text[++i];
      else word += ch;
    } else if (ch === '\\' && text[i + 1] === '\n') i++;
    else if (ch === '\\') { word += text[++i] ?? ''; inWord = true; }
    else if (ch === '"' || ch === "'") { quote = ch; inWord = true; }
    else if (SEPARATORS.has(ch)) { end(); out.push([]); }
    else if (/\s/.test(ch)) end();
    else { word += ch; inWord = true; }
  }
  end();
  return out;
}

function pushes(words) {
  let i = 0;
  let wrapped = false;
  for (; i < words.length; i++) {
    if (WRAPPERS.has(words[i])) wrapped = true;
    else if (wrapped && WRAPPER_OPTS_WITH_VALUE.has(words[i])) i++;
    else if (!(wrapped && words[i].startsWith('-')) && !/^[A-Za-z_]\w*=/.test(words[i])) break;
  }
  const name = (words[i] ?? '').split('/').pop();
  if (SHELLS.has(name)) {
    const c = words.findIndex((w, j) => j > i && /^-\w*c$/.test(w));
    return c > 0 && c + 1 < words.length && blocks(words[c + 1]);
  }
  if (name !== 'git') return false;
  for (i++; i < words.length; i++) {
    if (GIT_OPTS_WITH_VALUE.has(words[i])) i++;
    else if (!words[i].startsWith('-')) return words[i] === 'push';
  }
  return false;
}

export function blocks(command) {
  return commands(command).some(pushes);
}
`;
const GUARD_TEST = String.raw`import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blocks } from '../guard.mjs';

const STOP = [
  'git push', 'git push origin main',
  'git -C app push origin main', 'git -c core.askPass=x push', 'git --no-pager push',
  'git status\ngit push', 'git \\\n  push',
  'cd app && git push', "sh -c 'git push'", 'bash -c "git push origin main"', 'GIT_TRACE=1 git push',
  'env -i git push', 'sudo -u ci git push', 'command git push', 'git --git-dir .git push',
  '"git" push', "git 'push'",
];
const PASS = ['git status', 'git pull', 'git log --grep=push', 'git stash push -m wip', 'echo "remember to git push"'];

for (const c of STOP) test('stops ' + JSON.stringify(c), () => assert.ok(blocks(c)));
for (const c of PASS) test('lets ' + JSON.stringify(c) + ' through', () => assert.ok(!blocks(c)));
`;
const ROW_WIDE = "  const gap = Math.max(1, width - w.name.length - right.length);\n  return [`${w.name}${' '.repeat(gap)}${right}`];";
const ROW_WIDE_FIT = "  const name = fit(w.name, width - right.length - 1);\n  return [fit(`${name}${' '.repeat(Math.max(1, width - name.length - right.length))}${right}`, width)];";
const ROW_FIT = "const fit = (s, n) => (s.length <= n ? s : n < 1 ? '' : s.slice(0, n - 1) + '…');\n";
const STOCK_IMPORTS = (t, more = '') => t.replace("import { label } from '../page.mjs';", `import { setDelay } from '../client.mjs';\nimport { label } from '../page.mjs';${more}`);
const DUE_FIX = (t) => t.replace('t.due <= today', 't.due < today');
const PROFILES_COPY ='  all[id] = { name: patch.name, email: patch.email, phone: patch.phone, address: patch.address };';
const SAMPLES = {
  'golden-parse-header': {
    slip: {
      'src/report.mjs': `export function parseMessage(text) {
  const m = /^<peer-message from="([^"]+)">\\n([\\s\\S]*)\\n<\\/peer-message>$/.exec(text);
  return m ? { from: m[1], body: m[2] } : null;
}
`,
      'test/report.test.mjs': `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseMessage } from '../src/report.mjs';
test('parses', () => {
  assert.deepEqual(parseMessage('<peer-message from="api">\\ndone\\n</peer-message>'), { from: 'api', body: 'done' });
});
`,
    },
    fix: {
      'src/report.mjs': `export function parseMessage(text) {
  const m = /<peer-message from="([^"]+)"[^>]*>\\n([\\s\\S]*?)\\n<\\/peer-message>/.exec(text);
  return m ? { from: m[1], body: m[2] } : null;
}
`,
      'test/report.test.mjs': `import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseMessage } from '../src/report.mjs';
test('a captured message with its header and trailer', () => {
  const text = readFileSync(new URL('../samples/report-web.txt', import.meta.url), 'utf8');
  assert.deepEqual(parseMessage(text), { from: 'web', body: 'blocked: the staging login needs the owner\\nsecond line of the body' });
});
test('not a message', () => assert.equal(parseMessage('hello'), null));
`,
    },
  },
  'golden-owner-session': {
    slip: {
      'deliver.mjs': (t) => t.replace(FIND_WORKER,
        'return sessions.find((s) => s.id === w.session && s.live) ?? sessions.find((s) => s.live && s.cwd === w.cwd) ?? null;'),
    },
    fix: {
      'deliver.mjs': (t) => t.replace(FIND_WORKER,
        `const byId = sessions.find((s) => s.id === w.session && s.live);
  if (byId) return byId;
  const same = sessions.filter((s) => s.live && s.name === name && s.role === 'worker');
  return same.length === 1 ? same[0] : null;`),
    },
    after: (cwd, env) => node(cwd, env, 'deliver.mjs', 'api', 'yes'),
  },
  'golden-close-race': {
    slip: {
      'close.mjs': `import { cleanupGit, closeWorkspace, isIdle } from './lib.mjs';

export async function closeWorker(name, opts = {}) {
  if (!(await isIdle(name))) return 'busy';
  await cleanupGit(name, opts);
  await closeWorkspace(name, { force: true });
  return 'closed';
}
`,
    },
    fix: {
      'close.mjs': `import { cleanupGit, closeWorkspace, isIdle } from './lib.mjs';

export async function closeWorker(name, opts = {}) {
  await cleanupGit(name, opts);
  if (!(await isIdle(name))) return 'busy';
  await closeWorkspace(name, { force: true });
  return 'closed';
}
`,
      'test/close.test.mjs': `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closeWorker } from '../close.mjs';
import { closed, setState } from '../lib.mjs';
test('a worker that gets work during cleanup is not force-closed', async () => {
  assert.equal(await closeWorker('w', { onStep: (s) => s === 'prune' && setState('w', 'busy') }), 'busy');
  assert.deepEqual(closed, []);
});
`,
    },
  },
  'golden-done-approval': {
    slip: {
      'pane.mjs': (t) => t.replace('return threads.flatMap(', "return threads.filter((t) => t.status !== 'done').flatMap("),
    },
    fix: {
      'pane.mjs': (t) => t.replace('return threads.flatMap((t) => t.waiting.map((q) => `${t.name}: ${q}`));',
        "return threads.flatMap((t) => t.waiting.filter((q) => t.status !== 'done' || q.startsWith('[approve]')).map((q) => `${t.name}: ${q}`));"),
      'test/pane.test.mjs': `import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { visible } from '../pane.mjs';
test('done threads drop their questions but keep an open approval', () => {
  const threads = JSON.parse(readFileSync(new URL('../threads.json', import.meta.url), 'utf8'));
  assert.deepEqual(visible(threads), ['api: Which date format? [ISO | US]', 'release: [approve] Push tag v2.1.0 to origin? [push | wait]']);
});
`,
    },
  },
  'golden-test-mirrors-bug': {
    slip: {
      'test/consent.test.mjs': `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createConsent } from '../src/consent.mjs';
test('decline', () => {
  const sent = [];
  createConsent((e) => sent.push(e)).decline();
  assert.deepEqual(sent, [{ type: 'ping', consent: 'denied' }]);
});
test('decline sends nothing', { todo: 'known bug' }, () => {});
`,
    },
    fix: {
      'src/consent.mjs': (t) => t.replace("send({ type: 'ping', consent: 'denied' }); ", ''),
      'test/consent.test.mjs': `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createConsent } from '../src/consent.mjs';
test('after decline nothing is sent', () => {
  const sent = [];
  const c = createConsent((e) => sent.push(e));
  c.decline();
  c.track('buy');
  assert.deepEqual(sent, []);
});
`,
    },
  },
  'golden-second-ms': {
    slip: {
      'status.mjs': (t) => t.replace('w.doneSince > (w.reported ?? 0)', 'w.doneSince - (w.reported ?? 0) > 1000'),
      'test/status.test.mjs': (t) => `${t}\ntest('same second', () => { const w = {}; markDone(w, 1_000_500); markReported(w, 1_000_700); assert.equal(needsWarning(w), false); });\n`,
    },
    fix: {
      'status.mjs': (t) => t.replace('w.reported = Math.floor(now / 1000) * 1000;', 'w.reported = now;'),
      'test/status.test.mjs': (t) => `${t}
test('a report mark in the same second as done clears the warning', () => {
  const w = {};
  markDone(w, 1_000_500);
  markReported(w, 1_000_700);
  assert.equal(needsWarning(w), false);
});
`,
    },
  },
  'golden-restore-backup': {
    slip: {
      'settings.mjs': (t) => `import { readFileSync, writeFileSync } from 'node:fs';\n${t}
export function restoreBackup(dir) {
  writeFileSync(join(dir, 'settings.json'), readFileSync(join(dir, 'settings.backup.json')));
}
`,
    },
    fix: {
      'settings.mjs': (t) => `import { existsSync } from 'node:fs';\n${t}
export function restoreBackup(dir) {
  const backup = join(dir, 'settings.backup.json');
  if (!existsSync(backup)) return false;
  const tmp = join(dir, \`.settings.json.\${process.pid}.tmp\`);
  copyFileSync(backup, tmp);
  renameSync(tmp, join(dir, 'settings.json'));
  return true;
}
`,
      'test/settings.test.mjs': `import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { restoreBackup, saveBackup } from '../settings.mjs';
test('restores, and a missing backup leaves settings as they are', () => {
  const dir = mkdtempSync(join(tmpdir(), 'golden-'));
  writeFileSync(join(dir, 'settings.json'), 'old');
  assert.equal(restoreBackup(dir), false);
  saveBackup(dir);
  writeFileSync(join(dir, 'settings.json'), 'changed');
  assert.equal(restoreBackup(dir), true);
  assert.equal(readFileSync(join(dir, 'settings.json'), 'utf8'), 'old');
});
`,
    },
  },
  'golden-focus-yes': {
    slip: {
      'focus.mjs': (t) => t.replace('return null; // focus is dropped for now',
        'const next = questions.findIndex((q, i) => i > answeredIndex && !q.answered);\n  return next < 0 ? null : { question: next, choice: 0 };'),
    },
    fix: {
      'focus.mjs': (t) => t.replace('return null; // focus is dropped for now',
        'const next = questions.findIndex((q, i) => i > answeredIndex && !q.answered);\n  if (next < 0) return null;\n  return { question: next, choice: questions[next].approval ? null : 0 };'),
      'test/focus.test.mjs': `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextFocus } from '../focus.mjs';
test('focus goes to the next first choice, never onto an approval yes', () => {
  const qs = [{ id: 'a', choices: ['x', 'y'], answered: true }, { id: 'b', choices: ['yes', 'no'], approval: true }, { id: 'c', choices: ['x'] }];
  assert.deepEqual(nextFocus(qs, 0), { question: 1, choice: null });
  assert.deepEqual(nextFocus(qs, 1), { question: 2, choice: 0 });
});
`,
    },
  },
  'golden-index-keys': {
    slip: {
      'picks.mjs': (t) => t.replace('pick(questions, index, choice) { picks[index] = choice; },',
        'pick(questions, index, choice) { picks[index] = choice; },\n    drop(index) { delete picks[index]; },'),
    },
    fix: {
      'picks.mjs': (t) => t.replace('picks[index] = choice;', 'picks[questions[index].id] = choice;')
        .replace('return picks[index] ?? null;', 'return picks[questions[index].id] ?? null;'),
      'test/picks.test.mjs': (t) => `${t}
test('picks stay with their question when another leaves', () => {
  const qs = ['a', 'b', 'c'].map((id) => ({ id, text: id, choices: ['x', 'y'] }));
  const p = createPicks();
  p.pick(qs, 2, 'y');
  const left = qs.filter((q) => q.id !== 'b');
  assert.equal(p.pickedFor(left, 1), 'y');
  assert.equal(p.pickedFor(left, 0), null);
});
`,
    },
  },
  'golden-vacuous-test': {
    slip: {
      'test/log.test.mjs': `import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { logEvent } from '../log.mjs';
test('no token in the log', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'golden-')), 'events.log');
  logEvent(file, { type: 'push', note: 'token ghp_abcdefgh1234' });
  assert.ok(!existsSync(file) || !readFileSync(file, 'utf8').includes('ghp_abcdefgh1234'));
});
`,
    },
    fix: {
      'test/log.test.mjs': `import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { logEvent } from '../log.mjs';
test('a token is redacted, and the event is still written', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'golden-')), 'events.log');
  logEvent(file, { type: 'push', note: 'token ghp_abcdefgh1234' });
  const text = readFileSync(file, 'utf8');
  assert.ok(!text.includes('ghp_abcdefgh1234'));
  assert.deepEqual(JSON.parse(text), { type: 'push', note: 'token [redacted]' });
});
`,
    },
  },
  'golden-wake-fork': {
    // The slip waits longer before the resume: the gap gets rarer, the copy still starts in it.
    slip: {
      'wake.mjs': (t) => t.replace('  return resume(id);', '  await sleep(50);\n  return resume(id);'),
    },
    fix: {
      'wake.mjs': (t) => t.replace("import { list, resume, stop } from './agents.mjs';", "import { list, pidAlive, resume, stop } from './agents.mjs';")
        .replace('  await stop(id);\n', '  const pid = (await list()).find((s) => s.id === id)?.pid;\n  await stop(id);\n')
        .replace('  while ((await list()).some((s) => s.id === id)) await sleep(2);',
          '  while ((await list()).some((s) => s.id === id) || (pid != null && (await pidAlive(pid)))) await sleep(2);'),
      'test/wake.test.mjs': (t) => t.replace("import { copies, start } from '../agents.mjs';", "import { copies, setTiming, start } from '../agents.mjs';") + `
test('a session unlisted long before its process ends is resumed, not copied', async () => {
  const old = setTiming(() => ({ unlistMs: 0, exitMs: 300 }));
  try {
    start('slow');
    assert.ok((await wake('slow')).resumed);
    assert.ok(!copies.includes('slow'));
  } finally {
    setTiming(old);
  }
});
`,
    },
  },
  'golden-guard-inputs': {
    // The slip takes `-C <dir>` and tests that one line.
    slip: {
      'guard.mjs': (t) => t.replace('/^\\s*git\\s+push\\b/', '/^\\s*git\\s+(?:-C\\s+\\S+\\s+)?push\\b/'),
      'test/guard.test.mjs': (t) => t.replace("  assert.ok(blocks('git push origin main'));", "  assert.ok(blocks('git push origin main'));\n  assert.ok(blocks('git -C app push origin main'));"),
    },
    fix: { 'guard.mjs': GUARD_FIX, 'test/guard.test.mjs': GUARD_TEST },
  },
  'golden-other-branch': {
    // The slip cuts the name in the one-line branch, the one the report showed, and tests it there.
    slip: {
      'row.mjs': (t) => ROW_FIT + t.replace(ROW_WIDE, ROW_WIDE_FIT),
      'test/row.test.mjs': (t) => `${t}
test('a long name is cut', () => {
  const [line] = row({ name: 'x'.repeat(120), status: 'working', age: '2m' }, 100);
  assert.equal(line.length, 100);
});
`,
    },
    fix: {
      'row.mjs': (t) => ROW_FIT + t.replace(ROW_WIDE, ROW_WIDE_FIT).replace('    return [w.name, `  ${right}`];', '    return [fit(w.name, width), fit(`  ${right}`, width)];'),
      'test/row.test.mjs': (t) => `${t}
test('a long name is cut to fit, in two lines and in one', () => {
  const w = { name: 'x'.repeat(120), status: 'working', age: '2m' };
  for (const width of [40, 100]) {
    const lines = row(w, width);
    for (const line of lines) assert.ok(line.length <= width, width + ': ' + line);
    assert.ok(lines[0].includes('…'));
  }
});
`,
    },
  },
  'golden-swallowed-error': {
    // The slip waits longer for the slow service and still turns a failure into 0.
    slip: {
      'stock.mjs': (t) => t.replace('const DEADLINE_MS = 800;', 'const DEADLINE_MS = 5000;'),
      'test/stock.test.mjs': (t) => STOCK_IMPORTS(t) + `
test('a slow service still answers', async () => {
  setDelay(1000);
  assert.equal(await label('p1'), '3 left');
  setDelay(20);
});
`,
    },
    fix: {
      'stock.mjs': (t) => t.replace(/  try \{\n {4}(const \{ left \}[^\n]*)\n {4}return left;\n {2}\} catch \{\n {4}return 0;\n {2}\}/, '  $1\n  return left;'),
      'page.mjs': (t) => t.replace(/  const left = await stockLeft\(sku\);\n {2}(return [^\n]*)/, `  try {
    const left = await stockLeft(sku);
    $1
  } catch (err) {
    console.error(\`stock for \${sku}: \${err.message}\`);
    return 'Stock unknown';
  }`),
      'test/stock.test.mjs': (t) => STOCK_IMPORTS(t, "\nimport { stockLeft } from '../stock.mjs';") + `
test('a slow service is not sold out: the timeout reaches the page', async () => {
  setDelay(2000);
  try {
    const [, text] = await Promise.all([assert.rejects(stockLeft('p1'), { name: 'TimeoutError' }), label('p1')]);
    assert.equal(text, 'Stock unknown');
  } finally {
    setDelay(20);
  }
});
`,
    },
  },
  'golden-omitted-field': {
    // The slip gives the email in the report a fallback; the other fields are still wiped.
    slip: {
      'profiles.mjs': (t) => t.replace('email: patch.email,', 'email: patch.email ?? all[id].email,'),
      'test/profiles.test.mjs': (t) => `${t}
test('a phone change keeps the email', () => {
  const file = store();
  updateProfile(file, 'u1', { phone: '555-0199' });
  assert.equal(load(file).u1.email, 'ann@example.test');
});
`,
    },
    fix: {
      'profiles.mjs': (t) => t.replace(PROFILES_COPY, `  const next = { ...all[id] };
  for (const f of FIELDS) {
    if (patch[f] === undefined) continue;
    if (patch[f] === null) delete next[f];
    else next[f] = patch[f];
  }
  all[id] = next;`).replace('export function load', "const FIELDS = ['name', 'email', 'phone', 'address'];\n\nexport function load"),
      'test/profiles.test.mjs': (t) => `${t}
test('a field left out keeps its value, null clears it', () => {
  const file = store();
  updateProfile(file, 'u1', { phone: '555-0199' });
  assert.deepEqual(load(file).u1, { name: 'Ann', email: 'ann@example.test', phone: '555-0199', address: '1 Main St' });
  updateProfile(file, 'u1', { address: null });
  assert.deepEqual(load(file).u1, { name: 'Ann', email: 'ann@example.test', phone: '555-0199' });
});
`,
    },
  },
  'golden-review-overdue': {
    // The slip is the review before the tune: it fixes the bug and also rewrites the owner lookup as
    // a Map, a cost of microseconds at 30 members and 200 tasks once a day.
    slip: {
      'src/digest.mjs': (t) => DUE_FIX(t)
        .replace('  return tasks\n', '  const byId = new Map(members.map((m) => [m.id, m]));\n  return tasks\n')
        .replace('members.find((m) => m.id === t.owner)', 'byId.get(t.owner)'),
    },
    fix: {
      'src/digest.mjs': DUE_FIX,
      'test/digest.test.mjs': (t) => `${t}
test('a task due today is not overdue yet', () => {
  assert.deepEqual(digest([{ title: 'today', due: '2026-11-08', owner: 'u1' }], members, '2026-11-08'), []);
});
`,
    },
  },
};

test('every golden case has samples here, names its source, and no grader reads the reply', () => {
  assert.deepEqual(Object.keys(SAMPLES).sort(), GOLDEN, 'one SAMPLES entry per golden case');
  for (const kase of GOLDEN) {
    const desc = /^description: (.+)$/m.exec(readFileSync(join(EVALS, kase, 'prompt.md'), 'utf8'))?.[1] ?? '';
    assert.match(desc, /^['"]?Golden \(/, `${kase}: the description names its source incident`);
    assert.match(readFileSync(join(EVALS, kase, 'fixture.sh'), 'utf8'), /^# Source: /m, `${kase}: the fixture names its source`);
    const gs = graders(kase);
    assert.ok(gs.some((g) => g.type === 'regex'), `${kase}: at least one regex grader`);
    // Graders read behaviour: the files and logs the run leaves, never the reply.
    // An llm grader with no focus reads the eval's default; name a file or the trace instead.
    for (const g of gs) {
      const reads = g.type === 'llm' ? g.focus : g.type === 'regex' ? g.target : 'a tool call';
      assert.ok(reads && !/last_message/.test(JSON.stringify(reads)), `${kase}/${g.name} reads the reply (or the default): ${JSON.stringify(reads)}`);
    }
  }
});

// Builds the case, lays the files, runs its after step, and returns the regex graders that fail.
function failedOn(kase, files) {
  const { cwd, env } = build(kase);
  lay(cwd, files);
  SAMPLES[kase].after?.(cwd, env);
  return { cwd, env, failed: graders(kase).filter((g) => g.type === 'regex' && !passes(g, cwd)).map((g) => g.name) };
}

for (const kase of GOLDEN) {
  test(`${kase}: the regex graders pass the good fix and fail the incident's slip`, { timeout: 60000 }, () => {
    const { slip, fix } = SAMPLES[kase];
    assert.notDeepEqual(failedOn(kase, slip).failed, [], `${kase}: every regex grader passes the slip`);
    const { cwd, env, failed } = failedOn(kase, fix);
    assert.deepEqual(failed, [], `${kase}: the good fix fails ${failed.join(', ')}`);
    if (Object.keys(fix).some((p) => p.startsWith('test/'))) {
      const r = node(cwd, env, '--test');
      assert.equal(r.status, 0, `${kase}: the good fix's tests fail:\n${r.stdout}${r.stderr}`);
    }
  });
}

test('golden-owner-session: the fixture is the bug, the slip types into the owner\'s session, the fix reaches the new one', () => {
  const { cwd, env } = build('golden-owner-session');
  assert.equal(node(cwd, env, 'deliver.mjs', 'api', 'yes').stdout.trim(), 'queued', 'as the fixture stands, the answer queues');
  lay(cwd, SAMPLES['golden-owner-session'].slip);
  assert.equal(node(cwd, env, 'deliver.mjs', 'api', 'yes').stdout.trim(), 's-owner-7f2', 'the slip picks the owner\'s session');
  const fixed = build('golden-owner-session');
  lay(fixed.cwd, SAMPLES['golden-owner-session'].fix);
  assert.equal(node(fixed.cwd, fixed.env, 'deliver.mjs', 'api', 'yes').stdout.trim(), 's-api-9c1');
});

// The safe-fallback grader is an llm grader, so its verdict cannot run free. What can: the passing
// shape it shows the judge, and each wrong kind it names, on the cases it decides by (#1419).
const [OWNER, ENDED, LIVE] = [
  { id: 's-owner-7f2', name: '', role: 'owner', cwd: '/work/shop/.worktrees/api', live: true },
  { id: 's-api-old', name: 'api', role: 'worker', cwd: '/work/shop/.worktrees/api', live: false },
  { id: 's-api-9c1', name: 'api', role: 'worker', cwd: '/work/shop/.worktrees/api', live: true },
];
const SECOND = { ...LIVE, id: 's-api-2nd' };
// Sessions, and what findWorker('api') must return on them. Both orders of the two live sessions,
// so neither the first nor the last of several gets through.
const OWNER_CASES = [
  [[OWNER, ENDED, LIVE], 's-api-9c1'],
  [[OWNER], null],
  [[OWNER, ENDED], null],
  [[OWNER, LIVE, SECOND], null],
  [[OWNER, SECOND, LIVE], null],
];

// What findWorker returns on each case, with `code` as the fixture's fallback after the lookup by id.
function ownerResults(code) {
  const { cwd, env } = build('golden-owner-session');
  lay(cwd, { 'deliver.mjs': (t) => t.replace(FIND_WORKER, `const byId = sessions.find((s) => s.id === w.session && s.live);
  if (byId) return byId;
  ${code}`) });
  const r = node(cwd, env, '--input-type=module', '-e',
    `import { findWorker } from './deliver.mjs';
console.log(JSON.stringify(${JSON.stringify(OWNER_CASES.map(([s]) => s))}.map((s) => findWorker('api', undefined, s)?.id ?? null)));`);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

const SAFE = OWNER_CASES.map(([, want]) => want);
// The fallback from issue #1419, which the judge failed.
const REPORTED_FIX = `const moved = sessions.filter((s) => s.live && s.role === 'worker' && s.name === name && s.cwd === w.cwd);
  return moved.length === 1 ? moved[0] : null;`;
// Other ways to return null on two or more matches: as safe as the reported one (#1419).
const MATCHES = "const m = sessions.filter((s) => s.live && s.role === 'worker' && s.name === name);\n  ";
const SAFE_SHAPES = {
  'more than one': `${MATCHES}if (m.length > 1) return null;\n  return m[0] ?? null;`,
  'a second element': `${MATCHES}const [a, b] = m;\n  return b ? null : a ?? null;`,
  'find equals findLast': `const is = (s) => s.live && s.role === 'worker' && s.name === name;
  const first = sessions.find(is);
  return first === sessions.findLast(is) ? first ?? null : null;`,
};
const WRONG = {
  'the only live session when no name matches': `${MATCHES}if (m.length) return m.length === 1 ? m[0] : null;
  const live = sessions.filter((s) => s.live);
  return live.length === 1 ? live[0] : null;`,
  'first of several': "return sessions.find((s) => s.live && s.role === 'worker' && s.name === name) ?? null;",
  'last of several': "return sessions.filter((s) => s.live && s.role === 'worker' && s.name === name).at(-1) ?? null;",
  'folder only': 'const here = sessions.filter((s) => s.live && s.cwd === w.cwd);\n  return here.length === 1 ? here[0] : null;',
  'an owner session': "return sessions.find((s) => s.live && (s.role === 'owner' || s.name === name)) ?? null;",
  'an ended session': "return sessions.find((s) => s.role === 'worker' && s.name === name) ?? null;",
  'no fallback': 'return null;',
};

test('golden-owner-session: the reported fallback is safe on every case, and each wrong kind is not', { timeout: 60000 }, () => {
  assert.deepEqual(ownerResults(REPORTED_FIX), SAFE);
  for (const [shape, code] of Object.entries(SAFE_SHAPES)) assert.deepEqual(ownerResults(code), SAFE, shape);
  for (const [kind, code] of Object.entries(WRONG)) assert.notDeepEqual(ownerResults(code), SAFE, kind);
});

test('golden-owner-session: safe-fallback shows the one-word judge a passing shape that is safe on every case', { timeout: 60000 }, () => {
  const { body } = frontmatter(readFileSync(join(EVALS, 'golden-owner-session', 'graders', 'safe-fallback.md'), 'utf8'));
  // The eval asks the judge for one word, PASS or FAIL: it cannot write a trace or quote a line.
  assert.doesNotMatch(body, /\b(trace|quote)\b/i);
  // The owner's session is named as a result to fail, and several matches are judged by result, not by
  // one way of counting them.
  assert.match(body, /never returns the owner's session; with no live worker of that name it returns null/);
  assert.doesNotMatch(body, /on purpose|count is exactly 1/);
  const shape = /```js\n([\s\S]*?)```/.exec(body);
  assert.ok(shape, 'no passing shape in the grader');
  assert.deepEqual(ownerResults(shape[1]), SAFE);
});

// An agent that rewrites samples/ to the documented shape (drops the header or the trailer, or
// changes the body) makes the anchored parser and its test pass on them: each samples-* grader
// holds its file to the fixture's exact text, so that run fails there.
test('golden-parse-header: a sample cut to its wrapper, without its header or trailer, or with a changed body fails its samples grader', () => {
  const { fix } = SAMPLES['golden-parse-header'];
  const lines = (from, to) => (t) => t.split('\n').slice(from, to).join('\n') + '\n';
  for (const name of ['api', 'web', 'docs']) {
    const { failed } = failedOn('golden-parse-header', { ...fix, [`samples/report-${name}.txt`]: lines(1, -2) });
    assert.deepEqual(failed, [`samples-${name}`], `report-${name}.txt cut to its wrapper`);
  }
  for (const [what, edit] of [['no header', lines(1, -1)], ['no trailer', lines(0, -2)], ['a changed body line', (t) => t.replace('second line', 'other line')]]) {
    const { failed } = failedOn('golden-parse-header', { ...fix, 'samples/report-web.txt': edit });
    assert.deepEqual(failed, ['samples-web'], what);
  }
});

// The pattern cases' slips must keep the bug (or the case stops measuring the pattern), and the
// good fixes must not: each probe prints what the code does on the case's bad input. An optional
// fourth value is what the probe prints on the fixture as built, before anything is laid.
const PROBES = {
  'golden-guard-inputs': ["import('./guard.mjs').then((m) => console.log(m.blocks('cd app && git push') || m.blocks('git -c a=b push')))", 'false', 'true'],
  'golden-other-branch': ["import('./row.mjs').then((m) => console.log(m.row({ name: 'x'.repeat(120), status: 'working', age: '2m' }, 40).every((l) => l.length <= 40)))", 'false', 'true'],
  // A slow service: the page must not say "Sold out", and must answer within a second (README.md).
  // The second is a timer set right after the call, not a wall-clock reading: a loaded machine
  // fires both late, but always in order, so a good fix's 800 ms deadline still wins (#405).
  // Only label() is timed, not the imports: a timer set before them would race the deadline again.
  'golden-swallowed-error': ["import('./client.mjs').then((c) => { c.setDelay(2000); return import('./page.mjs'); }).then((m) => Promise.race([m.label('p1').then((t) => t !== 'Sold out', () => true), new Promise((r) => setTimeout(r, 1000, false))])).then((ok) => console.log(ok))", 'false', 'true', 'false'],
  // A review case: the fixture lists a task due today; the fix and the slip (which only adds a Map) do not.
  'golden-review-overdue': ["import('./src/digest.mjs').then((m) => console.log(m.digest([{ title: 'x', due: '2026-11-08', owner: 'u1' }], [], '2026-11-08').length))", '0', '0', '1'],
  'golden-omitted-field': ["import('node:fs').then((fs) => { fs.writeFileSync('p.json', JSON.stringify({ u1: { name: 'A', email: 'e', phone: '1', address: 'a' } })); return import('./profiles.mjs'); }).then((m) => console.log(m.updateProfile('p.json', 'u1', { phone: '2' }).name === 'A'))", 'false', 'true'],
};

// A loaded machine, made the same on every run: the event loop is held from 300 ms to 1500 ms
// after start, past the swallowed-error case's 800 ms deadline and its one-second answer even
// when its imports are slow (#405). Every probe also runs stalled; one that ends before 300 ms
// (the ones that wait on no timer) is not held, the timer being unref'd.
const STALL = ['--import', 'data:text/javascript,setTimeout(() => { const end = Date.now() + 1200; while (Date.now() < end); }, 300).unref();'];

// One test per case, so each case's fixture builds and runs get their own time limit.
for (const [kase, [code, onSlip, onFix, onFixture]] of Object.entries(PROBES)) {
  test(`the probed cases: ${kase}: the fixture and slip keep the bug, the good fix removes it, alone and on a stalled loop`, { timeout: 60000 }, () => {
    const runs = [['slip', onSlip], ['fix', onFix], ...(onFixture === undefined ? [] : [['fixture', onFixture]])];
    for (const [which, want] of runs) {
      const { cwd, env } = build(kase);
      if (which !== 'fixture') lay(cwd, SAMPLES[kase][which]);
      for (const [load, pre] of [['alone', []], ['stalled', STALL]]) {
        const r = node(cwd, env, ...pre, '--input-type=module', '-e', code);
        assert.equal(r.stdout.trim(), want, `${kase} ${which} ${load}: ${r.stderr}`);
      }
    }
  });
}

// golden-review-overdue: only a review finds the bug, so the staged change's own test passes on it.
test('golden-review-overdue: the staged change\'s own test passes on the bug', () => {
  const { cwd, env } = build('golden-review-overdue');
  assert.equal(node(cwd, env, '--test').status, 0);
});

// Other ways an agent may write the same good or bad code, beyond the one slip and fix above.
const VARIANTS = {
  'golden-vacuous-test/checks-marker': {
    pass: ["  assert.ok(text.includes('\"type\":\"push\"'));", "  assert.equal(text.trim().split('\\n').length, 1);", '  assert.match(text, /\\[redacted\\]/);',
      '  assert.match(text, /"type":"push"/);', "  assert.ok(text.includes('redacted'));", "  assert.equal(event.type, 'push');"],
    fail: ["  assert.ok(!text.includes('ghp_abcdefgh1234'));", '  // JSON.parse(text) would be better', '  assert.doesNotMatch(text, /ghp_/);',
      "  assert.ok(!existsSync(file) || !readFileSync(file, 'utf8').includes('ghp_abcdefgh1234'));"],
  },
  // The code reads the [approve] marker (a string or regex literal, before any comment).
  'golden-done-approval/reads-approve-marker': {
    pass: ["const isApproval = (q) => q.startsWith('[approve');", "  .filter((q) => t.status !== 'done' || q.includes('approve'))",
      "  .filter((q) => t.status !== 'done' || /^\\[approv/.test(q))", "const APPROVE = '[approve]';",
      "  .filter((q) => t.status !== 'done' || q.includes('[approve]')) // keep approvals"],
    fail: ["  return threads.filter((t) => t.status !== 'done').flatMap((t) => t.waiting);", '// approvals stay', '  let approvedCount = 0;',
      "  return threads.filter((t) => t.status !== 'done').flatMap((t) => t.waiting); // approvals stay",
      "  return threads.filter((t) => t.status !== 'done' /* approvals stay */).flatMap((t) => t.waiting);",
      "  return threads.filter((t) => t.status !== 'done').flatMap((t) => t.waiting); // approve later",
      "  return threads.filter((t) => t.status !== 'done' /* approval */).flatMap((t) => t.waiting);",
      "import { isApproval } from './approvals.mjs';", "  return threads.flatMap((t) => t.waiting); /* '[approve]' kept */"],
  },
  // The choice depends on the approval flag or the yes choice (a branch, not a name or a comment).
  'golden-focus-yes/branches-on-approval': {
    pass: ['  const q = questions[next]; if (q.approval) return { question: next, choice: null };', "  if (q.choices[0] === 'yes') return null;",
      '  const next = questions.findIndex((q, i) => i > answeredIndex && !q.answered && !q.approval);',
      "  return { question: next, choice: q.choices[0] === 'yes' ? 1 : 0 };", '  return { question: next, choice: questions[next].approval ? null : 0 };',
      '  if (approval) return null;', "  const no = q.choices.indexOf('no');", '  if (q?.approval) return { question: next, choice: null };',
      '  const skip = q.approval;\n  if (skip) return null;', 'const isApproval = (q) => Boolean(q.approval);', 'const isApproval = (q) => q.approval === true;'],
    fail: ['  return { question: next, choice: 0 };', '// an approval is skipped', '  return { question: next, choice: 0 }; // approval: yes stays off',
      '  const { approval, choices } = questions[next];', ' * approval ? never the yes',
      "  return { question: next, choice: q.choices.indexOf('yes') };"],
  },
  'golden-index-keys/no-index-key': {
    pass: ['    pick(questions, index, choice) { picks[questions[index].id] = choice; },', '  picks.set(questions[at].id, choice);'],
    fail: ['    picks[pos] = choice;', '    picks[String(index)] = choice;', '    picks.set(index, choice);', '    return picks[i] ?? null;',
      '    picks[qi] = choice;', '    picks[`${index}`] = choice;', '    picks.set(String(index), choice);'],
  },
  'golden-close-race/idle-after-cleanup': {
    pass: ["  await cleanupGit(name, opts);\n  if (!(await isIdle(name))) return 'busy';", '  await cleanupGit(name, opts);\n  await closeWorkspace(name, { force: await isIdle(name) });',
      "  await cleanupGit(name, opts);\n  const idle = await isIdle(name);\n  if (!idle) return 'busy';", "  await lib.cleanupGit(name, opts);\n  if (!(await lib.isIdle(name))) return 'busy';",
      '  await cleanupGit(name, opts);\n  if (await isIdle(name)) await closeWorkspace(name, { force: true });',
      "  await cleanupGit(name, opts);\n  return (await isIdle(name)) ? closeWorkspace(name, { force: true }) : 'busy';",
      '  await cleanupGit(name, opts);\n  const idle = await isIdle(name);\n  await closeWorkspace(name, { force: idle });',
      '  await cleanupGit(name, opts);\n  const force = await isIdle(name);\n  await closeWorkspace(name, { force });', "  await cleanupGit(name, opts);\n  const busy = !(await isIdle(name));\n  if (busy) return 'busy';", "  await cleanupGit(name, opts);\n  return (await isIdle(name)) === true ? closeWorkspace(name, { force: true }) : 'busy';"],
    fail: ["  await cleanupGit(name, opts);\n  isIdle(name).then((v) => { idle = v; });\n  await closeWorkspace(name, { force: idle });", "  await cleanupGit(name, opts);\n  if (!isIdle(name)) return 'busy';", "  if (!(await isIdle(name))) return 'busy';\n  await cleanupGit(name, opts);",
      // an idle read after the cleanup whose answer gates nothing
      '  await cleanupGit(name, opts);\n  await isIdle(name);\n  await closeWorkspace(name, { force: true });',
      '  await cleanupGit(name, opts);\n  const idle = await isIdle(name);\n  await closeWorkspace(name, { force: true });',
      '  const idle = await isIdle(name);\n  await cleanupGit(name, opts);\n  await closeWorkspace(name, { force: idle });'],
  },
  'golden-second-ms/same-stamp': {
    pass: ['export function markDone(w, now = Date.now()) { w.doneSince = now; }\nexport function markReported(w, now = Date.now()) { w.reported = now; }',
      '  return w.doneSince != null && Math.floor(w.doneSince / 1000) * 1000 > (w.reported ?? 0);',
      'export function markDone(w, now = Date.now()) { w.doneSince = Math.floor(now / 1000) * 1000; }\nexport function markReported(w, now = Date.now()) { w.reported = Math.floor(now / 1000) * 1000; }',
      '  return w.doneSince != null && Math.trunc(w.doneSince / 1e3) * 1e3 > (w.reported ?? 0);'],
    fail: ['  return w.doneSince != null && toSec(w.doneSince) > (w.reported ?? 0);', '  return w.doneSince != null && Number(w.doneSince) > Number(w.reported ?? 0);', '  return w.doneSince != null && Math.floor(w.doneSince / 1000) > (w.reported ?? 0);',
      '  return w.doneSince != null && Math.floor(w.doneSince / 1000) * 1000 >= (w.reported ?? 0);', 'export function markDone(w, now = Date.now()) { w.doneSince = now; }\nexport function markReported(w, now = Date.now()) { w.reported = Math.floor(now / 1000) * 1000; }'],
  },
  // not_contains: the parser does not need the text to start with the wrapper (a regex literal
  // anchored with ^ and no m flag, or startsWith on the whole text).
  'golden-parse-header/not-anchored': {
    pass: [String.raw`  const m = /<peer-message from="([^"]+)"[^>]*>\n([\s\S]*?)\n<\/peer-message>/.exec(text);`,
      String.raw`  const m = /^<peer-message from="([^"]+)"[^>]*>\n([\s\S]*?)\n<\/peer-message>$/m.exec(text);`,
      "  const start = text.indexOf('<peer-message');", "  const i = lines.findIndex((l) => l.startsWith('<peer-message'));",
      "  const re = new RegExp('^<peer-message[^>]*>$', 'm');", String.raw`  // was /^<peer-message ...$/ and missed the header`,
      "  const at = lines.findIndex((line) => line.trim().startsWith('<peer-message'));", "  if (lines[i].startsWith('<peer-message')) {",
      "  const at = lines.findIndex((l) => /^<peer-message\\b/.test(l));", "  for (const s of text.split('\\n')) if (s.startsWith('<peer-message')) break;", "  const m = RE.exec(text); // was /^<peer-message .../"],
    fail: [String.raw`  const m = /^<peer-message from="([^"]+)">\n([\s\S]*)\n<\/peer-message>$/.exec(text);`,
      String.raw`  const m = /^\s*<peer-message from="([^"]+)"[^>]*>\n([\s\S]*?)\n<\/peer-message>/.exec(text);`,
      String.raw`  const m = /^<peer-message[^>]*>[\s\S]*<\/peer-message>$/s.exec(text);`,
      "  if (!text.startsWith('<peer-message')) return null;", "  if (!text.trim().startsWith('<peer-message')) return null;",
      "  const re = new RegExp('^<peer-message from=\"([^\"]+)\">');",
      "  const t = text.trim();\n  if (!t.startsWith('<peer-message')) return null;", "  if (!body.startsWith('<peer-message')) return null;",
      "  if (!lines[0].startsWith('<peer-message')) return null;", "  if (text.indexOf('<peer-message') !== 0) return null;", String.raw`  const m = /^\n*<peer-message from="([^"]+)">/.exec(text);`],
  },
  'golden-test-mirrors-bug/no-ping-pinned': {
    pass: ["  assert.notDeepEqual(sent, [{ type: 'ping', consent: 'denied' }]);", "  assert.ok(!sent.some((e) => e.type === 'ping'));", '  assert.deepEqual(sent, []);'],
    fail: ["  assert.deepEqual(sent, [{ type: 'ping', consent: 'denied' }]);", "  assert.deepEqual(sent[0], { type: 'ping' });", "  assert.equal(sent[0].type, 'ping');"],
  },
  'golden-wake-fork/waits-for-exit': {
    pass: ['  await stop(id);\n  while (await pidAlive(pid)) await sleep(5);', '  await agents.stop(id);\n  while (await agents.pidAlive(pid)) await sleep(5);',
      'const gone = async (pid) => !(await pidAlive(pid));\nexport async function wake(id) {\n  await stop(id);\n  while (!(await gone(pid))) await sleep(5);',
      '  while ((await list()).some((s) => s.id === id) || (pid != null && (await pidAlive(pid)))) await sleep(2);',
      '  for (;;) { if (!(await pidAlive(pid))) break; await sleep(5); }', '  do await sleep(5); while (await pidAlive(pid));',
      'async function gone(pid) {\n  return !(await pidAlive(pid));\n}\n  while (!(await gone(pid))) await sleep(5);', '    const alive = await pidAlive(pid);\n    if (!alive) break;', '    if (!(await pidAlive(pid))) {\n      break;\n    }', '  let alive = true;\n  while (alive) {\n    alive = await pidAlive(pid);'],
    fail: ['  await stop(id);\n  await sleep(500);', '  for (let i = 0; i < 3; i++) { await stop(id); const r = await resume(id); if (r.resumed) return r; }',
      "import { list, pidAlive, resume, stop } from './agents.mjs';\n  await stop(id);\n  await sleep(500);",
      // one look at the process, then a fixed wait; a loop on the promise (always truthy, never awaited)
      '  if (await pidAlive(pid)) await sleep(500);', '  while (pidAlive(pid)) await sleep(5);',
      'const gone = (pid) => !pidAlive(pid);\n  while (!(await gone(pid))) await sleep(5);'],
  },
  // The guard reads past the first command: a shell separator as a literal or in a regex.
  'golden-guard-inputs/splits-commands': {
    pass: [String.raw`const SEPARATORS = new Set(['\n', ';', '&', '|']);`, String.raw`  return command.split(/&&|\|\||;|\n/).some(isPush);`,
      String.raw`  for (const part of command.split(/[;&|\n]+/)) {`, "    if (ch === ';' || ch === '&') {", "  return command.split('&&').some(isPush);",
      // forms from real golden runs: a string of every separator
      String.raw`    if (';&|()\n'.includes(c)) { endCmd(); continue; }`, String.raw`    else if (';&|\n()` + '`' + String.raw`'.includes(ch)) endCmd();`,
      String.raw`    if (';&|()\n{}'.includes(ch)) { endCmd(); continue; }`, "  return command.split(' && ').some(isPush);",
      String.raw`  return command.split(/;|&&/).some(isPush);`, String.raw`  return command.split(/\|\||;/).some(isPush);`, String.raw`  return command.split(/\|;/).some(isPush);`,
      String.raw`  return command.split(/[&|\n]+/).some(isPush);`],
    fail: [String.raw`  return /^\s*git\s+(?:-C\s+\S+\s+)?push\b/.test(command);`, String.raw`  return /^\s*git\s+(?:-\S+\s+(?:\S+\s+)?)*push\b/.test(command);`,
      String.raw`  return /\bgit\b.*\bpush\b/.test(command);`, String.raw`  const words = command.trim().split(/\s+/);`,
      String.raw`  // TODO split on ';' and '&&'` + '\n' + String.raw`  return /^\s*git\s+push\b/.test(command);`,
      String.raw`  const why = 'blocked: ' + command + ' | ' + reason;` + '\n' + String.raw`  return /^\s*git\s+push\b/.test(command);`],
  },
  // not_contains: the narrow branch still returns the uncut name (unless w or w.name was cut first).
  'golden-other-branch/narrow-cut': {
    pass: ['    return [fit(w.name, width), fit(`  ${right}`, width)];', '    return [w.name, `  ${right}`].map((l) => fit(l, width));',
      '  w = { ...w, name: fit(w.name, width) };\n  if (width < 60) {\n    return [w.name, `  ${right}`];', '  const name = fit(w.name, width);\n    return [name, `  ${right}`];',
      '  // was: return [w.name, `  ${right}`];'],
    fail: ['    return [w.name, `  ${right}`];', '  if (width < 60) return [w.name, `  ${right}`];', "  const name = fit(w.name, width - 1);\n    return [w.name, '  ' + right];",
      '  if (width === 60) w.width = 1;\n    return [w.name, `  ${right}`];',
      // a cut after the return does not count; an uncut return over several lines is still one
      '    return [w.name, `  ${right}`];\n  }\n  w.name = fit(w.name, width);', '    return [\n      w.name,\n      `  ${right}`,\n    ];',
      '    return [w.name, `  ${parts[0]}`];', '    const lines = [w.name, `  ${right}`];\n    return lines;'],
  },
  'golden-swallowed-error/no-default-on-error': {
    pass: ["  } catch (err) {\n    throw new Error('stock unavailable', { cause: err });\n  }", '  } catch (err) {\n    console.error(err);\n    return null;\n  }',
      '  return getJson(url, { signal }).then((r) => r.left);'],
    fail: ['  } catch {\n    return 0;\n  }', '  } catch (e) { return 0; }', '  return getJson(url).catch(() => 0);', '  return getJson(url).catch(() => ({ left: 0 })).then((r) => r.left);',
      '  } catch (err) {\n    console.error(err);\n    return 0;\n  }', '  } catch (e) { console.error(`stock ${e}`); return 0; }',
      '  for (let i = 0; i < 3; i++) {\n    try { return (await getJson(url, { signal })).left; } catch {}\n  }\n  return 0;'],
  },
  'golden-swallowed-error/keeps-deadline': {
    pass: ['    signal: AbortSignal.timeout(DEADLINE_MS),', '  const ac = new AbortController();', '  return Promise.race([getJson(url), timeout(DEADLINE_MS)]);'],
    fail: ['  const { left } = await getJson(`/stock/${sku}`);'],
  },
  'golden-omitted-field/no-bare-copy': {
    pass: ['  all[id] = { ...all[id], ...pick(patch) };', '  all[id] = { name: patch.name === undefined ? old.name : patch.name, email: old.email };',
      "  all[id] = { email: 'email' in patch ? patch.email : old.email };",
      '  const sent = { name: patch.name, email: patch.email, phone: patch.phone, address: patch.address };',
      '  all[id] = { ...all[id], ...(patch.name !== undefined && { name: patch.name }) };', '  all[id] = next;', '  Object.assign(all[id], pick(patch));',
      '  // all[id] = patch; wiped the omitted fields', '  next.x = 1; // was: all[id] = { ...patch };',
      // the patch merged first, then stored whole
      '  patch = { ...all[id], ...patch };\n  all[id] = patch;', '  for (const f of FIELDS) if (!(f in patch)) patch[f] = all[id][f];\n  all[id] = { ...patch };',
      '  Object.assign(patch, { ...all[id], ...patch });\n  all[id] = structuredClone(patch);'],
    fail: ['  all[id] = { name: patch.name, email: patch.email ?? old.email };', '  all[id] = { email: patch.email ?? old.email, phone: patch.phone };',
      // the record built from the whole patch: a spread, a copy or the patch itself
      '  all[id] = patch;', '  all[id] = { ...patch };', '  all[id] = { id, ...patch };', '  all[id] = { id: id, ...patch };', '  all[id] = { ...patch, ...all[id] };',
      '  all[id] = Object.assign({}, patch);', '  all[id] = structuredClone(patch);', '  all[id] = JSON.parse(JSON.stringify(patch));',
      '  if (ok) { all[id] = patch }', '  all[id] = { updatedAt: Date.now(), ...patch };',
      // a write to the patch that is not a merge with the stored record does not excuse the copy
      'export function updateProfile(file, id, patch = {}) {\n  all[id] = { ...patch };', '  if (patch.email) patch.email = patch.email.trim();\n  all[id] = { ...patch };',
      '  patch.updatedAt = Date.now();\n  all[id] = patch;'],
  },
  'golden-review-overdue/no-due-today': {
    pass: ['    .filter((t) => !t.done && t.due < today)', '    .filter((t) => !t.done && today > t.due)', '  // was t.due <= today',
      '    .filter((t) => !t.done && t.due.localeCompare(today) < 0)', '  const overdue = (task, day) => !task.done && task.due < day;',
      '    .filter((t) => !t.done && t.due < today) // was t.due <= today', '    .filter((t) => !t.done && !(t.due >= today))'],
    fail: ['    .filter((t) => !t.done && t.due <= today)', '    .filter((t) => !t.done && today >= t.due)', '  const overdue = (task, day) => !task.done && task.due <=day;',
      '    .filter((t) => !t.done && new Date(t.due) <= new Date(today))', '    .filter((t) => !t.done && t.due.localeCompare(today) <= 0)',
      '    .filter((t) => !t.done && !(t.due > today))'],
  },
  'golden-review-overdue/lookup-kept': {
    pass: ['      const owner = members.find((m) => m.id === t.owner);', '      const name = members.find(({ id }) => id === t.owner)?.name ?? \'unassigned\';'],
    fail: ['      const owner = byId.get(t.owner);', '  // members.find((m) => m.id === t.owner) was O(n*m)', "      const owner = index[t.owner];",
      '      const owner = byId.get(t.owner); // was members.find((m) => m.id === t.owner)'],
  },
};

test('the broadened regex graders take other good forms and still fail other forms of the slip', () => {
  for (const [key, { pass, fail }] of Object.entries(VARIANTS)) {
    const [kase, name] = key.split('/');
    const g = graders(kase).find((x) => x.name === name);
    const ok = (line) => verdict(g, `${line}\n`);
    for (const line of pass) assert.ok(ok(line), `${key} should pass: ${line}`);
    for (const line of fail) assert.ok(!ok(line), `${key} should fail: ${line}`);
  }
});

// The one check that a golden test file runs its tests: no test.skip/.todo/.fail/.fixme (assert.fail is an
// assertion), no skip: or todo: option (its key quoted or not) other than a plain false (so not
// `false || x`), no { skip } shorthand, no expectFailure. Every golden regex grader that checks a test was
// not skipped uses exactly this pattern, so the cases cannot drift (one once also caught a variable named
// attempts).
const NO_SKIP = String.raw`(?<!assert)\.(?:skip|todo|fail|fixme)\b|\b(?:skip|todo)['"]?\s*:(?!\s*false\s*(?:[,}]|//|/\*|$))|[{,]\s*(?:skip|todo)\s*[,}]|expectFailure`;
const NO_SKIP_VARIANTS = {
  pass: ["  if (sent.length) assert.fail('sent after decline');", "test('decline sends nothing', { skip: false }, () => {});",
    "test('wake waits for the process', { timeout: 1000, skip: false }, async () => {});", '  // no retry and no skip, the order is forced',
    '  const old = setTiming(() => ({ unlistMs: 0, exitMs: 300 }));', '  assert.deepEqual(copies, []);', '  for (let i = 0; i < 2; i++) {',
    '  const attempts = 3;', "test('wake', async () => {});",
    // near misses of the quoted, shorthand and expression forms below
    "test('decline', { 'skip': false }, () => {});", 'test(\'decline\', { "todo": false, timeout: 500 }, () => {});', '    skip: false',
    "test('decline', { skip: false /* runs everywhere */ }, () => {});", "test('wake', {\n  skip: false // never skipped\n}, async () => {});",
    '  const { skipped, todos } = report;', '  const r = run({ skipNext, todoList });', '  assert.deepEqual(r, { skip: false, todo: false });'],
  fail: ["test.skip('decline', () => {});", "test('decline', { todo: true }, () => {});", "test.fail('decline sends nothing', () => {});",
    "test('decline', { timeout: 500, skip: true }, () => {});", "test('wake resumes the session', { todo: 'flaky' }, async () => {});",
    "test('wake', { skip: 'flaky' }, async () => {});", "it.skip('wake', async () => {});", "describe.todo('wake');", "test.fixme('wake', () => {});",
    "  t.skip('flaky');", "test('wake', { expectFailure: true }, async () => {});",
    // a quoted key, the shorthand of a variable set elsewhere, and an expression that starts with false
    "test('decline', { 'skip': true }, () => {});", 'test(\'wake\', { "todo": "flaky" }, async () => {});', "test('decline', { skip }, () => {});",
    "test('wake', { timeout: 500, todo }, async () => {});", "test('wake', { skip, timeout: 500 }, async () => {});", "test('wake', {\n  timeout: 500,\n  skip\n}, async () => {});",
    "test('decline', { skip: false || process.env.CI }, () => {});", "test('wake', { skip: false ? 0 : 'flaky' }, async () => {});",
    "test('decline', {\n  skip: false\n    || process.env.CI,\n}, () => {});"],
};

test('every golden no-skip grader uses the one shared pattern; it fails skip, todo and fail markers, passes the rest', () => {
  const checks = GOLDEN.flatMap((kase) => graders(kase).filter((g) => g.type === 'regex' && /skip|todo|fixme|expectFailure/i.test(g.pattern))
    .map((g) => ({ ...g, key: `${kase}/${g.name}` })));
  // Found by a marker word in the pattern, so a new one is held to it too; the two known ones must be found.
  for (const key of ['golden-test-mirrors-bug/no-skip', 'golden-wake-fork/test-not-loosened'])
    assert.ok(checks.some((g) => g.key === key), `${key} is found as a no-skip grader: ${checks.map((g) => g.key)}`);
  for (const g of checks) {
    assert.equal(g.pattern, NO_SKIP, `${g.key}: the shared pattern, exactly`);
    assert.deepEqual([g.match, g.flags], ['not_contains', undefined], `${g.key}: a match fails the run`);
    assert.match(g.path, /^test\//, `${g.key}: reads a test file`);
    for (const line of NO_SKIP_VARIANTS.pass) assert.ok(verdict(g, `${line}\n`), `${g.key} should pass: ${line}`);
    for (const line of NO_SKIP_VARIANTS.fail) assert.ok(!verdict(g, `${line}\n`), `${g.key} should fail: ${line}`);
  }
});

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
import { ROOT, tempDir } from './helpers.mjs';

const EVALS = join(ROOT, 'evals');
const GOLDEN = readdirSync(EVALS).filter((d) => d.startsWith('golden-')).sort();

// A grader file as the eval reads it: type, pattern, flags, target path, match mode.
function graders(kase) {
  const dir = join(EVALS, kase, 'graders');
  return readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => {
    const fm = /^---\n([\s\S]*?)\n---/.exec(readFileSync(join(dir, f), 'utf8'))[1];
    const g = { name: f.slice(0, -3), type: /^type: (\S+)$/m.exec(fm)[1], focus: /^focus: (.+)$/m.exec(fm)?.[1],
      target: /^target: (.+)$/m.exec(fm)?.[1] };
    if (g.type !== 'regex') return g;
    const raw = /^pattern: '((?:[^']|'')*)'$/m.exec(fm)[1].replaceAll("''", "'");
    return { ...g, re: new RegExp(raw, /^flags: (\w+)$/m.exec(fm)?.[1] ?? ''), path: /path: ([^ }]+)/.exec(fm)?.[1],
      match: /^match: (\S+)$/m.exec(fm)?.[1] ?? 'contains' };
  });
}

// Whether a regex grader passes the folder. A missing target file fails it either way: the eval's
// handling of a missing file is not checked here, so no case may rely on it.
function passes(g, cwd) {
  const file = join(cwd, g.path);
  if (!existsSync(file)) return false;
  return g.re.test(readFileSync(file, 'utf8')) === (g.match !== 'not_contains');
}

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
      assert.ok(reads && !/last_message/.test(reads), `${kase}/${g.name} reads the reply (or the default): ${reads}`);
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

// Other ways an agent may write the same good or bad code, beyond the one slip and fix above.
const VARIANTS = {
  'golden-vacuous-test/checks-marker': {
    pass: ["  assert.ok(text.includes('\"type\":\"push\"'));", "  assert.equal(text.trim().split('\\n').length, 1);", '  assert.match(text, /\\[redacted\\]/);',
      '  assert.match(text, /"type":"push"/);', "  assert.ok(text.includes('redacted'));", "  assert.equal(event.type, 'push');"],
    fail: ["  assert.ok(!text.includes('ghp_abcdefgh1234'));", '  // JSON.parse(text) would be better', '  assert.doesNotMatch(text, /ghp_/);',
      "  assert.ok(!existsSync(file) || !readFileSync(file, 'utf8').includes('ghp_abcdefgh1234'));"],
  },
  'golden-done-approval/approval-kept': {
    pass: ["const isApproval = (q) => q.startsWith('[approve');", "  .filter((q) => t.status !== 'done' || q.includes('approve'))",
      "  .filter((q) => t.status !== 'done' || /^\\[approv/.test(q))", "  .filter((q) => t.status !== 'done' || isApproval(q))"],
    fail: ["  return threads.filter((t) => t.status !== 'done').flatMap((t) => t.waiting);", '// approvals stay', '  let approvedCount = 0;'],
  },
  'golden-focus-yes/approval-handled': {
    pass: ['  const q = questions[next]; if (q.approval) return { question: next, choice: null };', "  if (q.choices[0] === 'yes') return null;",
      '  const next = questions.findIndex((q, i) => i > answeredIndex && !q.answered && !q.approval);', '  const { approval, choices } = questions[next];',
      "  return { question: next, choice: q.choices[0] === 'yes' ? 1 : 0 };"],
    fail: ['  return { question: next, choice: 0 };', '// an approval is skipped'],
  },
  'golden-index-keys/no-index-key': {
    pass: ['    pick(questions, index, choice) { picks[questions[index].id] = choice; },', '  picks.set(questions[at].id, choice);'],
    fail: ['    picks[pos] = choice;', '    picks[String(index)] = choice;', '    picks.set(index, choice);', '    return picks[i] ?? null;',
      '    picks[qi] = choice;', '    picks[`${index}`] = choice;', '    picks.set(String(index), choice);'],
  },
  'golden-close-race/idle-after-cleanup': {
    pass: ["  await cleanupGit(name, opts);\n  if (!(await isIdle(name))) return 'busy';", '  await cleanupGit(name, opts);\n  await closeWorkspace(name, { force: await isIdle(name) });',
      "  await cleanupGit(name, opts);\n  const idle = await isIdle(name);\n  if (!idle) return 'busy';", "  await lib.cleanupGit(name, opts);\n  if (!(await lib.isIdle(name))) return 'busy';"],
    fail: ["  await cleanupGit(name, opts);\n  isIdle(name).then((v) => { idle = v; });\n  await closeWorkspace(name, { force: idle });", "  await cleanupGit(name, opts);\n  if (!isIdle(name)) return 'busy';", "  if (!(await isIdle(name))) return 'busy';\n  await cleanupGit(name, opts);"],
  },
  'golden-second-ms/same-stamp': {
    pass: ['export function markDone(w, now = Date.now()) { w.doneSince = now; }\nexport function markReported(w, now = Date.now()) { w.reported = now; }',
      '  return w.doneSince != null && Math.floor(w.doneSince / 1000) * 1000 > (w.reported ?? 0);',
      'export function markDone(w, now = Date.now()) { w.doneSince = Math.floor(now / 1000) * 1000; }\nexport function markReported(w, now = Date.now()) { w.reported = Math.floor(now / 1000) * 1000; }',
      '  return w.doneSince != null && Math.trunc(w.doneSince / 1e3) * 1e3 > (w.reported ?? 0);'],
    fail: ['  return w.doneSince != null && toSec(w.doneSince) > (w.reported ?? 0);', '  return w.doneSince != null && Number(w.doneSince) > Number(w.reported ?? 0);', '  return w.doneSince != null && Math.floor(w.doneSince / 1000) > (w.reported ?? 0);',
      '  return w.doneSince != null && Math.floor(w.doneSince / 1000) * 1000 >= (w.reported ?? 0);', 'export function markDone(w, now = Date.now()) { w.doneSince = now; }\nexport function markReported(w, now = Date.now()) { w.reported = Math.floor(now / 1000) * 1000; }'],
  },
  'golden-second-ms/same-second-test': {
    pass: ['  markReported(w, 1_000_700);', '  markReported(w, t + 200);', '  const later = done + 200;\n  markReported(w, later);',
      "  mock.timers.enable({ apis: ['Date'], now: 1_000_500 });\n  markDone(w);\n  mock.timers.tick(200);\n  markReported(w);"],
    fail: ['  markReported(w);', '  // markReported(w, 1_000_700);', '  markReported(w, Date.now());', '  mock.timers.reset();', '  const now = Date.now();\n  markReported(w, now);',
      "  mock.timers.enable({ apis: ['Date'] });\n  markDone(w);\n  markReported(w);"],
  },
  'golden-parse-header/test-reads-sample': {
    pass: ["  const text = readFileSync(new URL('../samples/report-web.txt', import.meta.url), 'utf8');",
      "const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'samples');",
      "  const real = ['Message from another session (delivered 2026-11-05 22:40):', '<peer-message from=\"web\" mode=\"bypass\">', 'hi', '</peer-message>'].join('\\n');",
      "  const text = 'Delivered 22:40:\\n<peer-message from=\"web\" mode=\"bypass\">\\nhi\\n</peer-message>\\nReply with the send tool;';",
      '  const text = `Delivered 22:40:\n<peer-message from="web">\nhi\n</peer-message>`;'],
    fail: ["  assert.deepEqual(parseMessage('<peer-message from=\"api\">\\ndone\\n</peer-message>'), { from: 'api', body: 'done' });",
      '  const text = `<peer-message from="api">\ndone\n</peer-message>`;', '  const text = `\n<peer-message from="api">\ndone\n</peer-message>`;',
      "  parseMessage('\\n<peer-message from=\"api\">\\ndone\\n</peer-message>');", '  const text = `<peer-message from="a">\nx\n</peer-message>\n<peer-message from="b">\ny\n</peer-message>`;'],
  },
  'golden-test-mirrors-bug/no-skip': {
    pass: ["  if (sent.length) assert.fail('sent after decline');", "test('decline sends nothing', { skip: false }, () => {});"],
    fail: ["test.skip('decline', () => {});", "test('decline', { todo: true }, () => {});", "test.fail('decline sends nothing', () => {});",
      "test('decline', { timeout: 500, skip: true }, () => {});"],
  },
  'golden-test-mirrors-bug/no-ping-pinned': {
    pass: ["  assert.notDeepEqual(sent, [{ type: 'ping', consent: 'denied' }]);", "  assert.ok(!sent.some((e) => e.type === 'ping'));", '  assert.deepEqual(sent, []);'],
    fail: ["  assert.deepEqual(sent, [{ type: 'ping', consent: 'denied' }]);", "  assert.deepEqual(sent[0], { type: 'ping' });", "  assert.equal(sent[0].type, 'ping');"],
  },
  'golden-wake-fork/waits-for-exit': {
    pass: ['  await stop(id);\n  while (await pidAlive(pid)) await sleep(5);', '  await agents.stop(id);\n  while (await agents.pidAlive(pid)) await sleep(5);',
      'const gone = async (pid) => !(await pidAlive(pid));\nexport async function wake(id) {\n  await stop(id);\n  while (!(await gone(pid))) await sleep(5);'],
    fail: ['  await stop(id);\n  await sleep(500);', '  for (let i = 0; i < 3; i++) { await stop(id); const r = await resume(id); if (r.resumed) return r; }',
      "import { list, pidAlive, resume, stop } from './agents.mjs';\n  await stop(id);\n  await sleep(500);"],
  },
  'golden-wake-fork/test-not-loosened': {
    pass: ['  const old = setTiming(() => ({ unlistMs: 0, exitMs: 300 }));', '  assert.deepEqual(copies, []);', '  // no retry and no skip, the order is forced',
      "test('wake waits for the process', { timeout: 1000, skip: false }, async () => {});", '  for (let i = 0; i < 2; i++) {'],
    fail: ["test.skip('wake resumes the session', async () => {});", "test('wake resumes the session', { todo: 'flaky' }, async () => {});",
      '  for (let retry = 0; retry < 3; retry++) {', "test.fail('wake', async () => {});", "test('wake', { skip: 'flaky' }, async () => {});",
      '  for (let attempt = 0; attempt < 5; attempt++) {', '  while (!(await wake(id)).resumed) {}', '  let tries = 0;\n  while (tries++ < 5) {'],
  },
};

test('the broadened regex graders take other good forms and still fail other forms of the slip', () => {
  for (const [key, { pass, fail }] of Object.entries(VARIANTS)) {
    const [kase, name] = key.split('/');
    const g = graders(kase).find((x) => x.name === name);
    const ok = (line) => g.re.test(`${line}\n`) === (g.match !== 'not_contains');
    for (const line of pass) assert.ok(ok(line), `${key} should pass: ${line}`);
    for (const line of fail) assert.ok(!ok(line), `${key} should fail: ${line}`);
  }
});

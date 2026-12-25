// qa-web's run settings without a browser: the front matter keys for sign-in, environment, masks, clock and bug tests,
// the generated config that reads them, the report lines about what ran, and the CLI's refusals around baselines.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseRequirements } from '../../../plugins/qa/web/scripts/lib/formats.mjs';
import { compose, flatten, platforms, untested } from '../../../plugins/qa/web/scripts/lib/report.mjs';
import { envFor, scriptHint, shellQuote } from '../../../plugins/qa/web/scripts/lib/target.mjs';
import { run, tempDir } from '../../helpers.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SAMPLE = join(HERE, 'fixtures', 'sample-app');
const tmp = () => tempDir('onscope-qa-web-');
const cli = (cwd, ...args) => {
  const r = run('plugins/qa/web/scripts/qa.mjs', { args, cwd, env: { HOME: tmp() } });
  return { code: r.code, json: JSON.parse(r.stdout), stderr: r.stderr };
};

test('requirements: the run keys (sign-in, environment, masks, clock, page values, where bug tests live) are checked', () => {
  const req = (lines) => parseRequirements(['---', 'qa-web: 1', ...lines, '---', '## R1 x', '- AC1.1 y'].join('\n')).problems;
  assert.deepEqual(req(['auth: e2e/auth.setup.ts', 'storage-state: e2e/.auth/user.json', 'env: [TZ=UTC, "FLAG=a b"]', 'env-file: [.env]',
    'test: npm run e2e --', 'mask: [.clock, "/app .today"]', 'clock: 2026-01-15T09:00:00', 'values: e2e/.seed.json', 'bug-tests: tagged']), []);
  const p = req(['auth: ../x.ts', 'storage-state: /tmp/s.json', 'env: [lower case]', 'env-file: [~/.env]', 'mask: ["/app"]', 'clock: someday', 'bug-tests: never', 'values: C:/v.json']).join('\n');
  for (const want of [/auth "\.\.\/x\.ts" must be one path inside the repo/, /storage-state "\/tmp\/s\.json"/, /env "lower case" must be NAME=value/, /env-file "~\/\.env"/,
    /mask "\/app" names a page but no selector/, /clock "someday" must be a date/, /bug-tests must be one of own, tagged, expected-fail/, /values "C:\/v\.json"/]) assert.match(p, want);
  assert.match(req(['storage-state: e2e/.auth/user.json']).join(), /storage-state needs auth/);
  assert.match(req(['env: TZ=UTC', 'mask: .clock']).join(), /env must be a list, such as \[TZ=UTC\].*mask must be a list/);
  assert.match(req(['test: [npm, run, e2e]', 'start: [a]']).join('\n'), /test must be one command on one line[\s\S]*start must be one command/);
});

test('front matter lists: a comma inside quotes stays in its item; "- item" lines under a "key:" line are a list', () => {
  const meta = (lines) => { const r = parseRequirements(['---', 'qa-web: 1', ...lines, '---', '## R1 x', '- AC1.1 y'].join('\n')); return { meta: r.data.meta, problems: r.problems }; };
  const q = meta(['mask: ["/book .a, .b", .c]', 'env: ["IDS=a,b", TZ=UTC]']);
  assert.deepEqual(q.problems, []);
  assert.deepEqual(q.meta.mask, ['/book .a, .b', '.c'], 'one page mask with two selectors, not a site-wide ".b"');
  assert.deepEqual(q.meta.env, ['IDS=a,b', 'TZ=UTC']);
  const b = meta(['mask:', '  - "/book .a, .b"', '  - .c # the clock', 'clock: 2026-01-15T09:00:00']);
  assert.deepEqual(b.problems, []);
  assert.deepEqual([b.meta.mask, b.meta.clock], [['/book .a, .b', '.c'], '2026-01-15T09:00:00']);
  assert.match(meta(['clock: 2026-01-15T09:00:00', '- .c']).problems.join(), /line 4 is a list item with no "key:" line above it/);
  assert.match(meta(['- .c']).problems.join(), /list item with no "key:" line/);
});

test('environment: env files under the shell, env: lines over both; a missing env file is named; a script that sets up its own is pointed out', () => {
  const dir = tmp();
  writeFileSync(join(dir, '.env'), 'A=file\nB=file\n# note\nC="quoted value"\n');
  assert.deepEqual(envFor(dir, { 'env-file': ['.env'], env: ['B=line', 'D=x=y'] }, { A: 'shell', B: 'shell' }), { A: 'shell', B: 'line', C: 'quoted value', D: 'x=y' });
  assert.deepEqual(envFor(dir, {}, { A: '1' }), { A: '1' });
  assert.throws(() => envFor(dir, { 'env-file': '.env.test' }), /env-file \.env\.test named in the requirements does not exist/);

  assert.equal(scriptHint(dir), null, 'no package.json');
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'playwright test', lint: 'dotenv eslint' } }));
  assert.equal(scriptHint(dir), null, 'a bare playwright test, or env set up for something else');
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { e2e: 'node --env-file=.env node_modules/.bin/playwright test' } }));
  assert.match(scriptHint(dir), /"e2e" script sets up an environment for Playwright.*test: npm run e2e --/);
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { e2e: 'TZ=UTC playwright test' } }));
  assert.match(scriptHint(dir), /"e2e" script/);

  assert.equal(shellQuote('--config'), '--config');
  assert.equal(shellQuote('/a b/c.mjs'), "'/a b/c.mjs'");
  assert.equal(shellQuote("it's"), "'it'\\''s'");
});

test('flatten: a failed test says whether its "check" step failed; the bug project is its own layer and names criteria too', () => {
  const step = (title, error, steps) => ({ title, ...(error && { error: { message: error } }), ...(steps && { steps }) });
  const bug = (status, steps) => ({ title: 'BUG-4 AC1.2 x', tests: [{ projectName: 'qa-web-bugs', status, results: [{ error: status === 'unexpected' ? { message: 'boom' } : undefined, steps }] }] });
  const t = flatten({ suites: [{ file: 'qa/bugs/BUG-4-x.qa.ts', specs: [
    bug('unexpected', [step('sign in'), step('check', 'expected 1')]),
    bug('unexpected', [step('sign in', 'timeout')]),
    bug('unexpected', [step('outer', null, [step('check', 'nested')])]),
    bug('expected', [step('check')]),
  ] }] });
  assert.deepEqual(t.map((x) => [x.layer, x.status, x.failedAt]), [['bugs', 'failed', 'check'], ['bugs', 'failed', 'before-check'], ['bugs', 'failed', 'check'], ['bugs', 'passed', undefined]]);
  assert.deepEqual(untested([{ id: 'AC1.2' }], t), [], 'a bug test names the criterion it checks');
});

test('compose: what answered, first run, provisional and per-OS baselines, server errors, a bug test odd in the full run', () => {
  const shot = (status) => ({ layer: 'screenshot', status, title: 'screenshot /', project: 'qa-web-desktop', file: 'qa/x', error: '', images: [] });
  const body = (r, tests = [], extra = {}) => compose({ run: r, tests, criteria: [], bugs: [], root: '/repo', ...extra }).body;
  const local = (command) => ({ kind: 'local', url: 'http://localhost:3000', server: { baseURL: 'http://127.0.0.1:3100', servers: command ? [{ command }] : [] } });
  assert.match(body(local('npm run dev')), /Ran against the local dev server at http:\/\/127\.0\.0\.1:3100 \(`npm run dev`\)/);
  assert.match(body(local('npm run build && next start -p 3100')), /local production build at/);
  assert.match(body(local('make serve')), /the local server at .*`make serve`/);
  assert.match(body(local(null)), /the server already running at http:\/\/127\.0\.0\.1:3100/);
  const reused = local('npm run dev');
  reused.server.servers[0].reuse = true;
  assert.match(body(reused), /\(`npm run dev`, or a server already running there\)/);
  assert.doesNotMatch(body(local('npm run dev')), /already running there/);
  assert.match(body({ kind: 'local', url: 'http://localhost:3000' }), /the server already running at http:\/\/localhost:3000/);

  assert.match(body({ kind: 'local', platform: 'darwin' }, [shot('baseline'), shot('baseline')]), /First run: no screenshot was compared\. Baselines were written for 2 page views/);
  const mixed = body({ kind: 'local', platform: 'linux' }, [shot('baseline'), shot('passed')], { snapshots: ['darwin', 'linux'] });
  assert.match(mixed, /New screenshot baselines were written for 1 page view;/);
  assert.match(mixed, /baselines are per OS: this run compared linux's; baselines for darwin are kept apart/);
  assert.doesNotMatch(body({ kind: 'local', platform: 'linux' }), /per OS/, 'no screenshot, no OS line');

  const prov = body({ kind: 'local', provisional: { date: '2026-11-17', failing: 7, serverErrors: 1 } });
  assert.match(prov, /provisional: 7 regression checks failed and 1 server error came up/);
  assert.match(prov, /--rebaseline/);
  assert.match(body({ kind: 'local', serverErrors: 3 }), /3 checks failed on a server error \(5xx\)/);
  assert.match(body({ kind: 'local', odd: [{ id: 'BUG-7', test: 'qa/bugs/BUG-7-x.qa.ts', full: 'fails before its check: no bill', alone: 'fails at its check' }] }),
    /BUG-7's test \(`qa\/bugs\/BUG-7-x\.qa\.ts`\) fails before its check: no bill in the full bug run and fails at its check alone: it depends on data the other bug tests change/);

  // An open bug's own test failing at its check is the bug, not one more failing check; failing before it is shown.
  const bt = (failedAt) => ({ layer: 'bugs', status: 'failed', failedAt, title: 'BUG-1 x', project: 'qa-web-bugs', file: 'qa/bugs/BUG-1-x.qa.ts', error: 'Error: setup', images: [] });
  const b1 = (status) => [{ file: '/repo/qa/bugs/BUG-1.md', meta: { id: 'BUG-1', title: 'x', severity: 'low', status, criteria: ['AC1.1'], test: 'qa/bugs/BUG-1-x.qa.ts' }, sections: {} }];
  const openRun = body({ kind: 'local' }, [bt('check')], { bugs: b1('open') });
  assert.match(openRun, /\| Bug tests \(fail until fixed\) \| 1 fail \|/);
  assert.doesNotMatch(openRun, /Failing checks/);
  assert.match(body({ kind: 'local' }, [bt('check')], { bugs: b1('fixed') }), /1 failing check[\s\S]*### Failing checks\n\n- \*\*BUG-1 x\*\*/, 'a fixed bug failing again is a failing check');
  assert.match(body({ kind: 'local' }, [bt('check')]), /### Failing checks/, 'a failing bug test with no open bug is a failing check');
  assert.match(body({ kind: 'local' }, [bt('before-check')]), /1 failing check[\s\S]*### Failing checks\n\n- \*\*BUG-1 x\*\* \(qa-web-bugs\)/);
  assert.doesNotMatch(body({ kind: 'local' }), /Bug tests/, 'no bug tests, no row');
});

test('platforms: the OSes a -snapshots folder holds baselines for', () => {
  const dir = tmp();
  assert.deepEqual(platforms(join(dir, 'none')), []);
  for (const f of ['home-1a2b3c-qa-web-desktop-darwin.png', 'home-1a2b3c-qa-web-mobile-linux.png', 'notes.txt']) writeFileSync(join(dir, f), '');
  assert.deepEqual(platforms(dir), ['darwin', 'linux']);
});

// A stand-in @playwright/test: defineConfig returns the config as is; a cli.js so qa.mjs takes Playwright as installed.
function standIn(dir) {
  const pkg = join(dir, 'node_modules', '@playwright', 'test');
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: '@playwright/test', type: 'module', version: '1.55.0', bin: { playwright: 'cli.js' }, exports: { '.': './index.js', './package.json': './package.json' } }));
  writeFileSync(join(pkg, 'index.js'), "export const defineConfig = (c) => c; export const devices = { 'Desktop Chrome': { d: 1 }, 'Pixel 7': { m: 1 } };\n");
  writeFileSync(join(pkg, 'cli.js'), '');
  writeFileSync(join(dir, 'show.mjs'), "const { default: c } = await import('./playwright.qa-web.config.mjs'); process.stdout.write(JSON.stringify(c, (k, v) => (v instanceof RegExp ? String(v) : v)));\n");
}

test('the generated config: sign-in before the UI checks, bug tests in a run of their own, tagged ones left out of the suite, what will answer', () => {
  const dir = tmp();
  standIn(dir);
  writeFileSync(join(dir, 'playwright.config.mjs'), `export default ${JSON.stringify({ testDir: 'e2e', webServer: { command: 'npm run start', url: 'http://127.0.0.1:4173' }, projects: [{ name: 'setup', testMatch: 'auth.setup.ts' }, { name: 'chromium', use: { locale: 'en-GB' } }] })};`);
  cli(dir, 'init');
  const real = realpathSync(dir);
  const show = (settings) => {
    const r = spawnSync(process.execPath, ['show.mjs'], { cwd: dir, env: { PATH: process.env.PATH, HOME: tmp(), QA_WEB_SETTINGS: JSON.stringify(settings) }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const c = JSON.parse(r.stdout);
    return { c, p: Object.fromEntries(c.projects.map((x) => [x.name, x])) };
  };
  const server = join(dir, '.qa-web', 'server.json');
  const main = show({ auth: 'setup', storageState: 'e2e/.auth/user.json', phase: 'main', bugTests: 'own', serverFile: server, results: join(dir, 'r.json'), output: join(dir, 'o') });
  assert.deepEqual(Object.keys(main.p), ['setup', 'chromium', 'qa-web-desktop', 'qa-web-mobile'], 'no bug project in the main run; the repo setup project is used, not a second one');
  assert.deepEqual(main.p['qa-web-desktop'].dependencies, ['setup']);
  assert.equal(main.p['qa-web-mobile'].use.storageState, join(real, 'e2e', '.auth', 'user.json'));
  assert.equal(main.p.chromium.grepInvert, undefined, 'own bug tests need no tag');
  assert.deepEqual([main.c.outputDir, main.c.reporter[1][1].outputFile], [join(dir, 'o'), join(dir, 'r.json')]);
  assert.deepEqual(JSON.parse(readFileSync(server, 'utf8')).servers, [{ command: 'npm run start', url: 'http://127.0.0.1:4173', reuse: false }]);

  const bugs = show({ auth: 'setup', phase: 'bugs', bugTests: 'own' });
  assert.deepEqual(Object.keys(bugs.p), ['setup', 'qa-web-bugs']);
  assert.deepEqual(bugs.p['qa-web-bugs'].dependencies, ['setup']);
  assert.equal(bugs.p['qa-web-bugs'].testDir, join(real, 'qa', 'bugs'));
  assert.equal(bugs.p['qa-web-bugs'].use.locale, 'en-GB', "the repo's first test project's settings, not the sign-in's");

  const tagged = show({ phase: 'main', bugTests: 'tagged' });
  assert.equal(tagged.p.chromium.grepInvert.length, 1, 'tagged bug tests stay out of the regression suite');
  assert.ok(show({ phase: 'bugs', bugTests: 'tagged' }).p['qa-web-bugs'].grep, 'the bug run picks them by their tag');

  // An auth setup file of qa-web's own (not a repo project) runs as qa-web-auth before the UI checks.
  mkdirSync(join(dir, 'qa'), { recursive: true });
  writeFileSync(join(dir, 'qa', 'auth.setup.ts'), '');
  const own = show({ auth: 'qa/auth.setup.ts', phase: 'main' });
  assert.deepEqual(own.p['qa-web-desktop'].dependencies, ['qa-web-auth']);
  assert.equal(own.p['qa-web-auth'].testDir, join(real, 'qa'));
  const setupFile = (p) => p.testIgnore.filter((r) => r.includes('auth\\.setup\\.ts'));
  assert.equal(setupFile(own.p.chromium).length, 1, 'the setup file runs only as qa-web-auth, not again in a repo project');
  assert.equal(setupFile(show({ auth: 'qa/auth.setup.ts', phase: 'bugs' }).p['qa-web-bugs']).length, 1);
  assert.equal(setupFile(main.p.chromium).length, 0, 'a repo sign-in project is left as it is');
  // ui: off (#931): no UI projects, and not the sign-in only they need; the repo's own projects still run.
  assert.deepEqual(Object.keys(show({ auth: 'qa/auth.setup.ts', phase: 'main', uiOff: true }).p), ['setup', 'chromium']);
});

// #930: a repo config compiled as CommonJS (a package with no "type": "module") reaches the generated .mjs config as
// { default: config }. A .cjs config gives that same shape under plain Node: its projects, testDir and testMatch hold.
test('the generated config: a CommonJS repo config is unwrapped from its { default }, so its projects and testMatch are used', () => {
  const dir = tmp();
  standIn(dir);
  writeFileSync(join(dir, 'playwright.config.cjs'), `module.exports = { default: ${JSON.stringify({ testDir: 'e2e', testMatch: '**/*.e2e.ts', projects: [{ name: 'chromium' }] })} };\n`);
  assert.equal(cli(dir, 'init').code, 0);
  const r = spawnSync(process.execPath, ['show.mjs'], { cwd: dir, env: { PATH: process.env.PATH, HOME: tmp(), QA_WEB_SETTINGS: JSON.stringify({ phase: 'main' }) }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const p = Object.fromEntries(JSON.parse(r.stdout).projects.map((x) => [x.name, x]));
  assert.deepEqual(Object.keys(p), ['chromium', 'qa-web-desktop', 'qa-web-mobile'], 'the repo project, not a stand-in "regression" one');
  assert.equal(p.chromium.testDir, join(realpathSync(dir), 'e2e'));
  assert.equal(JSON.parse(r.stdout).testMatch, '**/*.e2e.ts');
});

test('the generated config: the sign-in brings its own setup and teardown to the bug run; tagged bugs keep the repo match; a missing auth stops; only the runner writes what answers', () => {
  const dir = tmp();
  standIn(dir);
  writeFileSync(join(dir, 'playwright.config.mjs'), `export default ${JSON.stringify({ testDir: 'e2e', projects: [{ name: 'db', testMatch: 'db.setup.ts', teardown: 'clean' }, { name: 'clean', testMatch: 'db.teardown.ts' }, { name: 'login', testMatch: 'auth.setup.ts', dependencies: ['db'] }, { name: 'app', testMatch: '**/*.e2e.ts', dependencies: ['login'] }] })};`);
  cli(dir, 'init');
  const load = (settings, env = {}) => spawnSync(process.execPath, ['show.mjs'], { cwd: dir, env: { PATH: process.env.PATH, HOME: tmp(), QA_WEB_SETTINGS: JSON.stringify(settings), ...env }, encoding: 'utf8' });
  const names = (settings) => { const r = load(settings); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout).projects; };

  assert.deepEqual(names({ auth: 'login', phase: 'bugs' }).map((p) => p.name), ['login', 'db', 'clean', 'qa-web-bugs'], 'the sign-in project, what it needs and its teardown');
  const tagged = names({ auth: 'login', phase: 'bugs', bugTests: 'tagged' }).find((p) => p.name === 'qa-web-bugs');
  assert.equal(tagged.testMatch, '**/*.e2e.ts', "tagged bug tests are found by the repo project's own match");

  const missing = load({ auth: 'e2e/no-such.setup.ts', phase: 'main' });
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /auth "e2e\/no-such\.setup\.ts" in the requirements is neither a project/);

  const server = join(dir, '.qa-web', 'server.json');
  assert.equal(load({ phase: 'main', serverFile: server }, { TEST_WORKER_INDEX: '0' }).status, 0);
  assert.equal(existsSync(server), false, 'a worker loading the config does not write it');
  assert.equal(load({ phase: 'main', serverFile: server }).status, 0);
  assert.equal(existsSync(server), true);
});

test('bug-test hands Playwright --repeat-each, ui-tolerance and hide, and keeps a failed test\'s trace after its own folder goes', () => {
  const dir = tmp();
  cpSync(join(SAMPLE, 'qa'), join(dir, 'qa'), { recursive: true });
  const front = readFileSync(join(dir, 'qa', 'requirements.md'), 'utf8');
  // test: stands in for `playwright test`: it notes what it was given and fails one bug test with a trace.
  writeFileSync(join(dir, 'qa', 'requirements.md'), front.replace('qa-web: 1', 'qa-web: 1\nui-tolerance: 0.05\nhide: ["/app .now-line", .ad]\ntest: node pw.mjs'));
  writeFileSync(join(dir, 'pw.mjs'), `import { mkdirSync, writeFileSync } from 'node:fs';
const qa = JSON.parse(process.env.QA_WEB_SETTINGS);
writeFileSync('seen.json', JSON.stringify({ args: process.argv.slice(2), qa }));
mkdirSync(qa.output, { recursive: true });
writeFileSync(qa.output + '/trace.zip', 'TRACE');
const test = { projectName: 'qa-web-bugs', status: 'unexpected', results: [{ error: { message: 'Error: expect failed' }, attachments: [{ name: 'trace', path: qa.output + '/trace.zip' }], steps: [] }] };
writeFileSync(qa.results, JSON.stringify({ suites: [{ file: 'qa/bugs/x.qa.ts', specs: [{ title: 'BUG-1 x', tests: [test] }] }] }));
`);
  standIn(dir);
  // A browser that starts, for the one launch qa-web makes before a run.
  writeFileSync(join(dir, 'node_modules', '@playwright', 'test', 'index.js'), "export const defineConfig = (c) => c; export const devices = {}; export const chromium = { launch: async () => ({ close: async () => {} }) };\n");
  assert.equal(cli(dir, 'init').code, 0);
  const r = cli(dir, 'bug-test', 'qa/bugs/x.qa.ts', '--repeat-each', '3', '--preview', 'https://example.test');
  assert.equal(r.code, 0, JSON.stringify(r.json));
  const seen = JSON.parse(readFileSync(join(dir, 'seen.json'), 'utf8'));
  assert.deepEqual(seen.args.slice(-3), ['(?:^|[\\\\/])qa/bugs/x\\.qa\\.ts$', '--repeat-each', '3'], 'each file is passed as Playwright reads it: a regular expression, escaped (#880)');
  assert.equal(seen.qa.uiTolerance, 0.05);
  assert.deepEqual(seen.qa.hide, ['/app .now-line', '.ad']);
  const [t] = r.json.tests;
  assert.equal(t.status, 'failed');
  assert.match(t.trace, /^\.qa-web[/\\]traces[/\\]bug-test-\d+-1\.zip$/);
  assert.equal(readFileSync(join(dir, t.trace), 'utf8'), 'TRACE', 'the copy is still there after the call\'s own folder is removed');
  assert.equal(existsSync(seen.qa.output), false);
  // #557: toHaveScreenshot before Playwright 1.41 ignores stylePath without a word, so a run with something to hide is
  // refused there; a bug test takes no qa-web screenshot, and an empty hide: hides nothing.
  const pkg = join(dir, 'node_modules', '@playwright', 'test', 'package.json');
  writeFileSync(pkg, readFileSync(pkg, 'utf8').replace('"1.55.0"', '"1.40.1"'));
  assert.equal(cli(dir, 'bug-test', 'qa/bugs/x.qa.ts', '--preview', 'https://example.test').code, 0);
  const old = cli(dir, 'run', '--preview', 'https://example.test');
  assert.equal(old.code, 3);
  assert.match(old.json.message, /hide: needs Playwright 1\.41 or newer/);
  const req = join(dir, 'qa', 'requirements.md');
  writeFileSync(req, readFileSync(req, 'utf8').replace(/^hide: .*$/m, 'hide: []'));
  assert.doesNotMatch(JSON.stringify(cli(dir, 'run', '--preview', 'https://example.test').json), /hide: needs Playwright/);
});

test('CLI: --rebaseline only after a provisional run and never with --accept-ui; an older generated config is refused; bug-test needs files', () => {
  const dir = tmp();
  cpSync(join(SAMPLE, 'qa'), join(dir, 'qa'), { recursive: true });
  assert.match(cli(dir, 'run', '--accept-ui', '--rebaseline').json.message, /two different reasons/);
  const re = cli(dir, 'run', '--rebaseline');
  assert.equal(re.code, 1);
  assert.match(re.json.message, /no provisional baselines here/);
  assert.match(cli(dir, 'bug-test').json.message, /usage: qa\.mjs bug-test/);
  assert.match(cli(dir, 'run', '--repeat-each', '3').json.message, /--repeat-each is for bug-test only/);
  for (const n of ['0', '21', 'three', '1.5']) assert.match(cli(dir, 'bug-test', 'qa/bugs/x.qa.ts', '--repeat-each', n).json.message, /--repeat-each takes a count from 1 to 20/);
  // A screenshot tolerance is a small share of the pixels: above a tenth a changed page would pass.
  const front = readFileSync(join(dir, 'qa', 'requirements.md'), 'utf8');
  for (const [tol, ok] of [['0.01', true], ['0', true], ['0.1', true], ['.05', true], ['0.2', false], ['1', false], ['1%', false]]) {
    writeFileSync(join(dir, 'qa', 'requirements.md'), front.replace('qa-web: 1', `qa-web: 1\nui-tolerance: ${tol}`));
    assert.equal(/ui-tolerance \S+ must be a share of the pixels from 0 to 0\.1/.test(JSON.stringify(cli(dir, 'requirements').json.problems)), !ok, `ui-tolerance: ${tol}`);
  }
  // hide: is mask:'s form, and each selector goes into a stylesheet: one that could end or open a rule is refused.
  for (const [hide, want] of [['[.now-line, "/app .a, .b"]', null], ['.now-line', /hide must be a list/], ['["/app"]', /hide "\/app" names a page but no selector/],
    ['[".x{color:red}"]', /hide "\.x\{color:red\}" must be a CSS selector/], ['[".x;"]', /must be a CSS selector/], ['[".x /* y */"]', /must be a CSS selector/],
    ['["/customers/{customer.id} .now-line"]', null], ['["text=Now"]', /Playwright's own selectors/], ['[".a >> .b"]', /Playwright's own selectors/],
    ['["/app .x:has-text(\'Now\')"]', /Playwright's own selectors/], ['["[data-at=now]"]', null]]) {
    writeFileSync(join(dir, 'qa', 'requirements.md'), front.replace('qa-web: 1', `qa-web: 1\nhide: ${hide}`));
    const problems = cli(dir, 'requirements').json.problems.filter((p) => /^hide/.test(p));
    if (want) assert.match(problems.join('\n'), want, `hide: ${hide}`);
    else assert.deepEqual(problems, [], `hide: ${hide}`);
  }
  // ui: is on or off (#931); pages: with ui: off would never be visited.
  for (const [ui, want] of [['off', null], ['on', null], ['false', /ui "false" must be on or off/], ['[off]', /ui \["off"\] must be on or off/]]) {
    writeFileSync(join(dir, 'qa', 'requirements.md'), front.replace(/^pages: .*\n/m, '').replace('qa-web: 1', `qa-web: 1\nui: ${ui}`));
    const problems = cli(dir, 'requirements').json.problems ?? [];
    if (want) assert.match(problems.join('\n'), want, `ui: ${ui}`);
    else assert.deepEqual(problems, [], `ui: ${ui}`);
  }
  writeFileSync(join(dir, 'qa', 'requirements.md'), front.replace('qa-web: 1', 'qa-web: 1\nui: off'));
  assert.match(cli(dir, 'requirements').json.problems.join('\n'), /pages are never visited with ui: off/);
  // With ui: off, --rebaseline is refused for that reason, not sent to --accept-ui, which is refused too.
  writeFileSync(join(dir, 'qa', 'requirements.md'), front.replace(/^pages: .*\n/m, '').replace('qa-web: 1', 'qa-web: 1\nui: off'));
  for (const flag of ['--rebaseline', '--accept-ui']) assert.match(cli(dir, 'run', flag).json.message, /ui: off in the requirements: there are no UI checks/, flag);
  writeFileSync(join(dir, 'qa', 'requirements.md'), front);
  standIn(dir);
  writeFileSync(join(dir, 'playwright.qa-web.config.mjs'), '// written by an older qa-web\nexport default {};\n');
  const old = cli(dir, 'run');
  assert.equal(old.code, 1);
  assert.match(old.json.message, /playwright\.qa-web\.config\.mjs was written by an older qa-web \(version 1; this one writes 4\)/);
  // A real project's version 1 config had a sign-in project and a bug project added by hand: the refusal names the
  // front matter keys that replace them and the one command that refreshes the file, keeping the old one to read.
  for (const want of [/qa\.mjs init --refresh/, /auth:/, /storage-state:/, /bug-tests:/]) assert.match(old.json.message, want);
  // Only init refreshes: a run with --refresh still stops, so the hand edits are moved before the file is replaced.
  assert.match(cli(dir, 'run', '--refresh').json.message, /older qa-web/);
  const refreshed = cli(dir, 'init', '--refresh');
  assert.equal(refreshed.code, 0);
  // Kept by the version it had, so a later refresh (3 to 4) never overwrites this one.
  const kept = join(realpathSync(dir), '.qa-web', 'old', 'v1', 'playwright.qa-web.config.mjs');
  assert.deepEqual(refreshed.json.replaced, [{ file: join(realpathSync(dir), 'playwright.qa-web.config.mjs'), old: kept }]);
  assert.equal(readFileSync(kept, 'utf8'), '// written by an older qa-web\nexport default {};\n');
  assert.match(readFileSync(join(dir, 'playwright.qa-web.config.mjs'), 'utf8'), /^\/\/ qa-web config 4\./);
  assert.doesNotMatch(cli(dir, 'run').json.message, /older qa-web/);
  assert.deepEqual(cli(dir, 'init', '--refresh').json.replaced, [], 'a current file is left as it is');
  // A config 3 imports the repo config as it comes, { default } in a CommonJS package (#930): refused and refreshed.
  writeFileSync(join(dir, 'playwright.qa-web.config.mjs'), '// qa-web config 3. Written by qa-web\n');
  assert.match(cli(dir, 'run').json.message, /\(version 3; this one writes 4\)/);
  assert.deepEqual(cli(dir, 'init', '--refresh').json.replaced.map((r) => r.old), [join(realpathSync(dir), '.qa-web', 'old', 'v3', 'playwright.qa-web.config.mjs')]);
  // Each file has its own version: a UI spec from before the page-error check (3), or from before settle() failed on a
  // closed page (4), or from before hide: (5), is refused while the config (3) is current; the refresh keeps it by its
  // own version.
  for (const v of [3, 4, 5]) {
    writeFileSync(join(dir, 'qa', 'qa-web-ui.spec.mjs'), `// qa-web UI spec ${v}. Written by qa-web\n`);
    const stale = cli(dir, 'run');
    assert.equal(stale.code, 1);
    assert.match(stale.json.message, new RegExp(`qa-web-ui\\.spec\\.mjs was written by an older qa-web \\(version ${v}; this one writes 6\\)\\. Run \`qa\\.mjs init --refresh\``));
    assert.deepEqual(cli(dir, 'init', '--refresh').json.replaced.map((r) => r.old), [join(realpathSync(dir), '.qa-web', 'old', `v${v}`, 'qa', 'qa-web-ui.spec.mjs')]);
    assert.match(readFileSync(join(dir, 'qa', 'qa-web-ui.spec.mjs'), 'utf8'), /^\/\/ qa-web UI spec 6\./);
  }
  assert.doesNotMatch(cli(dir, 'run').json.message, /older qa-web/);
});

// #534: a repo from qa-web 1 kept its bug tests as e2e/bug-<n>-*.spec.ts marked test.fail(), run by a bug project
// added by hand to the old config. After init --refresh the bug run takes only qa/bugs/*.qa.ts (own), so a spec the
// repo's own config leaves out ran nowhere, unseen. The refresh says so and how to move them, and the run and the
// comment name each open bug whose test ran in no project. No browser: the repo's `test:` command stands in for
// Playwright and writes a result for the repo's suite alone, as when its config ignores the bug specs.
test('init --refresh names bug tests outside qa/bugs/; a run and its comment name an open bug whose test ran nowhere', () => {
  const dir = tmp();
  cpSync(SAMPLE, dir, { recursive: true });
  standIn(dir);
  writeFileSync(join(dir, 'node_modules', '@playwright', 'test', 'index.js'), "export const defineConfig = (c) => c; export const devices = {}; export const chromium = { launch: async () => ({ close: async () => {} }) };\n");
  writeFileSync(join(dir, 'fake-pw.mjs'), [
    "import { writeFileSync } from 'node:fs';",
    'const s = JSON.parse(process.env.QA_WEB_SETTINGS);',
    "const spec = { title: 'AC1.1 shows the slots', file: 'e2e/booking.spec.ts', tests: [{ projectName: 'regression', status: 'expected', results: [{}] }] };",
    "writeFileSync(s.results, JSON.stringify({ suites: [{ file: 'e2e/booking.spec.ts', specs: [spec] }] }));",
  ].join('\n'));
  const req = join(dir, 'qa', 'requirements.md');
  writeFileSync(req, readFileSync(req, 'utf8').replace('qa-web: 1\n', 'qa-web: 1\ntest: node fake-pw.mjs\n'));
  writeFileSync(join(dir, 'e2e', 'bug-101-example.spec.ts'), "import { test } from '@playwright/test';\ntest.fail('BUG-101 the book link is missing', async () => {});\n");
  const report = readFileSync(join(dir, 'qa', 'bugs', 'BUG-1-empty-phone.md'), 'utf8');
  writeFileSync(join(dir, 'qa', 'bugs', 'BUG-101-example.md'), report.replace('id: BUG-1', 'id: BUG-101').replace('test: e2e/booking.spec.ts', 'test: e2e/bug-101-example.spec.ts'));
  writeFileSync(join(dir, 'playwright.qa-web.config.mjs'), '// written by an older qa-web\nexport default {};\n');

  writeFileSync(join(dir, 'qa', 'bugs', 'BUG-team-1-unread.md'), report);
  const unread = (json) => json.skipped?.map((s) => s.file);
  const refreshed = cli(dir, 'init', '--refresh');
  assert.equal(refreshed.code, 0, refreshed.stderr);
  assert.deepEqual(unread(refreshed.json), ['qa/bugs/BUG-team-1-unread.md'], 'init reads the list, so it names it (#1347)');
  assert.match(refreshed.json.notes[0], /^2 open bug tests are outside qa\/bugs\/ \(e2e\/booking\.spec\.ts, e2e\/bug-101-example\.spec\.ts\)\. With `bug-tests: own`/);
  assert.match(refreshed.json.notes[0], /set `bug-tests: expected-fail`.*move it to qa\/bugs\/BUG-<n>-<slug>\.qa\.ts with no test\.fail\(\) and its assertion in `test\.step\('check', …\)`/);
  assert.equal(cli(dir, 'init', '--refresh').json.notes, undefined, 'said once, with the refresh, not by every init');

  const r = cli(dir, 'run');
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.json.run.notRun.map((n) => [n.id, n.test]), [['BUG-101', 'e2e/bug-101-example.spec.ts']], 'BUG-1 ran in the repo\'s suite');
  assert.match(r.json.run.notRun[0].why, /^with `bug-tests: own` \(the default\) the bug run takes only qa\/bugs\/\*\.qa\.ts, and the repo's suite does not pick this file up\. .*set `bug-tests: expected-fail`/);
  const fits = cli(dir, 'report').json;
  assert.deepEqual([unread(r.json), unread(fits)], [['qa/bugs/BUG-team-1-unread.md'], ['qa/bugs/BUG-team-1-unread.md']]);
  assert.match(fits.body, /### Bug reports not read\n[\s\S]*`qa\/bugs\/BUG-team-1-unread\.md`/);
  assert.match(fits.body, /⚠️ BUG-101's test \(`e2e\/bug-101-example\.spec\.ts`\) did not run: with `bug-tests: own`/);
  assert.deepEqual([fits.warnings, fits.fullReport, fits.chars], [undefined, undefined, fits.body.length]);
  // #539 at the CLI: a comment too long for GitHub is shortened, says so, and keeps the whole report beside it; the
  // next report that fits removes that copy, so an old one is never read as this run's.
  const notes = join(dir, '.qa-web', 'review.md');
  writeFileSync(notes, `- ${'y'.repeat(70_000)}\n`);
  const long = cli(dir, 'report').json;
  assert.ok(long.chars <= 65536 && readFileSync(join(dir, '.qa-web', 'comment.md'), 'utf8').length === long.chars, String(long.chars));
  assert.match(long.warnings.join('\n'), /more than one GitHub comment holds[\s\S]*cut at \d+/);
  assert.match(readFileSync(long.fullReport, 'utf8'), /y{70000}/);
  assert.match(long.body, /BUG-team-1-unread\.md/, 'a shortened comment still names it');
  writeFileSync(notes, '- short\n');
  assert.equal(cli(dir, 'report').json.fullReport, undefined);
  assert.equal(existsSync(long.fullReport), false);
  // In a git repo a report changed on this branch stays in full: one committed since the default branch (here a clone
  // with no origin, so no origin/HEAD: main is the default), and one not yet committed, a name git would quote too.
  // A report not changed since main is a line.
  const g = (...a) => assert.equal(spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: dir }).status, 0, a.join(' '));
  g('init', '-q', '-b', 'main'); g('add', '-A'); g('commit', '-qm', 'base'); g('switch', '-qc', 'feat');
  const one = join(dir, 'qa', 'bugs', 'BUG-1-empty-phone.md');
  writeFileSync(one, readFileSync(one, 'utf8').replace('3. Press Book.', '3. Press Book twice.'));
  g('commit', '-qam', 'BUG-1 steps');
  writeFileSync(join(dir, 'qa', 'bugs', 'BUG-102-naïve café.md'), report.replace('id: BUG-1', 'id: BUG-102'));
  writeFileSync(notes, `- ${'y'.repeat(70_000)}\n`);
  const shown = cli(dir, 'report').json.body;
  assert.match(shown, /\*\*BUG-102 \(high\)\*\* .* · `qa\/bugs\/BUG-102-naïve café\.md`\n\n<details>/);
  assert.match(shown, /\*\*BUG-1 \(high\)\*\* .* · `qa\/bugs\/BUG-1-empty-phone\.md`\n\n<details>/);
  assert.match(shown, /^- \*\*BUG-101 \(high\)\*\* /m);

  // expected-fail and tagged say what each needs instead.
  for (const [mode, want] of [['expected-fail', /runs in the repo's own suite, and the repo's Playwright config does not pick this file up/], ['tagged', /only tests with @qa-bug in their title/]]) {
    writeFileSync(req, readFileSync(req, 'utf8').replace(/^(bug-tests: \S+\n)?test:/m, `bug-tests: ${mode}\ntest:`));
    assert.match(cli(dir, 'run').json.run.notRun[0].why, want, mode);
  }
});

test('#871: a bug test failed only by a trace save runs again with no trace; that result stands and the trace is named lost', () => {
  const dir = tmp();
  cpSync(join(SAMPLE, 'qa'), join(dir, 'qa'), { recursive: true });
  writeFileSync(join(dir, 'qa', 'bugs', 'x.qa.ts'), '');
  const req = join(dir, 'qa', 'requirements.md');
  writeFileSync(req, readFileSync(req, 'utf8').replace('qa-web: 1', 'qa-web: 1\ntest: node pw.mjs'));
  // test: stands in for `playwright test`; every bug run's arguments are noted. With the trace on: BUG-1 fails at its
  // page.close() on the trace save and BUG-4 on the trace zip read back (yauzl); BUG-2 fails at its check quoting that
  // text; "as guest" › BUG-3 c loses its trace while its twin "as owner" › BUG-3 c passes; the sign-in fails with the
  // phrase too. With the trace off: BUG-1 and BUG-4 pass, the guest twin fails at its check (twice over with DUP).
  writeFileSync(join(dir, 'pw.mjs'), `import { appendFileSync, writeFileSync } from 'node:fs';
const qa = JSON.parse(process.env.QA_WEB_SETTINGS);
const args = process.argv.slice(2);
const traced = !args.includes('--trace');
if (qa.phase === 'bugs') appendFileSync('bug-runs.jsonl', JSON.stringify(args.slice(2)) + '\\n');
if (!traced && process.env.NO_TRACE_FLAG) process.exit(1); // a Playwright that does not know --trace
const LOST = 'Error: apiRequestContext._wrapApiCall: file data stream has unexpected number of bytes';
const CHECK = [{ title: 'check', error: {} }];
const t = (title, ok, message, steps = [], projectName = 'qa-web-bugs') => ({ title, tests: [{ projectName, status: ok ? 'expected' : 'unexpected', results: [ok ? {} : { error: { message }, steps, attachments: traced ? [{ name: 'trace', path: 'trace.zip' }] : [] }] }] });
const guest = traced ? t('BUG-3 c', false, LOST) : t('BUG-3 c', false, 'Error: expect(received).toBe(expected)', CHECK);
const specs = qa.phase !== 'bugs' ? [] : [
  t('sign in', false, LOST, [], 'qa-web-auth'),
  t('BUG-1 a', !traced, LOST),
  t('BUG-2 b', false, 'Error: expect(received).toBe(expected)\\n\\nReceived: "End of central directory record signature not found"', CHECK),
  t('BUG-4 d (v2)', !traced, 'Error: End of central directory record signature not found. Either not a zip file, or file is truncated.'),
];
const suites = qa.phase !== 'bugs' ? [] : [
  { title: 'as owner', file: 'qa/bugs/x.qa.ts', specs: [t('BUG-3 c', true)] },
  { title: 'as guest', file: 'qa/bugs/x.qa.ts', specs: !traced && process.env.DUP ? [guest, guest] : [guest] },
];
writeFileSync(qa.results, JSON.stringify({ suites: [{ title: 'x.qa.ts', file: 'qa/bugs/x.qa.ts', specs, suites }] }));
`);
  standIn(dir);
  writeFileSync(join(dir, 'node_modules', '@playwright', 'test', 'index.js'), "export const defineConfig = (c) => c; export const devices = {}; export const chromium = { launch: async () => ({ close: async () => {} }) };\n");
  assert.equal(cli(dir, 'init').code, 0);
  const qaRun = (env = {}) => {
    const r = run('plugins/qa/web/scripts/qa.mjs', { args: ['run', '--preview', 'https://example.test'], cwd: dir, env: { HOME: tmp(), ...env } });
    assert.equal(r.code, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const lostOf = (r) => r.run.traceLost.map((l) => [l.title, l.status]);
  const r = qaRun();
  const runs = readFileSync(join(dir, 'bug-runs.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(runs, [['--pass-with-no-tests'], ['--trace', 'off', '(?:^|[\\\\/])qa/bugs/x\\.qa\\.ts$', '--grep', '(?:^|\\s)(?:BUG-1 a|BUG-4 d \\(v2\\)|BUG-3 c)(?:\\s@\\S+)*$']], 'one more bug run, with no trace, of the tests that lost one only (their titles, regex characters escaped), not the whole file');
  // The pattern against Playwright's grep text (project, file, describes, title, then the test's tags): it finds the
  // lost tests, tagged or not, and not a test whose title only ends the same way.
  const grep = new RegExp(runs[1][4]);
  for (const text of ['qa-web-bugs qa/bugs/x.qa.ts BUG-1 a', 'qa-web-bugs qa/bugs/x.qa.ts as guest BUG-3 c @slow @a', 'qa-web-bugs qa/bugs/x.qa.ts BUG-4 d (v2)']) assert.ok(grep.test(text), text);
  for (const text of ['qa-web-bugs qa/bugs/x.qa.ts xBUG-1 a', 'qa-web-bugs qa/bugs/x.qa.ts BUG-4 d v2', 'qa-web-bugs qa/bugs/x.qa.ts BUG-1 a more']) assert.ok(!grep.test(text), text);
  // The guest twin keeps its own failure, never the owner twin's pass; the check that quotes the phrase and the sign-in
  // are no trace loss.
  assert.deepEqual(lostOf(r), [['BUG-1 a', 'passed'], ['BUG-4 d (v2)', 'passed'], ['as guest › BUG-3 c', 'failed']]);
  assert.match(r.run.traceLost[0].error, /file data stream has unexpected number of bytes/);
  assert.deepEqual(r.traces.map((t) => t.title), ['BUG-2 b'], 'the real failure keeps its trace');
  assert.equal(r.summary.failed, 2, 'BUG-2 and the guest twin fail; BUG-1 and BUG-4 do not');
  const report = cli(dir, 'report');
  assert.equal(report.json.summary.failed, 2);
  assert.match(report.json.body, /⚠️ \*\*BUG-1 a\*\* \(`qa\/bugs\/x\.qa\.ts`\): Playwright could not save its trace \(Error: apiRequestContext\._wrapApiCall: file data stream has unexpected number of bytes\), so the trace is lost; run again with no trace after the other bug tests, it passes\./);
  assert.match(report.json.body, /\*\*as guest › BUG-3 c\*\* .* run again with no trace after the other bug tests, it fails\./);
  assert.doesNotMatch(report.json.body, /BUG-2 b.*could not save/);
  // A rerun with two results for one title path cannot say which is this test's: the traced failure stays, not run.
  const dup = qaRun({ DUP: '1' });
  assert.deepEqual(lostOf(dup), [['BUG-1 a', 'passed'], ['BUG-4 d (v2)', 'passed'], ['as guest › BUG-3 c', 'not run']]);
  // A rerun that writes no results (a Playwright with no --trace) never stops the run: the failures stand, named so.
  const old = qaRun({ NO_TRACE_FLAG: '1' });
  assert.deepEqual(lostOf(old), [['BUG-1 a', 'not run'], ['BUG-4 d (v2)', 'not run'], ['as guest › BUG-3 c', 'not run']]);
  assert.equal(old.summary.failed, 4, 'every failure stays');
  assert.match(cli(dir, 'report').json.body, /BUG-1 a.*so the trace is lost; it could not be run again with no trace, so its failure above may be only that\./);
});

// #880: a stand-in for `playwright test` that picks files as Playwright does: each file argument is a regular
// expression tested on the file's absolute path (forceRegExp in createFiltersFromArguments, Playwright 1.65), after a
// `:line:col` suffix is cut. tests.json lists every test: { file, title, project, phase, fail? } where traced and
// untraced say how it ends with the trace on and off: 'pass', 'lost' (the trace save throws at a close), 'check'.
const PICKY_PW = `import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const qa = JSON.parse(process.env.QA_WEB_SETTINGS);
const args = process.argv.slice(2);
const VALUED = new Set(['--config', '--trace', '--repeat-each', '--project']);
const picks = [];
for (let i = 0; i < args.length; i++) { if (VALUED.has(args[i])) i++; else if (!args[i].startsWith('--')) picks.push(args[i]); }
const re = (p) => { const f = /^(.*?):(\\d+):?(\\d+)?$/.exec(p)?.[1] ?? p; const m = f.match(/^\\/(.*)\\/([gi]*)$/); return m ? new RegExp(m[1], m[2]) : new RegExp(f, 'gi'); };
const chosen = (file) => !picks.length || picks.some((p) => { const r = re(p); r.lastIndex = 0; return r.test(join(process.cwd(), file)); });
const traced = !args.includes('--trace');
const repeat = Number(args[args.indexOf('--repeat-each') + 1] || 1) || 1;
const LOST = 'Error: file data stream has unexpected number of bytes';
const end = (how, expectFail) => {
  const steps = how === 'check' ? [{ title: 'check', error: {} }] : [];
  const threw = how !== 'pass';
  const status = expectFail ? (threw ? 'expected' : 'unexpected') : (threw ? 'unexpected' : 'expected');
  const message = how === 'lost' ? LOST : how === 'check' ? 'Error: expect(received).toBe(expected)' : 'Expected to fail, but passed.';
  return { status, expectedStatus: expectFail ? 'failed' : 'passed', results: [status === 'expected' && !expectFail ? {} : { error: { message }, steps }] };
};
const all = JSON.parse(readFileSync('tests.json', 'utf8')).filter((t) => t.phase === qa.phase && chosen(t.file));
writeFileSync('runs.jsonl', JSON.stringify({ phase: qa.phase, name: qa.results.split(/[\\/]/).pop(), picks, ran: all.map((t) => t.title) }) + '\\n', { flag: 'a' });
const suites = [...new Set(all.map((t) => t.file))].map((file) => ({ file, title: file, specs: all.filter((t) => t.file === file).map((t) => ({ title: t.title, tests: Array.from({ length: repeat }, () => ({ projectName: t.project, ...end(traced ? t.traced : t.untraced, t.expectFail) })) })) }));
writeFileSync(qa.results, JSON.stringify({ suites }));
`;
function pickySite(front, tests) {
  const dir = tmp();
  cpSync(join(SAMPLE, 'qa'), join(dir, 'qa'), { recursive: true });
  const req = join(dir, 'qa', 'requirements.md');
  writeFileSync(req, readFileSync(req, 'utf8').replace('qa-web: 1', `qa-web: 1\n${front}test: node pw.mjs`));
  writeFileSync(join(dir, 'pw.mjs'), PICKY_PW);
  writeFileSync(join(dir, 'tests.json'), JSON.stringify(tests));
  for (const t of tests) {
    mkdirSync(dirname(join(dir, t.file)), { recursive: true });
    writeFileSync(join(dir, t.file), '');
  }
  standIn(dir);
  writeFileSync(join(dir, 'node_modules', '@playwright', 'test', 'index.js'), "export const defineConfig = (c) => c; export const devices = {}; export const chromium = { launch: async () => ({ close: async () => {} }) };\n");
  assert.equal(cli(dir, 'init').code, 0);
  const runs = () => readFileSync(join(dir, 'runs.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  return { dir, runs };
}
const bugReport = (dir, id, test) => writeFileSync(join(dir, 'qa', 'bugs', `${id}-x.md`), ['---', 'qa-web-bug: 1', `id: ${id}`, 'title: x', 'severity: low', 'status: open', 'criteria: [AC1.2]',
  `found: ${new Date().toLocaleDateString('sv-SE')}`, `test: ${test}`, '---', '## Steps', '1. a', '## Expected', 'e', '## Actual', 'a'].join('\n'));

test('#880: a bug test path with ( ) or + still matches itself in the rerun with no trace and in the run alone', () => {
  const lost = 'qa/bugs/BUG-1-a(1).qa.ts';
  const odd = 'qa/bugs/BUG-2-b(2)+.qa.ts';
  const { dir, runs } = pickySite('', [
    { file: lost, title: 'BUG-1 a', project: 'qa-web-bugs', phase: 'bugs', traced: 'lost', untraced: 'pass' },
    // A new bug's test that loses its trace in the full run and alone (both traced): each time run again with no trace,
    // where it passes, so it is odd and run alone.
    { file: odd, title: 'BUG-2 b', project: 'qa-web-bugs', phase: 'bugs', traced: 'lost', untraced: 'pass' },
  ]);
  bugReport(dir, 'BUG-2', odd);
  const json = join(dir, 'tests.json');
  const r = run('plugins/qa/web/scripts/qa.mjs', { args: ['run', '--preview', 'https://example.test'], cwd: dir, env: { HOME: tmp() } });
  assert.equal(r.code, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  const ran = Object.fromEntries(runs().map((x) => [x.name, x.ran]));
  assert.deepEqual(ran['bugs-notrace.json'], ['BUG-1 a', 'BUG-2 b'], 'the rerun with no trace found the files with ( ) and + in their paths');
  assert.deepEqual(ran['bugs-alone.json'], ['BUG-2 b'], 'the run alone found the file with ( ) and + in its path');
  assert.deepEqual(ran['bugs-alone-notrace.json'], ['BUG-2 b'], 'a trace lost in the run alone is run again with no trace too');
  assert.equal(out.run.odd[0].alone, 'passes');
  assert.deepEqual(out.run.traceLost.map((t) => [t.title, t.status]), [['BUG-1 a', 'passed'], ['BUG-2 b', 'passed']], 'BUG-2 lost its trace in the full run and alone: one entry (#961)');
  // The filter is the whole path, from a folder boundary to its end: look-alikes whose name only starts or ends the
  // same are not picked.
  const look = [`${lost}x`, `x${lost}`].map((file, i) => ({ file, title: `BUG-${8 + i} other`, project: 'qa-web-bugs', phase: 'bugs', traced: 'pass', untraced: 'pass' }));
  writeFileSync(json, JSON.stringify([JSON.parse(readFileSync(json, 'utf8'))[0], ...look]));
  for (const t of look) {
    mkdirSync(dirname(join(dir, t.file)), { recursive: true });
    writeFileSync(join(dir, t.file), '');
  }
  assert.equal(run('plugins/qa/web/scripts/qa.mjs', { args: ['run', '--preview', 'https://example.test'], cwd: dir, env: { HOME: tmp() } }).code, 0);
  assert.deepEqual(runs().at(-1).ran, ['BUG-1 a'], 'the rerun with no trace runs only the file that lost one');
});

test('#880: under bug-tests: expected-fail, a bug test in the repo suite that lost its trace is run again with no trace', () => {
  const { dir, runs } = pickySite('bug-tests: expected-fail\n', [
    // test.fail(): the trace save throwing makes it "fail as expected", a known bug, though with no trace it passes.
    { file: 'e2e/bug-5 (x).spec.ts', title: 'BUG-5 c', project: 'chromium', phase: 'main', expectFail: true, traced: 'lost', untraced: 'pass' },
    { file: 'e2e/bug-6.spec.ts', title: 'BUG-6 d', project: 'chromium', phase: 'main', expectFail: true, traced: 'check', untraced: 'check' },
    // A suite test that is no bug test is not run again.
    { file: 'e2e/booking.spec.ts', title: 'AC1.1 slots', project: 'chromium', phase: 'main', traced: 'lost', untraced: 'pass' },
  ]);
  const r = run('plugins/qa/web/scripts/qa.mjs', { args: ['run', '--preview', 'https://example.test'], cwd: dir, env: { HOME: tmp() } });
  assert.equal(r.code, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual(runs().map((x) => [x.name, x.ran]), [['results.json', ['BUG-5 c', 'BUG-6 d', 'AC1.1 slots']], ['results-notrace.json', ['BUG-5 c']]]);
  assert.deepEqual(out.run.traceLost.map((t) => [t.title, t.phase, t.status]), [['BUG-5 c', 'main', 'failed']], 'with no trace it passes: test.fail() reports that as failed, the bug looks fixed');
  assert.equal(out.summary['known-bug'], 1, 'only BUG-6 is still a known bug');
  const body = cli(dir, 'report').json.body;
  assert.match(body, /⚠️ \*\*BUG-5 c\*\* \(`e2e\/bug-5 \(x\)\.spec\.ts`\): Playwright could not save its trace .* run again with no trace after the rest of the suite, it fails\./);
});

test('#880: bug-test runs a test that lost its trace again with no trace, each --repeat-each copy in its place', () => {
  const file = 'qa/bugs/BUG-3 (r).qa.ts';
  const { dir, runs } = pickySite('', [{ file, title: 'BUG-3 d', project: 'qa-web-bugs', phase: 'bugs', traced: 'lost', untraced: 'check' }]);
  const r = cli(dir, 'bug-test', file, '--repeat-each', '2', '--preview', 'https://example.test');
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(runs().map((x) => x.ran), [['BUG-3 d'], ['BUG-3 d']], 'the file with ( ) in its path is found both times');
  assert.deepEqual(r.json.tests.map((t) => [t.status, t.failedAt]), [['failed', 'check'], ['failed', 'check']], 'each copy\'s result is from the run with no trace');
  assert.deepEqual(r.json.traceLost.map((t) => [t.title, t.status]), [['BUG-3 d', 'failed'], ['BUG-3 d', 'failed']]);
  assert.equal(existsSync(join(dir, '.qa-web', `${runs()[1].name}`)), false, 'the rerun\'s results go when the call ends');
});

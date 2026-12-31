// #602: a worker brief never holds a live token. worker.mjs refuses a start, an adoption, --rebrief and --rethread
// whose brief text holds a credential shape (scripts/lib/redact.mjs CREDENTIAL_SHAPES) or a gh hint the shell already
// expanded (GH_TOKEN="" before a command), naming the field and the shape, never the value. Every token here is made up.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';

const WORKER = join(ROOT, 'skills', 'master', 'scripts', 'worker.mjs');
const gitIn = (cwd, ...a) => spawnSync('git', ['-c', 'user.email=test@example.test', '-c', 'user.name=test', ...a], { cwd, encoding: 'utf8' });

// Made-up values in each shape, built at run time so no token-looking literal sits in the source.
const FAKE = {
  ghp: `ghp_${'Zx9'.repeat(12)}`,
  gho: `gho_${'Qw4'.repeat(12)}`,
  pat: `github_pat_${'Ab3_'.repeat(8)}`,
  aws: `AKIA${'EXAMPLE0'.repeat(2)}`,
};

// A registered, trusted repo with an origin, and an open session of the owner's in it to adopt: enough for --dry-run.
function setup() {
  const home = tempDir();
  const cfg = join(home, 'cfg');
  const data = join(cfg, 'onscope');
  const repo = join(home, 'work', 'example-app');
  const origin = join(home, 'origin.git');
  for (const d of [data, repo, join(cfg, 'sessions')]) mkdirSync(d, { recursive: true });
  gitIn(home, 'init', '-q', '--bare', '-b', 'main', origin);
  gitIn(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'README.md'), 'demo\n');
  gitIn(repo, 'add', 'README.md');
  gitIn(repo, 'commit', '-qm', 'init');
  gitIn(repo, 'remote', 'add', 'origin', origin);
  gitIn(repo, 'push', '-q', 'origin', 'main');
  const real = realpathSync(repo);
  writeFileSync(join(cfg, '.claude.json'), JSON.stringify({ projects: { [real]: { hasTrustDialogAccepted: true } } }));
  writeFileSync(join(data, 'broker.json'), JSON.stringify({ version: 1, repos: [real] }));
  writeFileSync(join(data, 'master-session.json'), JSON.stringify({ sessionId: 'master-sid', at: '2026-11-08T00:00:00.000Z' }));
  writeFileSync(join(cfg, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, kind: 'interactive', startedAt: Date.now(), sessionId: 'abab1212-0000-4000-8000-owner', cwd: real, name: 'mbp-own', status: 'idle' }));
  const env = { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: cfg, TMPDIR: home };
  return { repo: real, env, cwd: home, data };
}
const run = (s, args) => {
  const r = spawnSync(process.execPath, [WORKER, ...args], { env: s.env, cwd: s.cwd, encoding: 'utf8' });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
};
const opts = (over = {}) => {
  const o = { '--domain': 'shop-demo', '--destination': 'a customer can request a refund', '--owns': 'api/refunds/**', '--master': 'master-sid', ...over };
  return [...Object.entries(o).flat(), '--dry-run'];
};
const start = (s, over) => run(s, ['--repo', s.repo, '--name', 'refund', '--model', 'opus', ...opts(over)]);

// The refusal names the field and the shape, says how to keep the hint literal, and never prints the value.
function refused(res, field, shape, value) {
  assert.equal(res.code, 1, res.stdout);
  assert.equal(res.stdout, '');
  assert.ok(res.stderr.includes(`its ${field} text holds ${shape}`), res.stderr);
  assert.match(res.stderr, /Pass that text in single quotes/);
  assert.ok(res.stderr.includes(`so the shell keeps $(...) and $t literal`), res.stderr);
  if (value) assert.ok(!res.stderr.includes(value) && !res.stderr.includes(value.slice(4, 16)), 'the value is never printed');
}

test('a start refuses a token in any field it writes into the brief, naming the field and the shape', () => {
  const s = setup();
  refused(start(s, { '--destination': `hand-off: t="${FAKE.ghp}" && GH_TOKEN="$t" gh pr list` }), '--destination', 'a GitHub token', FAKE.ghp);
  refused(start(s, { '--check': `GH_TOKEN=${FAKE.gho} npm test` }), '--check', 'a GitHub token', FAKE.gho);
  refused(start(s, { '--out-of-scope': `the deploy; use ${FAKE.pat} for reads` }), '--out-of-scope', 'a GitHub fine-grained token', FAKE.pat);
  // On the second line of a field, and a key = value shape named by its key.
  refused(start(s, { '--destination': `refunds\nAWS id ${FAKE.aws} for the bucket` }), '--destination', 'an AWS access key id', FAKE.aws);
  refused(start(s, { '--destination': 'call the API with api_key=Sh0rtButReal9 set' }), '--destination', 'a credential after api_key', 'Sh0rtButReal9');
  refused(start(s, { '--destination': 'run with GITHUB_TOKEN=abcdefgh123 set' }), '--destination', 'a credential after GITHUB_TOKEN', 'abcdefgh123');
});

test('a start refuses a gh token the shell already emptied, in each form, and keeps a literal one', () => {
  const s = setup();
  for (const hint of ['t="" && GH_TOKEN="" gh issue comment 12 --body x', "GH_TOKEN='' git push origin fix/x", 'run it; GH_TOKEN= gh pr create', 'GH_TOKEN="" GH_HOST=example.test gh api user', 'GITHUB_TOKEN="" gh pr list', 'GH_TOKEN= sudo gh pr list', 'sh -c \'GH_TOKEN="" \\\n  gh pr view 3\'', 'export GH_TOKEN=""\ngh pr list', 'export GH_TOKEN="" && gh pr list', 'GH_TOKEN="" ; gh pr list', 'GH_TOKEN=\ngh pr list', 'set GITHUB_TOKEN=""', 'GH_TOKEN="" jq .', 'GH_TOKEN="" make release', 'GH_TOKEN="" ./deploy.sh', 'GH_TOKEN="" hub pr', 'GH_TOKEN="" pnpm publish', "GH_TOKEN='' bun run x"]) {
    refused(start(s, { '--destination': `refunds, then ${hint}` }), '--destination', 'an emptied gh token (GH_TOKEN or GITHUB_TOKEN set to nothing)');
  }
  // A token and an emptied hint together: the token is named.
  refused(start(s, { '--destination': `t="${FAKE.ghp}" && GH_TOKEN="" gh pr list` }), '--destination', 'a GitHub token', FAKE.ghp);
  // Look-alikes that pass: the literal hint, and prose that names the shape.
  for (const ok of ['refunds; writes go out as t="$(gh auth token -u example-account)" && GH_TOKEN="$t" gh pr create', 'refuse a brief whose GH_TOKEN is emptied before a command', 'the token: expired yesterday', 'Pick a token:\nbanana', 'the password =\nchanged later']) {
    const res = start(s, { '--destination': ok });
    assert.equal(res.code, 0, res.stderr);
    assert.ok(JSON.parse(res.stdout).brief.includes(ok));
  }
});

test('a key = value whose value is a $ reference or a plain number is no credential; a real value after one still is', () => {
  const s = setup();
  for (const ok of ['NPM_TOKEN=$NPM_TOKEN npm publish', 'GITHUB_TOKEN=${TOKEN} gh pr list', 'API_KEY="$(security find-generic-password -w)" ./run.sh', 'max_tokens=200000 node bench.mjs', "secret_ttl='3600000' npm test"]) {
    const res = start(s, { '--check': ok });
    assert.equal(res.code, 0, `${ok}: ${res.stderr}`);
    assert.ok(JSON.parse(res.stdout).brief.includes(ok));
  }
  refused(start(s, { '--check': 'NPM_TOKEN=$NPM_TOKEN api_key=Sh0rtButReal9 npm publish' }), '--check', 'a credential after api_key', 'Sh0rtButReal9');
  refused(start(s, { '--check': 'api_key=12ab34cd56 npm test' }), '--check', 'a credential after api_key', '12ab34cd56');
  // A = or : later inside a real value, and an all-digit value longer than a number, exempt nothing.
  const mixed = `${'abcdEFGH1234'.repeat(2)}:99`;
  for (const v of [`${'Sup3rS3cret'}Value:2024`, mixed, '1234567890'.repeat(2) + '123']) {
    refused(start(s, { '--check': `password=${v} npm test` }), '--check', 'a credential', v);
  }
  refused(start(s, { '--check': `api_key=${mixed} npm test` }), '--check', 'a credential after api_key', mixed.slice(0, 20));
  refused(start(s, { '--check': `secret: ${'k9Q'.repeat(10)}=$X npm test` }), '--check', 'a credential', 'k9Qk9Qk9Qk9Qk9Q');
});

test('an adoption refuses a token in its brief as a start does', () => {
  const s = setup();
  const res = run(s, ['--adopt', 'mbp-own', '--name', 'refund', ...opts({ '--destination': `refunds with ${FAKE.ghp}` })]);
  refused(res, '--destination', 'a GitHub token', FAKE.ghp);
});

// The registry and briefs a start would leave, written directly: --rebrief reads the destination from the old brief and
// --check and --out-of-scope from the registry.
function registered(s, workers) {
  mkdirSync(join(s.data, 'briefs'), { recursive: true });
  const entries = workers.map(({ name, destination, check }) => {
    const brief = join(s.data, 'briefs', `${name}.md`);
    writeFileSync(brief, `You are onscope worker ${name}.\n\n**Destination (the owner's words):** ${destination}\n**Domain:** shop-demo\n**Thread:** thread:${name}.\n`);
    return { name, kind: 'bg', session: null, repo: 'example-app', repoPath: s.repo, owns: 'api/**', thread: `thread:${name}`, brief, started: '2026-11-24T10:00', ...(check ? { check } : {}) };
  });
  writeFileSync(join(s.data, 'workers.json'), JSON.stringify({ version: 1, workers: entries }));
  return Object.fromEntries(entries.map((w) => [w.name, w.brief]));
}

test('--rebrief refuses a brief whose old destination or registry check holds a token and still rewrites the rest', () => {
  const s = setup();
  const briefs = registered(s, [
    { name: 'leaky', destination: `refunds; t="${FAKE.ghp}" && GH_TOKEN="" gh pr list` },
    { name: 'checky', destination: 'refunds', check: `GITHUB_TOKEN=${FAKE.gho} npm test` },
    { name: 'clean', destination: 'refunds' },
  ]);
  const before = { leaky: readFileSync(briefs.leaky, 'utf8'), checky: readFileSync(briefs.checky, 'utf8') };
  const res = run(s, ['--rebrief', 'all']);
  assert.equal(res.code, 1, res.stdout);
  assert.ok(res.stderr.includes("leaky's brief not written: its --destination text holds a GitHub token"), res.stderr);
  assert.ok(res.stderr.includes("checky's brief not written: its --check text holds a GitHub token"), res.stderr);
  // Each refusal says where its text comes from: the old brief, or the worker's registry entry.
  assert.match(res.stderr, /leaky's brief not written[^\n]*comes from the old brief/);
  assert.match(res.stderr, /checky's brief not written[^\n]*comes from checky's entry in [^\n]*workers\.json/);
  for (const v of [FAKE.ghp, FAKE.gho]) assert.ok(!res.stderr.includes(v) && !res.stdout.includes(v));
  assert.match(res.stdout, /clean: brief rewritten/);
  assert.equal(readFileSync(briefs.leaky, 'utf8'), before.leaky);
  assert.equal(readFileSync(briefs.checky, 'utf8'), before.checky);
  assert.match(readFileSync(briefs.clean, 'utf8'), /the latest Destination line in your thread \(at your start: refunds\)/);
});

test('a destination naming the FTS5 tokenize option starts; a token set to a key beside it is still refused (#1461)', () => {
  const s = setup();
  const text = "create virtual table notes using fts5(body, tokenize='trigram')";
  const ok = start(s, { '--destination': text });
  assert.equal(ok.code, 0, ok.stderr);
  const v = 'abc123' + 'def456';
  const bad = start(s, { '--destination': `${text}; token='${v}'` });
  assert.equal(bad.code, 1, bad.stdout);
  assert.match(bad.stderr, /its --destination text holds /);
  assert.ok(!bad.stderr.includes(v));
});

test('--rethread does not write a brief again that already holds a token', () => {
  const s = setup();
  const briefs = registered(s, [{ name: 'leaky', destination: `refunds with ${FAKE.pat}` }]);
  const before = readFileSync(briefs.leaky, 'utf8');
  const res = run(s, ['--rethread', 'leaky', '--thread', 'shop-demo/refund-2']);
  assert.equal(res.code, 1, res.stdout);
  assert.ok(res.stderr.includes("leaky's brief not written: its existing brief text holds a GitHub fine-grained token"), res.stderr);
  assert.ok(!res.stderr.includes(FAKE.pat));
  assert.equal(readFileSync(briefs.leaky, 'utf8'), before);
  // Nothing moved: the registry still has its old thread, so the same --rethread runs once the token is out.
  assert.match(res.stderr, /Nothing moved/);
  assert.equal(JSON.parse(readFileSync(join(s.data, 'workers.json'), 'utf8')).workers[0].thread, 'thread:leaky');
});

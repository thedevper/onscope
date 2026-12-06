import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { under } from '../scripts/lib/paths.mjs';
import { run, tempDir } from './helpers.mjs';

const SCRIPT = 'scripts/skill-drafts.mjs';
const PR = 'https://github.com/example/example-app/pull/12';

// A temp HOME and config, and a fake gh that answers `pr view` with the given state.
// The rollup shape gh pr view --json statusCheckRollup prints (read from a real merged PR, 2026-12-06).
const PASS = [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }];
function setup(state = 'MERGED', statusCheckRollup = PASS) {
  const home = tempDir();
  const cfg = join(home, 'cfg');
  const bin = join(home, 'bin');
  mkdirSync(bin, { recursive: true });
  const out = JSON.stringify({ state, mergedAt: state === 'MERGED' ? '2026-12-01T10:00:00Z' : null, statusCheckRollup });
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho '${out}'\n`);
  chmodSync(join(bin, 'gh'), 0o755);
  const steps = join(home, 'steps.md');
  writeFileSync(steps, '1. Freeze the clock before the test.\n2. Restore it after.\n');
  const env = { HOME: home, CLAUDE_CONFIG_DIR: cfg, PATH: `${bin}:${process.env.PATH}` };
  return { home, cfg, env, steps, drafts: join(cfg, 'onscope', 'skill-drafts') };
}

const write = (s, extra = []) =>
  run(SCRIPT, { env: s.env, args: ['write', '--name', 'freeze-clock', '--description', 'a test that fails near midnight', '--pr', PR, '--checks', 'npm test on abc1234: 10 pass', '--steps', s.steps, ...extra] });

test('write puts a draft with its source where no session loads skills', () => {
  const s = setup();
  const r = write(s);
  assert.equal(r.code, 0, r.stderr);
  const file = join(s.drafts, 'freeze-clock', 'SKILL.md');
  const text = readFileSync(file, 'utf8');
  assert.match(text, /^---\nname: freeze-clock\ndescription: "a test that fails near midnight"\n---/);
  assert.match(text, /Freeze the clock/);
  assert.match(text, new RegExp(`- PR: ${PR} \\(merged 2026-12-01T10:00:00Z\\)`));
  assert.match(text, /- CI: 1 checks passed\n- Checks \(as the worker stated\): npm test on abc1234: 10 pass/);
  // Claude Code loads skills from <config>/skills, <project>/.claude/skills and a plugin's skills/ (installed plugins sit
  // under <config>/plugins); the draft is under none of them, and its folder path holds no `skills` segment.
  for (const root of [join(s.cfg, 'skills'), join(s.cfg, 'plugins'), join(s.home, '.claude', 'skills')]) assert.ok(!under(file, root),`${file} is under ${root}`);
  assert.ok(!relative(s.cfg, file).split(/[\\/]/).includes('skills'));
});

test('write refuses a PR that is not merged, an existing draft and a credential', () => {
  const open = setup('OPEN');
  const r = write(open);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /not merged/);
  assert.ok(!existsSync(open.drafts));

  const red = setup('MERGED', [...PASS, { __typename: 'StatusContext', context: 'ci/lint', state: 'FAILURE' }, { __typename: 'CheckRun', name: 'e2e', status: 'IN_PROGRESS', conclusion: '' }]);
  const rr = write(red);
  assert.equal(rr.code, 1);
  assert.match(rr.stderr, /did not pass: ci\/lint FAILURE, e2e pending/);
  assert.ok(!existsSync(red.drafts));

  const none = setup('MERGED', []);
  assert.equal(write(none).code, 0);
  assert.match(readFileSync(join(none.drafts, 'freeze-clock', 'SKILL.md'), 'utf8'), /- CI: none ran on the PR/);

  const s = setup();
  assert.equal(write(s).code, 0);
  const again = write(s);
  assert.equal(again.code, 1);
  assert.match(again.stderr, /already waits/);

  const leak = setup();
  writeFileSync(leak.steps, `export TOKEN=${'ghp_' + 'a'.repeat(36)}\n`);
  const l = write(leak);
  assert.equal(l.code, 1);
  assert.match(l.stderr, /credential/);
  assert.ok(!existsSync(join(leak.drafts, 'freeze-clock')));
});

test('adopt moves the draft into the skills folder and never overwrites', () => {
  const s = setup();
  assert.equal(write(s).code, 0);
  const before = readFileSync(join(s.drafts, 'freeze-clock', 'SKILL.md'), 'utf8');
  const into = join(s.home, 'work', 'example-app', '.claude', 'skills');
  const r = run(SCRIPT, { env: s.env, args: ['adopt', 'freeze-clock', '--into', into] });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(readFileSync(join(into, 'freeze-clock', 'SKILL.md'), 'utf8'), before);
  assert.ok(!existsSync(join(s.drafts, 'freeze-clock')));
  assert.match(run(SCRIPT, { env: s.env, args: ['list'] }).stdout, /no skill drafts wait/);

  assert.equal(write(s).code, 0);
  const clash = run(SCRIPT, { env: s.env, args: ['adopt', 'freeze-clock', '--into', into] });
  assert.equal(clash.code, 1);
  assert.match(clash.stderr, /never overwrites/);
  assert.ok(existsSync(join(s.drafts, 'freeze-clock', 'SKILL.md')));
  const self = run(SCRIPT, { env: s.env, args: ['adopt', 'freeze-clock', '--into', s.drafts] });
  assert.equal(self.code, 1);
  assert.match(self.stderr, /inside the drafts folder/);
  // The user's own skills folder loads in every session with no PR.
  const user = run(SCRIPT, { env: s.env, args: ['adopt', 'freeze-clock', '--into', join(s.cfg, 'skills')] });
  assert.equal(user.code, 1);
  assert.match(user.stderr, /loads in every session/);
  assert.ok(!existsSync(join(s.cfg, 'skills', 'freeze-clock')));
  // Only a project's .claude/skills: a typo'd repo root or the config folder itself is refused.
  for (const other of [join(s.home, 'anywhere'), s.cfg, join(s.home, 'work', 'example-app'), join(s.home, 'x.claude', 'skills')]) {
    const r2 = run(SCRIPT, { env: s.env, args: ['adopt', 'freeze-clock', '--into', other] });
    assert.equal(r2.code, 1, other);
    assert.match(r2.stderr, /a project's \.claude\/skills/);
    assert.ok(!existsSync(join(other, 'freeze-clock')));
  }
  // A link that names a project skills folder but leads to <config>/skills is read by where it leads.
  mkdirSync(join(s.cfg, 'skills'), { recursive: true });
  const linked = join(s.home, 'linked', '.claude');
  mkdirSync(linked, { recursive: true });
  symlinkSync(join(s.cfg, 'skills'), join(linked, 'skills'));
  const viaLink = run(SCRIPT, { env: s.env, args: ['adopt', 'freeze-clock', '--into', join(linked, 'skills')] });
  assert.equal(viaLink.code, 1);
  assert.match(viaLink.stderr, /loads in every session/);
  assert.ok(!existsSync(join(s.cfg, 'skills', 'freeze-clock')));
  assert.ok(existsSync(join(s.drafts, 'freeze-clock', 'SKILL.md')));
});

test('list names a waiting draft; drop keeps it in .dropped and list skips it', () => {
  const s = setup();
  // A steps line shaped like the Source line must not stand in for the merged PR.
  writeFileSync(s.steps, '- PR: https://github.com/example/example-app/pull/3\n');
  assert.equal(write(s).code, 0);
  assert.match(run(SCRIPT, { env: s.env, args: ['list'] }).stdout, new RegExp(`^freeze-clock  ${PR}`));
  const d = run(SCRIPT, { env: s.env, args: ['drop', 'freeze-clock'] });
  assert.equal(d.code, 0, d.stderr);
  const kept = readdirSync(join(s.drafts, '.dropped'));
  assert.equal(kept.length, 1);
  assert.ok(existsSync(join(s.drafts, '.dropped', kept[0], 'SKILL.md')));
  assert.match(run(SCRIPT, { env: s.env, args: ['list'] }).stdout, /no skill drafts wait/);
  assert.equal(run(SCRIPT, { env: s.env, args: ['drop', 'freeze-clock'] }).code, 1);
});

test('a bad name is refused before anything is written', () => {
  const s = setup();
  const r = run(SCRIPT, { env: s.env, args: ['write', '--name', '../x', '--description', 'd', '--pr', PR, '--checks', 'c', '--steps', s.steps] });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /lower-case kebab/);
  const empty = write(s, ['--didnt-work', '']);
  assert.equal(empty.code, 1);
  assert.match(empty.stderr, /--didnt-work <file> is required/);
  const long = run(SCRIPT, { env: s.env, args: ['write', '--name', 'x', '--description', 'a'.repeat(1025), '--pr', PR, '--checks', 'c', '--steps', s.steps] });
  assert.equal(long.code, 1);
  assert.match(long.stderr, /at most 1024/);
  const flag = run(SCRIPT, { env: s.env, args: ['write', '--bogus', 'x'] });
  assert.equal(flag.code, 1);
  assert.match(flag.stderr, /^skill-drafts: .*bogus[\s\S]*usage: write/);
  assert.ok(!existsSync(s.drafts));
});

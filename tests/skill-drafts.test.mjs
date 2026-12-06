import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, isAbsolute } from 'node:path';
import { test } from 'node:test';
import { run, tempDir } from './helpers.mjs';

const SCRIPT = 'scripts/skill-drafts.mjs';
const PR = 'https://github.com/example/example-app/pull/12';

// A temp HOME and config, and a fake gh that answers `pr view` with the given state.
function setup(state = 'MERGED') {
  const home = tempDir();
  const cfg = join(home, 'cfg');
  const bin = join(home, 'bin');
  mkdirSync(bin, { recursive: true });
  const out = JSON.stringify({ state, mergedAt: state === 'MERGED' ? '2026-12-01T10:00:00Z' : null });
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho '${out}'\n`);
  chmodSync(join(bin, 'gh'), 0o755);
  const steps = join(home, 'steps.md');
  writeFileSync(steps, '1. Freeze the clock before the test.\n2. Restore it after.\n');
  const env = { HOME: home, CLAUDE_CONFIG_DIR: cfg, PATH: `${bin}:${process.env.PATH}` };
  return { home, cfg, env, steps, drafts: join(cfg, 'onscope', 'skill-drafts') };
}

const write = (s, extra = []) =>
  run(SCRIPT, { env: s.env, args: ['write', '--name', 'freeze-clock', '--description', 'a test that fails near midnight', '--pr', PR, '--checks', 'npm test on abc1234: 10 pass', '--steps', s.steps, ...extra] });
const inside = (root, p) => {
  const r = relative(root, p);
  return r === '' || (!r.startsWith('..') && !isAbsolute(r));
};

test('write puts a draft with its source where no session loads skills', () => {
  const s = setup();
  const r = write(s);
  assert.equal(r.code, 0, r.stderr);
  const file = join(s.drafts, 'freeze-clock', 'SKILL.md');
  const text = readFileSync(file, 'utf8');
  assert.match(text, /^---\nname: freeze-clock\ndescription: "a test that fails near midnight"\n---/);
  assert.match(text, /Freeze the clock/);
  assert.match(text, new RegExp(`- PR: ${PR} \\(merged 2026-12-01T10:00:00Z\\)`));
  assert.match(text, /- Checks: npm test on abc1234: 10 pass/);
  // Claude Code loads skills from <config>/skills, <project>/.claude/skills and a plugin's skills/ (installed plugins sit
  // under <config>/plugins); the draft is under none of them, and its folder path holds no `skills` segment.
  for (const root of [join(s.cfg, 'skills'), join(s.cfg, 'plugins'), join(s.home, '.claude', 'skills')]) assert.ok(!inside(root, file), `${file} is under ${root}`);
  assert.ok(!relative(s.cfg, file).split(/[\\/]/).includes('skills'));
});

test('write refuses a PR that is not merged, an existing draft and a credential', () => {
  const open = setup('OPEN');
  const r = write(open);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /not merged/);
  assert.ok(!existsSync(open.drafts));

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
});

test('list names a waiting draft; drop keeps it in .dropped and list skips it', () => {
  const s = setup();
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
  assert.ok(!existsSync(s.drafts));
});

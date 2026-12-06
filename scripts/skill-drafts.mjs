#!/usr/bin/env node
// Skill drafts (#657): a worker proposes a skill from merged work; the master adopts or drops it.
// A draft waits in <config>/onscope/skill-drafts/<name>/SKILL.md. Claude Code loads skills only from
// <config>/skills, <project>/.claude/skills and a plugin's skills/ folder, so no session loads a draft
// until the master's adopt step moves it into one of those. See docs/skill-drafts.md.
//
//   node scripts/skill-drafts.mjs write --name <kebab> --description "<cue>" --pr <url> --checks "<line>" --steps <file> [--didnt-work <file>]
//   node scripts/skill-drafts.mjs list
//   node scripts/skill-drafts.mjs adopt <name> --into <skills folder>
//   node scripts/skill-drafts.mjs drop <name>
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { configDir, dataDir, real, under } from './lib/paths.mjs';
import { hasCredential } from './lib/redact.mjs';

const draftsDir =() => join(dataDir(), 'skill-drafts');
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function fail(msg) {
  process.stderr.write(`skill-drafts: ${msg}\n`);
  process.exit(1);
}

const nameOf = (name) => (name && name.length <= 64 && NAME.test(name) ? name : fail(`a draft name is lower-case kebab, at most 64 characters; got "${name ?? ''}"`));
const oneLine = (text, what) => {
  const t = (text ?? '').trim();
  if (!t || /[\r\n]/.test(t)) fail(`--${what} is one non-empty line`);
  return t;
};
const readText = (file, what) => {
  if (!file) fail(`--${what} <file> is required`);
  try {
    const t = readFileSync(file, 'utf8').trim();
    if (!t) fail(`--${what} file ${file} is empty`);
    return t;
  } catch (err) {
    return fail(`cannot read --${what} file ${file}: ${err.code ?? err.message}`);
  }
};

// A check run carries `conclusion`, a commit status `state` (gh pr view --json statusCheckRollup, read 2026-12-06).
const PASSED = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);

// The PR must be merged with no failed or pending check: a draft is a verified trace of work that landed. A PR with
// no CI (a docs-only one) says so; the worker's own --checks line is kept beside it, labelled as stated.
function mergedPr(url) {
  if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(url ?? '')) fail(`--pr is a GitHub pull request URL; got "${url ?? ''}"`);
  const r = spawnSync('gh', ['pr', 'view', url, '--json', 'state,mergedAt,statusCheckRollup'], { encoding: 'utf8' });
  if (r.error || r.status !== 0) fail(`could not read ${url} with gh: ${(r.stderr || r.error?.message || '').trim()}`);
  let pr;
  try {
    pr = JSON.parse(r.stdout);
  } catch {
    fail(`gh printed no JSON for ${url}`);
  }
  if (pr.state !== 'MERGED' || !pr.mergedAt) fail(`${url} is ${pr.state ?? 'unknown'}, not merged: a draft comes only from merged work`);
  const checks = Array.isArray(pr.statusCheckRollup) ? pr.statusCheckRollup : [];
  const bad = checks.filter((c) => !PASSED.has(c?.conclusion || c?.state)).map((c) => `${c?.name || c?.context || '?'} ${c?.conclusion || c?.state || 'pending'}`);
  if (bad.length) fail(`${url} has checks that did not pass: ${bad.join(', ')}`);
  return { mergedAt: pr.mergedAt, ci: checks.length ? `${checks.length} checks passed` : 'none ran on the PR' };
}

function write(o) {
  const name = nameOf(o.name);
  const description = oneLine(o.description, 'description');
  // The Agent Skills format caps a description at 1024 characters.
  if (description.length > 1024) fail(`--description is ${description.length} characters; a skill's cue is at most 1024`);
  const checks = oneLine(o.checks, 'checks');
  const steps = readText(o.steps, 'steps');
  const didnt = o['didnt-work'] !== undefined ? readText(o['didnt-work'], 'didnt-work') : null;
  const dir = join(draftsDir(), name);
  if (existsSync(dir)) fail(`a draft named ${name} already waits at ${dir}: pick another name, or have the master adopt or drop it first`);
  const { mergedAt, ci } = mergedPr(o.pr);
  const text = [
    '---',
    `name: ${name}`,
    `description: ${JSON.stringify(description)}`,
    '---',
    '',
    `# ${name}`,
    '',
    '## Steps',
    steps,
    ...(didnt ? ['', "## What didn't work", didnt] : []),
    '',
    '## Source',
    `- Version: 1`,
    `- PR: ${o.pr} (merged ${mergedAt})`,
    `- CI: ${ci}`,
    `- Checks (as the worker stated): ${checks}`,
    `- Drafted: ${new Date().toISOString()}`,
    '',
  ].join('\n');
  if (hasCredential(text)) fail('the draft holds a credential-shaped string: take it out and write again');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, 'SKILL.md'), text, { flag: 'wx', mode: 0o600 });
  process.stdout.write(`draft ${name} written to ${join(dir, 'SKILL.md')}; no session loads it until the master adopts it\n`);
}

const drafts = () => (existsSync(draftsDir()) ? readdirSync(draftsDir(), { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.') && existsSync(join(draftsDir(), d.name, 'SKILL.md'))).map((d) => d.name).sort() : []);

function list() {
  const names = drafts();
  if (!names.length) return process.stdout.write('no skill drafts wait\n');
  for (const n of names) {
    const text = readFileSync(join(draftsDir(), n, 'SKILL.md'), 'utf8');
    // Source is the last section; the worker's steps above it may hold a `- PR:` line of their own.
    const pr = [...text.matchAll(/^- PR: (\S+)/gm)].at(-1)?.[1] ?? '?';
    process.stdout.write(`${n}  ${pr}  ${join(draftsDir(), n, 'SKILL.md')}\n`);
  }
}

const draftDir = (name) => {
  const dir = join(draftsDir(), nameOf(name));
  if (!existsSync(join(dir, 'SKILL.md'))) fail(`no draft named ${name} in ${draftsDir()}`);
  return dir;
};

// Move a folder; across volumes rename fails, so copy to a temp name beside the target, rename that into place (a
// failed copy leaves no half skill at the target), then remove the draft.
function move(from, to) {
  try {
    renameSync(from, to);
  } catch (err) {
    if (err.code !== 'EXDEV') fail(`could not move ${from} to ${to}: ${err.code ?? err.message}`);
    const tmp = `${to}.moving-${process.pid}`;
    try {
      cpSync(from, tmp, { recursive: true, errorOnExist: true, force: false });
      renameSync(tmp, to);
    } catch (e) {
      rmSync(tmp, { recursive: true, force: true });
      fail(`could not copy ${from} to ${to}: ${e.code ?? e.message}`);
    }
    rmSync(from, { recursive: true });
  }
}

function adopt(name, into) {
  const from = draftDir(name);
  if (!into || !isAbsolute(into)) fail('--into <skills folder> is an absolute path, such as <repo>/.claude/skills in a worker worktree');
  if (under(real(into), real(draftsDir()))) fail(`--into ${into} is inside the drafts folder`);
  // The user's own skills and plugins load in every session at once, with no branch or PR: adopt goes to a repo.
  for (const live of ['skills', 'plugins']) if (under(real(into), real(join(configDir(), live)))) fail(`--into ${into} loads in every session with no PR: adopt into <repo>/.claude/skills in a worktree`);
  // Only a project's skills folder, read where any link leads: this stops a mistake (a repo root, a typo), not a
  // worker steered to pass another project's folder.
  if (!real(into).endsWith(sep + join('.claude', 'skills'))) fail(`--into ${into} is not a project's .claude/skills folder: adopt into <repo>/.claude/skills in a worktree`);
  const to = join(resolve(into), name);
  if (existsSync(to)) fail(`${to} exists: adopt never overwrites a skill; drop the draft or rename it`);
  mkdirSync(resolve(into), { recursive: true });
  move(from, to);
  process.stdout.write(`adopted ${name}: moved to ${to}; commit it on a branch and open a PR as usual\n`);
}

function drop(name) {
  const from = draftDir(name);
  const bin = join(draftsDir(), '.dropped');
  mkdirSync(bin, { recursive: true, mode: 0o700 });
  const to = join(bin, `${name}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  move(from, to);
  process.stdout.write(`dropped ${name}: kept at ${to} (move it back to undo)\n`);
}

const USAGE = 'usage: write --name <kebab> --description "<cue>" --pr <url> --checks "<line>" --steps <file> [--didnt-work <file>] | list | adopt <name> --into <skills folder> | drop <name>';
let o, p;
try {
  ({ values: o, positionals: p } = parseArgs({
    allowPositionals: true,
    options: Object.fromEntries(['name', 'description', 'pr', 'checks', 'steps', 'didnt-work', 'into'].map((k) => [k, { type: 'string' }])),
  }));
} catch (err) {
  fail(`${err.message}\n${USAGE}`);
}
const cmd = p[0];
if (cmd === 'write') write(o);
else if (cmd === 'list') list();
else if (cmd === 'adopt') adopt(p[1], o.into);
else if (cmd === 'drop') drop(p[1]);
else fail(USAGE);

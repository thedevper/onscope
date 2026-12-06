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
import { isAbsolute, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { dataDir, real } from './lib/paths.mjs';
import { hasCredential } from './lib/redact.mjs';

export const draftsDir = () => join(dataDir(), 'skill-drafts');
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

// The PR must be merged: a draft is a verified trace of work that landed, never of work in review.
function mergedPr(url) {
  if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(url ?? '')) fail(`--pr is a GitHub pull request URL; got "${url ?? ''}"`);
  const r = spawnSync('gh', ['pr', 'view', url, '--json', 'state,mergedAt'], { encoding: 'utf8' });
  if (r.error || r.status !== 0) fail(`could not read ${url} with gh: ${(r.stderr || r.error?.message || '').trim()}`);
  let pr;
  try {
    pr = JSON.parse(r.stdout);
  } catch {
    fail(`gh printed no JSON for ${url}`);
  }
  if (pr.state !== 'MERGED' || !pr.mergedAt) fail(`${url} is ${pr.state ?? 'unknown'}, not merged: a draft comes only from merged work`);
  return pr.mergedAt;
}

function write(o) {
  const name = nameOf(o.name);
  const description = oneLine(o.description, 'description');
  const checks = oneLine(o.checks, 'checks');
  const steps = readText(o.steps, 'steps');
  const didnt = o['didnt-work'] ? readText(o['didnt-work'], 'didnt-work') : null;
  const dir = join(draftsDir(), name);
  if (existsSync(dir)) fail(`a draft named ${name} already waits at ${dir}: pick another name, or have the master adopt or drop it first`);
  const mergedAt = mergedPr(o.pr);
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
    `- Checks: ${checks}`,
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
    const pr = /^- PR: (\S+)/m.exec(text)?.[1] ?? '?';
    process.stdout.write(`${n}  ${pr}  ${join(draftsDir(), n, 'SKILL.md')}\n`);
  }
}

const draftDir = (name) => {
  const dir = join(draftsDir(), nameOf(name));
  if (!existsSync(join(dir, 'SKILL.md'))) fail(`no draft named ${name} in ${draftsDir()}`);
  return dir;
};

// Move a folder; across volumes rename fails, so copy and then remove the draft.
function move(from, to) {
  try {
    renameSync(from, to);
  } catch (err) {
    if (err.code !== 'EXDEV') throw err;
    cpSync(from, to, { recursive: true, errorOnExist: true, force: false });
    rmSync(from, { recursive: true });
  }
}

function adopt(name, into) {
  const from = draftDir(name);
  if (!into || !isAbsolute(into)) fail('--into <skills folder> is an absolute path, such as <repo>/.claude/skills in a worker worktree');
  const rel = relative(real(draftsDir()), real(into));
  if (!rel || (!rel.startsWith('..') && !isAbsolute(rel))) fail(`--into ${into} is inside the drafts folder`);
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

const { values: o, positionals: p } = parseArgs({
  allowPositionals: true,
  options: Object.fromEntries(['name', 'description', 'pr', 'checks', 'steps', 'didnt-work', 'into'].map((k) => [k, { type: 'string' }])),
});
const cmd = p[0];
if (cmd === 'write') write(o);
else if (cmd === 'list') list();
else if (cmd === 'adopt') adopt(p[1], o.into);
else if (cmd === 'drop') drop(p[1]);
else fail('usage: write --name <kebab> --description "<cue>" --pr <url> --checks "<line>" --steps <file> [--didnt-work <file>] | list | adopt <name> --into <skills folder> | drop <name>');

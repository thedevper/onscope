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
//   node scripts/skill-drafts.mjs retire [<skill>] [--from <skills folder>]   lists adopted skills due for retirement; removes nothing
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { configDir, dataDir, real, under } from './lib/paths.mjs';
import { hasCredential } from './lib/redact.mjs';
import { summary } from './lib/skill-usage.mjs';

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

// Caps (#657 slice 2): a SKILL.md is read whole into context, so the steps stay short; open drafts are the master's
// review queue, so the queue is bounded.
const MAX_LINES = 200;
const MAX_OPEN = 20;
// A description is a cue: it says when to use the skill, so it holds one of these words.
// Thai has no word breaks, so its cue words match as plain substrings (a heuristic: หลังคา also passes).
const CUE = /\b(when|whenever|before|after|if|while)\b|เมื่อ|ก่อน|หลัง|ถ้า|ใช้|สำหรับ|ตอนที่/i;
// Similarity to an existing skill: plain word overlap (Jaccard) of the lower-case words of at least 3 letters.
const NAME_NEAR = 0.6;
const DESC_NEAR = 0.3;
const words = (text) => new Set(text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);
const overlap = (a, b) => {
  let both = 0;
  for (const w of a) if (b.has(w)) both++;
  return a.size + b.size - both ? both / (a.size + b.size - both) : 0;
};
const frontmatter = (text) => /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)?.[1] ?? '';
const field = (fm, key) => {
  const m = new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(fm);
  let v = m?.[1]?.trim() ?? '';
  // A block scalar (`>` or `|`): its text is the indented lines under the key.
  if (/^[>|][+-]?$/.test(v)) {
    const body = [];
    for (const l of fm.slice(m.index + m[0].length).split(/\r?\n/).slice(1)) {
      if (l.trim() && !/^[ \t]/.test(l)) break;
      if (l.trim()) body.push(l.trim());
    }
    return body.join(' ');
  }
  try {
    return v.startsWith('"') ? JSON.parse(v) : v.replace(/^'(.*)'$/, '$1');
  } catch {
    return v;
  }
};
const skillDirs = (root) => (existsSync(root) ? readdirSync(root, { withFileTypes: true }).filter((d) => (d.isDirectory() || d.isSymbolicLink()) && existsSync(join(root, d.name, 'SKILL.md'))).map((d) => join(root, d.name)) : []);

// The skills a session may already have: onscope's own, the user's, installed plugins' and the target repo's.
function existingSkills(repo) {
  const roots = [join(import.meta.dirname, '..', 'skills'), join(configDir(), 'skills'), join(resolve(repo), '.claude', 'skills')];
  try {
    const plugins = JSON.parse(readFileSync(join(configDir(), 'plugins', 'installed_plugins.json'), 'utf8')).plugins ?? {};
    for (const v of Object.values(plugins)) for (const e of Array.isArray(v) ? v : []) if (typeof e?.installPath === 'string') roots.push(join(e.installPath, 'skills'));
  } catch {}
  const seen = new Set();
  const found = [];
  for (const root of roots) {
    for (const dir of skillDirs(root)) {
      if (seen.has(real(dir))) continue;
      seen.add(real(dir));
      const fm = frontmatter(readFileSync(join(dir, 'SKILL.md'), 'utf8'));
      found.push({ name: field(fm, 'name') || dir.split(sep).at(-1), description: field(fm, 'description'), where: root });
    }
  }
  return found;
}

// Skills near a draft's name or description: a warning for the master to read, never a refusal.
function similar(name, description, repo) {
  const n = words(name.replace(/-/g, ' '));
  const d = words(description);
  return existingSkills(repo)
    .map((s) => ({ ...s, name_score: overlap(n, words(s.name.replace(/-/g, ' '))), desc_score: overlap(d, words(s.description)) }))
    .filter((s) => s.name_score >= NAME_NEAR || s.desc_score >= DESC_NEAR)
    .map((s) => `${s.name} (${s.where}; name ${Math.round(s.name_score * 100)}%, description ${Math.round(s.desc_score * 100)}% alike)`);
}

function write(o) {
  const name = nameOf(o.name);
  const description = oneLine(o.description, 'description');
  // The Agent Skills format caps a description at 1024 characters.
  if (description.length > 1024) fail(`--description is ${description.length} characters; a skill's cue is at most 1024`);
  if (!CUE.test(description)) fail('--description is a cue: it says when to use the skill (for example "when a test fails near midnight")');
  const checks = oneLine(o.checks, 'checks');
  const steps = readText(o.steps, 'steps');
  const didnt = o['didnt-work'] !== undefined ? readText(o['didnt-work'], 'didnt-work') : null;
  const lines = steps.split('\n').length + (didnt ? didnt.split('\n').length : 0);
  if (lines > MAX_LINES) fail(`the steps and what didn't work are ${lines} lines; a draft is at most ${MAX_LINES}: keep the procedure, drop the story`);
  const dir = join(draftsDir(), name);
  if (existsSync(dir)) fail(`a draft named ${name} already waits at ${dir}: pick another name, or have the master adopt or drop it first`);
  if (drafts().length >= MAX_OPEN) fail(`${MAX_OPEN} drafts already wait: the master adopts or drops some first`);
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
  for (const s of similar(name, description, o.repo ?? process.cwd())) process.stderr.write(`skill-drafts: warning: near an existing skill: ${s}; the master reads it before adopting\n`);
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
    const fm = frontmatter(text);
    for (const s of similar(field(fm, 'name') || n, field(fm, 'description'), o.repo ?? process.cwd())) process.stdout.write(`  warning: near an existing skill: ${s}\n`);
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
  // Mark the skill's frontmatter with where it came from, so `retire` can find it later.
  const file = join(to, 'SKILL.md');
  const text = readFileSync(file, 'utf8');
  const pr = [...text.matchAll(/^- PR: (\S+)/gm)].at(-1)?.[1];
  const version = [...text.matchAll(/^- Version: (\d+)/gm)].at(-1)?.[1] ?? '1';
  if (pr && /^---[ \t]*\r?\n/.test(text)) {
    writeFileSync(file, text.replace(/\r?\n---[ \t]*(?:\r?\n)/, `\nsource-pr: ${pr}\nsource-version: ${version}\nadopted: ${new Date().toISOString().slice(0, 10)}\n---\n`));
  }
  process.stdout.write(`adopted ${name}: moved to ${to}; commit it on a branch and open a PR as usual\n`);
}

// Listing only (rule 7): an adopted skill is due for retirement when no run of it was logged in 30 days, or when it has
// the highest correction rate among adopted skills with at least 10 known runs. Removal stays a reviewed PR.
const RETIRE_DAYS = 30;
const RETIRE_RUNS = 10;
function retire(only, from) {
  const root = from ?? join(process.cwd(), '.claude', 'skills');
  if (from !== undefined && !isAbsolute(from)) fail('--from <skills folder> is an absolute path');
  if (!existsSync(root) || !statSync(root).isDirectory()) fail(`${root} is not a skills folder that exists: pass --from <repo>/.claude/skills, or run in a repo that has one`);
  const adopted = skillDirs(root)
    .map((dir) => ({ name: dir.split(sep).at(-1), fm: frontmatter(readFileSync(join(dir, 'SKILL.md'), 'utf8')) }))
    .filter((s) => field(s.fm, 'source-pr'))
    .map((s) => ({ name: s.name, pr: field(s.fm, 'source-pr'), version: field(s.fm, 'source-version'), adopted: field(s.fm, 'adopted') }));
  if (only && !adopted.some((s) => s.name === only)) fail(`${only} is not an adopted skill in ${root} (its frontmatter has no source-pr)`);
  const now = new Date();
  const recent = summary({ since: new Date(now - RETIRE_DAYS * 864e5), settle: false }).skills;
  const all = summary({ settle: false }).skills;
  // A repo or user skill is logged under its bare name (skill-usage's skillSource: no `plugin:` prefix means local);
  // `plugin:name` is another skill and never counts.
  const of = (table, name) => (table[name] ? [table[name]] : []);
  const sum = (rows, k) => rows.reduce((n, r) => n + r[k], 0);
  // The highest rate is among all adopted skills, so a single-skill ask answers the same as the full list.
  const rows = adopted.map((s) => {
    const day = Date.parse(s.adopted);
    const old = !Number.isNaN(day) && now - day >= RETIRE_DAYS * 864e5;
    const known = sum(of(all, s.name), 'known');
    return { ...s, never: old && sum(of(recent, s.name), 'runs') === 0, known, rate: known >= RETIRE_RUNS ? sum(of(all, s.name), 'corrections') / known : null };
  });
  // "Highest" compares skills: one rated skill has nobody to be higher than.
  const top = rows.filter((r) => r.rate !== null).length > 1 ? Math.max(0, ...rows.map((r) => r.rate ?? 0)) : 0;
  const due = rows.map((r) => ({ ...r, why: [r.never && `no run in ${RETIRE_DAYS} days`, r.rate && r.rate === top && `highest correction rate ${Math.round(r.rate * 100)}% over ${r.known} runs`].filter(Boolean) })).filter((r) => r.why.length && (!only || r.name === only));
  if (!due.length) return process.stdout.write(only ? `${only}: not due for retirement\n` : 'no adopted skill is due for retirement\n');
  for (const r of due) process.stdout.write(`${r.name}  ${r.pr} v${r.version}  ${r.why.join('; ')}\n`);
  process.stdout.write('listing only: retire a skill by a reviewed PR that removes its folder\n');
}

function drop(name) {
  const from = draftDir(name);
  const bin = join(draftsDir(), '.dropped');
  mkdirSync(bin, { recursive: true, mode: 0o700 });
  const to = join(bin, `${name}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  move(from, to);
  process.stdout.write(`dropped ${name}: kept at ${to} (move it back to undo)\n`);
}

const USAGE = 'usage: write --name <kebab> --description "<cue>" --pr <url> --checks "<line>" --steps <file> [--didnt-work <file>] [--repo <dir>] | list [--repo <dir>] | adopt <name> --into <skills folder> | drop <name> | retire [<skill>] [--from <skills folder>]';
let o, p;
try {
  ({ values: o, positionals: p } = parseArgs({
    allowPositionals: true,
    options: Object.fromEntries(['name', 'description', 'pr', 'checks', 'steps', 'didnt-work', 'into', 'repo', 'from'].map((k) => [k, { type: 'string' }])),
  }));
} catch (err) {
  fail(`${err.message}\n${USAGE}`);
}
const cmd = p[0];
if (cmd === 'write') write(o);
else if (cmd === 'list') list();
else if (cmd === 'adopt') adopt(p[1], o.into);
else if (cmd === 'drop') drop(p[1]);
else if (cmd === 'retire') retire(p[1], o.from);
else fail(USAGE);

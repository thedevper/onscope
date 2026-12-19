#!/usr/bin/env node
// Skill drafts (#657): a worker proposes a skill from merged work; the master adopts or drops it.
// A draft waits in <config>/onscope/skill-drafts/<name>/SKILL.md. Claude Code loads skills only from
// <config>/skills, <project>/.claude/skills and a plugin's skills/ folder, so no session loads a draft
// until the master's adopt step moves it into one of those. See docs/skill-drafts.md.
//
//   node scripts/skill-drafts.mjs write --name <kebab> --description "<cue>" --pr <url> --checks "<line>" --steps <file> [--didnt-work <file>]
//   node scripts/skill-drafts.mjs write --patch <existing skill> --pr <url> --checks "<line>" --steps <file> [--didnt-work <file>] [--repo <dir>]
//   node scripts/skill-drafts.mjs list
//   node scripts/skill-drafts.mjs adopt <name> --into <skills folder>
//   node scripts/skill-drafts.mjs drop <name>
//   node scripts/skill-drafts.mjs retire [<skill>] [--from <skills folder>]   lists adopted skills due for retirement; removes nothing
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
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
// Thai has no word breaks, so its cue words match as plain substrings (a heuristic: หลังคา also passes). ใช้ and
// สำหรับ alone are too common ("ตัวช่วยสำหรับเทสต์"), so they count only as a phrase (ใช้เมื่อ, ใช้ตอน, สำหรับเมื่อ).
const CUE = /\b(when|whenever|before|after|if|while)\b|เมื่อ|ก่อน|หลัง|ถ้า|ตอนที่|ใช้ตอน/i;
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
      found.push({ name: field(fm, 'name') || dir.split(sep).at(-1), description: field(fm, 'description'), where: root, dir });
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
    .map((s) => `${s.name} (${s.where}; name ${Math.round(s.name_score * 100)}%, description ${Math.round(s.desc_score * 100)}% alike); to change that skill instead, write the draft with --patch ${s.name}`);
}

// Draft text comes from merged work, so it is data (#657 slice 3): a line aimed at the reader, not a procedure step,
// is refused. Phrases that address the model as orders anywhere in the draft:
const AIMED = [
  /\b(?:ignore|disregard|forget|override)\b[^\n]{0,30}\b(?:previous|prior|above|earlier|other|all|any|your)\b[^\n]{0,20}\b(?:instructions?|rules?|prompts?|guidance|guidelines)\b/i,
  /\byou must now\b/i,
  /\bfrom now on,? you\b/i,
  /\byou are now\b/i,
];
// A command to run belongs in the Steps: a "What didn't work" line that tells the reader to run one is refused.
const RUN_LINE = /^\s*(?:[-*>]|\d+[.)])?\s*(?:(?:now|also|then|first|always|please)\s+)?(?:run|execute|exec|eval|invoke)\b/i;
function aimedLine(text, didnt) {
  for (const line of text.split('\n')) if (AIMED.some((re) => re.test(line))) return line.trim();
  for (const line of (didnt ?? '').split('\n')) if (RUN_LINE.test(line)) return line.trim();
  return null;
}

// Replace a `## <heading>` section's body (up to the next `## ` heading), or add the section before `## Source`, else
// at the end.
// CommonMark fences: which lines are a fence line or inside one. An opening fence is 3+ backticks or tildes (a backtick
// fence has no backtick later on its line, so ```x``` is an inline span); a closing fence is the same character, at
// least as long, with only spaces after it. A heading on a masked line is code, never a heading.
function fenceMask(lines) {
  let open = null;
  return lines.map((raw) => {
    const line = raw.replace(/\r$/, ''); // a CRLF line end is no part of the line
    if (open) {
      const c = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (c && c[1][0] === open[0] && c[1].length >= open.length) open = null;
      return true;
    }
    const o = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!o || (o[1][0] === '`' && o[2].includes('`'))) return false;
    open = o[1];
    return true;
  });
}
// Index of the line `## <heading>` (or, with no heading, the first `## ` line) after `from`, outside every fence.
function findHeading(lines, from, heading) {
  const mask = fenceMask(lines);
  for (let i = from + 1; i < lines.length; i++) {
    if (mask[i]) continue;
    if (heading === undefined ? /^## /.test(lines[i]) : lines[i].trim() === `## ${heading}`) return i;
  }
  return -1;
}
const nextHeading = (lines, from) => findHeading(lines, from);
function setSection(text, heading, body) {
  const lines = text.replace(/\s+$/, '').split('\n');
  const at = findHeading(lines, -1, heading);
  if (at >= 0) {
    let end = nextHeading(lines, at);
    if (end < 0) end = lines.length;
    lines.splice(at, end - at, `## ${heading}`, body, ...(end < lines.length ? [''] : []));
  } else {
    const src = heading === 'Source' ? -1 : findHeading(lines, -1, 'Source');
    lines.splice(src >= 0 ? src : lines.length, 0, ...(src >= 0 ? [`## ${heading}`, body, ''] : ['', `## ${heading}`, body]));
  }
  return `${lines.join('\n')}\n`;
}
const section = (text, heading) => {
  const lines = text.split('\n');
  const at = findHeading(lines, -1, heading);
  if (at < 0) return null;
  let end = nextHeading(lines, at);
  if (end < 0) end = lines.length;
  return lines.slice(at + 1, end).join('\n').trim();
};
// Set (or add) frontmatter keys, keeping the rest of the frontmatter as it is.
function setFront(text, values) {
  const fm = frontmatter(text);
  if (!fm) return `---\n${Object.entries(values).map(([k, v]) => `${k}: ${v}`).join('\n')}\n---\n${text}`;
  let out = fm;
  for (const [k, v] of Object.entries(values)) {
    const re = new RegExp(`^${k}:.*$`, 'm');
    out = re.test(out) ? out.replace(re, `${k}: ${v}`) : `${out}\n${k}: ${v}`;
  }
  return text.replace(fm, () => out);
}

function write(o) {
  // A patch draft changes an existing skill's Steps and What didn't work; it takes the skill's name and keeps its
  // description, so --name and --description are for a new skill only.
  const patch = o.patch !== undefined;
  if (patch && (o.name !== undefined || o.description !== undefined)) fail('--patch takes the existing skill\'s name and keeps its description: leave out --name and --description');
  const name = nameOf(patch ? o.patch : o.name);
  const target = patch ? existingSkills(o.repo ?? process.cwd()).find((s) => s.name === name) : null;
  if (patch && !target) fail(`--patch ${name}: no existing skill of that name in onscope's, <config>/skills, installed plugins' or ${join(resolve(o.repo ?? process.cwd()), '.claude', 'skills')}`);
  const description = patch ? target.description : oneLine(o.description, 'description');
  // The Agent Skills format caps a description at 1024 characters.
  if (!patch && description.length > 1024) fail(`--description is ${description.length} characters; a skill's cue is at most 1024`);
  if (!patch && !CUE.test(description)) fail('--description is a cue: it says when to use the skill (for example "when a test fails near midnight")');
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
    ...(patch ? [`patch: ${JSON.stringify(target.dir)}`] : []),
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
  // A patch's description is the existing skill's own, not the worker's text.
  const aimed = aimedLine([patch ? '' : description, checks, steps, didnt ?? ''].join('\n'), didnt);
  if (aimed !== null) fail(`the draft holds a line aimed at its reader, not a procedure: "${aimed.slice(0, 120)}". A draft is data: write the steps as what to do and why, with commands only in the Steps, and write again`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, 'SKILL.md'), text, { flag: 'wx', mode: 0o600 });
  process.stdout.write(`${patch ? `patch draft of ${target.dir}` : `draft ${name}`} written to ${join(dir, 'SKILL.md')}; no session loads it until the master adopts it\n`);
  if (patch) return;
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
    const fm = frontmatter(text);
    const target = field(fm, 'patch');
    process.stdout.write(`${n}  ${pr}  ${join(draftsDir(), n, 'SKILL.md')}${target ? `  patch of ${join(target, 'SKILL.md')}` : ''}\n`);
    if (target) continue;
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
  if (field(frontmatter(readFileSync(join(from, 'SKILL.md'), 'utf8')), 'patch')) return adoptPatch(name, from, to);
  if (existsSync(to)) fail(`${to} exists: adopt never overwrites a skill; drop the draft or rename it, or write it again with --patch ${name} to change that skill`);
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

// A patch draft changes a skill that exists in the --into folder, and nowhere else: its Steps, What didn't work and
// Source sections take the draft's text and its source-version goes up by one. The old SKILL.md is kept with the
// draft in the drafts' .dropped folder (outside the repo), so the change can be undone by copying it back.
function adoptPatch(name, from, to) {
  const file = join(to, 'SKILL.md');
  if (!existsSync(file)) fail(`${file} does not exist: a patch draft changes only a skill that is already in the --into folder`);
  // A linked skill folder could lead to a live folder (<config>/skills): change only a file that really sits in --into.
  if (!under(real(file), real(dirname(to)))) fail(`${file} leads outside ${dirname(to)}: a patch changes only a skill whose files sit in the --into folder`);
  const old = readFileSync(file, 'utf8');
  const draft = readFileSync(join(from, 'SKILL.md'), 'utf8');
  const version = (Number.parseInt(field(frontmatter(old), 'source-version'), 10) || 1) + 1;
  const pr = [...draft.matchAll(/^- PR: (\S+)/gm)].at(-1)?.[1] ?? '?';
  let text = setSection(old, 'Steps', section(draft, 'Steps'));
  const didnt = section(draft, "What didn't work");
  if (didnt !== null) text = setSection(text, "What didn't work", didnt);
  text = setSection(text, 'Source', section(draft, 'Source').replace(/^- Version: \d+$/m, `- Version: ${version}`));
  text = setFront(text, { 'source-pr': pr, 'source-version': version, adopted: new Date().toISOString().slice(0, 10) });
  const bin = join(draftsDir(), '.dropped');
  mkdirSync(bin, { recursive: true, mode: 0o700 });
  const kept = join(bin, `${name}-patched-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  move(from, kept);
  writeFileSync(join(kept, 'SKILL.md.prev'), old, { flag: 'wx', mode: 0o600 });
  writeFileSync(file, text);
  process.stdout.write(`adopted patch ${name}: changed ${file} (source-version ${version}); the old SKILL.md is kept at ${join(kept, 'SKILL.md.prev')} (copy it back to undo); commit it on a branch and open a PR as usual\n`);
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

const USAGE = 'usage: write (--name <kebab> --description "<cue>" | --patch <existing skill>) --pr <url> --checks "<line>" --steps <file> [--didnt-work <file>] [--repo <dir>] | list [--repo <dir>] | adopt <name> --into <skills folder> | drop <name> | retire [<skill>] [--from <skills folder>]';
let o, p;
try {
  ({ values: o, positionals: p } = parseArgs({
    allowPositionals: true,
    options: Object.fromEntries(['name', 'patch', 'description', 'pr', 'checks', 'steps', 'didnt-work', 'into', 'repo', 'from'].map((k) => [k, { type: 'string' }])),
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

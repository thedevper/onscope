// A role plugin's connection points with onscope (docs/formats.md, "Role file"): worker.mjs --role <role> reads
// the onscope-role.json of the installed, enabled plugin that declares that role, and puts what it declares into the
// worker's brief: (1) its skills and rules, (2) its own done-check, (3) its own review questions. The fourth point,
// (4) recommend, names the role's own recommend catalog; scripts/recommend.mjs reads it (scripts/lib/recommend-catalog.mjs).
// Each point carries its own version (v). This onscope reads each point up to the version in POINTS; a newer one, or a
// point it does not know, is skipped with a note, so a newer role works with an older onscope and the other way round.
// Nothing in a role plugin reads this file: without onscope the role file is inert and the plugin works alone.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { readJson } from '../../../../scripts/lib/io.mjs';
import { real, under } from '../../../../scripts/lib/paths.mjs';
import { quiet } from '../../../../scripts/lib/sessions.mjs';
import { quote } from '../../../../scripts/lib/quote.mjs';
import { catalogItems, pluginOn, readRecommend, RECOMMEND_V, ROLE_FILE } from '../../../../scripts/lib/recommend-catalog.mjs';

export { catalogItems, pluginOn, ROLE_FILE };

// The highest version of each point this onscope reads.
export const POINTS = { brief: 1, doneCheck: 1, review: 1, recommend: RECOMMEND_V };
const RULES_MAX = 8000;
const LINE_MAX = 400;
const QUESTIONS_MAX = 10;
const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

// The run command sits in a code span in the brief, so a backtick would break it.
const noTick = (v, what) => {
  if (v.includes('`')) throw new Error(`${what} must not hold a backtick`);
  return v;
};
const line = (v, what) => {
  if (typeof v !== 'string' || !v.trim() || v.length > LINE_MAX || /[\r\n]/.test(v)) throw new Error(`${what} must be one line of 1 to ${LINE_MAX} characters`);
  return v.trim();
};

// The plugins installed for this user (or this repo) and not turned off, that hold a role file for `role`.
// `plugins` is installed_plugins.json's map; `on(id)` returns the entry that loads here, or nothing.
export function findRole(role, plugins, on) {
  if (!NAME.test(role ?? '')) throw new Error('--role must be lowercase letters, digits and dashes, at most 40');
  const declared = [];
  let found;
  for (const id of Object.keys(plugins ?? {})) {
    const e = on(id);
    if (typeof e?.installPath !== 'string') continue;
    let file;
    try {
      file = JSON.parse(readFileSync(join(e.installPath, ROLE_FILE), 'utf8'));
    } catch {
      continue; // no role file (a plugin that is no role), or one that cannot be read: not this role
    }
    if (file?.role === role) {
      // Two plugins on one role: the first listed is read, and the start line names the other.
      if (found) found.also.push(id);
      else found = { id, dir: e.installPath, version: typeof e.version === 'string' ? e.version : '', file, also: [] };
    } else if (typeof file?.role === 'string') declared.push(file.role);
  }
  if (found) return found;
  const others = declared.length ? ` (installed roles: ${[...new Set(declared)].join(', ')})` : '';
  throw new Error(`no installed and enabled plugin declares the role ${role} in its ${ROLE_FILE}${others}: install the plugin that has it (for an onscope role: claude plugin install ${role}@onscope) or start without --role`);
}

// What onscope reads of one role file: { role, plugin, version, brief, doneCheck, review, notes }. A point at a
// version this onscope reads but in a shape it cannot take is an error (the role plugin's bug, said at the start).
// `repo`, the worker's repo, is where a done-check's appliesWhen is looked up; without it the check is kept.
export function readRole({ id, dir, version, file, also = [] }, repo) {
  if (!file || typeof file !== 'object' || Array.isArray(file)) throw new Error(`${ROLE_FILE} of ${id} is not a JSON object`);
  const plugin = id.split('@')[0];
  const notes = also.map((other) => `${other} declares the role ${file.role} too: ${id} was read`);
  const out = { role: file.role, id, plugin, version, notes };
  for (const key of Object.keys(file)) {
    if (key === 'role' || key.startsWith('$')) continue;
    if (!Object.hasOwn(POINTS, key)) {
      notes.push(`point ${key} is not one this onscope knows: skipped (update onscope to use it)`);
      continue;
    }
    const p = file[key];
    if (key === 'recommend') {
      // Never fatal: a catalog the recommend skill cannot take only leaves the role's items out of it.
      const got = readRecommend(p, dir, id);
      if (got.note) notes.push(got.note);
      else out.recommend = { catalog: got.catalog, items: got.items.length };
      continue;
    }
    if (!p || typeof p !== 'object' || !Number.isInteger(p.v) || p.v < 1) throw new Error(`${ROLE_FILE} of ${id}: point ${key} needs a version, "v": 1 or more`);
    if (p.v > POINTS[key]) {
      notes.push(`point ${key} is version ${p.v}, newer than this onscope reads (${POINTS[key]}): skipped (update onscope to use it)`);
      continue;
    }
    const where = `${ROLE_FILE} of ${id}: ${key}`;
    if (key === 'brief') out.brief = briefPoint(p, dir, plugin, where, notes);
    if (key === 'doneCheck') {
      out.doneCheck = donePoint(p, dir, where);
      const missing = repo === undefined ? '' : notApplicable(out.doneCheck.appliesWhen, repo);
      if (missing) {
        out.doneCheck.notApplicable = missing;
        notes.push(`doneCheck not applicable: the repo has none of ${missing}`);
      }
    }
    if (key === 'review') out.review = reviewPoint(p, where);
  }
  return out;
}

function briefPoint(p, dir, plugin, where, notes) {
  const skills = [];
  if (p.skills !== undefined && !Array.isArray(p.skills)) throw new Error(`${where}.skills must be a list of skill folder names`);
  for (const s of p.skills ?? []) {
    if (typeof s !== 'string' || !NAME.test(s)) throw new Error(`${where}.skills holds "${String(s).slice(0, 40)}", not a skill folder name`);
    try {
      statSync(join(dir, 'skills', s, 'SKILL.md'));
      skills.push(`${plugin}:${s}`);
    } catch {
      notes.push(`skill ${s} is named but ${plugin} has no skills/${s}/SKILL.md: left out of the brief`);
    }
  }
  let rules = '';
  if (p.rules !== undefined) {
    if (typeof p.rules !== 'string' || isAbsolute(p.rules)) throw new Error(`${where}.rules must be a path inside the plugin`);
    // Read through its real path, which must stay inside the plugin's own folder (no ../ or link out of it).
    const file = real(join(dir, p.rules));
    const root = real(dir);
    if (file === root || !under(file, root)) throw new Error(`${where}.rules: ${p.rules} is outside the plugin`);
    if (!existsSync(file)) throw new Error(`${where}.rules: ${p.rules} is not there`);
    if (!statSync(file).isFile()) throw new Error(`${where}.rules: ${p.rules} is not a file`);
    if (statSync(file).size > RULES_MAX) throw new Error(`${where}.rules: ${p.rules} is over ${RULES_MAX} bytes`);
    rules = readFileSync(file, 'utf8').trim();
  }
  return { skills, rules };
}

function donePoint(p, dir, where) {
  if (typeof p.blocks !== 'boolean') throw new Error(`${where}.blocks must be true (a failure means not done) or false (report only)`);
  const fill = (s) => s.replaceAll('{{plugin}}', quote(dir));
  return {
    run: fill(noTick(line(p.run, `${where}.run`), `${where}.run`)),
    pass: p.pass === undefined ? '' : line(p.pass, `${where}.pass`),
    blocks: p.blocks,
    onFail: p.onFail === undefined ? '' : fill(line(p.onFail, `${where}.onFail`)),
    appliesWhen: p.appliesWhen === undefined ? [] : appliesWhen(p.appliesWhen, `${where}.appliesWhen`),
  };
}

// appliesWhen: what a repo holds when it is the kind the role's check tests (#311): a path inside the repo, or
// npm:<script> for a script in its package.json. The check goes into the brief when any one is there.
const SCRIPT = /^npm:([\w:.-]{1,60})$/;
const APPLIES_MAX = 10;
function appliesWhen(list, where) {
  if (!Array.isArray(list) || !list.length || list.length > APPLIES_MAX) throw new Error(`${where} must list 1 to ${APPLIES_MAX} paths or npm:<script> names`);
  return list.map((v, i) => {
    const s = noTick(line(v, `${where}[${i}]`), `${where}[${i}]`);
    if (!SCRIPT.test(s) && (s.startsWith('npm:') || isAbsolute(s) || s.split(/[\\/]/).includes('..'))) throw new Error(`${where}[${i}] must be a path inside the repo or npm:<script>`);
    return s;
  });
}

// '' when the repo holds one of `list` (or the list is empty, or the repo folder is not there to read: the check is
// kept); else the list in words, for the brief's reason.
function notApplicable(list, repo) {
  if (!list.length || !existsSync(repo)) return '';
  // No package.json, or one that cannot be read: no scripts.
  const scripts = quiet(() => readJson(join(repo, 'package.json'))?.scripts, {});
  const script = (v) => SCRIPT.exec(v)?.[1];
  const has = (v) => (script(v) ? typeof scripts[script(v)] === 'string' : existsSync(join(repo, v)));
  if (list.some(has)) return '';
  return list.map((v) => (script(v) ? `a \`${script(v)}\` script in package.json` : `\`${v}\``)).join(', ');
}

function reviewPoint(p, where) {
  if (!Array.isArray(p.questions) || !p.questions.length || p.questions.length > QUESTIONS_MAX) throw new Error(`${where}.questions must list 1 to ${QUESTIONS_MAX} questions`);
  return { questions: p.questions.map((q, i) => line(q, `${where}.questions[${i}]`)) };
}

const tick = (s) => s.map((x) => `\`${x}\``).join(', ');
const invokeLine = (skills) => `**Before your first edit,** invoke ${skills.length > 1 ? 'each of these skills' : 'the skill'} ${tick(skills)} with the Skill tool, and work by it.`;
// The brief's role part for a start without --role: each installed role that fits the repo, `{...readRole(), why}`
// (worker.mjs fitRoles), named as skills to invoke first. Empty when none fits or none is installed.
export function fittedRoleBrief(roles) {
  const skills = roles.flatMap((r) => r.brief?.skills ?? []);
  if (!skills.length) return '';
  const what = roles.filter((r) => r.brief?.skills.length).map((r) => `${r.why} (${r.role}, from the ${r.plugin} plugin)`).join(', ');
  return `**Role that fits this repo:** it holds ${what}. ${invokeLine(skills)}`;
}
// The brief's role part ({{role}} in brief.md): empty when the worker has no role.
export function roleBrief(r) {
  if (!r) return '';
  const from = `the ${r.plugin} plugin${r.version ? ` ${r.version}` : ''}`;
  const out = [`**Role: ${r.role}** (from ${from}).${r.brief?.skills.length ? ` Use its skills: ${r.brief.skills.join(', ')}.` : ''}`];
  // A role only named was not followed (2026-11-19): the Skill tool call comes before the first edit.
  if (r.brief?.skills.length) out.push(invokeLine(r.brief.skills));
  if (r.brief?.rules) out.push(r.brief.rules);
  const d = r.doneCheck;
  if (d) {
    const pass = d.pass ? ` It passes when ${d.pass}.` : '';
    const fail = d.onFail ? ` On a failure: ${d.onFail}.` : '';
    const weight = d.blocks
      ? 'It is part of done: a failure means not done.'
      : 'It is report-only: a failure never holds the PR, the merge or your report; report its result beside the done-check, as it is.';
    const check = `\`${d.run}\`, on the PR head.${pass}${fail} ${weight}`;
    // Read in the repo when the worker starts: a change that adds one of the markers makes it apply after all.
    out.push(d.notApplicable
      ? `**Role done-check (${r.role}):** not applicable in this repo: it has none of ${d.notApplicable}, so it is not the kind of repo the ${r.role} check tests. Skip it and say "role done-check: not applicable" in your report. Only if your change adds one of them, it applies: ${check}`
      : `**Role done-check (${r.role}):** ${check}`);
  }
  if (r.review) out.push(`**Role review questions (${r.role}):** when you run the review skill, pass these to the review lens (its \`role\` lens) and ask them yourself too: ${r.review.questions.map((q, i) => `${i + 1}. ${q}`).join(' ')}`);
  return out.join('\n');
}

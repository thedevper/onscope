// A repo's requirements as one set: qa/requirements.md and, beside it, qa/requirements/*.md, one file per feature, so
// two branches that each add criteria merge without a conflict. Each file is read by the caller's formats.mjs parser and
// the results are merged here; a repo with only qa/requirements.md reads exactly as that parser reads it. Kept byte-equal
// in qa (scripts/lib) and product (scripts/lib), so the parser comes in as an argument.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

// A feature file: directly in the folder, ending in .md, not a dot file.
const FEATURE = /^[^.\\/][^\\/]*\.md$/;
export const isRequirements = (p) => {
  const m = /(?:^|[\\/])qa[\\/]requirements(?:\.md|[\\/]([^\\/]+))$/.exec(p);
  return Boolean(m) && (m[1] === undefined || FEATURE.test(m[1]));
};
// A Markdown file in the folder that is not read: in a subfolder, or .MD in another case. Dot names are left alone.
export const isMisplaced = (p) => {
  const m = /(?:^|[\\/])qa[\\/]requirements[\\/](.+\.md)$/i.exec(p);
  return Boolean(m) && !FEATURE.test(m[1]) && !m[1].split(/[\\/]/).some((s) => s.startsWith('.'));
};
// The set a path belongs to is named by its main file, whether that file exists or not.
export const mainOf = (p) => p.replace(/(^|[\\/])qa([\\/])requirements[\\/].+\.md$/i, '$1qa$2requirements.md');

const isFile = (p) => existsSync(p) && statSync(p).isFile();
const folderOf = (main) => {
  const folder = main.replace(/\.md$/, '');
  return folder !== main && existsSync(folder) && statSync(folder).isDirectory() ? folder : null;
};

// The files of one set that are there, the main one first and then the feature files by name. `main` may be any
// requirements file a caller names (--file): its folder is its own name without .md.
export function requirementFiles(main) {
  const folder = folderOf(main);
  const features = folder ? readdirSync(folder).filter((f) => FEATURE.test(f)).sort().map((f) => join(folder, f)).filter(isFile) : [];
  return [...(isFile(main) ? [main] : []), ...features];
}

// The Markdown files of a set's folder that are skipped, each as a problem saying where it must go.
export function misplacedProblems(main) {
  const folder = folderOf(main);
  if (!folder) return [];
  const found = [];
  const walk = (under) => {
    for (const e of readdirSync(join(folder, ...under), { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      if (e.isDirectory()) walk([...under, e.name]);
      else if (/\.md$/i.test(e.name) && (under.length || !e.name.endsWith('.md'))) found.push([...under, e.name]);
    }
  };
  walk([]);
  const set = `qa/${basename(folder)}`;
  return found.map((parts) => `${set}/${parts.join('/')} is not read: a feature file sits directly in ${set}/ and ends in .md; move it to ${set}/${parts.join('-').replace(/\.md$/i, '.md')}`).sort();
}

// Every id a file holds, struck ones too (the parser returns only live criteria). Fenced code is an example.
export function allIds(text) {
  const ids = [];
  let fenced = false;
  let roles = false; // P<n> ids live only in the first ## Roles table, as the parser reads them
  let rolesSeen = false;
  const body = text.replace(/^﻿?---\r?\n[\s\S]*?\r?\n---\r?\n/, ''); // front matter holds no ids
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (fenced) continue;
    if (/^##\s/.test(line)) {
      roles = !rolesSeen && /^##\s+Roles\s*$/i.test(line);
      rolesSeen ||= roles;
    }
    const m = /^##\s+(R\d+)\s/.exec(line) ?? /^\s*[-*]\s+(?:\[[ xX]\]\s+)?(?:~~)?(AC\d+\.\d+)\b/.exec(line) ?? (roles ? /^\s*\|\s*(P\d+)\s/.exec(line) : null);
    if (m) ids.push(m[1]);
  }
  return ids;
}

const NONE = /^no requirements: /;

// How a file of the set is named in a message: qa/requirements.md, or qa/requirements/<file>.
const short = (f, main) => (f === main ? `qa/${basename(main)}` : `qa/${basename(dirname(f))}/${basename(f)}`);

// What only the whole set can say: an id (requirement, criterion or role action) or a ## Roles table in two files.
export function setProblems(parts) {
  const problems = [];
  const where = new Map();
  for (const p of parts) {
    for (const id of new Set(allIds(p.text))) {
      if (where.has(id)) problems.push(`${id} is used twice: in ${where.get(id)} and in ${p.name}`);
      else where.set(id, p.name);
    }
  }
  const tables = parts.filter((p) => p.data.matrix.roles.length);
  if (tables.length > 1) problems.push(`## Roles is in both ${tables[0].name} and ${tables[1].name}: one table holds every role and action`);
  return problems;
}

// What a feature file may not hold: a run setting, which only the main file is read for. `meta` is its front matter.
export const featureProblems = (meta) => (Object.keys(meta).some((k) => k !== 'qa-web') ? ['the front matter of a feature file holds only "qa-web: 1": the run settings go in qa/requirements.md'] : []);

// { data, problems, files, text } for the set whose main file is `main`; null when no file of it is there. `text` is
// the main file's own text ('' with none). With feature files, each problem names its file.
export function loadRequirements(main, parse) {
  const files = requirementFiles(main);
  const skipped = misplacedProblems(main);
  if (!files.length && !skipped.length) return null;
  const parts = files.map((file) => {
    const text = readFileSync(file, 'utf8');
    return { file, name: short(file, main), text, ...parse(text) };
  });
  const own = parts[0]?.file === main ? parts[0] : null;
  if (parts.length === 1 && own && !skipped.length) return { data: own.data, problems: own.problems, files, text: own.text };
  const requirements = parts.flatMap((p) => p.data.requirements);
  const problems = parts.flatMap((p) => [...p.problems.filter((x) => !NONE.test(x)), ...(p === own ? [] : featureProblems(p.data.meta))].map((x) => `${p.name}: ${x}`));
  if (!requirements.length) problems.push('no requirements: add at least one "## R1 <title>" heading');
  problems.push(...setProblems(parts), ...skipped);
  const table = parts.find((p) => p.data.matrix.roles.length) ?? parts[0] ?? parse('');
  const data = {
    meta: own ? own.data.meta : { 'qa-web': '1' },
    requirements,
    criteria: parts.flatMap((p) => p.data.criteria),
    matrix: table.data.matrix,
    vague: parts.flatMap((p) => p.data.vague),
  };
  return { data, problems, files, text: own?.text ?? '' };
}

// A role plugin's connection points with onscope (docs/formats.md, "Role file"): worker.mjs --role <role> reads
// the onscope-role.json of the installed, enabled plugin that declares that role, and puts what it declares into the
// worker's brief: (1) its skills and rules, (2) its own done-check, (3) its own review questions. The fourth point,
// (4) recommend, names the role's own recommend catalog; scripts/recommend.mjs reads it (scripts/lib/recommend-catalog.mjs).
// Each point carries its own version (v). This onscope reads each point up to the version in POINTS; a newer one, or a
// point it does not know, is skipped with a note, so a newer role works with an older onscope and the other way round.
// Nothing in a role plugin reads this file: without onscope the role file is inert and the plugin works alone.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { globsOf, ownsMatcher } from './globs.mjs';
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

// The role plugins merged on 2026-12-08: an old name given to --role is read as the new role, the surface it named kept
// for the brief, so old habits keep working; each start or --rebrief that reads an old name says so.
export const RENAMED = {
  'qa-web': ['qa', 'web'], 'qa-backend': ['qa', 'backend'], 'qa-app': ['qa', 'app'], 'qa-cli': ['qa', 'cli'],
  'dev-web': ['dev', 'web'], 'dev-backend': ['dev', 'backend'], 'dev-app': ['dev', 'app'],
  'po-pm': ['product', 'product'], 'ux-ui': ['product', 'design'],
};
// { role, surface, note } for a role name: the new role for an old name (with a note), else the name as given.
export function renamedRole(name) {
  if (!Object.hasOwn(RENAMED, name)) return { role: name };
  const [role, surface] = RENAMED[name];
  return { role, surface, note: `role ${name} is now role ${role} (surface ${surface}): read from the ${role} plugin; uninstall ${name}@onscope and install ${role}@onscope if it is missing` };
}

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
  // Other plugins the role's skills call (a domain role's finance plugins): a worker of this role keeps them on (#580).
  if (p.plugins !== undefined && (!Array.isArray(p.plugins) || p.plugins.some((n) => typeof n !== 'string' || !NAME.test(n)))) throw new Error(`${where}.plugins must be a list of plugin names`);
  return { skills, rules, plugins: p.plugins ?? [] };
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

// appliesWhen: what a repo holds when it is the kind the role's check tests (#311): a path inside the repo; a glob
// from the repo root in lib/globs.mjs's rule (`*.xcodeproj` at the root, `**/openapi.yaml` at any depth); npm:<script>
// for a script in its package.json; or dep:<package> for a dependency a manifest names (manifestDeps). The check goes
// into the brief when any one is there.
const SCRIPT = /^npm:([\w:.-]{1,60})$/;
const DEP = /^dep:(@?[\w~-][\w.~-]{0,99}(?:\/[\w~-][\w.~-]{0,99}){0,4})$/;
const APPLIES_MAX = 10;
function appliesWhen(list, where) {
  if (!Array.isArray(list) || !list.length || list.length > APPLIES_MAX) throw new Error(`${where} must list 1 to ${APPLIES_MAX} paths, globs, npm:<script> or dep:<package> names`);
  return list.map((v, i) => {
    const s = noTick(line(v, `${where}[${i}]`), `${where}[${i}]`);
    if (!SCRIPT.test(s) && !DEP.test(s) && (/^(npm|dep):/.test(s) || isAbsolute(s) || s.split(/[\\/]/).includes('..'))) throw new Error(`${where}[${i}] must be a path inside the repo or npm:<script> (or a glob, or dep:<package>)`);
    return s;
  });
}

// The repo's paths from its root, for globs and manifests. Dot folders and dependency or build folders are not
// entered, and the walk sees files up to 6 folders down and stops at a count, so a huge repo cannot hold up a worker's
// start. A walk cut off at the count is null: what it did not see may hold a marker, so the check is kept.
const SKIP = new Set(['node_modules', 'vendor', 'dist', 'build', 'target', 'Pods', 'venv', '__pycache__']);
function repoPaths(repo, depth = 6, max = 20000) {
  const out = [];
  let cut = false;
  const walk = (dir, rel, d) => {
    for (const e of quiet(() => readdirSync(dir, { withFileTypes: true }), [])) {
      if (out.length >= max) return void (cut = true);
      const p = rel ? `${rel}/${e.name}` : e.name;
      out.push(p);
      if (e.isDirectory() && d < depth && !e.name.startsWith('.') && !SKIP.has(e.name)) walk(join(dir, e.name), p, d + 1);
    }
  };
  walk(repo, '', 0);
  return cut ? null : out;
}

// The dependency names one manifest declares, read by line, not by a full parser: package.json's dependencies,
// devDependencies, peerDependencies and optionalDependencies; pubspec.yaml's keys under dependencies and
// dev_dependencies; go.mod's required module paths; pyproject.toml's PEP 621 dependencies and optional-dependencies,
// PEP 735 dependency-groups and Poetry's dependency tables, and a requirements*.txt line's name (many Django and
// FastAPI repos have only that), named as PEP 503 normalises them.
const MANIFEST = /(^|\/)(package\.json|pubspec\.yaml|go\.mod|pyproject\.toml|requirements[\w.-]*\.txt)$/;
const pep503 = (n) => n.toLowerCase().replace(/[-_.]+/g, '-');
function manifestDeps(file, text) {
  if (file.endsWith('.txt')) return [...text.matchAll(/^[ \t]*([A-Za-z0-9][\w.-]*)/gm)].map((m) => pep503(m[1]));
  if (file.endsWith('package.json')) {
    const pkg = JSON.parse(text) ?? {};
    return ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'].flatMap((k) => (pkg[k] && typeof pkg[k] === 'object' ? Object.keys(pkg[k]) : []));
  }
  if (file.endsWith('go.mod')) return [...text.matchAll(/^\s*(?:require\s+)?([\w.~-]+\.[\w.~-]+\/\S+)\s+v\S+/gm)].map((m) => m[1]);
  const names = [];
  let section = '';
  let inList = false;
  let indent = 0;
  for (const raw of text.split(/\r?\n/)) {
    if (file.endsWith('pubspec.yaml')) {
      // A key at the first key's indent under dependencies: or dev_dependencies: (2 or 4 spaces); a comment or a blank
      // line never ends the section.
      if (!raw.trim() || /^\s*#/.test(raw)) continue;
      if (/^\S/.test(raw)) {
        section = /^(dev_)?dependencies:\s*(#.*)?$/.test(raw) ? 'deps' : '';
        indent = 0;
        continue;
      }
      const m = section && /^( +)([a-z_][a-z0-9_]*):/.exec(raw);
      if (m && (indent ||= m[1].length) === m[1].length) names.push(m[2]);
      continue;
    }
    // pyproject.toml: a requirement string ("fastapi>=0.110") in a dependency list, or a key in a Poetry table.
    const l = raw.replace(/\s+#.*$/, '').trim();
    const table = /^\[+([^\]]+)\]+$/.exec(l);
    if (table) {
      section = table[1].trim();
      inList = false;
      continue;
    }
    const list = /^([\w-]+)\s*=\s*\[/.exec(l);
    if (list && ((section === 'project' && list[1] === 'dependencies') || ['project.optional-dependencies', 'dependency-groups'].includes(section))) inList = true;
    if (inList) {
      for (const [, n] of l.matchAll(/["']([A-Za-z0-9][\w.-]*)/g)) names.push(pep503(n));
      // The list ends at a ] outside quotes: "uvicorn[standard]" is one entry, not the end.
      if (l.replace(/"[^"]*"|'[^']*'/g, '').includes(']')) inList = false;
    } else if (/^tool\.poetry(\.group\.[\w-]+)?\.(dev-)?dependencies$/.test(section)) {
      const k = /^["']?([A-Za-z0-9][\w.-]*)["']?\s*=/.exec(l);
      if (k && k[1] !== 'python') names.push(pep503(k[1]));
    }
  }
  return names;
}

// '' when the repo holds one of `list` (or the list is empty, or the repo folder is not there to read: the check is
// kept); else the list in words, for the brief's reason.
function notApplicable(list, repo) {
  if (!list.length || !existsSync(repo)) return '';
  // No package.json, or one that cannot be read: no scripts.
  const scripts = quiet(() => readJson(join(repo, 'package.json'))?.scripts, {}) ?? {};
  const script = (v) => SCRIPT.exec(v)?.[1];
  const dep = (v) => DEP.exec(v)?.[1];
  const globby = (v) => /[*?]/.test(v);
  // The walk and the manifests are read once, and only when a glob or a dep: marker needs them; a manifest that
  // cannot be read names no dependency.
  let paths;
  let deps;
  const all = () => (paths ??= repoPaths(repo));
  const allDeps = () => (deps ??= all() && new Set(all().filter((p) => MANIFEST.test(p)).flatMap((p) => quiet(() => manifestDeps(p, readFileSync(join(repo, p), 'utf8')), []))));
  const has = (v) => {
    if (script(v)) return typeof scripts[script(v)] === 'string';
    if (dep(v)) return !allDeps() || allDeps().has(dep(v)) || allDeps().has(pep503(dep(v)));
    if (globby(v)) return !all() || all().some(ownsMatcher(v));
    return existsSync(join(repo, v));
  };
  if (list.some(has)) return '';
  return list.map((v) => (script(v) ? `a \`${script(v)}\` script in package.json` : dep(v) ? `a \`${dep(v)}\` dependency` : globby(v) ? `a file matching \`${v}\`` : `\`${v}\``)).join(', ');
}

function reviewPoint(p, where) {
  if (!Array.isArray(p.questions) || !p.questions.length || p.questions.length > QUESTIONS_MAX) throw new Error(`${where}.questions must list 1 to ${QUESTIONS_MAX} questions`);
  return { questions: p.questions.map((q, i) => line(q, `${where}.questions[${i}]`)) };
}

const tick = (s) => s.map((x) => `\`${x}\``).join(', ');
// #919: of briefs naming two role skills, most workers invoked one or none: each is said, and a skipped one is reported.
const INVOKE = '**Before your first edit,** invoke ';
export const invokeLine = (skills) => skills.length > 1
  ? `${INVOKE}each of these skills ${tick(skills)} with the Skill tool, every one of them, not only the first, and work by them; your done report names each one you did not invoke and why.`
  : `${INVOKE}the skill ${tick(skills)} with the Skill tool, and work by it.`;
// The role skills a brief named on its invokeLine lines, as worker.mjs --go reads them back.
export const namedRoleSkills = (brief) => [...new Set(String(brief).split('\n').flatMap((l) => {
  const i = l.indexOf(INVOKE);
  return i < 0 ? [] : [...l.slice(i).matchAll(/`([a-z0-9][a-z0-9-]*:[a-z0-9][a-z0-9-]*)`/g)].map((m) => m[1]);
}))];
// #919: the repo stacks (folders from the repo root, '' for the root) a task's --owns globs reach, for the role fit: a
// glob reaches the deepest stack holding its fixed part (the folders before its first wildcard) and every stack under
// that part. A glob for docs (a docs/ folder, a .md or other text file) reaches none. null when the owns names no files
// (none, prose): the fit reads the whole repo, as before. An absolute glob (`/abs/repo/**`) is read from `repo`.
// A docs folder is one at the repo root; `apps/docs/` can be a docs site's own stack.
const DOCS = /^docs?(\/|$)|\.(md|mdx|markdown|rst|adoc)$/i;
// A root test or config file (#945): a tests folder, a .test/.spec/.config file, a package manifest or lockfile, a dotfile.
// Root app code (`src/server.ts`) is none of these: it keeps the root stack.
const ROOT_TEST_OR_CONFIG = /(^|\/)(tests?|spec|__tests__)\/|\.(test|spec|config)\.[^/]*$|(^|\/)(package(-lock)?\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|(ts|js)config[^/]*\.json|\.[^/]+)$/i;
export function reachedStacks(stacks, owns, repo = '') {
  const globs = globsOf(owns).split(' ').filter(Boolean);
  if (!globs.length) return null;
  const within = (p, s) => s === '' || p === s || p.startsWith(`${s}/`);
  const fromRepo = (g) => (repo && (g === repo || g === `${repo}/`) ? '**' : repo && g.startsWith(`${repo}/`) ? g.slice(repo.length + 1) : g.replace(/^\.\//, ''));
  const out = new Set();
  // #945: a root file glob (a root test or config file) reaches the root stack only when nothing else was reached.
  let rootFile = false;
  // An absolute glob still absolute after fromRepo is outside the repo: it reaches no stack.
  for (const g of globs.map(fromRepo).filter((x) => !DOCS.test(x) && !(repo && x.startsWith('/')))) {
    const parts = g.split('/');
    const at = parts.findIndex((p) => /[*?]/.test(p));
    const fixed = (at < 0 ? parts : parts.slice(0, at)).join('/');
    const holds = stacks.filter((s) => within(fixed, s)).sort((a, b) => b.length - a.length)[0];
    const descends = g.includes('**') || at < parts.length - 1;
    const under = fixed === '' ? [] : stacks.filter((s) => s !== '' && within(s, fixed));
    if (holds === '' && !g.includes('**') && !under.length && (at < 0 || (fixed === '' && at === parts.length - 1)) && ROOT_TEST_OR_CONFIG.test(g)) rootFile = true;
    else if (holds !== undefined) out.add(holds);
    // Stacks under the fixed part, when the glob can go down into folders (`*.config.ts` names root files only).
    if (descends) for (const s of stacks) if (within(s, fixed)) out.add(s);
  }
  if (rootFile && !out.size && stacks.includes('')) out.add('');
  return out;
}
// The brief's role part for a start without --role: each installed role that fits the repo, `{...readRole(), why}`
// (worker.mjs fitRoles), named as skills to invoke first. Empty when none fits or none is installed.
// #933: a fitted role's done-check is in its brief the same way a --role one's is: without it, 2 of 4 fitted web dev
// workers never ran it.
export function fittedRoleBrief(roles) {
  const skills = roles.flatMap((r) => r.brief?.skills ?? []);
  if (!skills.length) return '';
  const fit = roles.filter((r) => r.brief?.skills?.length);
  const what = fit.map((r) => `${r.why} (${r.role}, from the ${r.plugin} plugin${surfacesOf(r)})`).join(', ');
  return [`**Role that fits this repo:** it holds ${what}. ${invokeLine(skills)}`, ...fit.map(doneCheckLine).filter(Boolean)].join('\n');
}
// The surfaces in play (web, backend, app, cli) a merged role's skill loads the references of, '' when none is known.
export const surfacesOf = (r) => (r.surfaces?.length ? `; surface${r.surfaces.length > 1 ? 's' : ''} in play: ${r.surfaces.join(', ')}` : '');
// The role's done-check line, '' when it has none.
function doneCheckLine(r) {
  const d = r.doneCheck;
  if (!d) return '';
  const pass = d.pass ? ` It passes when ${d.pass}.` : '';
  const fail = d.onFail ? ` On a failure: ${d.onFail}.` : '';
  const weight = d.blocks
    ? 'It is part of done: a failure means not done.'
    : 'It is report-only: a failure never holds the PR, the merge or your report; report its result beside the done-check, as it is.';
  const check = `\`${d.run}\`, on the PR head.${pass}${fail} ${weight}`;
  // Read in the repo when the worker starts: a change that adds one of the markers makes it apply after all.
  return d.notApplicable
    ? `**Role done-check (${r.role}):** not applicable in this repo: it has none of ${d.notApplicable}, so it is not the kind of repo the ${r.role} check tests. Skip it and say "role done-check: not applicable" in your report. Only if your change adds one of them, it applies: ${check}`
    : `**Role done-check (${r.role}):** ${check}`;
}
// The brief's role part ({{role}} in brief.md): empty when the worker has no role.
export function roleBrief(r) {
  if (!r) return '';
  const from = `the ${r.plugin} plugin${r.version ? ` ${r.version}` : ''}`;
  const out = [`**Role: ${r.role}** (from ${from}${surfacesOf(r)}).${r.brief?.skills.length ? ` Use its skills: ${r.brief.skills.join(', ')}.` : ''}`];
  // A role only named was not followed (2026-11-19): the Skill tool call comes before the first edit.
  if (r.brief?.skills.length) out.push(invokeLine(r.brief.skills));
  if (r.brief?.rules) out.push(r.brief.rules);
  if (r.doneCheck) out.push(doneCheckLine(r));
  if (r.review) out.push(`**Role review questions (${r.role}):** when you run the review skill, pass these to the review lens (its \`role\` lens) and ask them yourself too: ${r.review.questions.map((q, i) => `${i + 1}. ${q}`).join(' ')}`);
  return out.join('\n');
}

// The recommend catalog: onscope's own (skills/recommend/catalog.json) plus the catalog each installed and enabled
// role plugin names in its role file's `recommend` point (docs/formats.md, "Role file"). A role catalog is never
// fatal: one that cannot be read, has a shape this onscope does not take, or a newer version is skipped and named.
// A name found twice keeps the first (onscope's, then role plugins in installed_plugins.json order), named once.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { readJson, readJsonStrict } from './io.mjs';
import { real, under } from './paths.mjs';
import { quiet } from './sessions.mjs';

export const ROLE_FILE = 'onscope-role.json';
// The highest version of the recommend point, and of a catalog file's own `version`, this onscope reads.
export const RECOMMEND_V = 1;
const CATALOG_MAX = 64000;

// The recommend point of a role file (already known to be at a version this onscope reads): its catalog file's real
// path, which must stay inside the plugin. Throws with the reason.
function recommendPoint(p, dir, where) {
  if (typeof p.catalog !== 'string' || !p.catalog || isAbsolute(p.catalog)) throw new Error(`${where}.catalog must be a path inside the plugin`);
  const file = real(join(dir, p.catalog));
  const root = real(dir);
  if (file === root || !under(file, root)) throw new Error(`${where}.catalog: ${p.catalog} is outside the plugin`);
  const st = statSync(file, { throwIfNoEntry: false });
  if (!st) throw new Error(`${where}.catalog: ${p.catalog} is not there`);
  if (!st.isFile()) throw new Error(`${where}.catalog: ${p.catalog} is not a file`);
  if (st.size > CATALOG_MAX) throw new Error(`${where}.catalog: ${p.catalog} is over ${CATALOG_MAX} bytes`);
  return { catalog: file };
}

const strings = (v) => Array.isArray(v) && v.every((s) => typeof s === 'string' && s);
// One catalog entry in the catalog.json shape, or the reason it is not.
function badItem(it) {
  if (!it || typeof it !== 'object' || Array.isArray(it)) return 'an item is not an object';
  if (typeof it.name !== 'string' || !/^[a-z0-9][a-z0-9-]{0,59}$/.test(it.name)) return `an item has no lowercase name (${JSON.stringify(it.name)?.slice(0, 40)})`;
  for (const k of ['for', 'source', 'licence', 'why']) if (typeof it[k] !== 'string' || !it[k]) return `${it.name} has no ${k}`;
  if (!['user', 'project'].includes(it.scope)) return `${it.name}: scope must be user or project`;
  const i = it.install;
  if (!i || typeof i !== 'object' || (i.plugin !== undefined && typeof i.plugin !== 'string') || !(i.plugin || (strings(i.skills) && i.skills.length))) return `${it.name}: install needs a plugin or a list of skills`;
  if (i.marketplace !== undefined && typeof i.marketplace !== 'string') return `${it.name}: install.marketplace must be a string`;
  const t = it.triggers;
  if (!t || typeof t !== 'object' || !strings(t.topics) || !t.topics.length) return `${it.name}: triggers.topics must list topics`;
  for (const k of ['files', 'packages']) if (t[k] !== undefined && !strings(t[k])) return `${it.name}: triggers.${k} must be a list of names`;
  return '';
}

// A role plugin's catalog file: its items, or throws with the reason.
function readCatalog(file, where) {
  let c;
  try {
    c = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`${where} cannot be read: ${e.message.split('\n')[0]}`);
  }
  if (!c || typeof c !== 'object' || !Array.isArray(c.items)) throw new Error(`${where} has no items list`);
  if (c.version !== undefined && !(Number.isInteger(c.version) && c.version >= 1)) throw new Error(`${where}: version must be 1 or more`);
  if (c.version > RECOMMEND_V) throw new Error(`${where} is version ${c.version}, newer than this onscope reads (${RECOMMEND_V})`);
  for (const it of c.items) {
    const bad = badItem(it);
    if (bad) throw new Error(`${where}: ${bad}`);
  }
  return c.items;
}

// A role file's recommend point `p`, never fatal (the one parser for worker --role and the recommend skill):
// { plugin, catalog, items }, or { note } saying why none were read.
export function readRecommend(p, dir, id) {
  const plugin = id.split('@')[0];
  const where = `${ROLE_FILE} of ${id}: point recommend`;
  if (!p || typeof p !== 'object' || !Number.isInteger(p.v) || p.v < 1) return { note: `${where} needs a version, "v": 1 or more: skipped` };
  if (p.v > RECOMMEND_V) return { note: `${where} is version ${p.v}, newer than this onscope reads (${RECOMMEND_V}): skipped (update onscope to use it)` };
  try {
    const { catalog } = recommendPoint(p, dir, where);
    return { plugin, catalog, items: readCatalog(catalog, `${plugin}'s ${p.catalog}`) };
  } catch (e) {
    return { note: `${e.message}: skipped` };
  }
}

// One role plugin's catalog items, or { note }. undefined: the plugin has no role file or no recommend point.
function roleCatalog(id, dir) {
  let file;
  try {
    file = readJsonStrict(join(dir, ROLE_FILE)); // undefined: no role file, a plugin that is no role
  } catch (e) {
    return { note: `${ROLE_FILE} of ${id} cannot be read (${e.code}): its recommend catalog is skipped` };
  }
  const p = file?.recommend;
  return p === undefined ? undefined : readRecommend(p, dir, id);
}

// Every item, each with `from` (onscope or the role plugin's name), and the notes to say once.
// `plugins` is installed_plugins.json's map; `on(id)` returns the entry that loads here, or nothing (as findRole).
export function catalogItems(root, plugins, on) {
  const items = readJson(join(root, 'skills', 'recommend', 'catalog.json')).items.map((it) => ({ ...it, from: 'onscope' }));
  const notes = [];
  const seen = new Map(items.map((it) => [it.name, 'onscope']));
  for (const id of Object.keys(plugins ?? {})) {
    const e = on(id);
    if (typeof e?.installPath !== 'string') continue;
    const got = roleCatalog(id, e.installPath);
    if (!got) continue;
    if (got.note) {
      notes.push(got.note);
      continue;
    }
    for (const it of got.items) {
      if (seen.has(it.name)) {
        const first = seen.get(it.name);
        notes.push(first === got.plugin ? `${it.name} is in ${first}'s catalog twice: the first is used` : `${it.name} is in ${first}'s catalog and ${got.plugin}'s: ${first}'s is used`);
        continue;
      }
      seen.set(it.name, got.plugin);
      items.push({ ...it, from: got.plugin });
    }
  }
  return { items, notes };
}

// The one rule for which plugin loads in a project (the recommend skill and the worker brief's fitting skills):
// installed for the user (or managed), or for this project, and not turned off (enabledPlugins id: false) in the
// user's or the project's settings.json. `project` may be null: user and managed installs only. Returns on(id): the
// entry that loads, or undefined. Settings that cannot be read turn nothing off.
export function pluginOn(plugins, config, project) {
  const settings = [join(config, 'settings.json'), ...(project ? [join(project, '.claude', 'settings.json')] : [])].map((f) => quiet(() => readJson(f)));
  const here = project && real(project);
  return (id) => {
    if (settings.some((s) => s?.enabledPlugins?.[id] === false)) return undefined;
    const entries = Array.isArray(plugins?.[id]) ? plugins[id] : [];
    return entries.find((e) => ['user', 'managed'].includes(e?.scope) || (here && typeof e?.projectPath === 'string' && real(e.projectPath) === here));
  };
}

// The role plugins this marketplace ships beside onscope (<root>/plugins/*), as an installed_plugins.json map with
// each one installed for the user, by name: a list that does not depend on what this machine has installed.
export function shippedRoles(root) {
  const dir = join(root, 'plugins');
  const dirs = existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort() : [];
  return Object.fromEntries(dirs.map((n) => [`${n}@onscope`, [{ scope: 'user', installPath: join(dir, n) }]]));
}

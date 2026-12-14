// recommend: which catalog items fit a project, what the user answered, and the exact install
// command. It never installs anything itself and starts no process: Claude runs the printed
// command only after the user's yes. The items are onscope's catalog plus each installed and enabled
// role plugin's own (scripts/lib/recommend-catalog.mjs); each says where it is from.
//
//   node scripts/recommend.mjs match [--dir <project>]
//   node scripts/recommend.mjs answer <name> yes|no [--dir <project> | --global]
//   node scripts/recommend.mjs command <name> [--scope user|project] [--dir <project>]
//   node scripts/recommend.mjs list [--scope user|project] [--dir <project>]
//   node scripts/recommend.mjs readme [--write]   (prints docs/recommended.md; --write saves it there)
import { randomBytes } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { failUncaught, readJson, readJsonStrict, writeJsonAtomic } from './lib/io.mjs';
import { configDir, dataDir, pluginRoot, projectRoot, real } from './lib/paths.mjs';
import { withLock } from './lib/lock.mjs';
import { catalogItems, pluginOn, shippedRoles } from './lib/recommend-catalog.mjs';
import { MARK, quote, skillInstall } from './install-command.mjs';

failUncaught(fail);

const { values: opt, positionals: [cmd, name, answer] } = parseArgs({
  allowPositionals: true,
  options: { dir: { type: 'string' }, global: { type: 'boolean' }, write: { type: 'boolean' }, scope: { type: 'string' } },
});

function fail(msg) {
  console.error(`recommend: ${msg}`);
  process.exit(1);
}

const statePath = join(dataDir(), 'recommend.json');
const state = readJsonStrict(statePath) ?? { version: 1, answers: {} };

const root = () => {
  try {
    return projectRoot(opt.dir);
  } catch (e) {
    fail(e.message);
  }
};
// The project when there is one, for the commands that work without one too.
const maybeRoot = () => {
  try {
    return projectRoot(opt.dir);
  } catch {
    return null;
  }
};

// Folder name each skill path installs as; "." is the repo root, installed under the item name.
const skillNames = (it) => it.install.skills.map((p) => (p === '.' ? it.name : basename(p)));

// Claude Code's record of installed plugins, read once. A corrupt file is said in one line and
// counts nothing as installed, so the items are offered rather than hidden.
let pluginRecord;
function plugins() {
  if (pluginRecord === undefined) {
    try {
      pluginRecord = readJson(join(configDir(), 'plugins', 'installed_plugins.json'))?.plugins ?? null;
    } catch (e) {
      console.error(`recommend: ${e.message.split('\n')[0]}; counting no plugin as installed`);
      pluginRecord = null;
    }
  }
  return pluginRecord;
}

// The items for a project (or none: user and managed installs only). A role plugin's catalog is read while the
// plugin loads there (pluginOn, the rule the worker brief's fitting skills use too). A note (a catalog skipped, a
// name kept from an earlier catalog) is said once on stderr. The list is kept for the project it was read for.
const loaded = new Map();
function catalog(dir) {
  if (!loaded.has(dir)) {
    const { items, notes } = catalogItems(pluginRoot(), plugins(), pluginOn(plugins(), configDir(), dir));
    for (const n of notes) console.error(`recommend: ${n}`);
    loaded.set(dir, items);
  }
  return loaded.get(dir);
}
const item = (n, dir) => catalog(dir).find((i) => i.name === n) ?? fail(`unknown item "${n}"`);

// lstat, so a dangling symlink counts as a folder that is there.
const present = (p) => {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
};

function installed(it, root) {
  if (it.install.plugin) {
    // One entry per install: a user or managed install counts everywhere, a project or local one
    // only in its own project. A record of any other shape counts as not installed.
    const entries = plugins()?.[it.install.plugin];
    if (!Array.isArray(entries)) return false;
    return entries.some((e) => ['user', 'managed'].includes(e?.scope) || (typeof e?.projectPath === 'string' && real(e.projectPath) === real(root)));
  }
  return [join(configDir(), 'skills'), join(root, '.claude', 'skills')].some((d) => skillNames(it).every((s) => existsSync(join(d, s, MARK))));
}

// A folder where the item would install that onscope did not put there: the install would only
// skip it, so it is reported once as a conflict instead of offered.
function conflict(it, root) {
  if (!it.install.skills) return undefined;
  const dest = it.scope === 'user' ? join(configDir(), 'skills') : join(root, '.claude', 'skills');
  const s = skillNames(it).find((n) => present(join(dest, n)) && !existsSync(join(dest, n, MARK)));
  return s && `a folder named ${s} exists, not from onscope: rename or remove it to install (${join(dest, s)})`;
}

// Refuse catalog values a shell or git could read as an option or as a path out of the clone.
function check(it) {
  const { plugin, marketplace, skills } = it.install;
  const ok = plugin
    ? /^[\w.][\w.-]*@[\w.-]+$/.test(plugin) && (!marketplace || /^[\w.][\w.-]*\/[\w.-]+$/.test(marketplace))
    : /^[a-z]+:\/\/[^\s]+$/.test(it.source) && /^[0-9a-f]{40}$/.test(it.ref ?? '') && skills.every((p) => !p.startsWith('/') && !p.startsWith('-') && !p.split('/').includes('..'));
  if (!ok) fail(`catalog entry ${it.name} has an install value that is not safe to print`);
}

// A plugin install, or the skill install line of scripts/install-command.mjs. A project install
// names the project root in full, so it never depends on the shell's cwd.
function command(it, scope, dir) {
  check(it);
  if (it.install.plugin) {
    const cd = scope === 'project' ? `cd ${quote(dir)} && ` : '';
    const add = it.install.marketplace ? `claude plugin marketplace add ${quote(it.install.marketplace)} && ` : '';
    return `${cd}${add}claude plugin install ${quote(it.install.plugin)} --scope ${scope}`;
  }
  // A project's .claude or .claude/skills that is a link would send the copy somewhere else.
  if (scope === 'project') for (const p of [join(dir, '.claude'), join(dir, '.claude', 'skills')]) if (lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink()) fail(`${p} is a link; install into a real folder`);
  // The resolved folder, the same one installed() and conflict() check, never the shell's guess.
  // The clone folder is named here and made by the printed line (scripts/install-command.mjs).
  const dest = scope === 'user' ? join(configDir(), 'skills') : join(dir, '.claude', 'skills');
  const clone = join(tmpdir(), `skill-install-${randomBytes(6).toString('hex')}`);
  return skillInstall({ source: it.source, ref: it.ref, skills: it.install.skills, names: skillNames(it) }, dest, clone);
}

if (cmd === 'match') {
  const dir = root();
  const answered = { ...state.answers['*'], ...state.answers[dir] };
  const files = new Set(readdirSync(dir).map((f) => f.toLowerCase()));
  const pkg = readJson(join(dir, 'package.json')) ?? {};
  const deps = new Set(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }));
  const offer = [];
  const candidates = [];
  const conflicts = [];
  for (const it of catalog(dir)) {
    const said = answered[it.name]?.answer;
    if (said === 'no' || installed(it, dir)) continue;
    const blocked = conflict(it, dir);
    if (blocked) {
      conflicts.push({ name: it.name, reason: blocked });
      continue;
    }
    const hits = [...(it.triggers.files ?? []).filter((f) => files.has(f.toLowerCase())), ...(it.triggers.packages ?? []).filter((p) => deps.has(p))];
    const { name: n, for: what, source, licence, scope, why, from } = it;
    // A yes that never got installed is offered again rather than forgotten.
    const reason = said === 'yes' ? 'answered yes, not installed yet' : hits.length ? `found ${hits.join(', ')}` : null;
    if (reason) offer.push({ name: n, for: what, source, licence, scope, why, from, reason });
    else candidates.push({ name: n, for: what, from, topics: it.triggers.topics });
  }
  console.log(JSON.stringify({ project: dir, offer, candidates, conflicts }, null, 2));
} else if (cmd === 'answer') {
  // The model types this command, so the record is a reminder of what the user said, not
  // consent. The consent is the user's own reply in chat, and /setup's ask rules put each
  // install through Claude Code's own permission dialog.
  item(name, opt.global ? maybeRoot() : root());
  if (!['yes', 'no'].includes(answer)) fail('the answer must be yes or no');
  const key = opt.global ? '*' : root();
  // Read again under the lock: an answer recorded since the read at the top must not be lost.
  withLock(statePath, () => {
    const latest = readJsonStrict(statePath) ?? { version: 1, answers: {} };
    latest.answers = { ...latest.answers, [key]: { ...latest.answers?.[key], [name]: { answer, at: new Date().toISOString() } } };
    mkdirSync(dirname(statePath), { recursive: true });
    writeJsonAtomic(statePath, latest);
  });
  console.log(`Recorded ${answer} for ${name} in ${key === '*' ? 'every project' : key}.`);
} else if (cmd === 'command') {
  // The install line is printed only once a yes is recorded, for this project or for every
  // project. That record is a reminder, not consent: see answer above.
  const it = item(name, maybeRoot());
  const scope = opt.scope ?? it.scope;
  if (!['user', 'project'].includes(scope)) fail('--scope must be user or project');
  const globalYes = state.answers['*']?.[it.name]?.answer === 'yes';
  const dir = scope === 'project' || !globalYes ? root() : null;
  if (!globalYes && state.answers[dir]?.[it.name]?.answer !== 'yes') fail(`no yes recorded for ${it.name}: ask the user, then run answer ${it.name} yes`);
  console.log(command(it, scope, dir));
} else if (cmd === 'list') {
  for (const it of catalog(maybeRoot()).filter((i) => !opt.scope || i.scope === opt.scope)) console.log(`- **${it.name}** (${it.scope === 'project' ? 'per project' : 'everywhere'}; from ${it.from}): ${it.for}. Source: ${it.source} (${it.licence}).`);
} else if (cmd === 'readme') {
  // The README documents what this marketplace ships, so every role plugin in it counts here (never in an offer).
  const roles = shippedRoles(pluginRoot());
  const { items, notes } = catalogItems(pluginRoot(), roles, (id) => roles[id][0]);
  if (notes.length) fail(notes.join('; '));
  const lines = items.map((it) => `- [${it.name}](${it.source}) (${it.licence}, ${it.scope === 'project' ? 'per project' : 'everywhere'}${it.from === 'onscope' ? '' : `, with the ${it.from} role`}): ${it.for}.`);
  const intro = "onscope ships only its own skills. These skills and plugins by other authors are offered by /setup and the recommend skill. Each is installed from its own source, under its own licence, and only after you say yes. Plugins install unmodified; a skill install is unmodified except for one added .onscope-source file that records its source and commit. An item marked with a role is offered only while that role plugin is installed and enabled. This list is generated from skills/recommend/catalog.json and each role plugin's recommend.json by `node scripts/recommend.mjs readme --write`.";
  const doc = ['<!-- recommend:start -->', '## Recommended, not carried', '', intro, '', ...lines, '<!-- recommend:end -->'].join('\n');
  if (opt.write) writeFileSync(join(pluginRoot(), 'docs', 'recommended.md'), `${doc}\n`);
  else console.log(doc);
} else {
  fail('usage: recommend.mjs match | answer <name> yes|no | command <name> | list | readme [--write]');
}

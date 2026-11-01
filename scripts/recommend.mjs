// recommend: which catalog items fit a project, what the user answered, and the exact install
// command. It never installs anything itself and starts no process: Claude runs the printed
// command only after the user's yes.
//
//   node scripts/recommend.mjs match [--dir <project>]
//   node scripts/recommend.mjs answer <name> yes|no [--dir <project> | --global]
//   node scripts/recommend.mjs command <name> [--scope user|project] [--dir <project>]
//   node scripts/recommend.mjs list [--scope user|project]
//   node scripts/recommend.mjs readme
import { existsSync, lstatSync, mkdirSync, readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { readJson, readJsonStrict, writeJsonAtomic } from './lib/io.mjs';
import { configDir, dataDir, pluginRoot, projectRoot, real } from './lib/paths.mjs';
import { withLock } from './lib/lock.mjs';

// A rule the user must fix (a bad CLAUDE_CONFIG_DIR or HOME, an unknown option) is one line;
// anything else keeps its stack, so a real bug stays visible.
process.on('uncaughtException', (e) => {
  const expected = String(e?.code ?? '').startsWith('ERR_PARSE_ARGS') || /CLAUDE_CONFIG_DIR|no usable home folder|\.json is not valid JSON:/.test(e?.message ?? '');
  fail(expected ? e.message : (e?.stack ?? String(e)));
});

const { values: opt, positionals: [cmd, name, answer] } = parseArgs({
  allowPositionals: true,
  options: { dir: { type: 'string' }, global: { type: 'boolean' }, scope: { type: 'string' } },
});

function fail(msg) {
  console.error(`recommend: ${msg}`);
  process.exit(1);
}

const items = readJson(join(pluginRoot(), 'skills', 'recommend', 'catalog.json')).items;
const statePath = join(dataDir(), 'recommend.json');
const state = readJsonStrict(statePath) ?? { version: 1, answers: {} };
const item = (n) => items.find((i) => i.name === n) ?? fail(`unknown item "${n}"`);

const root = () => {
  try {
    return projectRoot(opt.dir);
  } catch (e) {
    fail(e.message);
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

// lstat, so a dangling symlink counts as a folder that is there.
const present = (p) => {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
};

// Written into each skill folder onscope installs, so a same-named folder from elsewhere
// never counts as this item.
const MARK = '.onscope-source';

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

// A project install names the project root in full, so it never depends on the shell's cwd.
const quote = (s) => `'${s.replaceAll("'", `'\\''`)}'`;

// One subshell: the temp clone goes on any exit, a target that exists is skipped and reported,
// and every catalog value is quoted. Skills are pinned to the catalog's commit (it.ref).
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
  const dest = quote(scope === 'user' ? join(configDir(), 'skills') : join(dir, '.claude', 'skills'));
  const steps = ['d=$(mktemp -d)', `trap 'rm -rf "$d"' EXIT`, `git clone -q -- ${quote(it.source)} "$d"`, `git -C "$d" checkout -q --detach ${quote(it.ref)}`, `mkdir -p ${dest}`];
  it.install.skills.forEach((p, k) => {
    const target = `${dest}/${quote(skillNames(it)[k])}`;
    // The author's licence travels with the copy, unless the skill folder already has one.
    const copy = p === '.' ? `mkdir ${target} && git -C "$d" archive HEAD | tar -x -C ${target}` : `cp -R "$d"/${quote(p)} ${target} && { ls ${target}/LICENSE* >/dev/null 2>&1 || cp "$d"/LICENSE* ${target}/; }`;
    const mark = `printf '%s %s\\n' ${quote(it.source)} ${quote(it.ref)} > ${target}/${MARK}`;
    steps.push(`if [ -e ${target}/${MARK} ]; then echo skipped ${target}: already installed by onscope; elif [ -e ${target} ] || [ -L ${target} ]; then echo skipped ${target}: exists, not from onscope; else ${copy} && ${mark}; fi`);
  });
  return `(${steps.join(' && ')})`;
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
  for (const it of items) {
    const said = answered[it.name]?.answer;
    if (said === 'no' || installed(it, dir)) continue;
    const blocked = conflict(it, dir);
    if (blocked) {
      conflicts.push({ name: it.name, reason: blocked });
      continue;
    }
    const hits = [...(it.triggers.files ?? []).filter((f) => files.has(f.toLowerCase())), ...(it.triggers.packages ?? []).filter((p) => deps.has(p))];
    const { name: n, for: what, source, licence, scope, why } = it;
    // A yes that never got installed is offered again rather than forgotten.
    if (said === 'yes') offer.push({ name: n, for: what, source, licence, scope, why, reason: 'answered yes, not installed yet' });
    else if (hits.length) offer.push({ name: n, for: what, source, licence, scope, why, reason: `found ${hits.join(', ')}` });
    else candidates.push({ name: n, for: what, topics: it.triggers.topics });
  }
  console.log(JSON.stringify({ project: dir, offer, candidates, conflicts }, null, 2));
} else if (cmd === 'answer') {
  // The model types this command, so the record is a reminder of what the user said, not
  // consent. The consent is the user's own reply in chat, and /setup's ask rules put each
  // install through Claude Code's own permission dialog.
  item(name);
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
  const it = item(name);
  const scope = opt.scope ?? it.scope;
  if (!['user', 'project'].includes(scope)) fail('--scope must be user or project');
  const globalYes = state.answers['*']?.[it.name]?.answer === 'yes';
  const dir = scope === 'project' || !globalYes ? root() : null;
  if (!globalYes && state.answers[dir]?.[it.name]?.answer !== 'yes') fail(`no yes recorded for ${it.name}: ask the user, then run answer ${it.name} yes`);
  console.log(command(it, scope, dir));
} else if (cmd === 'list') {
  for (const it of items.filter((i) => !opt.scope || i.scope === opt.scope)) console.log(`- **${it.name}** (${it.scope === 'project' ? 'per project' : 'everywhere'}): ${it.for}. Source: ${it.source} (${it.licence}).`);
} else if (cmd === 'readme') {
  const lines = items.map((it) => `- [${it.name}](${it.source}) (${it.licence}, ${it.scope === 'project' ? 'per project' : 'everywhere'}): ${it.for}.`);
  const intro = 'onscope ships only its own skills. These skills and plugins by other authors are offered by /setup and the recommend skill. Each is installed from its own source, under its own licence, and only after you say yes. Plugins install unmodified; a skill install is unmodified except for one added .onscope-source file that records its source and commit. This list is generated from skills/recommend/catalog.json by `node scripts/recommend.mjs readme`.';
  console.log(['<!-- recommend:start -->', '## Recommended, not carried', '', intro, '', ...lines, '<!-- recommend:end -->'].join('\n'));
} else {
  fail('usage: recommend.mjs match | answer <name> yes|no | command <name> | list | readme');
}

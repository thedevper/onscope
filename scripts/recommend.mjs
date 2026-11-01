// recommend: which catalog items fit a project, what the user answered, and the exact install
// command. It never installs anything itself and starts no process: Claude runs the printed
// command only after the user's yes.
//
//   node scripts/recommend.mjs match [--dir <project>]
//   node scripts/recommend.mjs answer <name> yes|no [--dir <project> | --global]
//   node scripts/recommend.mjs command <name> [--scope user|project] [--dir <project>]
//   node scripts/recommend.mjs list [--scope user|project]
//   node scripts/recommend.mjs readme
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { readJson, writeJsonAtomic } from './lib/io.mjs';
import { configDir, dataDir, pluginRoot } from './lib/paths.mjs';
import { projectRoot } from './project-root.mjs';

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
const state = readJson(statePath) ?? { version: 1, answers: {} };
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

function installed(it, root) {
  if (it.install.plugin) return Object.hasOwn(readJson(join(configDir(), 'plugins', 'installed_plugins.json'))?.plugins ?? {}, it.install.plugin);
  return [join(configDir(), 'skills'), join(root, '.claude', 'skills')].some((d) => skillNames(it).every((s) => existsSync(join(d, s))));
}

// A project install names the project root in full, so it never depends on the shell's cwd.
const quote = (s) => `'${s.replaceAll("'", `'\\''`)}'`;

// One subshell: the temp clone goes on any exit, a target that exists is skipped and reported,
// and every catalog value is quoted. Skills are pinned to the catalog's commit (it.ref).
function command(it, scope, dir) {
  if (it.install.plugin) {
    const cd = scope === 'project' ? `cd ${quote(dir)} && ` : '';
    const add = it.install.marketplace ? `claude plugin marketplace add ${quote(it.install.marketplace)} && ` : '';
    return `${cd}${add}claude plugin install ${quote(it.install.plugin)} --scope ${scope}`;
  }
  const dest = scope === 'user' ? '"${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills"' : quote(join(dir, '.claude', 'skills'));
  const steps = ['d=$(mktemp -d)', `trap 'rm -rf "$d"' EXIT`, `git clone -q ${quote(it.source)} "$d"`, `git -C "$d" checkout -q --detach ${quote(it.ref)}`, `mkdir -p ${dest}`];
  it.install.skills.forEach((p, k) => {
    const target = `${dest}/${quote(skillNames(it)[k])}`;
    // The author's licence travels with the copy, unless the skill folder already has one.
    const copy = p === '.' ? `mkdir ${target} && git -C "$d" archive HEAD | tar -x -C ${target}` : `cp -R "$d"/${quote(p)} ${target} && { ls ${target}/LICENSE* >/dev/null 2>&1 || cp "$d"/LICENSE* ${target}/; }`;
    steps.push(`if [ -e ${target} ]; then echo skipped ${target}: already exists; else ${copy}; fi`);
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
  for (const it of items) {
    const said = answered[it.name]?.answer;
    if (said === 'no' || installed(it, dir)) continue;
    const hits = [...(it.triggers.files ?? []).filter((f) => files.has(f.toLowerCase())), ...(it.triggers.packages ?? []).filter((p) => deps.has(p))];
    const { name: n, for: what, source, licence, scope, why } = it;
    // A yes that never got installed is offered again rather than forgotten.
    if (said === 'yes') offer.push({ name: n, for: what, source, licence, scope, why, reason: 'answered yes, not installed yet' });
    else if (hits.length) offer.push({ name: n, for: what, source, licence, scope, why, reason: `found ${hits.join(', ')}` });
    else candidates.push({ name: n, for: what, topics: it.triggers.topics });
  }
  console.log(JSON.stringify({ project: dir, offer, candidates }, null, 2));
} else if (cmd === 'answer') {
  item(name);
  if (!['yes', 'no'].includes(answer)) fail('the answer must be yes or no');
  const key = opt.global ? '*' : root();
  state.answers[key] = { ...state.answers[key], [name]: { answer, at: new Date().toISOString() } };
  mkdirSync(dirname(statePath), { recursive: true });
  writeJsonAtomic(statePath, state);
  console.log(`Recorded ${answer} for ${name} in ${key === '*' ? 'every project' : key}.`);
} else if (cmd === 'command') {
  // The install line exists only after the user's yes, for this project or for every project.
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
  const intro = 'onscope ships only its own skills. These skills and plugins by other authors are offered by /setup and the recommend skill. Each is installed unmodified from its own source, under its own licence, and only after you say yes. This list is generated from skills/recommend/catalog.json by `node scripts/recommend.mjs readme`.';
  console.log(['<!-- recommend:start -->', '## Recommended, not carried', '', intro, '', ...lines, '<!-- recommend:end -->'].join('\n'));
} else {
  fail('usage: recommend.mjs match | answer <name> yes|no | command <name> | list | readme');
}

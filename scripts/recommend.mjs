// recommend: which catalog items fit a project, what the user answered, and the exact install
// command. It never installs anything itself and starts no process: Claude runs the printed
// command only after the user's yes.
//
//   node scripts/recommend.mjs match [--dir <project>]
//   node scripts/recommend.mjs answer <name> yes|no [--dir <project> | --global]
//   node scripts/recommend.mjs command <name> [--scope user|project] [--dir <project>]
//   node scripts/recommend.mjs list [--scope user|project]
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readJson, writeJsonAtomic } from './lib/io.mjs';
import { configDir, dataDir, pluginRoot } from './lib/paths.mjs';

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

// The project is the nearest folder holding .git, so a subfolder shares its repo's answers.
function projectRoot(dir) {
  for (let d = resolve(dir); ; d = dirname(d)) {
    if (existsSync(join(d, '.git'))) return d;
    if (dirname(d) === d) return resolve(dir);
  }
}

// Folder name each skill path installs as; "." is the repo root, installed under the item name.
const skillNames = (it) => it.install.skills.map((p) => (p === '.' ? it.name : basename(p)));

function installed(it, root) {
  if (it.install.plugin) return Object.hasOwn(readJson(join(configDir(), 'plugins', 'installed_plugins.json'))?.plugins ?? {}, it.install.plugin);
  return [join(configDir(), 'skills'), join(root, '.claude', 'skills')].some((d) => skillNames(it).every((s) => existsSync(join(d, s))));
}

// A project install names the project root in full, so it never depends on the shell's cwd.
const quote = (s) => `'${s.replaceAll("'", `'\\''`)}'`;

function command(it, scope = it.scope) {
  if (!['user', 'project'].includes(scope)) fail('--scope must be user or project');
  const root = projectRoot(opt.dir ?? process.cwd());
  if (it.install.plugin) {
    const cd = scope === 'project' ? `cd ${quote(root)} && ` : '';
    const add = it.install.marketplace ? `claude plugin marketplace add ${it.install.marketplace} && ` : '';
    return `${cd}${add}claude plugin install ${it.install.plugin} --scope ${scope}`;
  }
  const dest = scope === 'user' ? '"${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills"' : quote(join(root, '.claude', 'skills'));
  const steps = [`d=$(mktemp -d)`, `git clone --depth 1 ${it.source} "$d"`, `mkdir -p ${dest}`];
  it.install.skills.forEach((p, k) => {
    const target = `${dest}/${skillNames(it)[k]}`;
    if (p === '.') return steps.push(`test ! -e ${target} && mkdir ${target} && git -C "$d" archive HEAD | tar -x -C ${target}`);
    // The author's licence travels with the copy, unless the skill folder already has one.
    steps.push(`test ! -e ${target} && cp -R "$d/${p}" ${target}`, `{ ls ${target}/LICENSE* >/dev/null 2>&1 || cp "$d"/LICENSE* ${target}/; }`);
  });
  return steps.join(' && ');
}

if (cmd === 'match') {
  const root = projectRoot(opt.dir ?? process.cwd());
  const answered = { ...state.answers['*'], ...state.answers[root] };
  const files = new Set(readdirSync(root).map((f) => f.toLowerCase()));
  const pkg = readJson(join(root, 'package.json')) ?? {};
  const deps = new Set(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }));
  const offer = [];
  const candidates = [];
  for (const it of items) {
    if (answered[it.name] || installed(it, root)) continue;
    const hits = [...(it.triggers.files ?? []).filter((f) => files.has(f.toLowerCase())), ...(it.triggers.packages ?? []).filter((p) => deps.has(p))];
    const { name: n, for: what, source, licence, scope, why } = it;
    if (hits.length) offer.push({ name: n, for: what, source, licence, scope, why, reason: `found ${hits.join(', ')}` });
    else candidates.push({ name: n, for: what, topics: it.triggers.topics });
  }
  console.log(JSON.stringify({ project: root, offer, candidates }, null, 2));
} else if (cmd === 'answer') {
  item(name);
  if (!['yes', 'no'].includes(answer)) fail('the answer must be yes or no');
  const key = opt.global ? '*' : projectRoot(opt.dir ?? process.cwd());
  state.answers[key] = { ...state.answers[key], [name]: { answer, at: new Date().toISOString() } };
  mkdirSync(dirname(statePath), { recursive: true });
  writeJsonAtomic(statePath, state);
  console.log(`Recorded ${answer} for ${name} in ${key === '*' ? 'every project' : key}.`);
} else if (cmd === 'command') {
  console.log(command(item(name), opt.scope));
} else if (cmd === 'list') {
  for (const it of items.filter((i) => !opt.scope || i.scope === opt.scope)) console.log(`- **${it.name}** (${it.scope === 'project' ? 'per project' : 'everywhere'}): ${it.for}. Source: ${it.source} (${it.licence}). Install: \`${command(it)}\``);
} else {
  fail('usage: recommend.mjs match | answer <name> yes|no | command <name> | list');
}

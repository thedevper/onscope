#!/usr/bin/env node
// qa's one entry for its four surfaces. Each surface's own steps are in <surface>/scripts/qa.mjs (its usage at its top).
//   qa.mjs <web|backend|app|cli> <command> [options]  run that surface's command, its output and exit code as they are
//   qa.mjs surfaces [--root DIR]                      print the surfaces set up in this repo, the ones that fit it, and
//                                                     the ones run would run
//   qa.mjs run|report [options]                       the command on every surface set up in the repo, one after another
// A surface is set up when its files are there: web playwright.qa-web.config.mjs, backend qa/api/, app qa/app/,
// cli qa/cli/. With none set up and exactly one surface fitting the repo (FITS below), run|report goes to that one, as
// each old plugin's done-check did: the web surface writes its config on its first run, the others say what to write
// first. A surface that fits but is not set up beside one that is runs nothing and is named in notSetUp. With one
// surface run, its output is passed on unchanged (with notSetUp added when there is one). With several, each gets
// only the options it reads, and it prints { ok, summary: { failed: <sum>, notRun: [<surface>] }, notSetUp?,
// surfaces: { <surface>: <its JSON> }, exits: { <surface>: <code> } }
// and exits with the first non-zero exit code. The cli surface runs first: its exit 4 (spending not approved) stops the
// pass there, with its atMostUsd lifted to the top. With none set up and none or several fitting, exit 2 naming the fits.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const PLUGIN = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MARKERS = { web: 'playwright.qa-web.config.mjs', backend: 'qa/api', app: 'qa/app', cli: 'qa/cli' };
// The options each surface's parseArgs declares (strict: an option it does not declare stops it), kept in step with
// <surface>/scripts/qa.mjs; tests/qa/role.test.mjs checks they match.
const S = { type: 'string' };
const B = { type: 'boolean' };
const COMMON = { root: S, file: S, dir: S, pr: S };
const OPTIONS = {
  web: { ...COMMON, preview: S, 'accept-ui': B, rebaseline: B, refresh: B, 'repeat-each': S },
  backend: { ...COMMON, url: S, repeat: S },
  app: { ...COMMON, 'accept-ui': B, 'repeat-each': S, min: S },
  cli: { ...COMMON, repeat: S, 'yes-spend': S },
};
// What makes a surface fit a repo that has not set it up yet: files at the root, or a dependency in the root
// package.json, or a Python web framework named in pyproject.toml or requirements.txt: the root only, so a repo the
// role file's appliesWhen finds deeper (a monorepo's services/api/openapi.yaml) gets exit 2 and the user's pick. The
// cli surface needs qa/cli/ (its init), so it never fits by itself.
const FITS = {
  web: { files: ['index.html', 'playwright.config.ts', 'playwright.config.js', 'playwright.config.mjs', 'next.config.js', 'next.config.mjs', 'next.config.ts', 'vite.config.ts', 'vite.config.js', 'vite.config.mjs', 'angular.json', 'svelte.config.js', 'nuxt.config.ts', 'astro.config.mjs'], deps: ['react-dom', 'react-scripts', 'next', 'vue', 'svelte', '@angular/core', 'vite', 'nuxt', 'astro'] },
  backend: { files: ['openapi.yaml', 'openapi.json', 'schema.graphql', 'go.mod', 'manage.py'], deps: ['express', 'fastify', '@nestjs/core', 'koa', 'hono'], python: /(?:^|(?<![\w-])dependencies\s*=\s*\[(?:[^\]\n]*,)?)\s*["']?(fastapi|django)(?=\s*([=<>~!;[,"']|$))/im },
  // No bare ios/ folder: Capacitor and Tauri web apps keep one beside their front end.
  app: { files: ['pubspec.yaml'], deps: ['react-native', 'expo'], ext: '.xcodeproj' },
  cli: { files: [], deps: [] },
};

const print = (o) => process.stdout.write(`${JSON.stringify(o, null, 2)}\n`);
const args = process.argv.slice(2);
const [first] = args;
const script = (s) => join(PLUGIN, s, 'scripts', 'qa.mjs');
const usage = () => {
  print({ ok: false, message: `usage: qa.mjs <${Object.keys(MARKERS).join('|')}> <command> [options], or qa.mjs run|report|surfaces [options]` });
  process.exit(2);
};

if (Object.hasOwn(MARKERS, first ?? '')) {
  const r = spawnSync(process.execPath, [script(first), ...args.slice(1)], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}
if (!['run', 'report', 'surfaces'].includes(first)) usage();

// Every option any surface reads; one no surface reads is a usage error here, as it would be in each of them.
let parsed;
try {
  parsed = parseArgs({ args, allowPositionals: true, options: Object.assign({}, ...Object.values(OPTIONS)) });
} catch {
  usage();
}
const root = resolve(parsed.values.root ?? process.cwd());
const found = Object.keys(MARKERS).filter((s) => existsSync(join(root, MARKERS[s])));
const read = (f) => { try { return readFileSync(join(root, f), 'utf8'); } catch { return ''; } };
const pkg = (() => { try { return JSON.parse(read('package.json')); } catch { return {}; } })();
const deps = new Set(['dependencies', 'devDependencies', 'peerDependencies'].flatMap((k) => Object.keys(pkg[k] ?? {})));
const python = `${read('pyproject.toml')}\n${read('requirements.txt')}`;
const rootNames = (() => { try { return readdirSync(root); } catch { return []; } })();
const fitsRepo = ({ files, deps: named, ext, python: framework }) => rootNames.some((n) => files.includes(n) || (ext && n.endsWith(ext))) || named.some((d) => deps.has(d)) || Boolean(framework?.test(python));
const fits = Object.keys(FITS).filter((s) => !found.includes(s) && fitsRepo(FITS[s]));
// A dev or start script alone runs nothing: an API or a CLI has one too, and the web surface's first run writes its
// config into the repo.
const runs = found.length ? found : fits.length === 1 ? fits : [];
// A surface that fits but is not set up beside one that is: named in the output, so a pass of the others never reads
// as QA of the whole product.
const notSetUp = found.length ? fits : [];
// Each surface's first step after `qa.mjs <surface> requirements` (the qa skill's steps for it): web's first run
// writes its config, app's doctor lists the tools it needs; tests/qa/role.test.mjs checks each command exists.
const FIRST = { web: 'run', backend: 'init', app: 'doctor', cli: 'init' };
// A surface's JSON, or { ok: false, stdout } when it printed none (a crash, `null`, a spawn error).
const parse = (stdout) => { try { const o = JSON.parse(stdout); if (o && typeof o === 'object') return o; } catch {} return { ok: false, stdout }; };

if (first === 'surfaces') {
  print({ ok: true, root, setUp: found, fits, runs });
  process.exit(0);
}

if (!runs.length) {
  const which = fits.length ? `it fits ${fits.join(' and ')}: pick one with the user` : 'nothing in it shows which surface fits';
  print({ ok: false, fits, message: `no QA surface is set up in ${root}, and ${which}; run \`qa.mjs <surface> requirements\`, then ${Object.entries(FIRST).map(([s, c]) => `\`qa.mjs ${s} ${c}\``).join(', ')} (the qa skill's steps for that surface)` });
  process.exit(2);
}

// The arguments as one surface reads them: the positionals, and only the options it declares.
const argsFor = (s) => [...parsed.positionals, ...Object.entries(parsed.values).filter(([k]) => Object.hasOwn(OPTIONS[s], k)).flatMap(([k, v]) => (v === true ? [`--${k}`] : [`--${k}`, v]))];

if (runs.length === 1) {
  const r = spawnSync(process.execPath, [script(runs[0]), ...argsFor(runs[0])], { stdio: notSetUp.length ? ['inherit', 'pipe', 'inherit'] : 'inherit', encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (notSetUp.length) {
    const o = parse(r.stdout);
    if (Object.hasOwn(o, 'stdout')) process.stdout.write(r.stdout ?? '');
    else print({ ...o, notSetUp });
  }
  process.exit(r.status ?? 1);
}
// A surface's failed count: its summary's, or the app surface's own `failed` (its summary is a sentence).
const failedOf = (o) => Number((o?.summary !== null && typeof o?.summary === 'object' ? o.summary.failed : o?.failed) ?? 0);
const surfaces = {};
const exits = {};
// The cli surface first: its spend gate (exit 4) stops the pass before the others run, so the rerun after the
// owner's yes runs each of them once.
for (const s of [...runs].sort((a, b) => (b === 'cli') - (a === 'cli'))) {
  const r = spawnSync(process.execPath, [script(s), ...argsFor(s)], { stdio: ['inherit', 'pipe', 'inherit'], encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  exits[s] = r.status ?? 1;
  surfaces[s] = parse(r.stdout);
  if (s === 'cli' && exits.cli === 4) break;
}
const ran = Object.keys(surfaces);
const failed = ran.reduce((n, s) => n + failedOf(surfaces[s]), 0);
// "not run" is never a pass: the app surface with a tool missing (ran: false), or any surface that failed with no
// count of its own (a missing tool or file, a crash), which would otherwise add 0 to failed.
const counted = (o) => (o.summary !== null && typeof o.summary === 'object') || typeof o.failed === 'number';
const notRun = ran.filter((s) => surfaces[s]?.ran === false || (exits[s] !== 0 && !counted(surfaces[s])));
const code = exits.cli === 4 ? 4 : (Object.values(exits).find((c) => c !== 0) ?? 0);
print({
  ok: code === 0 && !notRun.length && Object.values(surfaces).every((o) => o.ok !== false),
  ...(code === 4 && { atMostUsd: surfaces.cli?.atMostUsd, message: surfaces.cli?.message }),
  summary: { failed, notRun },
  ...(notSetUp.length && { notSetUp }),
  surfaces,
  exits,
});
process.exit(code);

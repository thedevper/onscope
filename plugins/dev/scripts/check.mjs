#!/usr/bin/env node
// dev's done-check: runs each surface script that fits the repo, one after another, with their own output.
//   check.mjs [--surface web|backend|app] [--root <dir>] [the scripts' check options, such as --timeout]
// app (a Flutter or Dart pubspec.yaml, React Native or Expo in package.json, an Xcode project or Package.swift, an
// Android Gradle build) -> app.mjs; backend (go.mod, here or in a subfolder, pyproject.toml, composer.json,
// Cargo.toml, a JVM, .NET, Ruby or Elixir project, or a server or database package in package.json) -> backend.mjs,
// which runs the package.json steps too, so a web frontend beside its server runs each step once. An app beside a
// server runs both, so stdout then holds two JSON documents, one after the other, app first. Neither, with a package.json -> build.mjs; nothing found -> backend.mjs, which says what it looked
// for. One stderr line per script names the pick and why. Exit: the first failure that is not "not automated" (2),
// else 2 if any said so, else 0.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { findStacks, manualStacks as appManual } from './app.mjs';
import { findEcosystems, goModules, manualStacks as serverManual } from './backend.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPTS = { web: 'build.mjs', backend: 'backend.mjs', app: 'app.mjs' };
// A package.json with one of these is a server, not only a browser app.
const SERVER_DEPS = ['express', 'fastify', '@nestjs/core', 'hono', 'koa', '@hapi/hapi', 'prisma', '@prisma/client', 'drizzle-orm', 'knex', 'typeorm', 'sequelize', 'mongoose', 'pg', 'mysql2'];

const deps = (root) => {
  try {
    const p = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    return { ...p.dependencies, ...p.devDependencies };
  } catch { return null; }
};

// An Android app's Gradle build names the Android plugin, by id or, in Android Studio's template, through the version
// catalog (alias(libs.plugins.android.application), its id in gradle/libs.versions.toml); a JVM server's does not.
const ANDROID = ['build.gradle', 'build.gradle.kts', 'app/build.gradle', 'app/build.gradle.kts', 'settings.gradle', 'settings.gradle.kts', 'gradle/libs.versions.toml'];
const android = (root) => ANDROID.some((f) => { try { return /com\.android\.|libs\.plugins\.android\./.test(readFileSync(join(root, f), 'utf8')); } catch { return false; } });

// Every surface that fits, app first: [{ surface, why }].
export function pickSurfaces(root) {
  const out = [];
  // app.mjs reports a package.json it cannot parse as a react-native error; that is an app only when its text names one.
  const app = findStacks(root).filter((s) => !s.error || s.named).map((s) => s.stack).concat(appManual(root).filter((m) => /swift/.test(m)));
  const isAndroid = android(root);
  if (isAndroid) app.push('android gradle');
  if (app.length) out.push({ surface: 'app', why: app.join(', ') });
  const d = deps(root);
  const server = findEcosystems(root).map((e) => e.ecosystem).filter((e) => e !== 'node')
    .concat(serverManual(root).filter((m) => !(isAndroid && /kotlin|java/.test(m))))
    .concat(goModules(root).map((dir) => `go (${dir})`))
    .concat(d ? SERVER_DEPS.filter((n) => n in d).map((n) => `package.json has ${n}`) : []);
  if (server.length) out.push({ surface: 'backend', why: [...new Set(server)].join(', ') });
  if (out.length) return out;
  if (d || existsSync(join(root, 'package.json'))) return [{ surface: 'web', why: 'package.json with no server or app package' }];
  return [{ surface: 'backend', why: 'no project file found' }];
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  // Both --surface web and --surface=web, as the scripts' own parseArgs reads --root; --surface is dropped, the rest passed on.
  const args = process.argv.slice(2);
  const { values, tokens } = parseArgs({ args, options: { surface: { type: 'string' }, root: { type: 'string' } }, strict: false, tokens: true });
  const at = tokens.filter((t) => t.kind === 'option' && t.name === 'surface');
  const { surface } = values; // true when --surface has no value
  if (at.length > 1 || (at.length && !(typeof surface === 'string' && Object.hasOwn(SCRIPTS, surface)))) { process.stderr.write(`check.mjs: --surface takes web, backend or app, once, not ${at.length > 1 ? 'several' : surface === true ? 'nothing' : surface}\n`); process.exit(64); }
  if (at.length) args.splice(at[0].index, at[0].inlineValue === false ? 2 : 1);
  const root = resolve(typeof values.root === 'string' && values.root ? values.root : process.cwd());
  const picks = at.length ? [{ surface, why: '--surface' }] : pickSurfaces(root);
  const codes = picks.map((pick) => {
    process.stderr.write(`dev check: ${pick.surface} surface (${pick.why}): ${SCRIPTS[pick.surface]} check\n`);
    return spawnSync(process.execPath, [join(HERE, SCRIPTS[pick.surface]), 'check', ...args], { stdio: 'inherit' }).status ?? 1;
  });
  process.exit(codes.find((c) => c !== 0 && c !== 2) ?? (codes.includes(2) ? 2 : 0));
}

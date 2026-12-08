#!/usr/bin/env node
// The product role's one done-check: pm.mjs check (the requirements files this branch changed) always, then
// contract.mjs check on the design contract folder, design/ else docs/design/ (#841): the first that exists and that
// this branch changed anything under, or that holds a contract file (a folder the branch moved or deleted is gone). Skipped only when the branch touched neither and no contract
// exists (a requirements-only task); a design task that wrote only part of a contract, or none, fails as ux-ui's did.
// Each prints its own JSON; the exit code is the first failing one's, else 0. Node's standard library only.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FILES } from './contract.mjs';
import { changedPaths } from './pm.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const run = (script, args = []) => spawnSync(process.execPath, [join(here, script), 'check', ...args], { stdio: 'inherit' }).status ?? 1;

const requirements = run('pm.mjs');
const changed = changedPaths('.') ?? [];
const dir = ['design', 'docs/design'].find((d) => existsSync(d) && changed.some((p) => p.startsWith(`${d}/`)) || FILES.some((f) => existsSync(join(d, f))));
let design = 0;
if (dir) design = run('contract.mjs', ['--dir', dir]);
else process.stdout.write('{ "design": "this branch changed nothing under design/ or docs/design/ and no contract is there: contract check skipped" }\n');
process.exitCode = requirements || design;

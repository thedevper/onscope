#!/usr/bin/env node
// Run one reviewer alone on one PR head, blind, in a throwaway copy that holds no later history.
// usage: node run.mjs <head id> <own-pass|security-review|second-reviewer> <out folder> [model]
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const [id, reviewer, out, asked] = process.argv.slice(2);
// The second reviewer is the lens on another model; the rest run on the master's model.
const model = asked ?? (reviewer === 'second-reviewer' ? 'claude-fable-5-2' : 'claude-opus-5-6');
const { heads } = JSON.parse(readFileSync(join(here, 'bugs.json'), 'utf8'));
const h = heads.find((x) => x.id === id);
if (!h || !['own-pass', 'security-review', 'second-reviewer'].includes(reviewer) || !out) {
  console.error('usage: run.mjs <head id> <own-pass|security-review|second-reviewer> <out folder> [model]');
  process.exit(2);
}

const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8' }).trim();
// The copy, its own git config and its own temp folder: the user's git config may include files the sandbox hides,
// and a repo's test helpers may sweep old folders in the shared temp folder.
const box = mkdtempSync(join(tmpdir(), 'replay-'));
const copy = join(box, 'repo');
mkdirSync(copy);
mkdirSync(join(box, 'tmp'));
writeFileSync(join(box, 'gitconfig'), '[user]\n\tname = Example\n\temail = example@example.invalid\n');
const env = { ...process.env, GIT_CONFIG_GLOBAL: join(box, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', TMPDIR: join(box, 'tmp'), CLAUDE_CODE_TMPDIR: join(box, 'tmp') };
const source = git(here, 'rev-parse', '--path-format=absolute', '--git-common-dir');
git(copy, 'init', '-q');
git(copy, 'fetch', '-q', '--no-tags', source, h.base, h.head);
git(copy, 'checkout', '-q', '-b', 'change', h.head);
git(copy, 'update-ref', 'refs/remotes/origin/main', h.base);
git(copy, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');

const rules = `You review the change on this branch against origin/main (git diff origin/main...HEAD).
Destination of the change: ${h.destination}
Report only: change no tracked file, and read nothing outside this folder. Use made-up data only; never run a command that deletes outside this folder.
End with a numbered list of findings, each with file:line, what goes wrong for which input or state, and whether you reproduced it, ran something, or only read it. Say "no findings" if there are none.`;
// The lens text as it stood when the change was made.
const lens = reviewer === 'second-reviewer' ? git(copy, 'show', `${h.base}:agents/review-lens.md`).replace(/^---[\s\S]*?\n---\n/, '') : '';
const prompts = {
  'security-review': '/security-review',
  'second-reviewer': 'You are the second reviewer of this change, a depth 2 review. Run every lens of your instructions on git diff origin/main...HEAD.',
  'own-pass': 'Do your own manual review pass: every hunk for off-by-one and boundary errors, injection (SQL, shell, path), unchecked input, lost errors and wrong logic, including callers and siblings of what changed that were not changed.',
};
const prompt = prompts[reviewer];

// The sandbox keeps Bash writes inside the copy and off the network; the deny list keeps the fixes out of sight.
const hidden = [join(homedir(), 'work'), join(homedir(), '.claude'), '/Volumes'];
const settings = {
  sandbox: { enabled: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false, filesystem: { denyRead: hidden } },
  permissions: {
    deny: [...hidden.map((p) => `Read(/${p}/**)`), 'Edit', 'Write', 'WebFetch', 'WebSearch', 'Agent(web-fetch)'],
  },
};
const args = ['-p', prompt, '--safe-mode', '--strict-mcp-config', '--model', model, '--output-format', 'json',
  '--settings', JSON.stringify(settings), '--append-system-prompt', [lens, rules].filter(Boolean).join('\n\n')];
const r = spawnSync('claude', args, { cwd: copy, env, encoding: 'utf8', maxBuffer: 1 << 26, timeout: 40 * 60e3 });
mkdirSync(out, { recursive: true });
const file = join(out, `${id}-${reviewer}.json`);
let j;
try {
  j = JSON.parse(r.stdout);
} catch {
  console.error(`run failed (exit ${r.status}, ${r.error?.message ?? 'no JSON'}): ${String(r.stderr).slice(-600)}\ncopy left at ${copy}`);
  process.exit(1);
}
writeFileSync(file, JSON.stringify(j, null, 1));
if (!j.num_turns) {
  console.error(`run did not start: ${String(j.result).slice(0, 400)}`);
  process.exit(1);
}
const u = Object.values(j.modelUsage ?? {});
const sum = (k) => u.reduce((n, m) => n + (m[k] ?? 0), 0);
console.log(JSON.stringify({
  id, reviewer, model, error: Boolean(j.is_error), minutes: +(j.duration_ms / 60000).toFixed(1),
  tokens: sum('inputTokens') + sum('cacheCreationInputTokens') + sum('outputTokens'), cacheRead: sum('cacheReadInputTokens'),
  turns: j.num_turns, denials: j.permission_denials?.length ?? 0, copy, report: existsSync(file) ? file : null,
}));

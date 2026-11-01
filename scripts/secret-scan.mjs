// PreToolUse hook on Bash(git *): before git commit or git push, scan what would leave the
// working tree for credential shapes, and apply the commit/push safety switches per scope.
// A finding asks the owner (the reason names file and line, never the secret). Only commit and
// push are acted on; every other git command gets no output. A crash exits non-zero, which the
// hook entry turns into a block (onFailure: block); a missing node is handled by that entry.
import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readStdin } from './lib/io.mjs';
import { CREDENTIAL_SHAPES } from './lib/redact.mjs';
import { settingsPath } from './lib/paths.mjs';
import { defaults, effective, readSafety, scopesFor } from './safety.mjs';

// The generic key=value shape also matches code like `token: process.env.TOKEN`; a blocking scan
// takes it only for a quoted literal of 16+ characters.
const SHAPES = [
  ...CREDENTIAL_SHAPES.filter((re) => !re.source.includes('passw')),
  /\b(?:api[_-]?key|secret|token|passw(?:or)?d)\w*["']?\s*[:=]\s*["'][^\s"']{16,}["']/i,
];
const MAX = 32 * 1024 * 1024;

// The git commands in a shell line: commit or push, the folder each runs in, and whether a
// git add (or commit -a) means unstaged changes go in too.
export function gitActions(command, cwd) {
  const actions = [];
  let dir = cwd;
  let added = false;
  for (const seg of command.split(/&&|\|\||[;|\n]/)) {
    const t = (seg.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((x) => x.replace(/^(["'])(.*)\1$/, '$2'));
    while (/^[A-Za-z_]\w*=/.test(t[0] ?? '')) t.shift();
    if (t[0] === 'cd' && t[1]) dir = resolve(dir, t[1]);
    if (t[0] !== 'git') continue;
    let k = 1;
    let gdir = dir;
    for (; k < t.length && t[k].startsWith('-'); k++) {
      if (t[k] === '-C') gdir = resolve(dir, t[++k]);
      else if (t[k] === '-c') k++;
    }
    const sub = t[k];
    const rest = t.slice(k + 1);
    if (sub === 'add') added = true;
    if (sub === 'commit') {
      const all = rest.some((a) => a === '--all' || (/^-[A-Za-z]+$/.test(a) && a.slice(1).split('m')[0].includes('a')));
      actions.push({ kind: 'commit', dir: gdir, tracked: added || all, untracked: added });
    }
    if (sub === 'push') actions.push({ kind: 'push', dir: gdir });
  }
  return actions;
}

function git(dir, args) {
  const res = spawnSync('git', ['-C', dir, ...args], { cwd: dir, encoding: 'utf8', maxBuffer: MAX });
  if (res.error?.code === 'ENOBUFS') return { tooLarge: true, text: '' };
  if (res.error) throw res.error;
  return { text: res.status === 0 ? res.stdout : '' };
}

// Added lines of a unified diff (or git log -p) holding a credential shape: file, line, commit.
export function findInDiff(text) {
  const found = [];
  let file = '';
  let n = 0;
  let commit = '';
  for (const line of text.split('\n')) {
    if (line.startsWith('commit ')) commit = line.slice(7, 14);
    else if (line.startsWith('+++ ')) file = line.slice(4).replace(/^b\//, '');
    else if (line.startsWith('@@')) n = Number(/\+(\d+)/.exec(line)?.[1] ?? 0);
    else if (line.startsWith('+')) {
      if (SHAPES.some((re) => re.test(line.slice(1)))) found.push(`${file}:${n}${commit ? ` (commit ${commit})` : ''}`);
      n++;
    }
  }
  return found;
}

function scan(action) {
  const diffs = [];
  if (action.kind === 'push') diffs.push(git(action.dir, ['log', '-p', '-U0', '--no-color', '--no-ext-diff', 'HEAD', '--not', '--remotes']));
  else {
    diffs.push(git(action.dir, ['diff', '--cached', '-U0', '--no-color', '--no-ext-diff']));
    if (action.tracked) diffs.push(git(action.dir, ['diff', '-U0', '--no-color', '--no-ext-diff']));
  }
  const found = diffs.flatMap((d) => findInDiff(d.text));
  if (action.untracked) {
    const top = git(action.dir, ['rev-parse', '--show-toplevel']).text.trim();
    for (const name of git(action.dir, ['ls-files', '--others', '--exclude-standard', '-z']).text.split('\0').filter(Boolean)) {
      const path = join(top, name);
      if (statSync(path).size > 1024 * 1024) continue;
      const text = readFileSync(path, 'utf8');
      if (text.includes('\0')) continue;
      text.split('\n').forEach((l, i) => SHAPES.some((re) => re.test(l)) && found.push(`${name}:${i + 1}`));
    }
  }
  return { found, tooLarge: diffs.some((d) => d.tooLarge) };
}

function main(input) {
  const command = input.tool_input?.command;
  const actions = typeof command === 'string' ? gitActions(command, input.cwd || process.cwd()) : [];
  if (!actions.length) return;
  let settings = {};
  try {
    settings = JSON.parse(readFileSync(settingsPath(), 'utf8'));
  } catch {}
  const state = readSafety();
  const asks = [];
  const warnings = [];
  for (const action of actions) {
    const scopes = scopesFor(action.dir);
    const where = (r) => (r.scope === 'default' ? 'by default' : `in ${r.scope}`);
    const sw = effective(state, 'secret-scan', scopes, defaults(settings));
    if (sw.value !== 'off') {
      const { found, tooLarge } = scan(action);
      if (found.length) {
        const text = `onscope secret scan: git ${action.kind} would include what looks like a credential at ${found.slice(0, 10).join(', ')}${found.length > 10 ? ` and ${found.length - 10} more` : ''}. Move it to an environment variable or a secret store before it leaves this machine. If it is not a secret, the owner can approve this once.`;
        (sw.value === 'auto' ? warnings : asks).push(text);
      }
      if (tooLarge) asks.push(`onscope secret scan: git ${action.kind} is too large to scan in full; approve only if you know it holds no credentials.`);
    }
    const line = effective(state, action.kind, scopes, defaults(settings));
    const nativeAsk = action.kind === 'push' && (settings.permissions?.ask ?? []).includes('Bash(git push *)');
    if (line.value === 'ask' && !nativeAsk) asks.push(`onscope: git ${action.kind} asks first (${action.kind} = ask ${where(line)}). The owner can say "don't ask about ${action.kind} in this repo" to switch it.`);
  }
  if (asks.length) {
    const out = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: asks.join('\n') } };
    if (warnings.length) out.systemMessage = warnings.join('\n');
    console.log(JSON.stringify(out));
  } else if (warnings.length) {
    console.log(JSON.stringify({ systemMessage: `${warnings.join('\n')} (secret-scan = auto: not asked)` }));
  }
}

try {
  main(await readStdin());
} catch (err) {
  // Non-zero on purpose: the hook entry blocks on failure, so an unscanned commit or push never slips through.
  console.error(`onscope secret scan could not run (${err.code ?? err.name}: ${err.message.split('\n')[0]}), so this git command is blocked. The owner can say "turn the secret scan off in this repo" to bypass it.`);
  process.exit(1);
}

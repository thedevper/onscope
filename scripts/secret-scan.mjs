// PreToolUse hook on Bash: before git commit or git push, scan what would leave the working tree
// for credential shapes, and apply the commit/push safety switches per scope. A finding asks the
// owner (the reason names file and line, never the secret). Other commands get no output.
//
// It scans what will be committed or pushed, not a guess: wrappers, GIT_DIR/--git-dir, aliases,
// `git add`/`stage` earlier in the line, pathspec commits and pushed refspecs are all followed.
// A git segment it cannot read with certainty scans everything in that repo. Any error exits 2,
// which blocks the call even if the hook entry lost its onFailure: block.
import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { readStdin } from './lib/io.mjs';
import { settingsPath } from './lib/paths.mjs';
import { defaults, effective, readSafety, scopesFor } from './safety.mjs';

// The scanner owns its patterns: vendor-prefixed shapes, then key = value, Bearer and a YAML key
// whose value sits on the next, indented line. Env references and placeholders pass.
const KEY = String.raw`(?:^|[^A-Za-z0-9])[A-Za-z0-9_]*(?:api[_-]?key|secret|token|passw(?:or)?d|credential|private[_-]?key)[A-Za-z0-9_]*["']?\s*`;
const VALUE = String.raw`["']?(?!process\.env|\$\{|<)(?=[A-Za-z0-9+/=_.~!@%^*-]*?\d)[A-Za-z0-9+/=_.~!@%^*-]{16,}`;
const SHAPES = [
  /\bAKIA[0-9A-Z]{16}\b/,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{22,}\b/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/,
  /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/,
  /\bsk-[A-Za-z0-9_-]{20,}\b/,
  /\bAIza[0-9A-Za-z_-]{35}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:[^\s@/]{3,}@[^\s]+/i,
  new RegExp(`${KEY}[:=]\\s*${VALUE}`, 'i'),
  /\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/i,
];
const KEY_ONLY = new RegExp(`${KEY}:\\s*(?:[|>][-+]?)?\\s*$`, 'i');
const NEXT_VALUE = new RegExp(`^\\s+${VALUE}["']?\\s*$`);
const hit = (line, prev) => SHAPES.some((re) => re.test(line)) || (prev !== undefined && KEY_ONLY.test(prev) && NEXT_VALUE.test(line));

const MAX = 32 * 1024 * 1024;
const FILE_MAX = 1024 * 1024;
const BUILTIN = new Set('add stage commit push status diff log show fetch pull checkout switch branch merge rebase reset restore stash tag remote config init clone rev-parse ls-files cherry-pick revert worktree submodule grep blame mv rm clean apply am format-patch describe bisect gc reflog notes archive help version update-index read-tree'.split(' '));
const BLIND = new Set(['stash', 'apply', 'am', 'update-index', 'read-tree', 'restore']);
const WRAPPERS = new Set(['command', 'builtin', 'exec', 'nohup', 'time', 'nice', 'noglob']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'eval', 'xargs', 'source', '.', 'find', 'watch', 'parallel']);
const WRITERS = new Set(['cp', 'mv', 'ln', 'curl', 'wget', 'tee', 'rsync', 'install', 'dd', 'unzip', 'tar', 'scp']);

// Split a shell line into simple commands, each a list of words { t: text without quotes,
// dyn: holds an unquoted or double-quoted $ or backtick }. Quotes and $( ) nesting are honoured.
export function segments(command) {
  const segs = [];
  let words = [];
  let word = null;
  let raw = '';
  let q = '';
  let depth = 0;
  const end = () => {
    if (word) words.push(word);
    word = null;
  };
  const cut = () => {
    end();
    if (words.length) segs.push({ words, raw: raw.trim() });
    words = [];
    raw = '';
  };
  for (let k = 0; k < command.length; k++) {
    const c = command[k];
    const two = command.slice(k, k + 2);
    if (!q && depth === 0 && ['&&', '||', ';;', '|&'].includes(two)) {
      cut();
      k++;
      continue;
    }
    if (!q && depth === 0 && /[;&|\n]/.test(c)) {
      cut();
      continue;
    }
    raw += c;
    if (q === "'") {
      if (c === "'") q = '';
      else word.t += c;
      continue;
    }
    if (c === '\\' && k + 1 < command.length) {
      word ??= { t: '', dyn: false };
      word.t += command[++k];
      raw += command[k];
      continue;
    }
    if (c === '$' || c === '`') {
      word ??= { t: '', dyn: false };
      word.dyn = true;
      if (two === '$(') depth++;
    }
    if (c === ')' && depth > 0) depth--;
    if (q === '"') {
      if (c === '"') q = '';
      else word.t += c;
      continue;
    }
    if (c === "'" || c === '"') {
      word ??= { t: '', dyn: false };
      q = c;
    } else if (/\s/.test(c) && depth === 0) end();
    else {
      word ??= { t: '', dyn: false };
      word.t += c;
    }
  }
  cut();
  return segs;
}

// Strip ( { and wrappers (command, env, sudo, timeout, ...), collecting GIT_DIR/GIT_WORK_TREE.
function unwrap(words, env) {
  const w = words.map((x) => ({ ...x }));
  while (w.length && /^[({]+$/.test(w[0].t)) w.shift();
  if (w[0]) w[0].t = w[0].t.replace(/^[({]+/, '');
  while (w.length && /^[)}]+$/.test(w.at(-1).t)) w.pop();
  if (w.length) w.at(-1).t = w.at(-1).t.replace(/[)}]+$/, '');
  for (;;) {
    const a = w[0]?.t ?? '';
    const assign = /^([A-Za-z_]\w*)=(.*)$/s.exec(a);
    if (assign) {
      if (/^GIT_/.test(assign[1])) {
        if (w[0].dyn) return { uncertain: true };
        env[assign[1]] = assign[2];
      }
      w.shift();
    } else if (WRAPPERS.has(a)) {
      if (a === 'command' && /^-[vV]$/.test(w[1]?.t ?? '')) return { w: [] };
      w.shift();
    } else if (a === 'timeout') {
      w.shift();
      while (w[0]?.t.startsWith('-')) w.shift();
      w.shift();
    } else if (a === 'sudo' || a === 'env') {
      w.shift();
      while (w[0]?.t.startsWith('-')) {
        if (a === 'env' || /^-[ugCDhprtU]$/.test(w[0].t)) return { uncertain: true };
        w.shift();
      }
    } else return { w };
  }
}

function cleanEnv(extra = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  return { ...env, ...extra, GIT_TERMINAL_PROMPT: '0' };
}

// Runs git in a repo context; throws on any exit code not in `ok`.
function git(ctx, args, ok = [0]) {
  const fixed = ['-c', 'core.quotePath=false', '-c', 'diff.noprefix=false', '-c', 'diff.mnemonicPrefix=false', '-c', 'diff.relative=false', '-c', 'core.attributesFile=/dev/null'];
  const res = spawnSync('git', [...fixed, ...args], { cwd: ctx.dir, env: cleanEnv(ctx.env), encoding: 'utf8', maxBuffer: MAX });
  if (res.error?.code === 'ENOBUFS') return { tooLarge: true, text: '', status: 0 };
  if (res.error) throw res.error;
  if (!ok.includes(res.status)) throw new Error(`git ${args.slice(0, 2).join(' ')} failed in ${ctx.dir}: ${res.stderr.trim().split('\n')[0]}`);
  return { text: res.stdout, status: res.status };
}

const repoKey = (ctx) => realpathSync.native(git(ctx, ['rev-parse', '--absolute-git-dir']).text.trim());

// The git steps in a shell line: commit, push, or "any" (a segment it cannot read with
// certainty), with the repo context each runs in.
export function gitActions(command, cwd) {
  const actions = [];
  const added = new Map();
  let dir = cwd;
  let blind = '';
  for (const seg of segments(command)) {
    const env = {};
    const u = unwrap(seg.words, env);
    const ctx = { dir, env };
    const uncertain = () => actions.push({ kind: 'any', ctx: { dir, env: {} } });
    if (u.uncertain) {
      if (/\bgit\b/.test(seg.raw)) uncertain();
      continue;
    }
    const w = u.w;
    const prog = w[0];
    if (!prog) continue;
    if (prog.t === 'cd') {
      if (w[1]?.dyn) {
        blind ||= 'the line changes folder through an expansion';
        continue;
      }
      dir = resolve(dir, w[1]?.t ?? process.env.HOME ?? dir);
      continue;
    }
    if (prog.dyn || basename(prog.t) !== 'git') {
      if (/\bgit\b/.test(seg.raw) && (prog.dyn || SHELLS.has(basename(prog.t)) || seg.words.some((x) => x.dyn))) uncertain();
      else if (/(^|[^<&0-9])>(?![>&]?\s*\/dev\/null)/.test(seg.raw.replace(/'[^']*'|"[^"]*"/g, '')) || WRITERS.has(basename(prog.t))) blind ||= `an earlier step in this line (${basename(prog.t)}) writes files the scan cannot see yet`;
      continue;
    }
    let args = w.slice(1);
    let sub;
    for (let depth = 0; ; depth++) {
      let k = 0;
      let bad = false;
      for (; k < args.length && args[k].t.startsWith('-'); k++) {
        const a = args[k];
        const val = () => (args[++k] ? args[k] : ((bad = true), { t: '' }));
        if (a.dyn) bad = true;
        else if (a.t === '-C') ctx.dir = resolve(ctx.dir, val().t);
        else if (a.t === '-c') bad ||= /^alias\./i.test(val().t);
        else if (/^--(git-dir|work-tree)(=|$)/.test(a.t)) {
          const v = a.t.includes('=') ? a.t.slice(a.t.indexOf('=') + 1) : val().t;
          ctx.env[a.t.startsWith('--git-dir') ? 'GIT_DIR' : 'GIT_WORK_TREE'] = v;
        } else if (/^--(namespace|exec-path|config-env)$/.test(a.t)) val();
        else if (!/^(--no-pager|-p|-P|--paginate|--bare|--no-replace-objects|--literal-pathspecs|--glob-pathspecs|--noglob-pathspecs|--icase-pathspecs|--no-optional-locks|--no-lazy-fetch|--no-advice|--(namespace|exec-path|config-env)=.*)$/.test(a.t)) bad = true;
      }
      if (bad || args[k]?.dyn) {
        uncertain();
        sub = undefined;
        break;
      }
      sub = args[k]?.t;
      args = args.slice(k + 1);
      for (const key of ['GIT_DIR', 'GIT_WORK_TREE']) if (ctx.env[key]) ctx.env[key] = resolve(ctx.dir, ctx.env[key]);
      if (!sub || BUILTIN.has(sub) || depth > 4) break;
      const alias = git(ctx, ['config', '--get', `alias.${sub}`], [0, 1]).text.trim();
      if (!alias) break;
      if (alias.startsWith('!')) {
        uncertain();
        sub = undefined;
        break;
      }
      args = [...segments(alias)[0].words, ...args];
    }
    if (sub === 'stage') sub = 'add';
    if (sub === 'add') {
      let force = false;
      const specs = [];
      let all = false;
      for (const a of args) {
        if (a.dyn || a.t.startsWith('--pathspec-from-file')) all = true;
        else if (/^(-f|--force)$/.test(a.t) || /^-[a-zA-Z]*f/.test(a.t)) force = true;
        else if (/^(-A|--all|-u|--update)$/.test(a.t)) all = true;
        else if (!a.t.startsWith('-')) specs.push(a.t);
      }
      if (specs.some((s) => s.startsWith(':') || s === '.')) all = true;
      try {
        const key = repoKey(ctx);
        const prev = added.get(key) ?? { force: false, specs: [] };
        added.set(key, { force: prev.force || force, specs: all || !specs.length || prev.specs === null ? null : [...prev.specs, ...specs.map((s) => resolve(ctx.dir, s))] });
      } catch {}
    } else if (BLIND.has(sub)) blind ||= `git ${sub} earlier in this line changes what gets committed`;
    else if (sub === 'commit') {
      let all = false;
      const paths = [];
      let ddash = false;
      for (let k = 0; k < args.length; k++) {
        const a = args[k].t;
        if (args[k].dyn && (ddash || !a.startsWith('-'))) {
          uncertain();
          break;
        }
        if (ddash || !a.startsWith('-')) paths.push(resolve(ctx.dir, a));
        else if (a === '--') ddash = true;
        else if (a === '--all') all = true;
        else if (a.startsWith('--pathspec-from-file')) all = true;
        else if (/^--(message|file|reuse-message|reedit-message|author|date|template|fixup|squash|cleanup|trailer)$/.test(a)) k++;
        else if (/^-[^-]/.test(a)) {
          for (let j = 1; j < a.length; j++) {
            if (a[j] === 'a') all = true;
            if ('mFCct'.includes(a[j])) {
              if (j === a.length - 1) k++;
              break;
            }
          }
        }
      }
      actions.push({ kind: 'commit', ctx, all, paths, added, raw: seg.raw, blind });
    } else if (sub === 'push') actions.push({ kind: 'push', ctx, args, raw: seg.raw, blind });
  }
  return actions;
}

const DIFF = ['--text', '--no-textconv', '--no-ext-diff', '--no-color', '-U0'];

// Added lines of a unified diff (or git log -p) holding a credential shape: file, line, commit.
// `+++` names a file only in a diff header, so an added line starting "++" is still content.
export function findInDiff(text) {
  const found = [];
  let file = '';
  let n = 0;
  let commit = '';
  let header = false;
  let prev;
  for (const line of text.split('\n')) {
    if (line.startsWith('commit ')) commit = line.slice(7, 14);
    else if (line.startsWith('diff --git ')) header = true;
    else if (header && line.startsWith('+++ ')) file = line.slice(4).replace(/^"?b\//, '').replace(/"$/, '');
    else if (line.startsWith('@@')) {
      header = false;
      n = Number(/\+(\d+)/.exec(line)?.[1] ?? 0);
      prev = undefined;
    } else if (!header && line.startsWith('+')) {
      if (hit(line.slice(1), prev)) found.push(`${file}:${n}${commit ? ` (commit ${commit})` : ''}`);
      prev = line.slice(1);
      n++;
    }
  }
  return found;
}

// The commits a push sends: refspec sources, --all/--tags/--mirror, else the current branch.
// Anything it cannot resolve falls back to every branch and tag.
function pushRevs(ctx, args) {
  const revs = new Set();
  const positional = [];
  let wide = false;
  let del = false;
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a.dyn) wide = true;
    else if (/^(--all|--branches)$/.test(a.t)) revs.add('--branches');
    else if (a.t === '--mirror') revs.add('--all');
    else if (/^--(tags|follow-tags)$/.test(a.t)) revs.add('--tags');
    else if (/^(-d|--delete)$/.test(a.t)) del = true;
    else if (/^(--repo|-o|--push-option|--receive-pack|--exec)$/.test(a.t)) k++;
    else if (!a.t.startsWith('-')) positional.push(a.t);
  }
  const specs = positional.slice(1);
  if (git(ctx, ['config', '--bool', '--get', 'push.followTags'], [0, 1]).text.trim() === 'true') revs.add('--tags');
  for (const spec of del ? [] : specs) {
    const src = spec.replace(/^\+/, '').split(':')[0];
    if (!src) continue;
    const sha = src.includes('*') ? '' : git(ctx, ['rev-parse', '--verify', '-q', `${src}^{commit}`], [0, 1]).text.trim();
    if (sha) revs.add(sha);
    else wide = true;
  }
  if (!specs.length && !del && !revs.has('--branches') && !revs.has('--all')) {
    const matching = git(ctx, ['config', '--get', 'push.default'], [0, 1]).text.trim() === 'matching';
    const configured = git(ctx, ['config', '--get-regexp', String.raw`^remote\..*\.push$`], [0, 1]).text.trim();
    if (matching || configured) wide = true;
    else if (git(ctx, ['rev-parse', '--verify', '-q', 'HEAD'], [0, 1]).status === 0) revs.add('HEAD');
  }
  if (wide) revs.add('--branches').add('--tags');
  return [...revs];
}

function scanUntracked(ctx, { ignored, specs }, found, unscannable) {
  const top = git(ctx, ['rev-parse', '--show-toplevel']).text.trim();
  const at = { ...ctx, dir: top };
  const list = git(at, ['ls-files', '--others', '-z', ...(ignored ? [] : ['--exclude-standard']), ...(specs ? ['--', ...specs] : [])]);
  if (list.tooLarge) return true;
  let total = 0;
  for (const name of list.text.split('\0').filter(Boolean)) {
    const path = join(top, name);
    const st = lstatSync(path);
    if (!st.isFile()) continue;
    total += st.size;
    if (st.size > FILE_MAX || total > MAX) {
      unscannable.push(`${name} (too large)`);
      continue;
    }
    const text = readFileSync(path, 'utf8');
    if (text.includes('\0')) {
      unscannable.push(`${name} (binary)`);
      continue;
    }
    const lines = text.split('\n');
    lines.forEach((l, i) => hit(l, lines[i - 1]) && found.push(`${name}:${i + 1}`));
  }
  return false;
}

function scan(action) {
  const { ctx } = action;
  const diffs = [];
  const found = [];
  const unscannable = [];
  let tooLarge = false;
  const everything = action.kind === 'any';
  if (everything && git(ctx, ['rev-parse', '--git-dir'], [0, 128]).status) return { found, unscannable: ['(no repository in this folder to scan)'], tooLarge };
  if (action.kind === 'push' || everything) {
    const revs = everything ? ['--branches', '--tags'] : pushRevs(ctx, action.args);
    if (revs.length) diffs.push(git(ctx, ['log', '-p', ...DIFF, '--diff-merges=first-parent', '--pretty=format:commit %H', ...revs, '--not', '--remotes']));
  }
  if (action.kind === 'commit' || everything) {
    const add = everything ? { force: true, specs: null } : action.added.get(repoKey(ctx));
    diffs.push(git(ctx, ['diff', '--cached', ...DIFF]));
    if (everything || action.all || add) diffs.push(git(ctx, ['diff', ...DIFF]));
    else if (action.paths.length) diffs.push(git(ctx, ['diff', ...DIFF, '--', ...action.paths]));
    if (add) tooLarge ||= scanUntracked(ctx, { ignored: add.force, specs: add.specs }, found, unscannable);
  }
  for (const d of diffs) found.push(...findInDiff(d.text));
  return { found, unscannable, tooLarge: tooLarge || diffs.some((d) => d.tooLarge) };
}

function main(input) {
  const command = input.tool_input?.command;
  if (typeof command !== 'string' || !/git/.test(command)) return;
  const cwd = input.cwd || process.cwd();
  const actions = gitActions(command, cwd);
  if (!actions.length) return;
  let settings = {};
  try {
    settings = JSON.parse(readFileSync(settingsPath(), 'utf8'));
  } catch {}
  const state = readSafety();
  const asks = [];
  const warnings = [];
  const inLine = command.split('\n').flatMap((l, i, all) => (hit(l, all[i - 1]) ? ['the command itself'] : []));
  for (const action of actions) {
    const what = action.kind === 'any' ? 'this git command (it could not be read with certainty, so everything in the repo was scanned)' : `git ${action.kind}`;
    const scopes = scopesFor(action.ctx.dir, action.ctx.env);
    const where = (r) => (r.scope === 'default' ? 'by default' : `in ${r.scope}`);
    const sw = effective(state, 'secret-scan', scopes, defaults(settings));
    if (sw.value !== 'off') {
      const { found, unscannable, tooLarge } = scan(action);
      found.unshift(...inLine);
      if (found.length) {
        const text = `onscope secret scan: ${what} would include what looks like a credential at ${found.slice(0, 10).join(', ')}${found.length > 10 ? ` and ${found.length - 10} more` : ''}. Move it to an environment variable or a secret store before it leaves this machine. If it is not a secret, the owner can approve this once.`;
        (sw.value === 'auto' ? warnings : asks).push(text);
      }
      if (unscannable.length) asks.push(`onscope secret scan: ${what} would include files it cannot scan: ${unscannable.slice(0, 10).join(', ')}${unscannable.length > 10 ? ` and ${unscannable.length - 10} more` : ''}. Approve only if you know they hold no credentials.`);
      if (tooLarge) asks.push(`onscope secret scan: ${what} is too large to scan in full; approve only if you know it holds no credentials.`);
      if (action.blind) asks.push(`onscope secret scan: ${action.blind}, so ${what} could not be scanned in full. Run it as its own command so it can be scanned.`);
    }
    if (action.kind === 'any') continue;
    const line = effective(state, action.kind, scopes, defaults(settings));
    const nativeAsk = action.kind === 'push' && /^git\s+push(\s|$)/.test(action.raw.replace(/^(\w+=\S*\s+)*/, '')) && (settings.permissions?.ask ?? []).includes('Bash(git push *)');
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
  // Exit 2 blocks a PreToolUse call on its own, so an unscanned commit or push never slips through.
  console.error(`onscope secret scan could not run (${err.code ?? err.name}: ${String(err.message).split('\n')[0]}), so this git command is blocked. The owner can say "turn the secret scan off in this repo" to bypass it.`);
  process.exit(2);
}

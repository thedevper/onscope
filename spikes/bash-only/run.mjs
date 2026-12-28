// Runner: `node run.mjs --selftest` checks the checks; `node run.mjs --out results.jsonl [--seed N] [--limit N]` runs
// the 40 headless runs one at a time and appends one line per run. Runs already in the file are not run again, a
// failed CLI run (plan limit, error) is kept as it is and stops the whole series.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { judge, makeRepo, TASKS, writeTree } from './tasks.mjs';

const MODELS = { 'claude-sonnet-5-6': 3, 'claude-opus-5-6': 1 };
const EFFORT = 'medium';
const RUN_CAP_MS = 180_000;
const ARMS = {
  normal: ['--allowedTools', 'Bash,Read,Edit,Write,Glob,Grep'],
  bash: ['--tools', 'Bash', '--allowedTools', 'Bash'],
};
// The child's Bash writes only inside its copy (and temp) and has no network.
const SANDBOX = JSON.stringify({ sandbox: { enabled: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false } });

const copy = () => mkdtempSync(join(tmpdir(), 'bash-only-'));

function selftest() {
  let bad = 0;
  for (const task of TASKS) {
    const before = copy();
    makeRepo(before);
    const untouched = judge(task, before);
    const after = copy();
    makeRepo(after);
    writeTree(after, task.answer(after));
    const solved = judge(task, after);
    const ok = !untouched.pass && solved.pass;
    if (!ok) bad++;
    console.log(`${ok ? 'ok  ' : 'BAD '} ${task.id}: untouched ${untouched.pass ? 'passes' : 'fails'}, reference ${solved.pass ? 'passes' : `fails (${solved.reasons.join('; ')})`}`);
  }
  process.exit(bad ? 1 : 0);
}

// A small seeded generator, so the order can be shown and repeated.
function rng(seed) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}
function shuffle(list, rand) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// Blocks by repeat, so a series that stops early still holds both arms of what it ran: within a block the pairs
// (task, model) are shuffled and so is the arm order inside each pair.
export function schedule(seed) {
  const rand = rng(seed);
  const out = [];
  for (let rep = 1; rep <= Math.max(...Object.values(MODELS)); rep++) {
    const pairs = [];
    for (const [model, reps] of Object.entries(MODELS)) if (rep <= reps) for (const task of TASKS) pairs.push({ task: task.id, model, rep });
    for (const p of shuffle(pairs, rand)) for (const arm of shuffle(Object.keys(ARMS), rand)) out.push({ ...p, arm });
  }
  return out;
}

// Stops what a run left behind: only processes whose working folder is inside that run's own fresh folder.
function stopLeftovers(root) {
  const out = spawnSync('lsof', ['-a', '-d', 'cwd', '-Fpn', '-u', String(process.getuid())], { encoding: 'utf8' }).stdout ?? '';
  let pid;
  const left = [];
  for (const l of out.split('\n')) {
    if (l[0] === 'p') pid = Number(l.slice(1));
    else if (l[0] === 'n' && `${l.slice(1)}/`.startsWith(`${root}/`)) left.push(pid);
  }
  for (const p of left) {
    try {
      process.kill(p, 'SIGKILL');
    } catch {}
  }
  return left.length;
}

// The child runs as a fresh top-level CLI on this machine's login: nothing of this session, and no API key.
// `temp` is a fresh empty folder of this run alone: the child's TMPDIR and Claude Code's own temp base, so a command
// there finds nothing an earlier run or another session left.
function childEnv(temp) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDECODE|CLAUDE_|ANTHROPIC_|ONSCOPE_)/.test(k) || k === 'CLAUDE_CONFIG_DIR'));
  env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = '1';
  env.TMPDIR = temp;
  env.CLAUDE_CODE_TMPDIR = temp;
  return env;
}

function runOne(run, raw) {
  const task = TASKS.find((t) => t.id === run.task);
  // Short and real: the run's copy and its temp folder, side by side in a folder of its own.
  const root = realpathSync(mkdtempSync('/tmp/bo-'));
  const dir = join(root, 'repo');
  const temp = join(root, 'tmp');
  mkdirSync(temp);
  makeRepo(dir);
  const args = ['-p', task.prompt, '--model', run.model, '--effort', EFFORT, '--output-format', 'stream-json', '--verbose', '--include-hook-events',
    // --safe-mode: no user CLAUDE.md, hooks, plugin skills, MCP or auto memory (the init event still lists the
    // installed plugins); the login stays.
    '--safe-mode', '--strict-mcp-config', '--no-session-persistence', '--permission-mode', 'default', '--settings', SANDBOX, ...ARMS[run.arm]];
  const started = Date.now();
  const res = spawnSync('claude', args, { cwd: dir, env: childEnv(temp), input: '', encoding: 'utf8', timeout: RUN_CAP_MS, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 * 1024 });
  // The whole stream stays beside the results file (not in the repo): what was denied and why is read there.
  writeFileSync(raw, res.stdout ?? '');
  const events = (res.stdout ?? '').split('\n').flatMap((l) => {
    try {
      return [JSON.parse(l)];
    } catch {
      return [];
    }
  });
  const leftovers = stopLeftovers(root);
  const init = events.find((e) => e.type === 'system' && e.subtype === 'init') ?? {};
  const result = events.findLast((e) => e.type === 'result');
  const calls = {};
  for (const e of events) {
    if (e.type !== 'assistant') continue;
    for (const c of e.message?.content ?? []) if (c.type === 'tool_use') calls[c.name] = (calls[c.name] ?? 0) + 1;
  }
  const failed = !result || result.is_error || result.subtype !== 'success';
  // modelUsage counts every model the run called, a helper model too.
  const sum = (k) => Object.values(result?.modelUsage ?? {}).reduce((n, m) => n + (m[k] ?? 0), 0);
  return {
    ...run,
    at: new Date(started).toISOString(),
    cli: init.claude_code_version,
    apiKeySource: init.apiKeySource,
    tools: init.tools,
    mcp: init.mcp_servers?.length,
    plugins: init.plugins?.length,
    skills: init.skills?.length,
    hookEvents: events.filter((e) => e.type === 'system' && /^hook_/.test(e.subtype ?? '')).length,
    error: failed ? String(result?.result || res.stderr || res.error?.message || 'no result').slice(0, 400) : undefined,
    ...(failed ? {} : judge(task, dir)),
    input: sum('inputTokens'),
    cacheWrite: sum('cacheCreationInputTokens'),
    cacheRead: sum('cacheReadInputTokens'),
    output: sum('outputTokens'),
    costUsd: result?.total_cost_usd,
    models: Object.keys(result?.modelUsage ?? {}),
    cacheWriteSplit: result?.usage?.cache_creation,
    turns: result?.num_turns,
    wallMs: Date.now() - started,
    apiMs: result?.duration_api_ms,
    denials: result?.permission_denials?.map((d) => d.tool_name),
    calls,
    freshTmp: true,
    leftovers,
    // A command that names the machine-wide temp folder by its fixed path got past the fresh one.
    sharedTmp: new RegExp(`(?<!OWN)/claude-${process.getuid()}\\b`).test((res.stdout ?? '').replaceAll(temp, 'OWN')) || undefined,
  };
}

// `--report <results.jsonl>`: the per-run table and the sums, as Markdown.
function report(file) {
  const all = readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).sort((a, b) => a.n - b.n);
  const k = (x) => x.toLocaleString('en-US');
  const s = (ms) => (ms / 1000).toFixed(1);
  console.log('| # | task | model | rep | arm | result | input | cache write | cache read | output | cost USD | turns | wall s | refused calls |');
  console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of all) {
    console.log(`| ${r.n} | ${r.task} | ${r.model.split('-')[1]} | ${r.rep} | ${r.arm} | ${r.error ? 'ERROR' : r.pass ? 'pass' : 'FAIL'} | ${k(r.input)} | ${k(r.cacheWrite)} | ${k(r.cacheRead)} | ${k(r.output)} | ${r.costUsd?.toFixed(4)} | ${r.turns} | ${s(r.wallMs)} | ${r.denials?.length ?? 0} |`);
  }
  const ok = all.filter((r) => !r.error);
  // Only pairs with both arms are compared, so a series that stopped early stays like with like.
  const pair = (r) => `${r.task} ${r.model} ${r.rep}`;
  const paired = ok.filter((r) => ok.some((o) => pair(o) === pair(r) && o.arm !== r.arm));
  console.log(`\n${all.length} runs, ${all.length - ok.length} errors, ${paired.length / 2} complete pairs.\n`);
  console.log('| model | arm | runs | pass | input | cache write | cache read | all prompt | output | cost USD | turns | wall s | runs with a refused call |');
  console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const model of [...new Set(paired.map((r) => r.model))].sort()) {
    const of = {};
    for (const arm of Object.keys(ARMS)) {
      const g = paired.filter((r) => r.model === model && r.arm === arm);
      const mean = (f) => g.reduce((n, r) => n + f(r), 0) / g.length;
      of[arm] = { input: mean((r) => r.input), cacheWrite: mean((r) => r.cacheWrite), cacheRead: mean((r) => r.cacheRead), prompt: mean((r) => r.input + r.cacheWrite + r.cacheRead), output: mean((r) => r.output), cost: mean((r) => r.costUsd), turns: mean((r) => r.turns), wall: mean((r) => r.wallMs) };
      const m = of[arm];
      console.log(`| ${model} | ${arm} | ${g.length} | ${g.filter((r) => r.pass).length}/${g.length} | ${k(Math.round(m.input))} | ${k(Math.round(m.cacheWrite))} | ${k(Math.round(m.cacheRead))} | ${k(Math.round(m.prompt))} | ${k(Math.round(m.output))} | ${m.cost.toFixed(4)} | ${m.turns.toFixed(1)} | ${s(m.wall)} | ${g.filter((r) => r.denials?.length).length} |`);
    }
    const d = (f) => `${(100 * (of.bash[f] / of.normal[f] - 1)).toFixed(0)}%`;
    console.log(`| ${model} | bash vs normal | | | ${d('input')} | ${d('cacheWrite')} | ${d('cacheRead')} | ${d('prompt')} | ${d('output')} | ${d('cost')} | ${d('turns')} | ${d('wall')} | |`);
  }
  console.log(`\nTotal cost, all runs: $${ok.reduce((n, r) => n + r.costUsd, 0).toFixed(2)} (API-equivalent; the runs used a subscription plan).`);
}

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
// A mistyped number must not become NaN: a NaN limit never stops, and every paid run would start.
const whole = (name, fallback) => {
  if (!process.argv.includes(name)) return fallback;
  if (/^\d+$/.test(arg(name) ?? '')) return Number(arg(name));
  console.error(`${name} takes a whole number`);
  process.exit(2);
};

if (process.argv.includes('--selftest')) selftest();
else if (arg('--report')) report(arg('--report'));
else if (arg('--out')) {
  const out = arg('--out');
  const seed = whole('--seed', 1228);
  const limit = whole('--limit', Infinity);
  const key = (r) => `${r.task} ${r.model} ${r.rep} ${r.arm}`;
  const done = new Set(existsSync(out) ? readFileSync(out, 'utf8').split('\n').filter(Boolean).map((l) => key(JSON.parse(l))) : []);
  let ran = 0;
  for (const [i, run] of schedule(seed).entries()) {
    if (done.has(key(run))) continue;
    if (ran++ >= limit) break;
    const rec = { n: i + 1, seed, ...runOne(run, join(dirname(out), `raw-${i + 1}.jsonl`)) };
    appendFileSync(out, `${JSON.stringify(rec)}\n`);
    console.log(`${rec.n}/40 ${key(run)}: ${rec.error ? `ERROR ${rec.error}` : rec.pass ? 'pass' : `FAIL ${rec.reasons.join('; ')}`} cost=${rec.costUsd} turns=${rec.turns} ${Math.round(rec.wallMs / 1000)}s`);
    if (rec.error) process.exit(2);
  }
} else {
  console.log('usage: node run.mjs --selftest | --report <results.jsonl> | --out <results.jsonl> [--seed N] [--limit N]');
}

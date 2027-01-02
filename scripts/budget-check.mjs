// Budgets B1-B7 from budgets.md, counted from the repo (B3 by running the SessionStart hook). Prints one table; every budget
// only warns. B1 (startup tokens) needs --b1 (`npm run budgets`): three haiku `claude -p` calls in empty temp folders (bare,
// with --plugin-dir, and with the B3 injection appended), about $0.01-0.02 per run with a logged-in claude
// (ONSCOPE_CLAUDE_BIN overrides the binary). Exits 1 only when --b1 was asked and B1 could not be measured.
// C1 (idle CPU, #468) needs --cpu: two idle background sessions (no prompt, so no tokens) in temp config dirs, one with
// the master pane loaded, for about 45 s; report only, it never changes the exit code.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, sep } from 'node:path';
import { pluginRoot } from './lib/paths.mjs';

const args = process.argv.slice(2);
const wantB1 = args.includes('--b1');
const wantCpu = args.includes('--cpu');
const root = args.find((a) => a !== '--b1' && a !== '--cpu') || pluginRoot();
const chars = (s) => [...s].length;
const read = (p) => readFileSync(join(root, p), 'utf8');

function files(dir, test) {
  const abs = join(root, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && test(e.name))
    .map((e) => relative(root, join(e.parentPath ?? e.path, e.name)));
}

const lines = (p) => read(p).split('\n').filter((l) => l.trim()).length;

// The description in SKILL.md frontmatter: one line, quoted or not, or a folded/literal block.
function skillDescription(text) {
  const fm = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? '';
  const m = /^description:[ \t]*(.*)$/m.exec(fm);
  if (!m) return '';
  let value = m[1].trim();
  if (/^[>|][-+]?$/.test(value)) {
    const after = fm.slice(m.index + m[0].length + 1).split('\n');
    const block = [];
    for (const l of after) {
      if (l && !/^\s/.test(l)) break;
      block.push(l.trim());
    }
    value = block.join(value.startsWith('>') ? ' ' : '\n').trim();
  } else if (/^(["']).*\1$/.test(value)) {
    value = value.slice(1, -1);
  }
  return value;
}

const rows = [];
const row = (id, what, budget, now, ok) => rows.push([id, what, budget, now, ok === null ? '–' : ok ? '✅' : '⚠️']);

const rulesChars = existsSync(join(root, 'rules/rules.md')) ? chars(read('rules/rules.md')) : 0;
// B2 raised from 4,000 and B4 from 8 by the owner on 2026-11-03 (one hook more for SubagentStart); B2 lowered to 6,000 in 0.2.2 after the Level 3 rules cut (5,918 chars, rounded up to the next 500).
// B4 raised from 9 to 10: approved by the owner in the master pane 2026-11-06 (thread core-links-cut; card D2 step 1: the master's own SessionStart entry; the design's split is core 8 + master 2).
// B4 raised from 10 / 2 to 11 / 3: approved by the owner 2026-11-13 (thread egress-gate): the F1 egress gate was then a third blocking PreToolUse Bash hook (deleted 2026-11-27, below).
// B4 raised from 11 / 3 to 12 / 3: approved by the owner 2026-11-20 (thread pane-gone-notice, issue #415): the master's pane watch is a sync UserPromptSubmit hook, the only way to add context each turn (journal.mjs is async), and sh-gated so non-master prompts start no node.
// B4 raised from 12 / 3 to 13 / 3: approved by the owner in the master chat 2026-11-22 (thread skill-usage-log, issue #516): the skill usage log is an async PostToolUse hook on the Skill tool only; blocking stays 3.
// B4 lowered from 13 / 3 to 12 / 2 by the owner 2026-11-27 (thread drop-egress-scan): the egress gate was deleted (about 19 denies in the logs, none real).
// B4 raised from 12 / 2 to 13 / 3: approved by the owner in the master chat 2026-11-30 (thread kill-guard, issue #805): the kill guard is a
// blocking PreToolUse Bash hook, sh-gated so node starts only for a line naming pkill or killall.
// B4 raised from 13 / 3 to 14 / 4: approved by the owner in the master chat 2026-12-01 (here-document guard): a blocking PreToolUse Bash hook,
// sh-gated so node starts only for a line holding <<, that refuses a here-document that ends early (a body line equals its delimiter).
// B4 raised from 14 / 4 to 15 / 4: the master raised the cap for #772 (2026-12-02): a PreSkillShellCommand hook that runs the PreToolUse
// Bash guards on a skill's injected shell commands. It runs only while a skill loads, not on a tool call, so blocking stays 4.
// B4 raised from 15 / 4 to 16 / 5: approved by the owner in the master chat 2026-12-21 (issue #1214): the read size hook is a sync
// PreToolUse hook on Read that, in a worker session only, refuses a Read with no range of a text file over 50 KB.
// B4 raised from 16 / 5 to 17 / 5: the master raised the cap for the owner, 2026-12-26 (docs/design/any-session.md, PR 3): the session notice is
// a sync Stop hook, the only event that speaks as a turn ends; sh-gated so node starts only in a session with its own record. Blocking stays 5.
// B2 lowered from 6,000 to 5,500 (rule audit, 2026-12-19): an over-cap file removes or shortens an older rule in the same PR.
row('B2', 'rules page', '≤ 5,500 chars', String(rulesChars), rulesChars <= 5500);

// B8: per-file caps of the text every session or review reads (docs/developing.md, Rule caps and review dates).
const FILE_CAPS = { 'rules/rules.md': 5500, 'rules/master.md': 6000, 'agents/review-lens.md': 15000, 'skills/review/SKILL.md': 12000, 'skills/master/SKILL.md': 15000 }; // the brief template's cap lives in tests/brief.test.mjs
const overCap = Object.entries(FILE_CAPS).filter(([f, cap]) => existsSync(join(root, f)) && chars(read(f)) > cap).map(([f]) => `${f} ${chars(read(f))}`);
row('B8', 'file caps (rules, master, lens, review, master skill)', '5.5k / 6k / 15k / 12k / 15k', overCap.length ? overCap.join(', ') : 'all within', overCap.length === 0);

// B9: docs/developing.md carries the one review date of the rules files, in its line "- Every rule in `rules/`: … review YYYY-MM-DD …"
// (not the files themselves: every session is sent those). A rule line with its own `review YYYY-MM-DD` uses that.
// Neither date counts as missing; a date before today counts as overdue.
const today = new Date().toISOString().slice(0, 10);
const ruleLine = /^\s*(\d+[a-z]?\.|-) /;
const reviewDate = /review (\d{4}-\d{2}-\d{2})/;
let missing = 0;
let overdue = 0;
const DATES = 'docs/developing.md';
const shared = existsSync(join(root, DATES)) ? reviewDate.exec(read(DATES).split('\n').find((l) => l.startsWith('- Every rule in `rules/`:')) ?? '')?.[1] : undefined;
for (const f of ['rules/rules.md', 'rules/master.md', 'rules/session.md']) {
  if (!existsSync(join(root, f))) continue;
  const ls = read(f).split('\n');
  ls.forEach((l, i) => {
    if (!ruleLine.test(l)) return;
    // a rule line that only introduces indented bullets (a header line) needs no date of its own
    if (/^\s*\d/.test(l) && /^\s+- /.test(ls[i + 1] ?? '') && !reviewDate.test(l)) return;
    const own = reviewDate.exec(l)?.[1] ?? shared;
    if (!own) missing++;
    else if (own < today) overdue++;
  });
}
row('B9', 'rule lines without a review date / past it', '0 / 0', `${missing} / ${overdue}`, missing === 0 && overdue === 0);

// B3: run the real SessionStart hook against a full memory in a temp config dir (Thai text, many
// items) and return the memory part it injects after the rules.
function resumeText() {
  if (!existsSync(join(root, 'scripts/session-start.mjs'))) return null;
  const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'onscope-b3-'))); // one form of the path throughout
  try {
    // The bound folder is never made: the resume still finds the domain (real() resolves a missing folder), and
    // session-start's scan spawn fails on the missing cwd (ENOENT, caught there), so no scan runs. A scan of a real
    // folder would log into this fixture after the cleanup below removed it: a leftover folder every run.
    const repo = join(tmp, 'repo');
    const dom = join(tmp, 'config', 'onscope', 'domains', 'demo');
    for (const d of ['threads', 'journal', 'nodes']) mkdirSync(join(dom, d), { recursive: true });
    const t = (n) => 'ที่'.repeat(n);
    const day = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
    writeFileSync(join(dom, 'domain.md'), `---\nname: demo\nkind: tech\nfolders:\n  - ${repo}\n---\n`);
    writeFileSync(join(dom, 'threads', 'big.md'), `---\nstatus: in-progress\nupdated: 2026-01-01T00:00\n---\n# big\n**Destination:** ${t(900)}\n\n## Next\n- ${t(900)}\n`);
    writeFileSync(join(dom, 'journal', '2026-01-01-old.md'), `10:00 stop    ${t(300)}\n`.repeat(20));
    writeFileSync(join(dom, 'inbox.md'), Array.from({ length: 20 }, (_, i) => `- id: 2026-01-01-${i}\n  kind: fact\n  node: a:b\n  text: ${t(300)}\n  asked_by: [x]\n`).join(''));
    writeFileSync(join(dom, 'nodes', 'a-b.md'), `---\nid: a:b\n---\n## Facts\n` + `- [2026-01-01 → ${day}] ${t(200)}\n`.repeat(40));
    const res = spawnSync(process.execPath, [join(root, 'scripts/session-start.mjs')], {
      input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'b3', cwd: repo }),
      env: { PATH: process.env.PATH, HOME: tmp, CLAUDE_CONFIG_DIR: join(tmp, 'config'), CLAUDE_PLUGIN_ROOT: root },
      encoding: 'utf8',
    });
    const ctx = JSON.parse(res.stdout).hookSpecificOutput.additionalContext;
    const rules = read('rules/rules.md').trim();
    return ctx.slice(ctx.indexOf(rules) + rules.length).trim();
  } catch {
    return null;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
const resume = resumeText();
const b3 = resume === null ? null : chars(resume);
row('B3', 'resume injection', '≤ 2,000 chars', b3 === null ? 'not measured' : String(b3), b3 === null ? null : b3 <= 2000);

// The env of every claude call this script makes: none of the caller's ONSCOPE_* (a master's would aim the plugin's hooks
// at the real master settings, 2026-11-04).
const childEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ONSCOPE_')));

// B1: total startup tokens of one haiku turn, each call in its own empty temp folder.
function startupTokens(extra) {
  const dir = mkdtempSync(join(tmpdir(), 'onscope-b1-'));
  const cwd = join(dir, 'cwd');
  // The plugin's hooks run in these calls and write to the config dir: the session journal, and in a master's env
  // (ONSCOPE_MASTER) the master settings, rewritten to point at this copy (2026-11-04). --settings env moves the
  // whole call to a temp config dir (the login still works: checked with Claude Code 2.1.318), and ONSCOPE_* is dropped.
  const config = join(dir, 'config');
  for (const d of [cwd, config]) mkdirSync(d);
  const env = childEnv;
  try {
    // --strict-mcp-config: MCP servers connect at different times per call, which swings totals by thousands; onscope ships none.
    // --setting-sources project: the temp cwd has no project settings, so user plugins (onscope itself, once installed) and
    // user hooks load in neither arm; auth is not a setting.
    const base = ['-p', 'Reply with the single word ok.', '--model', 'haiku', '--max-turns', '1', '--output-format', 'json', '--strict-mcp-config', '--setting-sources', 'project', '--settings', JSON.stringify({ env: { CLAUDE_CONFIG_DIR: config } })];
    const res = spawnSync(process.env.ONSCOPE_CLAUDE_BIN || 'claude', [...base, ...extra], { cwd, env, encoding: 'utf8', timeout: Number(process.env.ONSCOPE_B1_TIMEOUT_MS) || 120e3 });
    if (res.error?.code === 'ETIMEDOUT') throw new Error('claude timed out');
    if (res.error) throw new Error(res.error.code || 'spawn failed');
    if (res.signal) throw new Error(`claude killed by ${res.signal}`);
    if (res.status !== 0) throw new Error(`claude exited ${res.status}`);
    let reply;
    try { reply = JSON.parse(res.stdout); } catch { throw new Error('reply is not JSON'); }
    if (reply?.is_error) throw new Error('reply is an error');
    const total = ['input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens'].reduce((sum, k) => sum + (reply?.usage?.[k] ?? NaN), 0);
    if (!Number.isFinite(total)) throw new Error('reply has no usage');
    if (total <= 0) throw new Error('reply counts no tokens');
    // A Claude Code that stops applying --settings env CLAUDE_CONFIG_DIR would write this call's session (and the
    // plugin's journals) into the real config dir: no session file here means the isolation above no longer holds.
    const sessions = existsSync(join(config, 'projects')) ? readdirSync(join(config, 'projects'), { recursive: true }).filter((f) => String(f).endsWith('.jsonl')) : [];
    if (!sessions.length) throw new Error('the temp config dir got no session file: Claude Code did not apply --settings env CLAUDE_CONFIG_DIR (or saved no session), so this call may have written the real config dir');
    return total;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
// B1 raised from 4,000 by the owner on 2026-11-04: the 0.2.0 rules page with a full Thai resume measured +4,270.
// Kept at 4,500 by the owner on 2026-11-04 after the 0.2.2 rules cut: +3,167 (worst +4,110), and the next 500 up is 4,500.
let b1Failed = false;
let b1Note = '';
if (!wantB1) {
  row('B1', 'startup context', '≤ 4,500 tokens', 'not measured: run with --b1', null);
} else {
  try {
    const worstText = resume || 'ทดสอบ'.repeat(400);
    if (!resume) b1Note = `B1 worst case used a fixed 2,000-char Thai text: ${resume === null ? 'B3 was not measured' : 'B3 injected nothing'}.`;
    const bare = startupTokens([]);
    const plain = startupTokens(['--plugin-dir', root]) - bare;
    const worst = startupTokens(['--plugin-dir', root, '--append-system-prompt', worstText]) - bare;
    if (plain <= 0) throw new Error('onscope added nothing'); // the rules page alone is thousands of chars
    if (worst < plain) throw new Error('worst case below plain');
    row('B1', 'startup context', '≤ 4,500 tokens', `+${plain} (worst +${worst})`, plain <= 4500 && worst <= 4500);
  } catch (e) {
    b1Failed = true;
    row('B1', 'startup context', '≤ 4,500 tokens', `not measured: ${e.message}`, null);
  }
}
rows.unshift(rows.pop()); // B1 needs the B3 text, so it is counted after B3 but listed first

const hooks = existsSync(join(root, 'hooks/hooks.json')) ? JSON.parse(read('hooks/hooks.json')).hooks ?? {} : {};
let handlers = 0;
let blocking = 0;
for (const [event, groups] of Object.entries(hooks)) {
  for (const group of groups) {
    for (const h of group.hooks ?? []) {
      handlers++;
      if (['PreToolUse', 'PermissionRequest'].includes(event) && !h.async) blocking++;
    }
  }
}
row('B4', 'hooks (entries / blocking)', '≤ 17 / ≤ 5', `${handlers} / ${blocking}`, handlers <= 17 && blocking <= 5);

const mods = files('mods', (n) => n.endsWith('.tsx')).map((p) => p.split(sep).join('/')).filter((p) => !p.startsWith('mods/lib/') && p !== 'mods/index.tsx'); // index.tsx only wires the mods
row('B5', 'mods', '≤ 4', String(mods.length), mods.length <= 4);

const skills = files('skills', (n) => n === 'SKILL.md');
const longDesc = skills.filter((p) => chars(skillDescription(read(p))) > 300);
row('B6', 'skills / descriptions > 300 chars', '≤ 12 / 0', `${skills.length} / ${longDesc.length}`, skills.length <= 12 && longDesc.length === 0);

const code = [...files('scripts', (n) => n.endsWith('.mjs')), ...files('skills', (n) => n.endsWith('.mjs'))];
const codeLines = code.reduce((sum, p) => sum + lines(p), 0);
const tsxLines = files('mods', (n) => n.endsWith('.tsx') || n.endsWith('.ts')).reduce((sum, p) => sum + lines(p), 0);
// B7 script lines raised from 4,800 to 5,000 by the owner on 2026-11-05: the added code is guard code from real incidents, and trimming comments further would hurt reading.
row('B7', 'script lines / mods TSX', '≤ 5,000 / ≤ 2,600', `${codeLines} / ${tsxLines}`, codeLines <= 5000 && tsxLines <= 2600);

// C1: what an idle session costs the machine (goal 5). The pane polls every second, so a slow poll (#465: a 22 MB grep
// each tick) shows here as CPU, not tokens. Each session's CPU is its process tree's, dead children summed in.
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const ms = (name, fallback) => (/^\d+$/.test(process.env[name] ?? '') ? Number(process.env[name]) : fallback);
function cpuByPid() {
  const tree = new Map(); // pid -> { ppid, s }
  if (process.platform === 'linux') {
    const tick = Number(spawnSync('getconf', ['CLK_TCK'], { encoding: 'utf8' }).stdout) || 100;
    for (const pid of readdirSync('/proc').filter((n) => /^\d+$/.test(n))) {
      try {
        const f = readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^.*\) /, '').split(' ');
        tree.set(Number(pid), { ppid: Number(f[1]), s: (Number(f[11]) + Number(f[12]) + Number(f[13]) + Number(f[14])) / tick });
      } catch {
        // gone meanwhile
      }
    }
    return tree;
  }
  const r = spawnSync('ps', ['-S', '-A', '-o', 'pid=,ppid=,time='], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (r.error || r.status !== 0) throw new Error(`ps failed: ${r.error?.message ?? r.stderr.trim()}`);
  for (const m of r.stdout.matchAll(/^\s*(\d+)\s+(\d+)\s+(?:(\d+)-)?([\d:.]+)\s*$/gm)) {
    const s = m[4].split(':').reduce((sum, part) => sum * 60 + Number(part), 0) + Number(m[3] ?? 0) * 86400;
    tree.set(Number(m[1]), { ppid: Number(m[2]), s });
  }
  return tree;
}
function treeSeconds(tree, pid) {
  if (!tree.has(pid)) throw new Error(`session process ${pid} is gone`);
  let sum = 0;
  const todo = [pid];
  while (todo.length) {
    const p = todo.pop();
    sum += tree.get(p).s;
    for (const [k, v] of tree) if (v.ppid === p) todo.push(k);
  }
  return sum;
}
function idleCpu() {
  const claude = process.env.ONSCOPE_CLAUDE_BIN || 'claude';
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'onscope-cpu-')));
  const env = childEnv;
  const started = [];
  try {
    // A copy of the plugin: Claude Code writes the mods' types and a tsconfig.json into a --plugin-dir folder.
    const plugin = join(dir, 'plugin');
    // .claude: a main clone's worktrees live there, each a whole repo.
    const skip = new Set(['.claude', 'tests', 'evals', 'tsconfig.json', join('.claude-plugin', 'types')]);
    const anywhere = new Set(['.git', 'node_modules']);
    cpSync(root, plugin, { recursive: true, filter: (src) => !skip.has(relative(root, src)) && !anywhere.has(basename(src)) });
    const sessions = ['pane', 'bare'].map((kind) => {
      const config = join(dir, kind, 'config');
      mkdirSync(config, { recursive: true });
      // CLAUDE_CONFIG_DIR only in --settings: in the spawn env it would make the client start a daemon of its own there.
      const settings = { env: { CLAUDE_CONFIG_DIR: config, ...(kind === 'pane' ? { ONSCOPE_MASTER: join(config, 'onscope') } : {}) } };
      // cwd: the plugin's own folder, since a background session refuses a folder the user has not trusted (a temp one).
      const res = spawnSync(claude, ['--bg', '--plugin-dir', plugin, '--setting-sources', 'project', '--strict-mcp-config', '--name', `cpu-check-${kind}`, '--settings', JSON.stringify(settings)], { cwd: root, env, encoding: 'utf8', timeout: 60e3 });
      const id = /backgrounded · (\w+)/.exec(res.stdout ?? '')?.[1];
      const said = (res.stderr || res.stdout || '').trim().split('\n')[0].slice(0, 160);
      if (!id) throw new Error(`claude --bg gave no session id (${res.error ? res.error.code : `exit ${res.status}: ${said}`})`);
      started.push(id);
      return { kind, id, config };
    });
    const deadline = Date.now() + ms('ONSCOPE_CPU_START_MS', 30e3);
    for (const s of sessions) {
      for (;;) {
        const folder = join(s.config, 'sessions');
        const file = existsSync(folder) && readdirSync(folder).filter((f) => f.endsWith('.json')).map((f) => { try { return JSON.parse(readFileSync(join(folder, f), 'utf8')); } catch { return {}; } }).find((j) => j.jobId === s.id);
        const events = join(s.config, 'onscope', 'pane-events.jsonl');
        const pane = s.kind !== 'pane' || (existsSync(events) && readFileSync(events, 'utf8').includes('"poll.start"'));
        if (file && Number.isInteger(file.pid) && pane) {
          s.pid = file.pid;
          break;
        }
        if (Date.now() > deadline) throw new Error(!file || !Number.isInteger(file.pid) ? `the ${s.kind} session wrote no pid` : 'the master pane did not start');
        sleep(250);
      }
    }
    sleep(ms('ONSCOPE_CPU_SETTLE_MS', 10e3)); // past the start-up work
    const before = cpuByPid();
    const t0 = Date.now();
    sleep(ms('ONSCOPE_CPU_WINDOW_MS', 30e3));
    const after = cpuByPid();
    const wall = (Date.now() - t0) / 1000;
    const pct = (s) => (100 * (treeSeconds(after, s.pid) - treeSeconds(before, s.pid))) / wall;
    return { pane: pct(sessions[0]), bare: pct(sessions[1]), wall };
  } finally {
    // Also any session whose id was not read from --bg's output: every session file in these temp config dirs is ours.
    for (const kind of ['pane', 'bare']) {
      const folder = join(dir, kind, 'config', 'sessions');
      for (const f of existsSync(folder) ? readdirSync(folder) : []) {
        try {
          const id = JSON.parse(readFileSync(join(folder, f), 'utf8')).jobId;
          if (id && !started.includes(id)) started.push(id);
        } catch {
          // not a session file
        }
      }
    }
    for (const id of started) {
      for (const verb of ['stop', 'rm']) {
        const r = spawnSync(claude, [verb, id], { env, encoding: 'utf8', timeout: 30e3 });
        if (r.error || r.status !== 0) process.stderr.write(`C1: claude ${verb} ${id} failed (${r.error ? r.error.code : `exit ${r.status}: ${(r.stderr || '').trim().slice(0, 160)}`}); check \`claude ps\`\n`);
      }
    }
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    } catch (e) {
      process.stderr.write(`C1: could not remove ${dir}: ${e.message}\n`);
    }
  }
}
// The budget is the owner's to set; 3% of one core is a first line (2026-11-21 measured 2.1% with the pane, 1.5% without).
let c1 = ['not measured: run with --cpu', null];
if (wantCpu) {
  try {
    const c = idleCpu();
    c1 = [`${c.pane.toFixed(1)}% (no pane ${c.bare.toFixed(1)}%, ${Math.round(c.wall)} s)`, c.pane <= 3];
  } catch (e) {
    c1 = [`not measured: ${e.message}`, null];
  }
}
row('C1', 'idle CPU: bg session + master pane', '≤ 3% of a core', ...c1);

const head = ['#', 'what', 'budget', 'now', ''];
const width = head.map((h, k) => Math.max(chars(h), ...rows.map((r) => chars(r[k]))));
const fmt = (r) => r.map((c, k) => c + ' '.repeat(width[k] - chars(c))).join('  ').trimEnd();
console.log(fmt(head));
for (const r of rows) console.log(fmt(r));
for (const p of longDesc) console.log(`⚠️ ${p}: description is ${chars(skillDescription(read(p)))} chars`);
const warned = rows.filter((r) => r[4] === '⚠️').length;
if (b1Note) console.log(b1Note);
console.log(warned ? `${warned} budget(s) over: warn only, nothing blocks.` : 'All counted budgets within limits (– = not counted here).');
if (b1Failed) process.exitCode = 1;

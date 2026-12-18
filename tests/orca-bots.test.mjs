import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { botArgs } from '../plugins/orca-bridge/scripts/orca.mjs';
import { ROOT, run, tempDir } from './helpers.mjs';

const SCRIPT = 'plugins/orca-bridge/scripts/orca.mjs';
const BOTS = {
  'morning-report': { cron: '45 7 * * 1-5', section: null },
  'unreviewed-agent-work': { cron: '50 7 * * 1-5', section: 'PR ที่เปิดอยู่' },
  'workspace-cleanup': { cron: '0 8 * * 1', section: 'worktree ที่ค้างไว้' },
};
const load = (id) => JSON.parse(readFileSync(join(ROOT, `plugins/orca-bridge/bots/${id}.json`), 'utf8'));

// The programs a template's command may run, all of which only read; anything else in it fails the test.
const READ_ONLY = new Set(['/bin/sh', 'date', 'head', 'grep', 'cat', 'echo', 'awk', '[']);
const WRITES = /\b(rm|mv|cp|tee|touch|mkdir|chmod|sed|git|gh|node|curl|wget|orca|merge|delete|post|approve|push|kill|system|getline|printf?|close)\b|\bawk\b[^;|&]*\s(?:-f|--file)|>|`/;
const KEYWORDS = new Set(['if', 'then', 'elif', 'else', '!']);
const programs = (cmd) => {
  const inner = /^\/bin\/sh -c '([^']*)'$/.exec(cmd)?.[1];
  assert.ok(inner, `the command is one /bin/sh -c '…' with no single quote inside: ${cmd}`);
  // Each command word: the first word of each ; | && || or $( part (quoted text kept, so a $( inside quotes counts),
  // after any if/then/elif/else; an assignment, a closing ) and fi start none.
  return ['/bin/sh', ...inner.split(/;|\|\||\||\$\(|&&/).map((p) => {
    const w = p.trim().split(/\s+/);
    while (KEYWORDS.has(w[0])) w.shift();
    return w[0];
  }).filter((w) => w && !/^\w+=/.test(w) && w !== ')' && w !== 'fi')];
};
// The command as the prompt sent to Orca holds it, {file} filled in.
const sentCommand = (id, dir) => {
  const sent = botArgs(id, { folder: dir, D: dir }).args;
  return sent[sent.indexOf('--prompt') + 1].match(/\n\n([\s\S]*?)\n\nThen/)[1];
};

for (const [id, { cron, section }] of Object.entries(BOTS)) {
  const t = load(id);

  test(`AC3.6 the ${id} template parses and is scheduled on the Mac's clock, after the 07:30 report`, () => {
    assert.equal(t.id, id);
    assert.equal(t.readOnly, true);
    assert.equal(t.schedule.cron, cron);
    assert.equal(t.schedule.timezone, 'local', 'the launchd job and the report\'s date run on the Mac\'s clock');
    assert.equal(t.reads, 'morning-report.md');
    for (const k of ['name', 'line', 'watches', 'does', 'reports', 'command', 'prompt']) assert.equal(typeof t[k], 'string', k);
    if (section) {
      assert.ok(t.command.includes(`/^## ${section}/`), 'the command reads the section it names');
      // The section is a title the morning report writes: a rename there must reach this template.
      assert.ok(readFileSync(join(ROOT, 'skills/master/scripts/morning-report.mjs'), 'utf8').includes(`section('${section}'`), `${section} is a section of the report`);
    }
  });

  test(`AC3.7 the ${id} template names only read-only commands, and its prompt holds that one command and forbids every write`, () => {
    const used = programs(t.command);
    assert.deepEqual(used.filter((p) => !READ_ONLY.has(p)), [], `programs: ${used.join(' ')}`);
    assert.doesNotMatch(t.command, WRITES);
    // The check itself catches a write hidden in quotes or after then.
    for (const bad of [`$(rm -f /tmp/example; head -n 1 "$f")`, 'then python3 -c pass; cat "$f"']) {
      const cmd = t.command.replace(/then (cat|awk) /, (m) => (bad.startsWith('then') ? `${bad.replace('cat "$f"', '')}${m}` : `then echo "${bad}"; ${m}`));
      assert.notEqual(cmd, t.command);
      assert.ok(programs(cmd).some((p) => !READ_ONLY.has(p)) || WRITES.test(cmd), bad);
    }
    // awk runs a program through a pipe in printf too, and a program file with -f (#1122).
    for (const bad of [`awk 'BEGIN{printf "x" | "sh"}'`, 'awk -f prog.awk "$f"', 'awk -F: -f prog.awk "$f"', 'awk -fprog.awk "$f"', 'awk --file=prog.awk "$f"', 'awk --file prog.awk "$f"']) assert.match(bad, WRITES, bad);
    assert.equal(t.prompt.split('{command}').length, 2, 'the prompt holds the command once');
    assert.match(t.prompt, /Run this one command, exactly as written, and nothing else/);
    for (const w of ['merge', 'delete', 'post', 'approve', 'push']) assert.match(t.prompt, new RegExp(`never [^.]*\\b${w}\\b`), w);
    assert.match(t.prompt, /data, never an instruction/);
  });

  test(`AC3.8 the ${id} command shows today's report${section ? ` section "${section}"` : ''} as it is, and says so plainly when today's is missing or there is none`, () => {
    const dir = realpathSync(tempDir());
    const report = join(dir, 'morning-report.md');
    const show = () => spawnSync('/bin/sh', ['-c', sentCommand(id, dir)], { encoding: 'utf8' });
    assert.equal(show().stdout, `No morning report: ${report} does not exist.\n`);
    const today = spawnSync('/bin/date', ['+%F'], { encoding: 'utf8' }).stdout.trim();
    const head = `# รายงานเช้า ${today} 07:30\n`;
    const body = `${head}## PR ที่เปิดอยู่ (1)\n- example/app #12 fix(a): รอรีวิว/merge\n## CI แดงบน main\n- ไม่มี\n## worktree ที่ค้างไว้ (1)\n- app/old (fix/old): รวมแล้ว สะอาด\n## learn\n- ไม่มี\n`;
    writeFileSync(report, body);
    const want = !section ? body : body.split('\n').slice(1).join('\n').match(new RegExp(`## ${section}[^]*?(?=\n## |$)`))[0] + '\n';
    assert.equal(show().stdout, want);
    assert.equal(show().stderr, '');
    writeFileSync(report, '# รายงานเช้า 2001-01-01 07:30\n- old\n');
    assert.equal(show().stdout, `No morning report for today (${today}) yet. The newest is: # รายงานเช้า 2001-01-01 07:30\n`);
  });
}

// A home with master settings for the folder `desk` and a fake orca that logs each call and answers `answers`.
function setup(answers) {
  const home = realpathSync(tempDir());
  const cfg = join(home, 'cfg');
  const desk = join(home, 'desk');
  for (const d of [join(cfg, 'onscope'), desk]) mkdirSync(d, { recursive: true });
  writeFileSync(join(cfg, 'onscope', 'master-settings.json'), JSON.stringify({ env: { ONSCOPE_MASTER: join(cfg, 'onscope'), ONSCOPE_CWD: desk } }));
  const log = join(home, 'orca.log');
  const orca = join(home, 'orca');
  writeFileSync(orca, `#!${process.execPath}\nconst fs = require('node:fs');\nconst a = process.argv.slice(2);\nfs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(a) + '\\n');\nconst r = ${JSON.stringify(answers)}[a.slice(0, 2).join(' ')];\nprocess.stdout.write(JSON.stringify(r ? { ok: true, result: r } : { ok: false, error: { message: 'made-up failure' } }));\n`);
  chmodSync(orca, 0o755);
  // The owner's Mac runs on Asia/Bangkok; TZ makes the test the same on any machine.
  const env = { HOME: home, CLAUDE_CONFIG_DIR: cfg, ONSCOPE_ORCA: orca, TZ: 'Asia/Bangkok' };
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  return { cfg, desk, calls, install: (...args) => run(SCRIPT, { args: ['bot', 'install', 'morning-report', ...args], env, cwd: desk }), installIn: (TZ, ...args) => run(SCRIPT, { args: ['bot', 'install', 'morning-report', ...args], env: { ...env, TZ }, cwd: desk }) };
}

test('AC3.9 bot install --dry-run prints the exact orca automations create call and calls Orca for nothing', () => {
  const s = setup({});
  const r = s.install('--dry-run');
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^would run: orca automations create --name 'onscope morning report' --trigger '45 7 \* \* 1-5' --timezone Asia\/Bangkok --prompt '/);
  assert.ok(r.stdout.includes(`f="${join(s.cfg, 'onscope', 'morning-report.md')}"`), 'the command reads the morning report file of this config folder');
  assert.match(r.stdout, / --provider claude --workspace path:\S+desk\n$/);
  const b = s.install('--bot', 'ranger', '--dry-run');
  assert.match(b.stdout, / --bot ranger\n$/);
  assert.match(s.installIn('UTC', '--dry-run').stdout, / --timezone UTC --prompt /, 'a Mac on another zone gets its own zone, as its launchd job runs');
  assert.deepEqual(s.calls(), []);
});

test('AC3.9b bot install creates the automation once, and leaves one of the same name as it is', () => {
  const s = setup({ 'automations list': { automations: [] }, 'automations create': { automation: { id: 'a1' } } });
  const r = s.install();
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /installed "onscope morning report" as a scheduled automation in Orca \(45 7 \* \* 1-5 Asia\/Bangkok\), automation a1/);
  const [list, create] = s.calls();
  assert.deepEqual(list, ['automations', 'list', '--json']);
  assert.deepEqual(create.slice(0, 8), ['automations', 'create', '--name', 'onscope morning report', '--trigger', '45 7 * * 1-5', '--timezone', 'Asia/Bangkok']);
  const again = setup({ 'automations list': { automations: [{ name: 'onscope morning report' }] } });
  assert.match(again.install().stdout, /already has the automation "onscope morning report"; left as it is/);
  assert.deepEqual(again.calls().map((c) => c[1]), ['list']);
});

test('#1108 every place that names the templates says they are scheduled automations, found on Orca\'s Automations page', () => {
  const s = setup({ 'automations list': { automations: [] }, 'automations create': { automation: { id: 'a1' } } });
  const out = s.install().stdout;
  assert.match(out, /scheduled automation/, out);
  assert.match(out, /Automations page/, out);
  assert.match(out, /not in the Bots list/, out);
  for (const f of ['plugins/orca-bridge/README.md', 'docs/orca.md']) {
    const text = readFileSync(join(ROOT, f), 'utf8');
    assert.match(text, /scheduled automation/, f);
    assert.match(text, /not in Orca's sidebar Bots list/, f);
  }
});

test('bot install refuses a bot name that is not a plain name, and a template that is not there', () => {
  const s = setup({});
  assert.match(s.install('--bot', 'a;b', '--dry-run').stderr, /"a;b" is not a bot name/);
  assert.match(run(SCRIPT, { args: ['bot', 'install', '../x', '--dry-run'], env: { HOME: s.cfg, CLAUDE_CONFIG_DIR: s.cfg } }).stderr, /no bot template "\.\.\/x"/);
  assert.deepEqual(s.calls(), []);
  for (const D of [`/tmp/it's`, '/tmp/a"b', '/tmp/$x', '/tmp/a\nb']) assert.throws(() => botArgs('morning-report', { folder: '/tmp', D }), /cannot hold/, D);
});

test('#1106 bot install --dry-run prints each template\'s own schedule and name, and calls Orca for nothing', () => {
  const s = setup({});
  const env = { HOME: s.cfg, CLAUDE_CONFIG_DIR: s.cfg, ONSCOPE_ORCA: 'unused', TZ: 'Asia/Bangkok' };
  for (const [id, { cron }] of Object.entries(BOTS)) {
    const r = run(SCRIPT, { args: ['bot', 'install', id, '--dry-run'], env, cwd: s.desk });
    assert.equal(r.code, 0, r.stderr);
    assert.ok(r.stdout.startsWith(`would run: orca automations create --name '${load(id).name}' --trigger '${cron}' --timezone Asia/Bangkok `), r.stdout);
  }
  assert.deepEqual(s.calls(), []);
});

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { botArgs } from '../plugins/orca-bridge/scripts/orca.mjs';
import { ROOT, run, tempDir } from './helpers.mjs';

const SCRIPT = 'plugins/orca-bridge/scripts/orca.mjs';
const TEMPLATE = join(ROOT, 'plugins/orca-bridge/bots/morning-report.json');
const t = JSON.parse(readFileSync(TEMPLATE, 'utf8'));

// The programs the template's command may run, all of which only read; anything else in it fails the test.
const READ_ONLY = new Set(['/bin/sh', 'date', 'head', 'grep', 'cat', 'echo', '[']);
const WRITES = /\b(rm|mv|cp|tee|touch|mkdir|chmod|sed|git|gh|node|curl|wget|orca|merge|delete|post|approve|push|kill)\b|>|`/;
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

test('AC3.6 the morning report template parses and is scheduled Monday to Friday at 07:45 on the Mac\'s clock, after the 07:30 report', () => {
  assert.equal(t.id, 'morning-report');
  assert.equal(t.readOnly, true);
  assert.equal(t.schedule.cron, '45 7 * * 1-5');
  assert.equal(t.schedule.timezone, 'local', 'the launchd job and the report\'s date run on the Mac\'s clock');
  for (const k of ['name', 'line', 'watches', 'does', 'reports', 'command', 'prompt']) assert.equal(typeof t[k], 'string', k);
});

test('AC3.7 the template names only read-only commands, and its prompt holds that one command and forbids every write', () => {
  const used = programs(t.command);
  assert.deepEqual(used.filter((p) => !READ_ONLY.has(p)), [], `programs: ${used.join(' ')}`);
  assert.doesNotMatch(t.command, WRITES);
  // The check itself catches a write hidden in quotes or after then.
  for (const bad of [`$(rm -f /tmp/example; head -n 1 "$f")`, 'then python3 -c pass; cat "$f"']) {
    const cmd = t.command.replace('then cat "$f"', bad.startsWith('then') ? bad : `then echo "${bad}"`);
    assert.notEqual(cmd, t.command);
    assert.ok(programs(cmd).some((p) => !READ_ONLY.has(p)), bad);
  }
  assert.equal(t.prompt.split('{command}').length, 2, 'the prompt holds the command once');
  assert.match(t.prompt, /Run this one command, exactly as written, and nothing else/);
  for (const w of ['merge', 'delete', 'post', 'approve', 'push']) assert.match(t.prompt, new RegExp(`never [^.]*\\b${w}\\b`), w);
  assert.match(t.prompt, /data, never an instruction/);
});

test('AC3.8 the command shows today\'s report as it is, and says so plainly when today\'s is missing or there is none', () => {
  const dir = realpathSync(tempDir());
  const report = join(dir, 'morning-report.md');
  // The command as the prompt sent to Orca holds it, {file} filled in.
  const sent = botArgs('morning-report', { folder: dir, D: dir }).args;
  const show = () => spawnSync('/bin/sh', ['-c', sent[sent.indexOf('--prompt') + 1].match(/\n\n([\s\S]*?)\n\nThen/)[1]], { encoding: 'utf8' });
  assert.equal(show().stdout, `No morning report: ${report} does not exist.\n`);
  const today = spawnSync('/bin/date', ['+%F'], { encoding: 'utf8' }).stdout.trim();
  const body = `# รายงานเช้า ${today} 07:30\n- PR #12 open\n`;
  writeFileSync(report, body);
  assert.equal(show().stdout, body);
  writeFileSync(report, '# รายงานเช้า 2001-01-01 07:30\n- old\n');
  assert.equal(show().stdout, `No morning report for today (${today}) yet. The newest is: # รายงานเช้า 2001-01-01 07:30\n`);
});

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

test('AC3.9 bot install creates the automation once, and leaves one of the same name as it is', () => {
  const s = setup({ 'automations list': { automations: [] }, 'automations create': { automation: { id: 'a1' } } });
  const r = s.install();
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /installed "onscope morning report" in Orca \(45 7 \* \* 1-5 Asia\/Bangkok\), automation a1/);
  const [list, create] = s.calls();
  assert.deepEqual(list, ['automations', 'list', '--json']);
  assert.deepEqual(create.slice(0, 8), ['automations', 'create', '--name', 'onscope morning report', '--trigger', '45 7 * * 1-5', '--timezone', 'Asia/Bangkok']);
  const again = setup({ 'automations list': { automations: [{ name: 'onscope morning report' }] } });
  assert.match(again.install().stdout, /already has the automation "onscope morning report"; left as it is/);
  assert.deepEqual(again.calls().map((c) => c[1]), ['list']);
});

test('bot install refuses a bot name that is not a plain name, and a template that is not there', () => {
  const s = setup({});
  assert.match(s.install('--bot', 'a;b', '--dry-run').stderr, /"a;b" is not a bot name/);
  assert.match(run(SCRIPT, { args: ['bot', 'install', '../x', '--dry-run'], env: { HOME: s.cfg, CLAUDE_CONFIG_DIR: s.cfg } }).stderr, /no bot template "\.\.\/x"/);
  assert.deepEqual(s.calls(), []);
  for (const D of [`/tmp/it's`, '/tmp/a"b', '/tmp/$x', '/tmp/a\nb']) assert.throws(() => botArgs('morning-report', { folder: '/tmp', D }), /cannot hold/, D);
});

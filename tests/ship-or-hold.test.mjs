// #1327: where a merge deploys, the owner says before the work whether the finished PR ships by itself or is held. The
// words of it (lib/ship.mjs), then worker.mjs --ship-ask, --hold and --go --deploys ship on real git.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { addedLines, askTask, beyondYes, holdTask, isAnswer, joinTask, landTask, laterAnswer, putBack, voidRow, SHIP_HOLD, SHIP_YES, startTask, takesShipBack, wordOn } from '../skills/master/scripts/lib/ship.mjs';
import { goVoid, isStop, laterTagAnswer, sameTask, saidByOwner, saysNo } from '../skills/master/scripts/lib/approve.mjs';
import { ROOT } from './helpers.mjs';
import { adopt, AS_WORKER, listAgents, NO_THREAD, ownSession, pressRows, run, setup, threadFile, WORKER, workers } from './lib/worker-fixture.mjs';

test('a stop takes an early ship yes back; the go-ahead itself and a plain message do not', () => {
  const at = { name: 'refund', pr: 12, workers: ['refund', 'invoice'] };
  const stops = ['stop', 'Stop everything', 'please stop', 'ok, wait', 'hold on', 'cancel that', 'hmm. never mind', 'หยุดก่อน', 'โอเค หยุดก่อนนะ', 'รอก่อน', 'ยกเลิก', 'พักไว้ก่อน', 'เดี๋ยวก่อน', 'don’t ship it', "don't deploy yet", 'do not merge #12', 'ask me before production', 'ship it later', 'ยังไม่ต้องขึ้น production', 'อย่าเพิ่งขึ้นนะ', 'อย่าปล่อย', 'refund: hold it', 'put refund on hold', 'refund รอก่อน', "don't ship anything, invoice is broken", 'block the release', 'refund is not ready', 'not ready yet', 'take it back', 'I take that back', "don't send it out yet", 'do not turn it on yet', 'nothing goes out today', 'อย่าพึ่งขึ้น', 'ช่วงนี้อย่าพึ่งนะ', 'พรุ่งนี้ค่อยขึ้น', 'ผมขอดูก่อนนะ', 'ห้ามขึ้นเด็ดขาด', 'skip refund', 'invoice: stop everything', 'put all of it on hold, invoice too', 'invoice กับทั้งหมด หยุดไว้', 'หยุดทุกตัว รวม invoice', '#12 wait', 'put #12 on hold', "don't ship it when done", 'ask me before it ships when done', 'ship it when I say it is ready', 'ไม่ต้องถาม แต่ยังไม่ต้องขึ้น', "I am still fixing prod. ship refund when that's done", 'merge refund when that is done', 'deploy refund when ready for the launch on Friday', 'release refund when done with the client demo', 'ship PR #12 when it is ready to be announced', 'merge when ready and I say go', 'ship when done, but ask me first', 'ship it when ready, not before I look', 'ship when done, unless I say otherwise', 'merge when green. Ask me before', 'deploy when ready, not today', 'ไม่ต้องถาม เดี๋ยวผมบอกเองว่าจะ deploy เมื่อไหร่', 'the tests fail, ship it when done'];
  for (const t of ['ปุ่ม cancel ใช้ไม่ได้', 'หน้า pause ยังช้า']) assert.equal(takesShipBack(t, at), false, t);
  for (const t of stops) assert.equal(takesShipBack(t, at), true, t);
  const ordinary = ['thanks', 'ขอบคุณ', 'ไม่เป็นไร', 'yes', 'no', 'the button does not align', 'make the header blue', 'refund: the total is not shown', 'when will it ship?', 'ขึ้น production หรือยัง', 'รอบนี้ดีมาก', 'ship refund', 'stop invoice', 'invoice: hold it', "don't merge #13", 'ปุ่มนี้สีไม่ตรง', 'is it live yet?', 'read the 3.2 notes', "don't stop", 'ปุ่มนี้ไม่ค่อยสวย', 'ค่อยๆ ทำก็ได้', '#13 wait', 'ship it when done', 'ship when done', 'ไม่ต้องถามแล้ว ขึ้นเลย', 'merge it when it is green', 'deploy when ready', 'ok, ship refund when done', 'Ship PR #12 when ready.', 'ไม่ต้องถามแล้ว ขึ้นเลยครับ'];
  for (const t of ordinary) assert.equal(takesShipBack(t, at), false, t);
  // Typed in the worker's own session, every word is about it, another worker's name or not.
  assert.equal(takesShipBack('stop, invoice needs this first', { ...at, own: true }), true);
  assert.equal(takesShipBack('stop invoice', { ...at, own: true }), true);
});

test('#1201: a freeze takes an early ship yes back, and one that is over does not', () => {
  const at = { name: 'refund', pr: 12, workers: ['refund', 'invoice'] };
  for (const t of [
    'code freeze', 'freeze merges', 'Code freeze!', 'freeze all the merges please', 'main is frozen', 'main is still frozen', 'code freeze แล้ว', 'the header is blue now. code freeze from now',
    'the code freeze is not over', 'the code freeze is over at 17:00', 'the code freeze is over; new code freeze now', 'พรุ่งนี้เลิก code freeze', 'code freeze for invoice', 'merge freeze, #13 too',
    'ship refund when done, code freeze tomorrow', 'ship refund once the code freeze is over', 'code freeze. ship refund when done',
  ]) for (const own of [false, true]) assert.equal(takesShipBack(t, { ...at, own }), true, t);
  for (const t of [
    'unfreeze', 'unfreeze merges', 'the code freeze is over', 'the code freeze has been lifted', 'code freeze จบแล้ว', 'the code freeze is over, ship refund', 'ok, code freeze ended. ship PR #12',
    'fix the screen that freezes', 'the freezer list shows wrong counts', 'ship the freezer page', 'freeze the first column of the table',
  ]) for (const own of [false, true]) assert.equal(takesShipBack(t, { ...at, own }), false, t);
});

test('what the owner typed as an answer is read as their words, a pressed label with its question', () => {
  const [, row] = pressRows('invoice (a-1): which color?', 'stop, do not ship refund', { labels: ['blue', 'red'] });
  assert.deepEqual(saidByOwner(row), [{ text: 'stop, do not ship refund', at: row.timestamp, to: 'invoice (a-1): which color?', first: 'blue' }]);
  const [, label] = pressRows('refund (a-2): merge PR #12?', 'not yet', { labels: ['merge', 'not yet'] });
  assert.deepEqual(saidByOwner(label), [{ text: 'not yet', at: label.timestamp, to: 'refund (a-2): merge PR #12?', first: 'merge', asked: 'refund (a-2): merge PR #12?' }]);
  label.toolUseResult.annotations = { 'refund (a-2): merge PR #12?': { notes: 'hold it' } };
  assert.equal(saidByOwner(label)[1].text, 'hold it');
  const no = { type: 'user', timestamp: 'x', message: { content: [{ type: 'tool_result', is_error: true, content: 'The user doesn\'t want to proceed with this tool use. To tell you how to proceed, the user said:\nstop' }] } };
  assert.deepEqual(saidByOwner(no), [{ text: 'stop', at: 'x' }]);
  assert.deepEqual(saidByOwner({ type: 'user', message: { content: [{ type: 'tool_result', content: 'stop' }] } }), []);
});

test('the diff net: files outside, migrations, deploy config and bulk deletes are refused; spend, send and single deletes are shown', () => {
  const see = (files, lines = [], scope = 'src/**, api/refunds/**') => beyondYes({ files, added: lines.map(([file, line], i) => ({ file, at: i + 1, line })), scope, repo: '/r' });
  const none = { hard: [], soft: [] };
  const of = (line, file = 'src/a.ts') => see([file], [[file, line]]);
  // Ordinary work: owned code, and the tests, docs, README and CHANGELOG beside it.
  assert.deepEqual(see(['src/a.ts', 'src/a.test.ts', 'tests/refund.test.mjs', 'docs/refunds.md', 'README.md', 'CHANGELOG.md', 'src/forms/schema.ts', 'src/deploy/StatusBadge.tsx', 'src/supabase/client.ts', 'src/locales/app.json', 'src/MigrationBanner.tsx']), none);
  assert.match(see(['lib/b.ts']).hard.join(), /outside its scope \(lib\/b\.ts\)/);
  assert.match(see(['src/a.ts'], [], '').hard.join(), /outside its scope/, 'a scope that names no file covers none');
  assert.deepEqual(see(['packages/web/README.md']), { hard: [], soft: ['packages/web/README.md: outside its scope'] });
  for (const f of ['src/db/migrations/1_x.sql', 'src/prisma/schema.prisma', 'src/supabase/migrations/2_y.sql', 'src/db/migrate/3_z.rb', 'src/db/schema.rb', 'src/migrations/x.test.ts']) assert.match(see([f]).hard.join(), /migration/, f);
  for (const f of ['.github/workflows/ci.yml', 'infra/main.tf', 'deploy/web.yaml', 'Dockerfile', 'amplify.yml', 'heroku.yml', 'apphosting.staging.yaml', 'vercel.json', 'fly.toml', 'src/wrangler.toml', '.env.production', 'scripts/deploy.sh']) assert.match(see([f], [], '**/*').hard.join(), /deploy or hosting/, f);
  for (const l of ["db.query('DELETE FROM orders WHERE id = 1')", 'await prisma.order.deleteMany()', 'DROP TABLE x', 'alter table x add y int;', 'TRUNCATE orders', "await supabase.from('orders').delete().eq('id', 1)"]) assert.match(of(l).hard.join(), /deletes in bulk or changes tables \(src\/a\.ts:1\)/, l);
  assert.match(see(['src/a.ts'], [['src/a.ts', "  .from('orders')"], ['src/a.ts', '  .delete()']]).hard.join(), /src\/a\.ts:2/, 'over two lines');
  for (const l of ['className="truncate text-sm"', '<button>Delete from favourites</button>', 'seen.delete(key)', 'const deleted = list.filter(keep);']) assert.deepEqual(of(l), none, l);
  for (const l of ["import Stripe from 'stripe'", 'await sendEmail(user)', 'client.send(new SendEmailCommand(x))', 'await prisma.order.delete({ where: { id } })', 'await Order.findByIdAndDelete(id)']) {
    assert.deepEqual(of(l).hard, [], l);
    assert.match(of(l).soft.join(), /^src\/a\.ts:1: (?:may spend money|may send to people|deletes a row)/, l);
  }
  // Only what a test runner or a doc tool reads says nothing.
  for (const f of ['src/a.test.ts', 'tests/helpers.ts', 'src/__tests__/a.ts', 'docs/refunds.md']) assert.deepEqual(see([f], [[f, 'sendEmail()'], [f, 'x.deleteMany()']]), none, f);
  assert.match(see(['requirements.txt'], [['requirements.txt', 'evil==1.0']]).hard.join(), /outside its scope/, 'a .txt is no doc by its name');
  assert.deepEqual(see(['docs/notes.txt']), none);
  assert.match(see(['pages/api/purge.test.ts'], [['pages/api/purge.test.ts', 'x.deleteMany()']]).soft.join(), /purge\.test\.ts:1: deletes in bulk/, 'a route by its folder');
  assert.match(see(['app/api/test/route.ts'], [['app/api/test/route.ts', 'sendEmail()']], 'app/**').soft.join(), /route\.ts:1/);
  for (const f of ['server/openapi.spec.ts', 'app/api/test/route.ts', 'docs/site/config.ts']) {
    const may = see([f], [[f, 'x.deleteMany()']], '**/*');
    assert.deepEqual([may.hard, may.soft.length], [[], 1], `${f} may be a test, a doc or served: shown`);
  }
  const diff = 'diff --git a/x.sh b/x.sh\n--- a/x.sh\n+++ b/x.sh\n@@ -3,0 +4,2 @@\n+++ rm -rf data\n+b\ndiff --git a/y b/y\n--- /dev/null\n+++ b/y\n@@ -0,0 +1 @@\n+c\n';
  assert.deepEqual(addedLines(diff), [{ file: 'x.sh', at: 4, line: '++ rm -rf data' }, { file: 'x.sh', at: 5, line: 'b' }, { file: 'y', at: 1, line: 'c' }]);
});

const GH = 'acme/demo-api';
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const DAY = 86_400_000;
// The refund worker, started for real by the fixture, its PR open on a GitHub origin git reaches through a stand-in ssh.
function world({ line = 'a customer can ask for a refund', ask = true, start: before = () => {}, thread = NO_THREAD } = {}) {
  const s = setup();
  const sh = (args, code = 0) => {
    const r = run(s, args);
    assert.equal(r.code, code, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
    return r;
  };
  const git = (dir, ...a) => {
    // No global config: the machine's own insteadOf would send the stand-in origin to the real GitHub.
    const r = spawnSync('git', ['-c', 'user.email=test@example.test', '-c', 'user.name=test', ...a], { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } });
    assert.equal(r.status, 0, `${a.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const dir = join(s.cfg, 'projects', '-master-desk');
  mkdirSync(dir, { recursive: true });
  const say = (rows, sid = 'master-sid') => writeFileSync(join(dir, `${sid}.jsonl`), rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
  const typed = (text, timestamp = ago(0)) => ({ type: 'user', message: { role: 'user', content: text }, origin: { kind: 'human' }, promptSource: 'typed', timestamp });
  const reply = (text) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } });
  say([typed('add refunds', ago(DAY))]);
  let id;
  if (ask) id = /^master (a-[0-9a-f]{8}) question /.exec(sh(['--ship-ask', 'refund', line, '--repo', s.repo]).stdout)[1];
  before(s);
  const started = sh(['--repo', s.repo, '--name', 'refund', ...thread]).stdout;
  const w = () => workers(s).find((x) => x.name === 'refund');
  const tree = w().worktree;
  const own = join(s.cfg, 'projects', '-refund-tree');
  mkdirSync(own, { recursive: true });
  const sayOwn = (rows) => writeFileSync(join(own, `${w().session}.jsonl`), rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
  sayOwn([]);
  const main = git(s.repo, 'branch', '--show-current');
  const bare = join(s.home, 'origin.git');
  git(s.home, 'clone', '-q', '--bare', s.repo, bare);
  git(bare, 'update-ref', 'refs/heads/main', git(s.repo, 'rev-parse', main));
  git(bare, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  const ssh = join(s.home, 'ssh.sh');
  writeFileSync(ssh, `#!/bin/sh\nexec git upload-pack "${bare}"\n`);
  chmodSync(ssh, 0o755);
  if (git(s.repo, 'remote')) git(s.repo, 'remote', 'remove', 'origin');
  git(s.repo, 'remote', 'add', 'origin', `git@github.com:${GH}.git`);
  git(s.repo, 'config', 'core.sshCommand', ssh);
  git(s.repo, 'fetch', '-q', 'origin');
  git(s.repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  const put = (file, text, on = tree) => {
    mkdirSync(join(on, file, '..'), { recursive: true });
    writeFileSync(join(on, file), text);
    git(on, 'add', file);
    git(on, 'commit', '-qm', file);
    return git(on, 'rev-parse', 'HEAD');
  };
  const t = { s, sh, started, git, say, typed, reply, sayOwn, w, tree, bare, put, id, run: (args) => run(s, args) };
  // The stand-in gh: PR #12 at `head`, its one check, and what the ready list reads.
  t.gh = (head, { check = 'success', runs = [], checks, ref = 'feat/refund', pull = { state: 'open', merged: false, mergeable: true }, down = false } = {}) => {
    const pr = { number: 12, title: 'feat: refunds', head: { ref, sha: head, repo: { full_name: GH } }, base: { ref: 'main', repo: { default_branch: 'main', full_name: GH } } };
    const answers = { pulls: [[pr]], one: { ...pr, ...pull }, branch: { protected: false, protection: {} }, rules: [[]], runs: [{ workflow_runs: runs }], checks: [{ check_runs: checks ?? [{ id: 1, name: 'test', app: { id: 1 }, status: 'completed', conclusion: check }] }], statuses: [[]] };
    for (const [k, v] of Object.entries(answers)) writeFileSync(join(s.bin, `gh-${k}.json`), JSON.stringify(v));
    const of = (k) => `cat "${join(s.bin, `gh-${k}.json`)}"`;
    writeFileSync(join(s.bin, 'gh'), `#!/bin/sh\n${down ? 'echo "no network" >&2; exit 1\n' : ''}case "$*" in *"/pulls?state=open"*) ${of('pulls')};; *"/pulls/12") ${of('one')};; *"/rules/branches/"*) ${of('rules')};; *"/branches/"*) ${of('branch')};; *"/actions/runs"*) ${of('runs')};; *"/check-runs"*) ${of('checks')};; *"/statuses"*) ${of('statuses')};; *) echo "unexpected: $*" >&2; exit 1;; esac\n`);
    chmodSync(join(s.bin, 'gh'), 0o755);
  };
  t.head = put('api/refunds/new.ts', 'export const refund = 1;\n');
  t.gh(t.head);
  // The owner presses the choice on the master's own question.
  t.press = (label = SHIP_YES, q = { id, line }) => {
    const rows = pressRows(`master (${q.id}): ${q.line}`, label, { labels: [SHIP_YES, SHIP_HOLD] });
    say([typed('add refunds', ago(DAY)), ...rows]);
    return rows;
  };
  t.yes = (q = { id, line }) => {
    const rows = t.press(SHIP_YES, q);
    sh(['--approve', 'master', q.id, 'allow', SHIP_YES]);
    return rows;
  };
  t.ask = (line, name = 'refund') => ({ line, id: /^master (a-[0-9a-f]{8}) question /.exec(sh(['--ship-ask', name, line, '--repo', s.repo]).stdout)[1] });
  t.ask2 = (line) => ({ line, id: /^master (a-[0-9a-f]{8}) question /.exec(sh(['--ship-ask', 'refund', line]).stdout)[1] });
  // The PR on the branch refund-v2 starts on, made by refund; then refund ended and refund-v2 started on it.
  t.v2 = () => {
    git(tree, 'switch', '-qc', 'feat/refund-v2');
    t.gh(t.head, { ref: 'feat/refund-v2' });
  };
  t.toV2 = () => {
    if (w()) t.end();
    git(tree, 'switch', '-q', 'feat/refund');
    const r = t.start('refund-v2');
    const v2 = join(s.cfg, 'projects', '-refund-v2-tree');
    mkdirSync(v2, { recursive: true });
    writeFileSync(join(v2, `${workers(s).find((x) => x.name === 'refund-v2').session}.jsonl`), '');
    return r;
  };
  t.go = (how = 'ship', head = t.head, more = []) => t.run(['--go', 'refund', head, '--deploys', how, ...more]);
  t.end = () => {
    listAgents(s, []);
    sh(['--end', 'refund', '--keep-worktree']);
  };
  t.start = (name = 'refund') => sh(['--repo', s.repo, '--name', name, ...NO_THREAD]);
  // What the broker answers the worker's merge call; one it does not allow waits in the pane, here for a second.
  writeFileSync(join(s.data, 'broker.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(s.data, 'broker.json'), 'utf8')), timeoutSeconds: 1, pollMs: 50 }));
  t.merge = (head = t.head, command = `gh pr merge 12 --match-head-commit ${head}`) => {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'broker.mjs')], { env: s.env, encoding: 'utf8', timeout: 60_000, input: JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: w().session, cwd: tree, tool_name: 'Bash', tool_input: { command } }) });
    return /"behavior":\s*"allow"/.test(r.stdout) ? 'allow' : r.stdout;
  };
  t.edit = (fn) => writeFileSync(join(s.data, 'approvals.jsonl'), t.records().map((r) => `${JSON.stringify(fn(r))}\n`).join(''));
  t.records = () => (existsSync(join(s.data, 'approvals.jsonl')) ? readFileSync(join(s.data, 'approvals.jsonl'), 'utf8').trim().split('\n').map(JSON.parse) : []);
  t.rows = () => JSON.parse(readFileSync(join(s.data, 'ready.json'), 'utf8')).tasks;
  t.editRows = (fn) => writeFileSync(join(s.data, 'ready.json'), JSON.stringify({ version: 1, tasks: t.rows().map(fn) }));
  t.list = () => t.rows().filter((x) => x.ready).map((x) => x.ready);
  t.gos = () => t.records().filter((r) => r.kind === 'go');
  // The recorded yes, moved to an earlier time.
  t.age = (ms) => {
    const at = ago(ms);
    writeFileSync(join(s.data, 'approvals.jsonl'), t.records().map((r) => `${JSON.stringify(r.id === id ? { ...r, at, promptAt: at } : r)}\n`).join(''));
    t.editRows((x) => ({ ...x, at: ago(ms + 60_000) }));
  };
  t.refused = (why, how, head, name = 'refund') => {
    const was = t.gos().length;
    const r = t.run(['--go', name, head ?? t.head, '--deploys', how ?? 'ship']);
    assert.equal(r.code, 1, `${how}: ${r.stdout}`);
    assert.match(r.stderr, why);
    assert.equal(t.gos().length, was);
  };
  return t;
}

test('ship when done, asked before the start: the go needs no further question', () => {
  const t = world();
  assert.deepEqual(t.rows().map((x) => [x.id, x.waits, x.own]), [[t.id, undefined, ['feat/refund']]], 'the start took the question with it');
  assert.match(readFileSync(t.w().brief, 'utf8'), new RegExp(`Ship or hold \\(#1327\\):.*${t.id}.*raise no .*to merge it`), 'its worker asks no second time');
  t.refused(/holds for the owner's word: the owner has not answered/);
  const press = t.yes();
  t.age(3 * DAY);
  // Days of ordinary messages, in this master session and one before it.
  t.say([...press, t.typed('thanks', ago(DAY)), t.typed('make the header blue', ago(1000))]);
  t.say([t.typed('ขอบคุณ', ago(2 * DAY))], 'master-older');
  t.sayOwn([t.typed('the button does not align', ago(DAY))]);
  const r = t.go();
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /no stop found in the 4 messages and answers of the owner's read since their yes/);
  const [go] = t.gos();
  assert.deepEqual([go.deploys, go.ship, go.pr, go.head], ['ship', t.id, 12, t.head]);
});

test('no answer, a hold, a stop, an old yes and a lost transcript give no go; a hold wins over the judge, no and FULL CONTROL', () => {
  const t = world();
  for (const how of ['ship', 'judged', 'no', 'full-control']) t.refused(/holds for the owner's word/, how);
  t.press(SHIP_HOLD);
  assert.equal(t.run(['--approve', 'master', t.id, 'allow', SHIP_YES]).code, 1, 'a hold pressed is no yes');
  // A worker's or a peer's words are none either.
  t.say([t.reply(`master (${t.id})`), { ...t.typed(`yes ${t.id}`), isMeta: true, origin: { kind: 'peer', from: 'x' }, promptSource: 'system' }]);
  assert.equal(t.run(['--approve', 'master', t.id, 'allow', SHIP_YES]).code, 1);
  const press = t.yes();
  t.say([...press, t.typed('หยุดก่อน', ago(-10))]);
  t.refused(/typed "หยุดก่อน" after the yes, which takes it back/);
  t.say(press);
  t.say([t.typed('wait, not yet', ago(-10))], 'master-older');
  t.refused(/typed "wait, not yet"/);
  t.say([], 'master-older');
  t.sayOwn([t.typed('stop', ago(-10))]);
  t.refused(/typed "stop"/);
  t.sayOwn([]);
  t.age(8 * DAY);
  t.refused(/over 7 days old/);
  t.age(DAY);
  const file = join(t.s.cfg, 'projects', '-master-desk', 'master-sid.jsonl');
  chmodSync(file, 0o000);
  t.refused(/could not be read/);
  chmodSync(file, 0o600);
  t.sh(['--hold', 'refund']);
  t.refused(/was put on hold after the owner's yes/);
});

test('a stop before more megabytes than a tail holds is still found', async () => {
  const t = world();
  const press = t.yes();
  const file = join(t.s.cfg, 'projects', '-master-desk', 'master-sid.jsonl');
  t.say([...press, t.typed('hold on', ago(-10))]);
  const filler = `${JSON.stringify({ type: 'assistant', message: { content: 'x'.repeat(1 << 20) } })}\n`;
  const out = createWriteStream(file, { flags: 'a' });
  for (let i = 0; i < 40; i++) if (!out.write(filler)) await new Promise((r) => out.once('drain', r));
  await new Promise((r) => out.end(r));
  t.refused(/typed "hold on"/);
});

test('the early yes does not carry red checks, a moved base, a migration, or files outside the scope', () => {
  const t = world();
  t.yes();
  t.gh(t.head, { check: 'failure' });
  t.refused(/the checks are not green .*test is failure/);
  const sql = t.put('api/refunds/migrations/1_add.sql', 'alter table x add y int;\n');
  t.gh(sql);
  t.refused(/migration.*\(api\/refunds\/migrations\/1_add\.sql\).*\[อนุมัติ\] merge PR #12 into main/, 'ship', sql);
  t.git(t.tree, 'reset', '-q', '--hard', t.head);
  // A scope widened after the question is not what the owner said yes to.
  const out = t.put('web/page.ts', 'x\n');
  t.gh(out);
  t.sh(['--scope', 'refund', '--owns', 'web/**']);
  t.refused(/outside its scope \(web\/page\.ts\)/, 'ship', out);
  t.git(t.tree, 'reset', '-q', '--hard', t.head);
  t.gh(t.head);
  const other = join(t.s.home, 'other');
  t.git(t.s.home, 'clone', '-q', t.bare, other);
  t.put('README.md', 'moved\n', other);
  t.git(other, 'push', '-q', 'origin', 'HEAD:main');
  t.refused(/main moved on since .*rebase onto origin\/main/);
});

test('the ask belongs to the task: ended and started again it still holds, merged it is over', () => {
  const t = world();
  t.end();
  assert.match(t.start().stdout, new RegExp(`carries the owner's ship question ${t.id}`));
  assert.match(readFileSync(t.w().brief, 'utf8'), new RegExp(`Ship or hold.*${t.id}`));
  for (const how of ['ship', 'judged', 'no', 'full-control']) t.refused(/holds for the owner's word/, how);
  t.yes();
  assert.equal(t.go().code, 0);
  t.git(t.tree, 'push', '-q', t.bare, 'HEAD:main');
  t.sh(['--land', 'refund']);
  assert.equal(t.w(), undefined);
  t.start();
  assert.deepEqual(t.rows(), [], 'a merged task takes its question with it');
  assert.doesNotMatch(readFileSync(t.w().brief, 'utf8'), /Ship or hold|\{\{ship\}\}/);
});

test('a hold follows the PR: a second branch, another worker name, --adopt and a second held PR', () => {
  const t = world();
  t.git(t.tree, 'switch', '-qc', 'feat/refund-v2');
  const head = t.put('api/refunds/two.ts', 'export const two = 2;\n');
  t.gh(head, { ref: 'feat/refund-v2' });
  t.sh(['--hold', 'refund']);
  listAgents(t.s, []);
  t.sh(['--hold', 'refund', head]);
  assert.deepEqual(t.list().map((x) => [x.pr, x.branch, x.head]), [[12, 'feat/refund-v2', head]]);
  t.start();
  for (const how of ['ship', 'judged', 'no', 'full-control']) t.refused(/the last word on .* is a hold/, how, head);
  t.end();
  // The PR's own branch under a worker of another name.
  t.git(t.tree, 'switch', '-q', 'feat/refund');
  assert.match(t.start('refund-v2').stdout, new RegExp(`carries the owner's ship question ${t.id}`));
  const r = t.run(['--go', 'refund-v2', head, '--deploys', 'no']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /the last word on .* is a hold/);
  // Adopted under the name: the same.
  t.sh(['--end', 'refund-v2', '--keep-worktree']);
  t.git(t.s.repo, 'worktree', 'remove', '--force', t.tree);
  t.git(t.s.repo, 'branch', '-D', 'feat/refund');
  ownSession(t.s);
  const a = adopt(t.s, 'mbp-own', 'refund');
  assert.equal(a.code, 0, a.stderr);
  assert.match(a.stdout, /carries the owner's ship question/);
});

test('a hold voids a go already recorded and an earlier merge yes; a ship go lapses in an hour', () => {
  const t = world();
  t.yes();
  const r = t.go();
  assert.equal(r.code, 0, r.stderr);
  assert.ok(r.stdout.indexOf('no stop found') < r.stdout.indexOf('go recorded'), 'what it read is said first');
  assert.match(t.sh(['--hold', 'refund']).stdout, /its go go-[0-9a-f]{8} is void/);
  assert.notEqual(t.merge(), 'allow');
  assert.match(t.run(['--wake', 'refund', 'go: merge it']).stderr, /void/);
  // Asked again, the owner says yes: a new go, which lapses.
  t.sh(['--ship-ask', 'refund', 'a customer can ask for a refund']);
  t.yes();
  assert.equal(t.go().code, 0);
  t.edit((x) => (x.kind === 'go' ? { ...x, at: ago(3_700_000) } : x.kind === 'ship' ? { ...x, at: ago(7_300_000) } : x));
  t.editRows((x) => ({ ...x, heldAt: ago(7_300_000) }));
  const reg = JSON.parse(readFileSync(t.s.registry, 'utf8'));
  reg.workers[0].started = ago(DAY);
  writeFileSync(t.s.registry, JSON.stringify(reg));
  assert.notEqual(t.merge(), 'allow');
  assert.match(t.run(['--wake', 'refund', 'go: merge it']).stderr, /over an hour old/);
  assert.equal(t.go().code, 0);
  assert.equal(t.merge(), 'allow');
  assert.match(t.sh(['--hold', 'refund']).stdout, /was used already/);
});

test('a hold voids the merge yes the owner pressed before it', () => {
  const t = world();
  const what = '[อนุมัติ] merge PR #12 into main (deploys to live)? [merge | not yet]';
  const ask = /refund (a-[0-9a-f]{8}) question/.exec(t.sh(['--ask', 'refund', 'merge PR #12 into main (deploys to live)?', 'merge', 'not yet']).stdout)[1];
  const at = ago(-10);
  const yes = { at, worker: 'refund', id: ask, kind: 'question', what, decision: 'allow', choice: 'merge', by: 'owner', via: 'pane', promptAt: at };
  writeFileSync(join(t.s.data, 'approvals.jsonl'), `${JSON.stringify(yes)}\n`);
  assert.equal(t.go(ask).code, 0, 'a pressed merge question ships a held PR');
  t.edit((x) => (x.kind === 'go' ? { ...x, kind: 'old-go' } : x));
  while (Date.now() <= Date.parse(at) + 5);
  t.sh(['--hold', 'refund']);
  t.refused(/a hold.*and the yes .* is from before that/, ask);
  // The same yes, recorded only after the hold (--approve reads one up to an hour old): when it was given decides.
  t.edit((x) => (x.id === ask ? { ...x, id: 'old' } : x));
  appendFileSync(join(t.s.data, 'approvals.jsonl'), `${JSON.stringify({ ...yes, at: ago(-10), via: 'master' })}\n`);
  t.refused(/a hold.*and the yes .* is from before that/, ask);
});

test('a ship yes given before a hold and recorded after it ships nothing', () => {
  const t = world();
  t.press();
  t.editRows((x) => ({ ...x, at: ago(120_000) }));
  t.sh(['--hold', 'refund']);
  // --approve may refuse it, as an id the hold decided; a record that is there all the same is no yes.
  t.run(['--approve', 'master', t.id, 'allow', SHIP_YES]);
  t.refused(/hold/);
  const at = ago(-10);
  appendFileSync(join(t.s.data, 'approvals.jsonl'), `${JSON.stringify({ at, worker: 'master', id: t.id, kind: 'question', decision: 'allow', choice: SHIP_YES, by: 'owner', via: 'master', master: 'master-sid', promptAt: ago(60_000) })}\n`);
  t.refused(/was put on hold after the owner's yes/);
  // To the millisecond the hold wins.
  t.edit((x) => (x.kind === 'question' ? { ...x, promptAt: t.rows()[0].heldAt } : x));
  t.refused(/was put on hold after the owner's yes/);
});

test('green checks are seen, finished and on GitHub', () => {
  const t = world();
  t.yes();
  t.gh(t.head, { checks: [] });
  t.refused(/no check run has passed/);
  t.gh(t.head, { runs: [{ id: 1, name: 'ci', workflow_id: 9, event: 'push', check_suite_id: 5, status: 'queued', conclusion: null }] });
  t.refused(/ci is queued/);
  t.gh(t.head, { check: 'skipped' });
  t.refused(/no check run has passed/);
  t.git(t.s.repo, 'remote', 'set-url', 'origin', t.bare);
  t.refused(/not on GitHub.*\[อนุมัติ\] merge PR/);
});

test('a stop is found in an answer, in a row with no time, and by the PR number', () => {
  const t = world();
  const press = t.yes();
  const later = ago(-20);
  t.say([...press, ...pressRows('invoice (a-1): which color?', 'stop, do not ship refund', { labels: ['blue', 'red'], timestamp: later })]);
  t.refused(/answered "stop, do not ship refund" to "invoice/);
  t.say([...press, ...pressRows(`refund (${t.id}): still ship it?`, 'not yet', { labels: ['ship', 'not yet'], timestamp: later })]);
  t.refused(/"not yet"/);
  t.say([...press, { ...t.typed('hold on'), timestamp: undefined }]);
  t.refused(/typed "hold on"/);
  t.say([...press, t.typed('#12 wait', later)]);
  t.refused(/typed "#12 wait"/);
  t.say([...press, t.typed('#13 wait', later), ...pressRows('invoice (a-1): ship it?', 'not yet', { labels: ['ship', 'not yet'], timestamp: later })]);
  assert.equal(t.go().code, 0);
});

test('words that may spend or send are shown once, and pass with --seen, which the go keeps', () => {
  const t = world();
  t.yes();
  const head = t.put('api/refunds/mail.ts', 'const a = 1;\nawait sendEmail(user);\n');
  t.gh(head);
  t.refused(/api\/refunds\/mail\.ts:2: may send to people.*--seen "<why/, 'ship', head);
  const r = t.go('ship', head, ['--seen', 'the refund mail the owner was told of']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(t.gos()[0].seen, 'the refund mail the owner was told of');
  // Given on the first run too, what it passed is printed and kept.
  assert.match(r.stdout, /passed on your --seen.*api\/refunds\/mail\.ts:2: may send to people/);
  assert.match(t.gos()[0].hits.join(), /^api\/refunds\/mail\.ts:2: may send to people$/);
  // It never passes what is refused outright.
  t.edit((x) => (x.kind === 'go' ? { ...x, kind: 'old-go' } : x));
  const bulk = t.put('api/refunds/wipe.ts', 'await db.order.deleteMany();\n');
  t.gh(bulk);
  const no = t.go('ship', bulk, ['--seen', 'fine']);
  assert.equal(no.code, 1);
  assert.match(no.stderr, /deletes in bulk/);
});

test('--fresh keeps the question, and the new brief says so', () => {
  const t = world();
  mkdirSync(join(t.s.data, 'domains', 'shop-demo', 'threads'), { recursive: true });
  writeFileSync(threadFile(t.s, 'refund'), `---\nid: thread:refund\ndomain: shop-demo\nstatus: in-progress\nowner: ${t.w().session}\nwaiting_on_owner: null\n---\n# refund\n**Destination:** refunds\n**Check:** ⏳\n\n## Next\n- tests\n\n## Notes\n- 2026-12-05 10:00 ${t.w().session}: handoff: go on\n`);
  const at = t.rows()[0].at;
  t.sh(['--fresh', 'refund']);
  assert.deepEqual(t.rows().map((x) => [x.id, x.at]), [[t.id, at]]);
  assert.match(readFileSync(t.w().brief, 'utf8'), /Ship or hold/);
});

test('a start that fails leaves the question for the next one', () => {
  const s = setup();
  const id = /^master (a-[0-9a-f]{8}) /.exec(run(s, ['--ship-ask', 'refund', 'refunds', '--repo', s.repo]).stdout)[1];
  const start = () => run(s, ['--repo', s.repo, '--name', 'refund', ...NO_THREAD]);
  const claude = join(s.bin, 'claude');
  const body = readFileSync(claude, 'utf8');
  writeFileSync(claude, '#!/bin/sh\nexit 1\n');
  assert.equal(start().code, 1);
  writeFileSync(claude, body);
  const r = start();
  assert.equal(r.code, 0, r.stderr);
  assert.match(readFileSync(workers(s)[0].brief, 'utf8'), new RegExp(`Ship or hold.*${id}`));
  assert.equal(JSON.parse(readFileSync(join(s.data, 'ready.json'), 'utf8')).tasks[0].waits, undefined);
});

test('an ask is taken in its own repo, and only a yes of the owner\'s to it after it counts', () => {
  const other = world({ start: (s) => {
    const f = join(s.data, 'ready.json');
    writeFileSync(f, readFileSync(f, 'utf8').replace(/"repoPath":\s*"[^"]*"/, '"repoPath":"/elsewhere"'));
  } });
  assert.equal(other.rows()[0].waits, 'refund');
  assert.doesNotMatch(readFileSync(other.w().brief, 'utf8'), /Ship or hold/);
  const t = world();
  const press = t.yes();
  const kept = t.records();
  const back = () => writeFileSync(join(t.s.data, 'approvals.jsonl'), kept.map((r) => `${JSON.stringify(r)}\n`).join(''));
  t.edit((r) => ({ ...r, by: 'master' }));
  t.refused(/is a hold/);
  back();
  t.edit((r) => ({ ...r, choice: SHIP_HOLD }));
  t.refused(/is a hold/);
  back();
  const file = join(t.s.cfg, 'projects', '-master-desk', 'master-sid.jsonl');
  renameSync(file, `${file}.gone`);
  t.refused(/no transcript of the master's session/);
  t.say(press);
  // Asked again in the same words: the same id, and the yes is of the ask before.
  while (Date.now() <= Date.parse(kept.at(-1).at) + 5);
  t.sh(['--ship-ask', 'refund', 'a customer can ask for a refund']);
  t.refused(/has not answered/);
  // Recorded only now, it is still the yes to the ask before.
  append(t.s, answer(t.id, { at: ago(-10), promptAt: ago(60_000) }));
  t.refused(/has not answered/);
});

test('--ship-ask refuses another repo than the worker runs in, and the answer names the right next step', () => {
  const t = world();
  const other = join(t.s.home, 'work', 'other');
  mkdirSync(other, { recursive: true });
  t.git(other, 'init', '-q');
  t.put('README.md', 'x\n', other);
  const r = t.run(['--ship-ask', 'refund', 'x', '--repo', other]);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /runs in .*demo-api/);
  t.press(SHIP_HOLD);
  const d = t.sh(['--approve', 'master', t.id, 'allow', SHIP_HOLD]);
  assert.doesNotMatch(d.stdout, /its go is --deploys ship/);
  assert.match(d.stdout, /is held/);
  t.refused(/is a hold/);
});

test('a held PR: on the ready list, the worker ended, and still held when its worker starts again', () => {
  const t = world();
  listAgents(t.s, []);
  const r = t.sh(['--hold', 'refund', t.head]);
  assert.match(r.stdout, /refund's PR #12 is on the ready list/);
  assert.equal(t.w(), undefined, 'the worker ended');
  assert.ok(existsSync(t.tree), 'its worktree stays');
  const [row] = t.list();
  assert.deepEqual([row.worker, row.pr, row.head, row.branch, row.base, row.line], ['refund', 12, t.head, 'feat/refund', 'main', 'a customer can ask for a refund']);
  // Started again with no order: it still holds.
  t.start();
  t.refused(/the last word on .* is a hold|has not answered/, 'judged');
  writeFileSync(join(t.s.data, 'ready.json'), '{"tasks": 1}');
  for (const args of [['--hold', 'refund', t.head], ['--go', 'refund', t.head, '--deploys', 'no'], ['--repo', t.s.repo, '--name', 'other', ...NO_THREAD]]) {
    const no = t.run(args);
    assert.equal(no.code, 1, 'an unreadable list is never an empty one');
    assert.match(no.stderr, /^onscope worker: .*could not be read as the ready list/, args[0]);
  }
});

const LAST = /holds for the owner's word: .*is a hold/;
const ALL = ['ship', 'judged', 'no', 'full-control'];
const append = (s, row) => appendFileSync(join(s.data, 'approvals.jsonl'), `${JSON.stringify(row)}\n`);
// The ask, moved to an earlier time in every file that dates it.
const agedAsk = (s, ms) => {
  const f = join(s.data, 'asks.jsonl');
  writeFileSync(f, readFileSync(f, 'utf8').trim().split('\n').map((l) => `${JSON.stringify({ ...JSON.parse(l), at: ago(ms) })}\n`).join(''));
  const v = join(s.data, 'approvals.jsonl');
  writeFileSync(v, readFileSync(v, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).map((r) => `${JSON.stringify(r.asked ? { ...r, at: ago(ms) } : r)}\n`).join(''));
  const g = join(s.data, 'ready.json');
  if (!existsSync(g)) return;
  const r = JSON.parse(readFileSync(g, 'utf8'));
  for (const x of r.tasks) x.at = ago(ms);
  writeFileSync(g, JSON.stringify(r));
};
const answer = (id, over) => ({ at: ago(600_000), worker: 'master', id, kind: 'question', decision: 'allow', choice: SHIP_YES, by: 'owner', via: 'master', master: 'master-sid', promptAt: ago(600_000), ...over });

test('A: a yes given before the hold ships nothing from a worker of another name on the PR\'s branch', () => {
  const t = world();
  t.v2();
  t.press();
  t.editRows((x) => ({ ...x, at: ago(120_000) }));
  t.sh(['--hold', 'refund']);
  append(t.s, answer(t.id, { at: ago(-10), promptAt: ago(60_000) }));
  t.toV2();
  for (const how of ALL) t.refused(/on hold after the owner's yes/, how, t.head, 'refund-v2');
});

test('B: an answered ask is never dropped for its age; only an unanswered one lapses at the start, which says so', () => {
  const start = (row) => {
    let id;
    const t = world({ start: (s) => {
      id = JSON.parse(readFileSync(join(s.data, 'asks.jsonl'), 'utf8').trim()).id;
      agedAsk(s, 3_660_000);
      if (row) append(s, answer(id, row));
    } });
    return t;
  };
  const held = start({ decision: 'deny', choice: undefined, by: 'master' });
  for (const how of ALL) held.refused(LAST, how);
  assert.doesNotMatch(held.started, /lapsed/);
  const yes = start({});
  assert.equal(yes.go().code, 0);
  const none = start();
  assert.match(none.started, /ship question a-[0-9a-f]{8} .*over an hour old.*lapsed/);
  assert.equal(none.go('no').code, 0);
  // Answered after all: it holds again.
  append(none.s, answer(none.id, { at: ago(-10), decision: 'deny', choice: undefined, by: 'master' }));
  none.refused(LAST, 'no');
});

test('C: a new ask under the name, or --land of its PR, does not drop the hold of the task before it', () => {
  const t = world();
  t.v2();
  t.sh(['--hold', 'refund']);
  t.end();
  t.git(t.tree, 'switch', '-q', 'feat/refund');
  const q = t.ask('a customer sees the refund status');
  t.start();
  t.yes(q);
  t.end();
  t.start('refund-v2');
  for (const how of ALL) t.refused(LAST, how, t.head, 'refund-v2');
  t.sh(['--end', 'refund-v2', '--keep-worktree']);
  // The second task's own PR is merged: its question is over, the held one is not.
  t.start();
  const two = t.put('web/status.ts', 'export const status = 2;\n');
  const mergeBase = t.git(t.tree, 'rev-parse', 'origin/main');
  t.git(t.tree, 'push', '-q', t.bare, 'HEAD:main');
  append(t.s, { at: ago(-10), worker: 'refund', id: 'go-1', kind: 'go', head: two, branch: 'feat/refund', into: 'main', mergeBase, pr: 13, deploys: 'no', by: 'master', via: 'master' });
  while (Date.now() < Date.parse(t.gos()[0].at) + 5);
  t.sh(['--land', 'refund']);
  t.start('refund-v2');
  t.refused(LAST, 'no', t.head, 'refund-v2');
});

test('D: a yes to a later ask of the same name does not ship the held PR, and the refusal names the held question', () => {
  const t = world();
  listAgents(t.s, []);
  t.sh(['--hold', 'refund', t.head]);
  const q = t.ask('a customer sees the refund status');
  t.start();
  t.yes(q);
  for (const how of ALL) t.refused(new RegExp(`${t.id}.* is a hold`), how);
  // Both held or open: both are named.
  t.ask('a third line');
  t.refused(new RegExp(`${t.id}.*a-[0-9a-f]{8}`), 'no');
});

test('E: a hold voids a tag go, and a tag yes, from before it', () => {
  const t = world({ ask: false });
  t.git(t.tree, 'tag', 'v1.2.3', 'origin/main');
  const commit = t.git(t.tree, 'rev-parse', 'v1.2.3');
  const push = () => {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'broker.mjs')], { env: t.s.env, encoding: 'utf8', timeout: 60_000, input: JSON.stringify({ hook_event_name: 'PermissionRequest', permission_mode: 'bypassPermissions', session_id: t.w().session, cwd: t.tree, tool_name: 'Bash', tool_input: { command: 'git push origin refs/tags/v1.2.3' } }) });
    return /"behavior":\s*"allow"/.test(r.stdout);
  };
  const what = `[อนุมัติ] push tag v1.2.3 at ${commit.slice(0, 12)} and publish the release? [push and publish | not yet]`;
  for (const row of [{ id: 'tag-1', kind: 'tag-go', tag: 'v1.2.3', commit, by: 'master', via: 'master' }, { id: 'a-12345678', kind: 'question', what, decision: 'allow', choice: 'push and publish', by: 'owner', via: 'pane' }]) {
    const at = ago(0);
    append(t.s, { at, worker: 'refund', ...row, promptAt: at });
    assert.equal(push(), true, row.kind);
    t.sh(['--hold', 'refund']);
    assert.equal(push(), false, `${row.kind} from before the hold`);
  }
});

test('F: deploy config and migrations in a test or doc folder are shown, never silent', () => {
  const see = (f, added = []) => beyondYes({ files: [f], added: added.map((line) => ({ file: f, at: 1, line })), scope: '**/*', repo: '/r' });
  for (const f of ['docs/vercel.json', 'docs/Dockerfile', 'docs/site/deploy.sh', 'k8s/test/web.yaml', 'deploy/spec/web.yaml', 'infra/tests/main.tf', 'test/.env.production', 'tests/db/migrations/1_x.sql']) {
    const { hard, soft } = see(f);
    assert.deepEqual(hard, [], f);
    assert.match(soft.join(), /deploy or hosting config|migration or schema/, f);
  }
  assert.match(see('api/purge.test.ts', ['await db.order.deleteMany()']).soft.join(), /purge\.test\.ts:1: deletes in bulk/);
  for (const f of ['tests/helpers.ts', 'docs/refunds.md', 'src/a.test.ts']) assert.deepEqual(see(f), { hard: [], soft: [] }, f);
});

// Every order of ask, ask again, yes, no, start (an --adopt takes the same step), end (--fresh is end and start), hold, hold with the
// PR, land and go, over two names, two branches and two PRs, against a model that knows only which branch each question is
// about: no go passes on a branch with a question held or unanswered, and none is refused once every question has its yes.
test('no order of steps loses a hold or an unanswered question', () => {
  const HOUR = 3_600_000;
  const iso = (ms) => new Date(ms).toISOString();
  const seen = { states: 0, blocked: 0, passed: 0, voided: 0, ordered: 0, stale: 0 };
  const open = (q) => q.is === 'open' || q.is === 'held';
  const on = (n, b) => ({ repoPath: '/r', names: [n], branches: b ? [b] : [], prs: [] });
  const goOn = (s, n, b) => ({ ...on(n, b), prs: [s.pr[b]] });
  // As shipAnswer finds it (worker.mjs), line by line: the latest answer to the row, for the PR on that branch.
  const lastWord = (s, x, pr) => [{ ...s.said[x.id], id: x.id, kind: 'question' }, ...s.orders].filter((r) => isAnswer(r, x, pr)).sort((a, b) => (a.at < b.at ? -1 : 1)).reduce(laterAnswer, undefined);
  const words = (s, n, b) => s.tasks.filter((x) => sameTask(x, goOn(s, n, b))).map((x) => ({ x, ...wordOn(x, lastWord(s, x, s.pr[b])) }));
  // Each step gives the next state, or undefined where it cannot be taken. s.qs is the model: { id, by, own, wait, is, at }.
  const steps = {};
  for (const n of ['n1', 'n2']) {
    const ask = (s, id) => {
      const b = s.run[n];
      s.tasks = askTask(s.tasks, on(n, b), { id, at: iso(s.now), line: 'x', scope: 'a/**', runs: Boolean(b) });
      delete s.said[id];
      s.rows = [...s.rows, voidRow(s.tasks.at(-1), { at: iso(s.now), worker: n, asked: true })];
      if (b) s.void = [...new Set([...s.void, b])];
      const q = s.qs.find((x) => x.id === id) ?? { id, by: n, own: [] };
      s.qs = [...s.qs.filter((x) => x !== q), { ...q, own: b ? [...new Set([...q.own, b])] : q.own, wait: !b, is: 'open', at: s.now, since: s.now }];
      return s;
    };
    steps[`ask ${n}`] = (s) => ask(s, `a-${s.now}`);
    steps[`ask again ${n}`] = (s) => { const q = s.qs.findLast((x) => x.by === n && x.id[0] === 'a'); return q && ask(s, q.id); };
    const hold = (s, ready) => {
      const b = s.run[n];
      if (ready ? !b : !b && !s.tasks.some((x) => x.names.includes(n))) return undefined;
      const id = `s-${s.now}`;
      s.tasks = holdTask(s.tasks, b && ready ? goOn(s, n, b) : on(n, b), { id, at: iso(s.now), scope: '', ready: ready && { pr: s.pr[b], branch: b, line: '' } });
      s.rows = [...s.rows, ...s.tasks.filter((x) => x.heldAt === iso(s.now)).map((x) => voidRow(x, { at: iso(s.now), worker: n }))];
      const hit = (q) => (b ? q.own.includes(b) || (q.wait && q.by === n) : q.by === n);
      const was = s.qs.filter(hit);
      s.void = [...new Set([...s.void, ...(b ? [b] : []), ...was.flatMap((q) => q.own)])];
      s.qs = s.qs.map((q) => (hit(q) ? { ...q, is: 'held', hold: true, since: s.now } : q));
      if (b && !was.some((q) => q.own.includes(b))) s.qs.push({ id, by: n, own: [b], is: 'held', hold: true, at: s.now, since: s.now });
      if (ready) {
        assert.equal(s.tasks.filter((x) => x.ready?.pr === s.pr[b]).length, 1, 'one row of the ready list per PR');
        delete s.run[n];
      }
      return s;
    };
    steps[`hold ${n}`] = (s) => hold(s);
    steps[`hold ${n} with its PR`] = (s) => hold(s, true);
    for (const b of ['b1', 'b2']) {
      steps[`start ${n} on ${b}`] = (s) => {
        if (s.run[n] || Object.values(s.run).includes(b)) return undefined;
        s.tasks = startTask(s.tasks, on(n, b), { at: iso(s.now), scope: 'a/**', answered: (x) => s.said[x.id] });
        s.run[n] = b;
        s.qs = s.qs.map((q) => (q.wait && q.by === n ? { ...q, wait: false, own: [...new Set([...q.own, b])], is: q.is === 'open' && !q.hold && !q.own.length && s.now - q.at >= HOUR ? 'lapsed' : q.is } : q));
        return s;
      };
    }
    steps[`end ${n}`] = (s) => {
      if (!s.run[n]) return undefined;
      s.tasks = joinTask(s.tasks, on(n, s.run[n]));
      delete s.run[n];
      s.gos = s.gos.filter((g) => g.worker !== n); // the broker takes no go from before its worker's start
      return s;
    };
    steps[`go ${n}`] = (s) => {
      const b = s.run[n];
      if (!b) return undefined;
      s.tasks = joinTask(s.tasks, goOn(s, n, b));
      if (words(s, n, b).some((w) => w.why)) return s;
      s.gos = [...s.gos.filter((g) => g.branch !== b), { id: 'go', kind: 'go', worker: n, repoPath: '/r', asks: words(s, n, b).map((w) => w.x.id), branch: b, pr: s.pr[b], at: iso(s.now), deploys: 'no' }];
      s.void = s.void.filter((x) => x !== b);
      return s;
    };
  }
  for (const [which, pick] of [['newest', (l) => l.at(-1)], ['oldest', (l) => l[0]]]) {
    steps[`yes to the ${which}`] = (s) => {
      const q = pick(s.qs.filter((x) => x.id[0] === 'a' && x.is !== 'yes'));
      if (!q) return undefined;
      s.said[q.id] = { decision: 'allow', by: 'owner', at: iso(s.now), promptAt: iso(s.now) };
      s.qs = s.qs.map((x) => (x === q ? { ...x, is: 'yes' } : x));
      return s;
    };
  }
  steps['no to the newest'] = (s) => {
    const q = s.qs.findLast((x) => x.id[0] === 'a' && x.is === 'open');
    if (!q) return undefined;
    s.said[q.id] = { decision: 'deny', by: 'master', at: iso(s.now) };
    s.rows = [...s.rows, { ...s.said[q.id], id: q.id, worker: 'master', kind: 'question' }];
    s.void = [...new Set([...s.void, ...q.own])];
    s.qs = s.qs.map((x) => (x === q ? { ...x, is: 'held', since: s.now } : x));
    return s;
  };
  for (const b of ['b1', 'b2']) {
    steps[`land ${b}`] = (s) => {
      // Its PR is merged on a go (one a later hold voided too: the merge was out by then), and the branch's next PR is a new one.
      const go = s.gos.find((g) => g.branch === b);
      if (!go) return undefined;
      // A question asked since that go, or held since it (by its branch, or by the name of its task: the row has the time), is about what came after it, so it stays.
      const held = Object.fromEntries(s.tasks.map((x) => [x.id, Date.parse(x.heldAt)]));
      const over = (q) => q.own.includes(b) && !(held[q.id] >= Date.parse(go.at)) && !(q.at >= Date.parse(go.at));
      s.tasks = landTask(s.tasks, { repoPath: '/r', branch: b, pr: go.pr, at: go.at });
      s.qs = s.qs.map((q) => (over(q) ? { ...q, own: q.own.filter((x) => x !== b) } : q)).filter((q) => q.own.length || q.wait);
      s.gos = s.gos.filter((g) => g.branch !== b);
      s.void = s.void.filter((x) => x !== b);
      s.pr = { ...s.pr, [b]: s.next };
      s.next++;
      return s;
    };
  }
  // --ship: the owner's order for the one PR of that branch on the ready list. It lifts what was open or held before it, for that PR alone.
  for (const b of ['b1', 'b2']) {
    steps[`ship ${b}`] = (s) => {
      if (!s.tasks.some((x) => x.ready?.pr === s.pr[b])) return undefined;
      s.orders = [...s.orders, { kind: 'ship', decision: 'allow', by: 'owner', id: `ship-${s.now}`, repoPath: '/r', pr: s.pr[b], at: iso(s.now), promptAt: iso(s.now) }];
      s.shipped = { ...s.shipped, [s.pr[b]]: s.now };
      return s;
    };
    // The same, recorded now from a message older than the step before this one.
    steps[`ship ${b}, typed earlier`] = (s) => {
      if (!s.tasks.some((x) => x.ready?.pr === s.pr[b])) return undefined;
      const at = s.now - 1500;
      s.orders = [...s.orders, { kind: 'ship', decision: 'allow', by: 'owner', id: `ship-${s.now}`, repoPath: '/r', pr: s.pr[b], at: iso(s.now), promptAt: iso(at) }];
      s.shipped = { ...s.shipped, [s.pr[b]]: Math.max(at, s.shipped[s.pr[b]] ?? 0) };
      seen.stale++;
      return s;
    };
  }
  steps['an hour passes'] = (s) => (s.qs.some((q) => q.wait) ? { ...s, now: s.now + HOUR } : undefined);
  const check = (s, path) => {
    seen.states++;
    for (const [n, b] of Object.entries(s.run)) {
      const no = words(s, n, b).filter((w) => w.why).map((w) => w.x.id);
      const mine = s.qs.filter((q) => q.own.includes(b) && open(q));
      const must = mine.filter((q) => !(s.shipped[s.pr[b]] > q.since)).map((q) => q.id);
      if (mine.length && !must.length) seen.ordered++;
      if (must.length) seen.blocked++;
      else if (!no.length) seen.passed++;
      if (must.some((id) => !no.includes(id))) assert.fail(`${path.join(', ')}: ${n} on ${b} is held by ${must}, and the go names ${no}`);
      // A hold by name holds each question of that name, those about another branch too.
      const late = no.filter((id) => !s.rows.some((r) => r.id === id && r.at > (s.said[id]?.promptAt ?? '')));
      if (late.length && !s.qs.some(open)) assert.fail(`${path.join(', ')}: every question has its yes, and the go of ${n} is refused for ${late}`);
    }
    for (const g of s.gos.filter((x) => s.void.includes(x.branch))) {
      seen.voided++;
      if (!goVoid(g, s.rows, s.now)) assert.fail(`${path.join(', ')}: the go on ${g.branch} from before the hold still carries the merge`);
    }
  };
  const take = (s, step) => step({ ...s, now: s.now + 1000, run: { ...s.run }, said: { ...s.said }, qs: [...s.qs] });
  const walk = (s, path, depth) => {
    for (const [name, step] of Object.entries(steps)) {
      const next = take(s, step);
      if (!next) continue;
      const way = [...path, name];
      check(next, way);
      if (depth > 1) walk(next, way, depth - 1);
    }
  };
  const none = { now: Date.now(), tasks: [], run: {}, said: {}, orders: [], shipped: {}, qs: [], rows: [], gos: [], void: [], pr: { b1: 12, b2: 13 }, next: 14 };
  walk(none, [], 5);
  // Every order of five steps, then longer ones, the same ones each run.
  let seed = 1327;
  const names = Object.keys(steps);
  for (let i = 0; i < 20_000; i++) {
    const path = [];
    for (let s = none; path.length < 14; ) {
      seed = (seed * 48_271) % 2_147_483_647;
      const name = names[seed % names.length];
      const next = take(s, steps[name]);
      if (!next) continue;
      s = next;
      check(s, [...path, name]);
      path.push(name);
    }
  }
  assert.ok(seen.blocked > 1000 && seen.passed > 1000 && seen.voided > 100 && seen.ordered > 100 && seen.stale > 100, JSON.stringify(seen));
});

test('a go is void from a hold in its own millisecond, by name, branch, PR, or a no to the question it rests on', () => {
  const at = new Date().toISOString();
  const go = { id: 'go-1', worker: 'refund', repoPath: '/r', branch: 'feat/a', pr: 12, at, deploys: 'no', asks: ['a-1'] };
  const hold = { at, worker: 'x', id: 's-1', kind: 'ship', decision: 'deny', repoPath: '/r', names: ['x'], branches: [], prs: [] };
  for (const over of [{ names: ['refund'] }, { branches: ['feat/a'] }, { prs: [12] }]) {
    assert.match(goVoid(go, [{ ...hold, ...over }]), /void/, JSON.stringify(over));
    assert.equal(goVoid(go, [{ ...hold, ...over, repoPath: '/other' }]), '', 'another repo');
    assert.equal(goVoid(go, [{ ...hold, ...over, at: ago(1000) }]), '', 'before the go');
  }
  assert.equal(goVoid(go, [hold]), '', 'another task');
  const asked = { ...hold, names: ['refund'], asked: true };
  assert.match(goVoid({ ...go, kind: 'go' }, [asked]), /void/, 'a new ask voids a merge go');
  assert.equal(goVoid({ ...go, kind: 'tag-go' }, [asked]), '', 'and no tag go');
  const no = { at, worker: 'master', id: 'a-1', kind: 'question', decision: 'deny' };
  assert.match(goVoid(go, [no]), /void/, 'the owner said no since');
  assert.equal(goVoid(go, [{ ...no, id: 'a-2' }]), '');
});

test('a hold that lands while --go reads voids that go', () => {
  const t = world();
  t.yes();
  // The stand-in gh runs the hold as it is asked for the checks, long after the go began.
  const gh = join(t.s.bin, 'gh');
  const hold = join(t.s.home, 'hold.sh');
  writeFileSync(hold, `#!/bin/sh\n[ -e "${hold}.done" ] && exit 0\n: > "${hold}.done"\n"${process.execPath}" "${join(ROOT, 'skills/master/scripts/worker.mjs')}" --hold refund > "${hold}.out" 2>&1\n`);
  chmodSync(hold, 0o755);
  writeFileSync(gh, readFileSync(gh, 'utf8').replace('#!/bin/sh\n', `#!/bin/sh\ncase "$*" in *"/check-runs"*) "${hold}";; esac\n`));
  const r = t.go();
  assert.match(readFileSync(`${hold}.out`, 'utf8'), /is on hold/);
  assert.equal(r.code, 1, r.stdout);
  assert.match(r.stderr, /no go: the go go-[0-9a-f]{8} is void/);
  assert.notEqual(t.merge(), 'allow');
});

test('--hold works for an ended, unmerged task, and names one nobody asked about as unknown', () => {
  const t = world();
  t.yes();
  t.end();
  assert.match(t.sh(['--hold', 'refund']).stdout, new RegExp(`refund is on hold \\(${t.id}\\)`));
  t.start();
  t.refused(/was put on hold after the owner's yes/, 'no');
  assert.match(t.run(['--hold', 'invoice']).stderr, /no worker named invoice/);
});

test('one yes ships one PR: another PR of the same session needs its own question', () => {
  const t = world();
  t.yes();
  assert.equal(t.go().code, 0);
  assert.equal(t.rows()[0].sent.pr, 12);
  assert.equal(t.go().code, 0, 'the same PR again: its merge may have been refused');
  const gh = readFileSync(join(t.s.bin, 'gh-pulls.json'), 'utf8');
  writeFileSync(join(t.s.bin, 'gh-pulls.json'), gh.replace('"number":12', '"number":13'));
  t.refused(new RegExp(`the owner's yes ${t.id} was used for PR #12, and another PR needs its own question`));
  t.yes(t.ask('a customer sees the refund status'));
  const r = t.go();
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(t.rows().map((x) => x.sent?.pr), [12, 13]);
});

test('a merge yes ships a held PR only when it was given after the hold and names that PR', () => {
  const t = world();
  t.sh(['--hold', 'refund']);
  const ask = (what) => /refund (a-[0-9a-f]{8}) question/.exec(t.sh(['--ask', 'refund', what, 'merge', 'not yet']).stdout)[1];
  const press = (id, what) => append(t.s, { at: ago(-10), worker: 'refund', id, kind: 'question', what: `[อนุมัติ] ${what} [merge | not yet]`, decision: 'allow', choice: 'merge', by: 'owner', via: 'pane', promptAt: ago(-10) });
  const [other, own] = ['merge PR #13 into main (deploys to live)?', 'merge PR #12 into main (deploys to live)?'];
  const wrong = ask(other);
  press(wrong, other);
  t.refused(/does not name PR #12/, wrong);
  // A question that names two PRs is a way out for neither.
  const both = 'merge PR #13 into main (deploys to live)? PR #12 stays held';
  const two = ask(both);
  press(two, both);
  t.refused(/names PR #13 too/, two);
  const right = ask(own);
  press(right, own);
  const r = t.go(right);
  assert.equal(r.code, 0, r.stderr);
});

test('--end keeps the branch the worker had moved to, so another worker on it finds the question', () => {
  const t = world();
  t.v2();
  assert.match(t.toV2().stdout, new RegExp(`carries the owner's ship question ${t.id}`));
  t.refused(/has not answered/, 'no', t.head, 'refund-v2');
});

test('a ship question asked after a go voids that go, while it waits and once the owner says hold', () => {
  const t = world({ ask: false });
  assert.equal(t.go('no').code, 0);
  const q = t.ask2('a customer can ask for a refund');
  assert.notEqual(t.merge(), 'allow', 'unanswered');
  t.press(SHIP_HOLD, q);
  t.sh(['--approve', 'master', q.id, 'deny']);
  assert.notEqual(t.merge(), 'allow', 'held');
  t.sh(['--ship-ask', 'refund', q.line]);
  t.yes(q);
  assert.equal(t.go().code, 0);
  assert.equal(t.merge(), 'allow');
});

test('what the owner typed beside the yes, or to another question of the same call, takes it back; the yes itself does not', () => {
  const t = world();
  const [asked, row] = t.yes();
  const q = Object.keys(row.toolUseResult.answers)[0];
  const other = 'invoice (a-1): which color?';
  const say = (over) => t.say([asked, { ...row, toolUseResult: { ...row.toolUseResult, ...over } }]);
  for (const notes of ["don't deploy until I check it", 'refund: hold it', 'after I look at it']) {
    say({ annotations: { [q]: { notes } } });
    t.refused(/typed ".*" after the yes|typed ".*" with the yes/);
  }
  say({ questions: [...row.toolUseResult.questions, { question: other, options: [{ label: 'blue' }] }], answers: { ...row.toolUseResult.answers, [other]: 'hold refund too' } });
  t.refused(/answered "hold refund too" to "invoice \(a-1\): which color\?"/);
  say({ annotations: { [q]: { notes: 'thanks' } } });
  assert.equal(t.go().code, 0);
});

test('a stop typed in the session of the worker that had the task before is found', () => {
  const t = world();
  t.v2();
  t.yes();
  t.sayOwn([t.typed('stop', ago(-10))]);
  t.toV2();
  t.refused(/typed "stop"/, 'ship', t.head, 'refund-v2');
});

test('--land keeps a hold set after the landed go: the next PR of the branch stays held', () => {
  // By the row alone: held before the go it is over, held at or after it or waiting for its next start it stays.
  const row = { id: 'a-1', repoPath: '/r', names: ['refund'], branches: ['feat/a'], prs: [12], own: ['feat/a'] };
  const [before, at, after] = [2000, 1000, 0].map((ms) => new Date(1_800_000_000_000 - ms).toISOString());
  const land = (over) => landTask([{ ...row, ...over }], { repoPath: '/r', branch: 'feat/a', pr: 12, at }).map((x) => x.own);
  assert.deepEqual([land({}), land({ heldAt: before }), land({ heldAt: at }), land({ heldAt: after }), land({ waits: 'refund' }), land({ at: before }), land({ at: after })], [[], [], [['feat/a']], [['feat/a']], [[]], [], [['feat/a']]]);
  // Held after its ship go and let out by a later merge yes: what it holds on another branch stays held.
  assert.deepEqual(landTask([{ ...row, own: ['feat/a', 'feat/b'], sent: { pr: 12, at: before }, heldAt: before }], { repoPath: '/r', branch: 'feat/a', pr: 12, at }).map((x) => [x.own, x.heldAt]), [[['feat/b'], before]]);
  const t = world();
  t.yes();
  assert.equal(t.go().code, 0);
  t.git(t.tree, 'push', '-q', t.bare, 'HEAD:main');
  // The owner holds what comes next on the branch before the merged PR is landed.
  while (Date.now() < Date.parse(t.gos()[0].at) + 5);
  t.sh(['--hold', 'refund']);
  assert.match(t.sh(['--land', 'refund']).stdout, new RegExp(`still open under its name, for work not merged: ${t.id}`));
  assert.deepEqual(t.rows().map((x) => [x.id, x.own, Boolean(x.heldAt)]), [[t.id, ['feat/refund'], true]]);
  t.start();
  const next = t.put('api/refunds/more.ts', 'export const more = 1;\n');
  t.gh(next);
  const pulls = join(t.s.bin, 'gh-pulls.json');
  writeFileSync(pulls, readFileSync(pulls, 'utf8').replace('"number":12', '"number":13'));
  for (const how of ALL) t.refused(/was put on hold after the owner's yes/, how, next);
});

test('a hold is found from a second clone of the same GitHub repo, and not from another repo', () => {
  const at = { names: ['a'], branches: ['feat/a'], prs: [] };
  assert.equal(sameTask({ ...at, repoPath: '/one', github: 'acme/demo-api' }, { ...at, repoPath: '/two', github: 'acme/demo-api' }), true);
  assert.equal(sameTask({ ...at, repoPath: '/one', github: 'acme/demo-api' }, { ...at, repoPath: '/two', github: 'acme/other' }), false);
  assert.equal(sameTask({ ...at, repoPath: '/one' }, { ...at, repoPath: '/two' }), false, 'no origin on GitHub: the folder alone');
  assert.equal(sameTask({ ...at, repoPath: '/one', github: 'acme/demo-api' }, { ...at, repoPath: '/one' }), true);
  const t = world({ ask: false });
  assert.equal(t.go('no').code, 0);
  t.sh(['--hold', 'refund']);
  assert.deepEqual([t.rows()[0].github, t.records().at(-1).github, t.gos()[0].github], [GH, GH, GH]);
  // The same hold, as a worker of another name in a second registered clone wrote it for this branch.
  const there = (x) => ({ ...x, repoPath: '/elsewhere/demo-api', names: ['refund-two'] });
  t.editRows(there);
  t.edit((r) => (r.kind === 'ship' ? there(r) : r));
  assert.notEqual(t.merge(), 'allow', 'the go from before it is void here too');
  for (const how of ALL) t.refused(/is a hold/, how);
});

test('a no to a question about the PR takes the yes back, pressed or typed; so does a stop pressed on a question that names no worker', () => {
  const t = world();
  const press = t.yes();
  const inv = t.ask('an invoice is sent by mail', 'invoice');
  const after = (q, said, labels) => t.say([...press, ...pressRows(q, said, { labels, timestamp: ago(-10) })]);
  const mine = 'refund (a-1234abcd): PR #12 is green, still ship it?';
  for (const said of ['no', 'later', 'ไม่', 'ask me again on Monday', 'thanks']) {
    after(mine, said, ['ship it', 'later']);
    t.refused(new RegExp(`answered "${said}" to "refund \\(a-1234abcd\\): PR #12 is green, still ship it\\?" after the yes`));
  }
  after('master (a-1234abcd): CI is slow today, what now?', 'stop all merges', ['stop all merges', 'carry on']);
  t.refused(/answered "stop all merges" to "master .*" after the yes/);
  after('master (a-1234abcd): which of these?', 'hold everything', ['hold everything', 'carry on']);
  t.refused(/answered "hold everything" to "master .*" after the yes/);
  // A yes, the question's first choice, and an answer to a question about another worker, PR or ship question hold nothing.
  for (const [q, said, labels] of [[mine, 'yes', ['ship it', 'later']], [mine, 'ship it', ['ship it', 'later']], ['master (a-1234abcd): CI is slow today, what now?', 'carry on', ['stop all merges', 'carry on']],
    ['invoice (a-1234abcd): merge it?', 'not yet', ['merge', 'not yet']], ['master (a-1234abcd): PR #13 is red, what now?', 'hold it', ['hold it', 'fix it']], [`master (${inv.id}): ${inv.line}`, SHIP_HOLD, [SHIP_YES, SHIP_HOLD]]]) {
    after(q, said, labels);
    const r = t.go();
    assert.equal(r.code, 0, `${said}: ${r.stderr}`);
  }
});

// The refund worker's finished PR on the ready list, its worker ended, and the list printed.
const listed = (o) => {
  const t = world(o);
  t.hold = (head = t.head) => (listAgents(t.s, []), t.sh(['--hold', 'refund', head]));
  t.order = (text, ...more) => t.say([t.typed('add refunds', ago(DAY)), t.reply('refund PR #12 is ready'), t.typed(text), ...more]);
  t.again = () => (t.start(), t.sayOwn([]));
  t.orders = () => t.records().filter((r) => r.kind === 'ship' && r.decision === 'allow');
  t.noShip = (why) => {
    const was = t.orders().length;
    const r = t.run(['--ship']);
    assert.equal(r.code, 1, r.stdout);
    assert.match(r.stdout + r.stderr, why);
    assert.equal(t.orders().length, was, 'no yes is recorded');
  };
  o?.move?.(t);
  t.hold();
  return t;
};

test('--ready prints each held PR as GitHub has it, and a merged or closed one leaves the list', () => {
  const t = listed();
  const list = () => t.sh(['--ready']).stdout;
  assert.match(list(), /^read at .*\nrefund PR #12 https:\/\/github\.com\/acme\/demo-api\/pull\/12 \| \S+ \| a customer can ask for a refund \| waits since \d\d:\d\d \| merges cleanly into main \| checks green\n/);
  assert.deepEqual(t.records().at(-1).rows, [{ id: t.id, pr: 12, head: t.head }], 'what was shown is kept');
  t.gh('f'.repeat(40), { check: 'failure', pull: { state: 'open', merged: false, mergeable: false } });
  assert.match(list(), /CONFLICTS with main \| checks NOT green: .*test is failure.* \| has commits newer than the reviewed head/);
  t.gh(t.head, { down: true });
  assert.match(list(), /refund PR #12 .*READ FAILED: .*no network/);
  assert.deepEqual([t.list().length, t.records().at(-1).rows], [1, []], 'a failed read keeps the row, and shows no head');
  for (const pull of [{ state: undefined }, { state: 'open', head: {} }]) {
    t.gh(t.head, { pull });
    assert.match(list(), /refund PR #12 .*READ FAILED: GitHub's answer holds no state and head of #12/);
    t.order('ship refund');
    t.noShip(/READ FAILED \(GitHub's answer holds no state/);
  }
  t.gh(t.head);
  // A check the branch requires that never ran: what did run is green.
  writeFileSync(join(t.s.bin, 'gh-rules.json'), JSON.stringify([[{ type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'e2e' }] } }]]));
  assert.match(list(), /checks NOT green: the check e2e is missing/);
  t.gh(t.head);
  writeFileSync(join(t.s.bin, 'gh-checks.json'), 'not json');
  assert.match(list(), /\| merges cleanly into main \| checks: READ FAILED|\| merges cleanly into main \| checks NOT green/);
  t.gh(t.head, { pull: { state: 'closed', merged: true } });
  assert.match(list(), /refund PR #12 .*merged on GitHub: off the list now/);
  assert.match(list(), /^read at .*\nnothing is held for production\n$/);
  assert.ok(t.rows()[0].heldAt, 'its hold stays');
  writeFileSync(join(t.s.data, 'ready.json'), '{"tasks": 1}');
  for (const how of ['--ready', '--ship']) {
    t.order('ship refund');
    const no = t.run([how]);
    assert.equal(no.code, 1, how);
    assert.match(no.stderr, /could not be read as the ready list/, how);
  }
});

test('the owner types "ship all": the held PR goes out on that yes, under every condition of a ship go', () => {
  const t = listed();
  t.sh(['--ready']);
  t.order('ship all');
  const r = t.sh(['--ship']);
  assert.match(r.stdout, /recorded for this PR\. One at a time, .*\n1\. refund PR #12 of .*start it again: node .* '--name=refund' .*PR #12 is on the branch feat\/refund: .*Take origin\/main into it.*\n {3}A diff changed .*reviewed again.*--deploys ship/);
  // A branch name is GitHub's text: it reaches the printed command quoted.
  t.editRows((x) => ({ ...x, ready: { ...x.ready, branch: '$(id)/x' } }));
  assert.match(t.sh(['--ship']).stdout, / '--destination=PR #12 is on the branch \$\(id\)\/x: [^']*' /);
  t.editRows((x) => ({ ...x, ready: { ...x.ready, branch: 'feat/refund' } }));
  const [yes, , ...none] = t.orders();
  // The order's line is the go's to read, never a yes the worker may act on.
  const own = t.run(['--approved', 'refund', yes.id]);
  assert.deepEqual([own.code, /^NOT APPROVED: /.test(own.stdout)], [1, true], own.stdout);
  assert.deepEqual([yes.pr, yes.by, yes.prompt, yes.github, none.length], [12, 'owner', 'ship all', GH, 0]);
  t.again();
  t.gh(t.head, { check: 'failure' });
  t.refused(/the checks are not green/);
  t.gh(t.head);
  // For that PR alone.
  const orders = t.orders().map((x) => x.id);
  t.edit((x) => (orders.includes(x.id) ? { ...x, pr: 13 } : x));
  for (const how of ['ship', 'judged', 'no', 'full-control']) t.refused(/the last word on .* is a hold/, how);
  t.edit((x) => (orders.includes(x.id) ? { ...x, pr: 12 } : x));
  // A stop after it, in the worker's session, takes it back.
  t.sayOwn([t.typed('stop', ago(-10))]);
  t.refused(/typed "stop"/);
  t.sayOwn([]);
  // The row's early yes was used for another PR: the order names this one.
  t.editRows((x) => ({ ...x, sent: { pr: 11, at: ago(DAY) } }));
  const go = t.go();
  assert.equal(go.code, 0, go.stderr);
  assert.equal(t.merge(), 'allow');
  t.sh(['--hold', 'refund']);
  t.refused(/put on hold after the owner's yes/);
  t.noShip(/refund PR #12: asked or held since that message/);
});

test('--ship refuses an order that is not the owner\'s newest words, or goes beyond the list they were shown', () => {
  const t = listed();
  t.order('ship all');
  t.noShip(/no --ready list was printed before/);
  t.sh(['--ready']);
  t.noShip(/no --ready list was printed before/); // the list came after the message
  t.order('ship all');
  t.gh('f'.repeat(40));
  t.noShip(/left out, tell the owner: refund PR #12: it has new commits since the list/);
  t.gh(t.head, { down: true });
  t.noShip(/refund PR #12: READ FAILED .*no network/);
  t.gh(t.head, { pull: { state: 'closed', merged: false } });
  t.noShip(/refund PR #12: closed on GitHub/);
  t.gh(t.head);
  t.order('ship all', t.typed('wait'));
  t.noShip(/"wait"\) is no plain order to ship/);
  t.order('ship all', ...pressRows('ship now?', 'no', { labels: ['yes', 'no'] }));
  t.noShip(/answered a question after/);
  t.order('looks good');
  t.noShip(/is no plain order to ship/);
  for (const [args, why] of [[['--ship', 'refund'], /--ship takes no names: .*"refund"/], [['--ship', '--pending'], /--ship takes no names: .*--pending/], [['--ready', 'refund'], /--ready takes nothing else: "refund"/], [['--ready', '--pending'], /--ready takes nothing else: --pending/]]) {
    const r = t.run(args);
    assert.deepEqual([r.code, why.test(r.stderr)], [1, true], `${args}: ${r.stderr}`);
  }
  t.order('ship refund');
  const was = t.records().length;
  for (const how of ['--ready', '--ship']) {
    const r = run(t.s, [how], AS_WORKER);
    assert.equal(r.code, 1, `${how} by a worker: ${r.stdout}`);
    assert.match(r.stderr, /master/, how);
  }
  assert.equal(t.records().length, was, 'a worker leaves no line');
  // Held again after the list was printed.
  t.again();
  t.hold();
  t.order('ship all');
  t.noShip(/covers none of the ready list \(refund PR #12: not in the list printed/);
  // Named by the owner, it needs no list, and a new head is the review's to read.
  t.order('ขึ้น refund เลย');
  t.gh('f'.repeat(40));
  assert.match(t.sh(['--ship']).stdout, /1\. refund PR #12/);
});

test('#1201: any answer but a yes to a question about the work takes the yes back, however the question says it', () => {
  const t = world();
  const press = t.yes();
  for (const [q, said, labels] of [['good to go tonight?', 'no', ['yes', 'no']], ['ขึ้นคืนนี้เลยไหม', 'ไม่', ['ขึ้นเลย', 'ไม่']], ['ขึ้นคืนนี้หรือพรุ่งนี้เช้า?', 'พรุ่งนี้เช้า', ['คืนนี้', 'พรุ่งนี้เช้า']], ['put it out today or Tuesday?', 'Tuesday', ['today', 'Tuesday']]]) {
    t.say([...press, ...pressRows(`refund (a-1234abcd): ${q}`, said, { labels, timestamp: ago(-10) })]);
    t.refused(new RegExp(`answered "${said}" to "refund`));
  }
});

test('the start line --ship prints runs as printed: the worker starts again as it was, told the held PR\'s branch', () => {
  const extra = ['--shares', 'CHANGELOG.md', '--check', 'npm run e2e', '--out-of-scope', 'the header'];
  let was;
  const t = listed({ thread: [...NO_THREAD, ...extra], move: (x) => (x.v2(), (was = x.w())) });
  t.git(t.s.repo, 'worktree', 'remove', '--force', t.tree);
  t.order('ship refund');
  const out = t.sh(['--ship']).stdout;
  const line = /start it again: (node .*)/.exec(out)?.[1];
  assert.ok(line, out);
  // The launcher it names finds the installed plugin; here that is this tree's own worker.mjs.
  const r = spawnSync('/bin/sh', ['-c', line.replace(/^node \S+/, () => `'${process.execPath}' '${WORKER}'`)], { cwd: t.s.cwd, encoding: 'utf8', env: t.s.env });
  assert.equal(r.status, 0, `${line}\n${r.stdout}${r.stderr}`);
  const now = t.w();
  for (const k of ['owns', 'shares', 'check', 'outOfScope', 'model', 'thread', 'branch', 'master']) assert.equal(now[k], was[k], k);
  assert.match(readFileSync(now.brief, 'utf8'), /PR #12 is on the branch feat\/refund-v2/);
});

test('an order loses to any word of the owner\'s given after it, whichever is recorded last', () => {
  const t = listed();
  const order = t.typed('ship refund', ago(60_000));
  const typed = [t.typed('add refunds', ago(DAY)), order];
  t.say(typed);
  const back = (x) => ({ ...x, at: ago(2 * DAY), heldAt: ago(DAY) }); // asked and held before the order
  t.editRows(back);
  const deny = answer(t.id, { at: ago(30_000), promptAt: ago(30_000), decision: 'deny', choice: SHIP_HOLD });
  append(t.s, deny);
  t.noShip(/refund PR #12: asked or held since that message: the last word on .* is a hold/);
  // The go reads it the same, were the order recorded all the same.
  append(t.s, { at: ago(0), worker: 'refund', id: 'ship-00000000', kind: 'ship', decision: 'allow', by: 'owner', via: 'master', master: 'master-sid', repoPath: t.s.repo, github: GH, pr: 12, prompt: 'ship refund', promptAt: order.timestamp });
  t.again();
  t.refused(/the last word on .* is a hold/);
  // Words of theirs to a tool call they turned down after it.
  t.edit((x) => (x.id === t.id && x.kind === 'question' ? { ...x, at: ago(DAY), promptAt: ago(DAY) } : x));
  t.end();
  t.say([...typed, { type: 'user', timestamp: ago(1000), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't9', is_error: true, content: "The user doesn't want to proceed with this tool use. The tool use was rejected. To tell you how to proceed, the user said:\nnot that one, invoice" }] }, toolUseResult: 'User rejected tool use' }]);
  t.noShip(/said "not that one, invoice" after/);
});

// #1201, the leftovers of the merge go and the ship order.
test('#1201: a go carries its own PR alone, into the base it was given for', () => {
  const t = world({ ask: false });
  assert.equal(t.go('no').code, 0);
  const pin = `--match-head-commit ${t.head}`;
  for (const [command, why] of [
    [`gh pr merge 13 ${pin}`, /is for PR #12/],
    [`gh pr merge https://github.com/${GH}/pull/13 ${pin}`, /is for PR #12/],
    [`gh pr merge feat/other ${pin}`, /is for PR #12/],
    [`gh pr merge 12 -R acme/other ${pin}`, /is for PR #12 of acme\/demo-api/],
    [`gh api -X PUT repos/${GH}/pulls/13/merge -f sha=${t.head}`, /is for PR #12/],
    [`gh pr merge 12 -R https://github.com/acme/other ${pin}`, /is for PR #12 of acme/],
    [`gh pr merge --squash #12 ${pin}`, /a comment to the shell/], // it would merge the current branch's PR, with no pin
  ]) assert.match(t.merge(t.head, command), why, command);
  t.gh(t.head, { pull: { state: 'open', base: { ref: 'develop' } } });
  assert.match(t.merge(), /PR #12 goes into develop now, not main/);
  t.gh(t.head, { down: true });
  assert.match(t.merge(), /base of PR #12 could not be read/);
  t.gh(t.head);
  assert.equal(t.merge(t.head, `gh pr merge 12 -R https://github.com/${GH}.git ${pin}`), 'allow', 'none of those spent the go');
  assert.notEqual(t.merge(), 'allow');
});

test('#1201: a yes another go took while this one was read ships nothing more', () => {
  const t = world();
  t.yes();
  const gh = join(t.s.bin, 'gh');
  const file = join(t.s.data, 'ready.json');
  const taken = join(t.s.home, 'taken.json');
  writeFileSync(taken, JSON.stringify({ version: 1, tasks: t.rows().map((x) => ({ ...x, sent: { pr: 11, at: ago(0) } })) }));
  writeFileSync(gh, readFileSync(gh, 'utf8').replace('#!/bin/sh\n', `#!/bin/sh\ncase "$*" in *"/check-runs"*) cp "${taken}" "${file}";; esac\n`));
  t.refused(/the owner's yes .* was used for PR #11 while this go was read/);
  assert.equal(t.rows()[0].sent.pr, 11);
});

test('#1201: a no recorded later wins though the clock stepped back', () => {
  const t = world();
  t.yes();
  const later = (r) => (r.id === t.id && r.kind === 'question' ? { ...r, at: ago(-600_000), promptAt: ago(-1000) } : r);
  t.edit(later);
  append(t.s, answer(t.id, { at: ago(3 * DAY), promptAt: undefined, decision: 'deny', choice: SHIP_HOLD }));
  t.refused(/the last word on .* is a hold/);
  // The same for a hold, whose line is dated before the yes.
  const h = world();
  h.yes();
  h.edit((r) => (r.id === h.id && r.kind === 'question' ? { ...r, promptAt: ago(-4000) } : r));
  h.sh(['--hold', 'refund']);
  h.refused(/the last word on .* is a hold/); // not the refusal of a yes dated after now, which names a hold too
  const x = { id: 'a-1', names: ['refund'], repoPath: '/r' };
  const go = { id: 'go-1', kind: 'go', worker: 'refund', repoPath: '/r', at: ago(1000) };
  const hold = voidRow(x, { at: ago(DAY), worker: 'refund' });
  assert.match(goVoid(go, [go, hold]), /is void/);
  assert.equal(goVoid(go, [hold, go]), '', 'one from before it');
});

test('#1201: --ship prints every PR it can, a row with no start by hand, and the check of HEAD', () => {
  const t = listed();
  t.order('ship refund');
  assert.match(t.sh(['--ship']).stdout, /'--destination=[^']*check that git rev-parse HEAD is the commit of origin\/feat\/refund/);
  const [row] = t.rows();
  t.editRows((x) => ({ ...x, ready: { ...x.ready, start: undefined } }));
  const out = t.sh(['--ship']).stdout;
  assert.match(out, /1\. refund PR #12 of .*start it by hand.*feat\/refund/);
  assert.ok(out.includes(t.s.repo), out);
  // A row that cannot be read is left out before its yes is recorded, and the next one still ships.
  const bad = { ...row, id: 'a-00000bad', names: ['broken'], branches: ['feat/broken'], own: ['feat/broken'], prs: [], ready: { ...row.ready, worker: 'broken', head: undefined, branch: 'feat/broken' } };
  writeFileSync(join(t.s.data, 'ready.json'), JSON.stringify({ version: 1, tasks: [bad, { ...row, prs: [12] }] }));
  t.order('ship broken, refund');
  const was = t.orders().length;
  const two = t.sh(['--ship']).stdout;
  assert.match(two, /left out, tell the owner: broken PR #12: .*could not be read/);
  assert.match(two, /1\. refund PR #12/);
  assert.equal(t.orders().length, was + 1);
  writeFileSync(join(t.s.data, 'ready.json'), JSON.stringify({ version: 1, tasks: [{ ...bad, ready: { ...bad.ready, at: { toString: 1 } } }, row] }));
  assert.match(t.sh(['--ready']).stdout, /broken PR #12.*READ FAILED[^\n]*\nrefund PR #12 .*checks green/);
});

test('#1201: a lost ready.json is no empty list while hold lines stand', () => {
  const t = world({ ask: false });
  t.sh(['--hold', 'refund']);
  renameSync(join(t.s.data, 'ready.json'), join(t.s.home, 'lost.json'));
  for (const args of [['--go', 'refund', t.head, '--deploys', 'no'], ['--ready'], ['--ship']]) {
    const r = t.run(args);
    assert.equal(r.code, 1, args[0]);
    assert.match(r.stderr, /ready\.json is gone/, args[0]);
  }
  assert.equal(t.gos().length, 0);
  // It names the last question or hold, never a go recorded after it.
  const y = world();
  y.yes();
  assert.equal(y.go().code, 0);
  renameSync(join(y.s.data, 'ready.json'), join(y.s.home, 'lost.json'));
  const r = y.run(['--ready']);
  assert.equal(r.code, 1);
  assert.ok(r.stderr.includes(`(the last: refund, ${y.id})`), r.stderr);
});

test('#1201: a hold keeps the PR\'s number, so a renamed branch is still held', () => {
  const t = world({ ask: false });
  t.end();
  t.start();
  t.sayOwn([]);
  t.sh(['--hold', 'refund']);
  assert.deepEqual(t.rows()[0].prs, [12]);
  t.end();
  t.git(t.tree, 'branch', '-m', 'feat/renamed');
  t.git(t.tree, 'switch', '-q', '--detach');
  t.gh(t.head, { ref: 'feat/renamed' });
  t.start('other');
  for (const how of ['no', 'judged']) t.refused(/holds for the owner's word: .*hold/, how, t.head, 'other');
  // GitHub down: the hold stands, and says what it does not know.
  t.gh(t.head, { down: true });
  assert.match(t.sh(['--hold', 'other']).stdout, /other is on hold .*PR's number could not be read/);
});

test('#1201: a held PR merged by hand takes its hold with it, seen by --ready or --land', () => {
  const t = listed();
  const merged = (at) => t.gh(t.head, { pull: { state: 'closed', merged: true, merged_at: at } });
  const rows = t.rows();
  merged(ago(DAY));
  assert.match(t.sh(['--ready']).stdout, /merged on GitHub: off the list now, its hold stays/);
  assert.ok(t.rows()[0].heldAt, 'held after that merge: it is about the next PR');
  writeFileSync(join(t.s.data, 'ready.json'), JSON.stringify({ version: 1, tasks: rows }));
  merged(ago(-1000));
  assert.match(t.sh(['--ready']).stdout, /merged on GitHub: off the list now, and its hold with it/);
  assert.deepEqual(t.rows(), []);
  const l = world({ ask: false });
  assert.equal(l.go('no').code, 0);
  l.sh(['--hold', 'refund']);
  while (Date.now() < Date.parse(l.rows()[0].heldAt) + 1100);
  l.git(l.tree, 'commit', '-q', '--amend', '--no-edit');
  l.git(l.tree, 'push', '-q', l.bare, 'HEAD:main');
  l.sh(['--land', 'refund']);
  assert.deepEqual(l.rows(), []);
  // A merge the guard saw is dated by its go: the commit's own date is the worker's to write.
  const d = world({ ask: false });
  assert.equal(d.go('no').code, 0);
  assert.equal(d.merge(), 'allow');
  const future = spawnSync('git', ['-c', 'user.email=test@example.test', '-c', 'user.name=test', 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD^', '-m', 'x'], { cwd: d.tree, encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: ago(-DAY) } }).stdout.trim();
  d.git(d.tree, 'push', '-q', d.bare, `${future}:main`);
  d.sh(['--hold', 'refund']);
  assert.match(d.sh(['--land', 'refund']).stdout, /still open under its name/);
});

test('#1201: a held PR merged into another base than its own keeps its hold', () => {
  const t = listed();
  t.gh(t.head, { pull: { state: 'closed', merged: true, merged_at: ago(-1000), base: { ref: 'staging' } } });
  assert.match(t.sh(['--ready']).stdout, /merged into staging on GitHub: off the list now, its hold stays/);
  t.gh(t.head);
  t.again();
  t.refused(/holds for the owner's word/, 'no');
});

test('#1201: a merge yes on a line before the hold is from before it, whatever its time says', () => {
  const t = world({ ask: false });
  const what = 'merge PR #12 into main (deploys to live)?';
  const id = /refund (a-[0-9a-f]{8}) question/.exec(t.sh(['--ask', 'refund', what, 'merge', 'not yet']).stdout)[1];
  const yes = (ms) => ({ at: ago(ms), worker: 'refund', id, kind: 'question', what: `[อนุมัติ] ${what} [merge | not yet]`, decision: 'allow', choice: 'merge', by: 'owner', via: 'pane', promptAt: ago(ms) });
  append(t.s, yes(-3000));
  t.sh(['--hold', 'refund']);
  while (Date.now() < Date.parse(t.records().find((r) => r.id === id).at) + 5); // the clock has caught up with the yes
  t.refused(/is a hold.*and the yes .* is from before that/, id);
  append(t.s, yes(0));
  assert.equal(t.go(id).code, 0, 'one recorded after the hold ships it');
});

test('#1201: an order dated after now ships nothing: a hold since may be dated before it', () => {
  const t = listed();
  t.say([t.typed('add refunds', ago(DAY)), t.typed('ship refund', ago(-60_000))]);
  t.sh(['--hold', 'refund']);
  t.noShip(/the clock was set back/);
});

test('#1201: a tag answer recorded later as a no ends a yes dated ahead of it', () => {
  const a = { decision: 'allow', at: ago(-4000) };
  const no = { decision: 'deny', at: ago(0) };
  const when = (r) => Date.parse(r.at);
  assert.equal([a, no].reduce(laterTagAnswer(when), undefined), no);
  assert.equal([no, a].reduce(laterTagAnswer(when), undefined), a);
});

test('#1201: a ready.json put back from a backup gets the holds recorded since as held', () => {
  const t = world({ ask: false });
  const file = join(t.s.data, 'ready.json');
  t.sh(['--ship-ask', 'invoice', 'an invoice is sent by mail', '--repo', t.s.repo]);
  const backup = readFileSync(file);
  t.sh(['--hold', 'refund']);
  writeFileSync(file, backup);
  const r = t.run(['--go', 'refund', t.head, '--deploys', 'no']);
  assert.equal(r.code, 1, r.stdout);
  assert.match(r.stderr, /is older than .*refund/);
  assert.match(r.stderr, /a hold holds, and a question asked again needs a new answer/);
  assert.match(r.stderr, /holds for the owner's word: .*hold/);
  assert.equal(t.rows().filter((x) => x.heldAt).length, 1, 'and kept');
  // A row held in the backup, let out and held again since: the later hold counts, and it is said.
  const x = { id: 'a-1', heldAt: ago(3 * DAY) };
  const line = (ms, over) => ({ ...voidRow({ id: 'a-1', names: ['refund'], repoPath: '/r' }, { at: ago(ms), worker: 'refund' }), ...over });
  const put = (rows, lines) => ((g) => [g.tasks.map((y) => y.heldAt), g.back.length])(putBack(rows, lines, ago(3 * DAY)));
  const late = line(DAY);
  assert.deepEqual(put([x], [late]), [[late.at], 1]);
  assert.deepEqual(put([x], [line(4 * DAY)]), [[x.heldAt], 0], 'a line from before the file was written');
  assert.equal(putBack([x], [line(3 * DAY - 100)], ago(3 * DAY)).back.length, 0, 'the line the file was written with');
  assert.equal(putBack([{ id: 'a-1', at: ago(DAY + 50) }], [line(DAY, { asked: true })], ago(3 * DAY)).back.length, 0, 'asked again, and there');
  assert.equal(putBack([], [late], undefined).back.length, 0, 'a file that cannot tell');
  // A row taken away in the ordinary way does not come back.
  t.gh(t.head);
  const l = listed();
  l.gh(l.head, { pull: { state: 'closed', merged: true, merged_at: ago(-1000) } });
  l.sh(['--ready']);
  const again = l.run(['--ready']);
  assert.match(again.stdout, /^read at .*\nnothing is held for production\n$/);
  assert.equal(again.stderr, '');
});

test('#1201: a ready.json put back from before the question was asked again ships nothing on the old yes', () => {
  const t = world();
  const file = join(t.s.data, 'ready.json');
  t.yes();
  const backup = readFileSync(file);
  t.ask2('a customer can ask for a refund');
  t.refused(/the owner has not answered/);
  writeFileSync(file, backup);
  t.refused(/the owner has not answered/);
  assert.match(t.run(['--go', 'refund', t.head, '--deploys', 'ship']).stderr, /has not answered/, 'and stays so once the file is written again');
  // The yes to the question asked again ships.
  writeFileSync(file, backup);
  t.yes();
  const r = t.go();
  assert.equal(r.code, 0, r.stderr);
  // Row by row: the time moves to the ask line's, and what the ask had cleared goes.
  const row = { id: 'a-1', at: ago(3 * DAY), names: ['refund'], sent: { pr: 12, at: ago(3 * DAY) }, lapsed: ago(3 * DAY) };
  const ask = { ...voidRow(row, { at: ago(DAY), worker: 'refund', asked: true }) };
  const got = putBack([row], [ask], ago(2 * DAY));
  assert.deepEqual([got.tasks[0].at, got.tasks[0].sent, got.tasks[0].lapsed, got.tasks[0].heldAt, got.back.length], [ask.at, undefined, undefined, undefined, 1]);
  // The line the row was written with, a moment before it: nothing was lost, and nothing is said.
  const fresh = putBack([{ ...row, at: ago(DAY + 50) }], [ask], ago(DAY + 40));
  assert.deepEqual([fresh.tasks[0].at, fresh.back.length], [ask.at, 0]);
  // A file that is not old reads as it stands, whatever lines there are.
  const go = { kind: 'go', id: 'go-1', ship: 'a-1', asks: ['a-1', 'a-2'], uses: ['a-1'], pr: 12, at: ago(DAY + 1000), usedAt: ago(DAY), deploys: 'ship' };
  const two = [row, { ...row, id: 'a-2', sent: undefined }];
  assert.deepEqual(putBack(two, [ask, go, voidRow(row, { at: ago(DAY), worker: 'refund' })], ago(DAY - 1000)), { tasks: two, back: [] });
  // A row whose time is the ask line's or later stands, its used yes too: the clock was set back between the ask and the go.
  for (const later of [0, 1000]) {
    const same = { ...row, at: new Date(Date.parse(ask.at) + later).toISOString() };
    assert.deepEqual(putBack([same], [ask], ago(2 * DAY)), { tasks: [same], back: [] });
  }
  // A go since marks each yes it used, no other it was read with; an ask after it frees its own.
  const used = (rows, lines) => putBack(rows, lines, ago(2 * DAY)).tasks.map((x) => x.sent?.pr);
  const bare = two.map((x) => ({ ...x, sent: undefined }));
  assert.deepEqual(used(bare, [go]), [12, undefined]);
  assert.deepEqual(used(bare, [{ ...go, uses: ['a-1', 'a-2'] }]), [12, 12]);
  assert.deepEqual(used(bare, [{ ...go, uses: ['a-1', 'a-2'] }, { ...ask, at: ago(DAY - 1000) }]), [undefined, 12]);
  // An older onscope's go line does not say which it used: each it was read with counts, never one another PR used.
  const { uses, usedAt, ...old } = go;
  assert.deepEqual(used(bare, [old]), [12, 12]);
  assert.deepEqual(used([bare[0], { ...bare[1], sent: { pr: 11, at: ago(3 * DAY) } }], [old]), [12, 11]);
});

test('#1201: a ready.json put back from before a yes was used does not free the yes for another PR', () => {
  const t = world();
  const file = join(t.s.data, 'ready.json');
  t.yes();
  const backup = readFileSync(file);
  assert.equal(t.go().code, 0);
  assert.equal(t.rows()[0].sent.pr, 12);
  writeFileSync(file, backup);
  t.sh(['--ready']);
  assert.equal(t.run(['--go', 'refund', t.head, '--deploys', 'ship']).code, 0, 'the same PR may go again');
  writeFileSync(file, backup);
  const gh = join(t.s.bin, 'gh');
  for (const k of ['pulls', 'one']) {
    const f = join(t.s.bin, `gh-${k}.json`);
    writeFileSync(f, readFileSync(f, 'utf8').replace(/"number":12/g, '"number":13'));
  }
  writeFileSync(gh, readFileSync(gh, 'utf8').replace(/pulls\/12/g, 'pulls/13'));
  t.refused(/was used for PR #12, and another PR needs its own question/);
});

test('#1201: a ready.json put back marks only the yes the go used, also when it was copied while the go ran', () => {
  const t = world();
  const file = join(t.s.data, 'ready.json');
  t.yes();
  const other = t.ask2('an invoice is sent by mail');
  t.yes(other);
  t.editRows((x) => (x.id === other.id ? { ...x, own: ['feat/invoice'] } : x));
  const backup = JSON.parse(readFileSync(file, 'utf8'));
  const r = t.go();
  assert.equal(r.code, 0, r.stderr);
  const sent = () => Object.fromEntries(t.rows().map((x) => [x.id, x.sent?.pr]));
  const real = { [t.id]: 12, [other.id]: undefined };
  assert.deepEqual(sent(), real, 'what the go itself marks');
  const go = t.gos().at(-1);
  // Copied before the go, then after its first write and before the one that marks the yes.
  for (const written of [-1, 1].map((ms) => new Date(Date.parse(go.at) + ms).toISOString())) {
    writeFileSync(file, JSON.stringify({ ...backup, written }));
    t.sh(['--ship-ask', 'elsewhere', 'a report is sent', '--repo', t.s.repo]); // any write keeps what was read
    const got = sent();
    assert.deepEqual([got[t.id], got[other.id]], [12, undefined], written);
  }
});

test('#1201: a freeze on merges or on the code is a stop, and one that is over is none', () => {
  for (const text of [
    'code freeze', 'freeze merges', 'Code freeze!', 'we are in a code-freeze', 'merge freeze from now', 'freeze all the merges please', 'freeze everything', 'freeze', 'main is frozen', 'main is still frozen', 'code freeze แล้ว',
    'the code freeze is over at 17:00', 'the code freeze is over for team A only', 'the code freeze is not over', 'the code freeze is over; new code freeze now', 'code freeze is over, main is still frozen', 'tomorrow, the code freeze is over',
    'merge 3 once the code freeze is over', 'I will lift the code freeze', 'nobody may lift the code freeze', 'the code freeze is over, merge 3 once it is green', 'make sure the code freeze is over',
    'เดี๋ยวค่อยปลด code freeze', 'พรุ่งนี้เลิก code freeze', 'เลิก code freeze แล้วค่อย merge', 'code freeze จบแล้วค่อย merge', 'code freeze จบแล้ว, เดี๋ยว merge',
    'lift the merge freeze', 'freeze the main header row', // in doubt a stop: it only asks again
  ]) assert.deepEqual([isStop(text), saysNo(text)], [true, true], text);
  for (const text of [
    'unfreeze', 'unfreeze merges', 'the freeze is over', 'the code freeze is over', 'the code freeze has been lifted', 'ok, code freeze ended.', 'code freeze lifted, merge 1 2', 'code freeze จบแล้ว', 'code freeze ปลดแล้ว, merge 1',
    'merge freeze-clock', 'fix the screen that freezes', 'the freezer list shows wrong counts',
  ]) assert.deepEqual([isStop(text), saysNo(text)], [false, false], text);
});

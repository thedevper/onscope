// qa-app's scripts on fixtures, with no simulator: the pure steps (lib/app.mjs) on a JUnit report, flows and a
// hierarchy dump, and qa.mjs end to end against fake xcrun, java and maestro on a PATH of their own.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from '../../helpers.mjs';
import { a11yFindings, checkIds, parseFlow, parseJunit, pickDevice, recordCopy, replayed } from '../../../plugins/qa/app/scripts/lib/app.mjs';

const PLUGIN = join(ROOT, 'plugins', 'qa', 'app');
const QA = join(PLUGIN, 'scripts', 'qa.mjs');
const FIX = join(ROOT, 'tests', 'qa', 'app', 'fixtures');
const flow = (f) => readFileSync(join(FIX, 'sample-app', 'qa', 'app', f), 'utf8');

test('a flow header gives its name, tags in both list forms, and the screenshots it asserts', () => {
  assert.deepEqual(parseFlow(flow('AC1.1-home-lists-slots.yaml')), { appId: 'com.example.booking', name: 'AC1.1 home lists the open slots', tags: ['kept'], shots: ['screenshots/home.png'] });
  assert.deepEqual(parseFlow(flow('AC1.2-booking-number.yaml')).tags, ['kept']);
  assert.deepEqual(parseFlow(flow('AC1.2-booking-number.yaml')).shots, ['screenshots/booked.png']);
  // No header: all steps, no name.
  assert.deepEqual(parseFlow('- launchApp\n- assertScreenshot: a\n'), { tags: [], shots: ['a'] });
});

test('ids in a flow name: criteria and role cells, never a longer number or a bug id', () => {
  assert.deepEqual(checkIds('BUG-1 AC1.3 refuses, also AC1.3 and P1/staff'), ['AC1.3', 'P1/staff']);
  assert.deepEqual(checkIds('AC1.30 and AC1.3.1'), ['AC1.30']);
});

test('the record copy takes a screenshot in place of each assertion, keeping cropOn and the rest of the flow', () => {
  const r = recordCopy(flow('AC1.2-booking-number.yaml'), 'qaapp2');
  assert.deepEqual(r.shots, [{ path: 'screenshots/booked.png', name: 'qaapp2-1' }]);
  assert.match(r.text, /- takeScreenshot:\n {4}path: qaapp2-1\n {4}cropOn:\n {6}id: booking-card\n {4}label: the booking card/);
  assert.doesNotMatch(r.text, /assertScreenshot|thresholdPercentage/);
  assert.match(r.text, /^name: AC1\.2 booking shows a number$/m);
  assert.match(r.text, /- assertVisible: "Booking number"/);
  const inline = recordCopy('appId: x.y\n---\n- assertScreenshot: one.png\n- tapOn: Next\n- assertScreenshot: two\n- assertScreenshot: ${OUT}/three\n', 'p', ['two']);
  assert.deepEqual(inline.shots, [{ path: 'two', name: 'p-1' }]);
  assert.deepEqual(inline.skipped, ['${OUT}/three']);
  assert.match(inline.text, /- assertScreenshot: one\.png\n- tapOn: Next\n- takeScreenshot:\n {4}path: p-1\n/);
});

test('a JUnit report reads each flow as passed, failed (with its message, entities decoded) or skipped', () => {
  const cases = parseJunit(readFileSync(join(FIX, 'junit.xml'), 'utf8'));
  assert.deepEqual(cases.map((c) => [c.name, c.status]), [['AC1.1 home lists the open slots', 'passed'], ['AC1.2 booking shows a number', 'failed'], ['P1/staff can cancel & refund', 'skipped']]);
  assert.equal(cases[1].message, 'Assertion is false: "Booking number" is visible');
  assert.equal(cases[0].time, 5.1);
  assert.deepEqual(parseJunit('<testsuites/>'), []);
});

test('replayed: a failing flow or an open bug flow makes its check failing; a skipped flow does not count, unless every one was skipped', () => {
  const cases = parseJunit(readFileSync(join(FIX, 'junit.xml'), 'utf8'));
  const bugs = [{ name: 'BUG-1 AC1.3 refuses a booking with no phone', status: 'failed' }];
  assert.deepEqual(replayed(['AC1.1', 'AC1.2', 'AC1.3', 'P1/staff', 'P1/patient'], cases, bugs), { passed: ['AC1.1'], failing: ['AC1.2', 'AC1.3', 'P1/staff'], none: ['P1/patient'] });
  assert.deepEqual(replayed(['AC2.1'], [{ name: 'AC2.1 x', status: 'skipped' }, { name: 'AC2.1 y', status: 'passed' }]), { passed: ['AC2.1'], failing: [], none: [] });
});

test('accessibility: an unnamed control and a small target are found; a named parent, a hint, off-screen and disabled nodes are not', () => {
  const found = a11yFindings(JSON.parse(readFileSync(join(FIX, 'hierarchy.json'), 'utf8')), { min: 44 });
  assert.deepEqual(found.map((f) => [f.kind, f.id ?? f.label ?? f.bounds]), [['unlabeled', 'close'], ['small-target', 'close']]);
  assert.equal(found[1].size, '30x30');
  assert.deepEqual(a11yFindings(JSON.parse(readFileSync(join(FIX, 'hierarchy.json'), 'utf8')), { min: 20 }).map((f) => f.kind), ['unlabeled']);
});

const SIMS = { devices: {
  'com.apple.CoreSimulator.SimRuntime.iOS-18-2': [{ udid: 'U18', name: 'iPhone 16', state: 'Shutdown', isAvailable: true }],
  'com.apple.CoreSimulator.SimRuntime.iOS-26-0': [{ udid: 'U26', name: 'iPhone 16', state: 'Booted', isAvailable: true }, { udid: 'SE', name: 'iPhone SE (3rd generation)', state: 'Shutdown', isAvailable: true }],
  'com.apple.CoreSimulator.SimRuntime.watchOS-11-0': [{ udid: 'W', name: 'iPhone 16', state: 'Shutdown' }],
} };
test('the pinned simulator: by name on the asked iOS, else the newest; null when there is none', () => {
  assert.equal(pickDevice(SIMS, 'iPhone 16').udid, 'U26');
  assert.equal(pickDevice(SIMS, 'iPhone 16', '18.2').udid, 'U18');
  assert.equal(pickDevice(SIMS, 'iPhone 16', '26').udid, 'U26');
  assert.deepEqual(pickDevice(SIMS, 'iPhone 16', '26.0'), { udid: 'U26', name: 'iPhone 16', os: '26.0', runtime: 'com.apple.CoreSimulator.SimRuntime.iOS-26-0', state: 'Booted' });
  assert.equal(pickDevice(SIMS, 'iPhone 17'), null);
  assert.equal(pickDevice({}, 'iPhone 16'), null);
});

// A repo copy of the sample app and a PATH holding only node and the fakes asked for.
const FAKE = {
  xcrun: `const a = process.argv.slice(2); require('fs').appendFileSync(process.env.FAKE_LOG, JSON.stringify(['xcrun', ...a]) + '\\n');
if (a[1] === 'list') console.log(process.env.FAKE_SIMS);`,
  java: `console.error(process.env.FAKE_JAVA || 'openjdk version "17.0.2" 2022-01-18');`,
  maestro: `const fs = require('fs'), path = require('path'); const a = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(['maestro', ...a, 'analytics-off=' + process.env.MAESTRO_CLI_NO_ANALYTICS]) + '\\n');
if (a[0] === '--version') { console.log('2.12.1'); process.exit(0); }
if (a.includes('hierarchy')) { process.stdout.write(fs.readFileSync(process.env.FAKE_HIERARCHY, 'utf8')); process.exit(0); }
if (process.env.FAKE_NOREPORT) { console.error('driver crashed'); process.exit(1); }
const files = []; for (let i = a.indexOf('test') + 1; i < a.length && !a[i].startsWith('--'); i++) files.push(a[i]);
const out = a[a.indexOf('--output') + 1], dir = a[a.indexOf('--test-output-dir') + 1];
let failed = 0; const cases = files.map((f) => {
  const t = fs.readFileSync(f, 'utf8'); const name = (/^name:\\s*(.+)$/m.exec(t) || [, path.basename(f, '.yaml')])[1];
  for (const [, p] of t.matchAll(/takeScreenshot:\\n\\s+path: (\\S+)/g)) { const d = path.join(dir, '2026-11-19_120000', name, 'takeScreenshot'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, p + '.png'), 'shot:' + name); }
  const bad = process.env.FAKE_FAIL && new RegExp(process.env.FAKE_FAIL).test(name); if (bad) failed++;
  return '<testcase name="' + name + '" status="' + (bad ? 'ERROR' : 'SUCCESS') + '">' + (bad ? '<failure message="Assertion is false: seen otherwise"/>' : '') + '</testcase>';
});
fs.writeFileSync(out, '<testsuites><testsuite>' + cases.join('') + '</testsuite></testsuites>'); process.exit(failed ? 1 : 0);`,
};
function repo(tools = ['xcrun', 'java', 'maestro']) {
  const home = tempDir();
  const dir = join(home, 'example-app');
  cpSync(join(FIX, 'sample-app'), dir, { recursive: true });
  writeFileSync(join(dir, 'qa', 'bugs', 'BUG-1-1.png'), 'png');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  symlinkSync(process.execPath, join(bin, 'node'));
  for (const t of tools) {
    writeFileSync(join(bin, t), `#!${process.execPath}\n${FAKE[t]}\n`);
    chmodSync(join(bin, t), 0o755);
  }
  const log = join(home, 'calls.log');
  writeFileSync(log, '');
  const env = { PATH: bin, HOME: home, FAKE_LOG: log, FAKE_SIMS: JSON.stringify(SIMS), FAKE_HIERARCHY: join(FIX, 'hierarchy.json') };
  const qa = (args, extra = {}) => {
    const r = spawnSync(process.execPath, [QA, ...args], { cwd: dir, env: { ...env, ...extra }, encoding: 'utf8' });
    return { status: r.status, json: r.stdout ? JSON.parse(r.stdout) : null, stderr: r.stderr };
  };
  const calls = () => readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { dir, qa, calls };
}

test('requirements: the app keys are checked, a missing file exits 2', () => {
  const { dir, qa } = repo([]);
  const ok = qa(['requirements']);
  assert.equal(ok.status, 0, JSON.stringify(ok.json?.problems));
  assert.deepEqual(ok.json.checks, ['AC1.1', 'AC1.2', 'AC1.3', 'P1/staff', 'P1/patient']);
  const file = join(dir, 'qa', 'requirements.md');
  writeFileSync(file, readFileSync(file, 'utf8').replace('app-id: com.example.booking', 'app-id: booking\napp-path: ../out/Runner.app\nplatforms: [ios, android]').replace('ios-version: 26.0', 'ios-version: latest'));
  const bad = qa(['requirements']);
  assert.equal(bad.status, 1);
  for (const p of [/app-id "booking"/, /app-path "\.\.\/out\/Runner\.app"/, /ios-version "latest"/, /platform "android" is not run yet/]) assert.ok(bad.json.problems.some((x) => p.test(x)), String(p));
  assert.equal(qa(['requirements', '--file', 'qa/none.md']).status, 2);
});

test('bugs: a report stands on its flow, and each one gets the line that reruns it', () => {
  const { dir, qa } = repo([]);
  const ok = qa(['bugs']);
  assert.equal(ok.status, 0, JSON.stringify(ok.json));
  assert.equal(ok.json.next, 2);
  assert.match(ok.json.bugs[0].rerun, /qa\.mjs" bug-test "qa\/app\/bugs\/BUG-1-no-phone\.yaml"$/);
  const f = join(dir, 'qa', 'bugs', 'BUG-1-no-phone.md');
  writeFileSync(f, readFileSync(f, 'utf8').replace('BUG-1-no-phone.yaml', 'BUG-1-gone.yaml'));
  writeFileSync(join(dir, 'qa', 'bugs', 'BUG-2-x.md'), readFileSync(f, 'utf8').replace('id: BUG-1', 'id: BUG-2').replace(/test: .*/, 'test: qa/bugs/BUG-2.qa.ts').replace('id: BUG-2', 'id: BUG-2\nvideo: ../BUG-2.gif'));
  const bad = qa(['bugs']);
  assert.equal(bad.status, 1);
  assert.match(bad.json.bugs[0].problems.join(), /BUG-1-gone\.yaml does not exist/);
  assert.match(bad.json.bugs[1].problems.join(), /must be a Maestro flow/);
  assert.match(bad.json.bugs[1].problems.join(), /video must be one \.mp4 or \.mov file inside the repo/);
});

test('doctor and run without the tools: each missing one is named with what to install, and run says "not run", never a pass', () => {
  const { dir, qa } = repo([]);
  const d = qa(['doctor']);
  assert.equal(d.status, 3);
  assert.deepEqual(d.json.tools.filter((t) => !t.ok).map((t) => t.tool), ['xcrun simctl', 'java', 'maestro', 'agent-device']);
  assert.ok(d.json.tools.every((t) => t.install));
  const r = qa(['run', '--pr', '7']);
  assert.equal(r.status, 3);
  assert.equal(r.json.summary, 'not run: missing xcrun simctl, java, maestro');
  assert.doesNotMatch(r.json.summary, /failed 0/);
  assert.equal(JSON.parse(readFileSync(join(dir, '.qa-app', 'results.json'), 'utf8')).ran, false);
  const rep = qa(['report', '--pr', '7']);
  assert.equal(rep.status, 0);
  assert.match(readFileSync(join(dir, '.qa-app', 'comment.md'), 'utf8'), /\*\*not run: missing xcrun simctl, java, maestro\*\*/);
});

test('doctor: Java older than 17 is missing; agent-device is for the explorer only', () => {
  const { qa } = repo(['xcrun', 'java', 'maestro']);
  const old = qa(['doctor'], { FAKE_JAVA: 'java version "1.8.0_392"' });
  assert.equal(old.status, 3);
  assert.match(old.json.tools.find((t) => t.tool === 'java').install, /found 1\.8\.0/);
  const ga = qa(['doctor'], { FAKE_JAVA: 'openjdk version "27" 2026-09-15\nOpenJDK Runtime Environment (build 27+35)' });
  assert.deepEqual([ga.status, ga.json.tools.find((t) => t.tool === 'java').version], [0, '27']);
  const d = qa(['doctor']);
  assert.equal(d.status, 0, JSON.stringify(d.json));
  assert.equal(d.json.tools.find((t) => t.tool === 'agent-device').ok, false);
});

test('run with no simulator of the pinned name: not run, naming it', () => {
  const { qa } = repo();
  const r = qa(['run'], { FAKE_SIMS: JSON.stringify({ devices: {} }) });
  assert.equal(r.status, 3);
  assert.match(r.json.summary, /^not run: no available simulator named "iPhone 16" on iOS 26\.0/);
});

test('run: records missing baselines on the pinned simulator, then runs the suite and the bug flows apart', () => {
  const { dir, qa, calls } = repo();
  // A report put beside the flows is not read, so the run and its comment name it (#1347).
  writeFileSync(join(dir, 'qa', 'app', 'bugs', 'BUG-2-misplaced.md'), '');
  const r = qa(['run', '--pr', '7'], { FAKE_FAIL: '^(AC1\\.2|BUG-1)' });
  assert.equal(r.status, 0, JSON.stringify(r.json) + r.stderr);
  assert.deepEqual(r.json.skipped.map((s) => s.file), ['qa/app/bugs/BUG-2-misplaced.md']);
  assert.equal(r.json.summary, 'passed 1, failed 1; bug flows: 1 still failing, 0 passing');
  assert.deepEqual(r.json.device, { name: 'iPhone 16', os: '26.0', udid: 'U26' });
  assert.deepEqual(r.json.replayed, { passed: ['AC1.1'], failing: ['AC1.2', 'AC1.3'], none: ['P1/staff', 'P1/patient'] });
  assert.deepEqual(r.json.bugs.map((b) => [b.bug, b.status, b.file]), [['BUG-1', 'known-bug', 'qa/app/bugs/BUG-1-no-phone.yaml']]);
  // The first run wrote both baselines and pinned the device; the record copies are gone.
  assert.deepEqual(r.json.baselines.written.sort(), ['qa/app/screenshots/booked.png', 'qa/app/screenshots/home.png']);
  assert.equal(readFileSync(join(dir, 'qa', 'app', 'screenshots', 'home.png'), 'utf8'), 'shot:AC1.1 home lists the open slots');
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'qa', 'app', 'baseline.json'), 'utf8')).device, 'iPhone 16');
  assert.ok(!existsSync(join(dir, 'qa', 'app', 'AC1.1-home-lists-slots.qa-app-record.yaml')));
  assert.match(readFileSync(join(dir, '.gitignore'), 'utf8'), /^\.qa-app\/$/m);
  const maestro = calls().filter((c) => c[0] === 'maestro' && c[1] === '--device');
  assert.ok(maestro.every((c) => c[2] === 'U26' && c.at(-1) === 'analytics-off=1'), 'every maestro run names the pinned udid with analytics off');
  const tests = maestro.map((c) => c.slice(4, c.indexOf('--format')).map((f) => f.split('/').pop()));
  assert.deepEqual(tests, [['AC1.1-home-lists-slots.qa-app-record.yaml', 'AC1.2-booking-number.qa-app-record.yaml'], ['AC1.1-home-lists-slots.yaml', 'AC1.2-booking-number.yaml'], ['BUG-1-no-phone.yaml']]);
  assert.ok(calls().some((c) => c[0] === 'xcrun' && c[2] === 'status_bar' && c.includes('9:41')), 'the status bar is fixed for screenshots');

  // A second run records nothing: the baselines are there.
  const again = qa(['run', '--pr', '7']);
  assert.deepEqual(again.json.baselines.written, []);
  assert.equal(again.json.summary, 'passed 2, failed 0; bug flows: 0 still failing, 1 passing');
  assert.deepEqual(again.json.passingBugs, ['BUG-1']);

  // The report: the bug with its steps, the image to attach, and what was not tested.
  const rep = qa(['report', '--pr', '7']);
  assert.deepEqual(rep.json.attach, ['qa/bugs/BUG-1-1.png']);
  const text = readFileSync(join(dir, '.qa-app', 'comment.md'), 'utf8');
  assert.match(text, /\| BUG-1 \(new\) \| high \| AC1\.3 \| A booking with no phone number is confirmed \|/);
  assert.match(text, /Bug flows that now pass .*: BUG-1\./);
  assert.match(text, /### Not tested[\s\S]*A simulator cannot show real purchases/);
  assert.match(text, /### Bug reports not read\n[\s\S]*`qa\/app\/bugs\/BUG-2-misplaced\.md`/);

  // Maestro dies without a report: "not run" replaces the last results, so the report never posts the old pass.
  const dead = qa(['run', '--pr', '7'], { FAKE_NOREPORT: '1' });
  assert.equal(dead.status, 3);
  assert.match(dead.json.summary, /^not run: maestro wrote no report for suite/);
  // It dies while recording too: still not run, and the record copies are not left in the repo.
  const rec = qa(['run', '--accept-ui'], { FAKE_NOREPORT: '1' });
  assert.match(rec.json.summary, /^not run: maestro wrote no report for record/);
  assert.deepEqual(readdirSync(join(dir, 'qa', 'app')).filter((f) => f.includes('qa-app-record')), []);
  assert.equal(JSON.parse(readFileSync(join(dir, '.qa-app', 'results.json'), 'utf8')).ran, false);
});

test('run --accept-ui re-records every baseline; bug-test repeats a flow and says whether it is stable', () => {
  const { dir, qa } = repo();
  qa(['run']);
  const ui = qa(['run', '--accept-ui']);
  assert.equal(ui.json.baselines.written.length, 2);
  // A baseline path that climbs out of the repo is not written.
  const f = join(dir, 'qa', 'app', 'AC1.1-home-lists-slots.yaml');
  writeFileSync(f, readFileSync(f, 'utf8') + '- assertScreenshot: ../../../../outside.png\n- assertScreenshot: screenshots/bare\n');
  const out = qa(['run']);
  assert.ok(out.json.baselines.skipped.some((x) => x.path === '../../../../outside.png' && /inside the repo only/.test(x.why)), JSON.stringify(out.json.baselines));
  assert.ok(out.json.baselines.skipped.some((x) => x.path === 'screenshots/bare' && /with its extension/.test(x.why)));
  assert.ok(!existsSync(join(dir, '..', 'outside.png')));
  const bt = qa(['bug-test', 'qa/app/bugs/BUG-1-no-phone.yaml', '--repeat-each', '3'], { FAKE_FAIL: '^BUG-1' });
  assert.equal(bt.status, 0, JSON.stringify(bt.json));
  assert.deepEqual(bt.json.flows, [{ file: 'qa/app/bugs/BUG-1-no-phone.yaml', failed: 3, of: 3, stable: true, messages: ['Assertion is false: seen otherwise'] }]);
  assert.equal(qa(['bug-test', '../outside.yaml']).status, 1);
  assert.equal(qa(['run', '--repeat-each', '2']).status, 1);
  assert.ok(existsSync(join(dir, 'qa', 'app', 'baseline.json')));
});

test('a11y reads a saved hierarchy, or asks maestro for the screen shown now', () => {
  const { qa } = repo();
  const saved = qa(['a11y', '--file', join(FIX, 'hierarchy.json')]);
  assert.deepEqual(saved.json.findings.map((f) => f.kind), ['unlabeled', 'small-target']);
  const live = qa(['a11y', '--min', '20']);
  assert.equal(live.status, 0, JSON.stringify(live.json));
  assert.deepEqual(live.json.findings.map((f) => f.kind), ['unlabeled']);
});

test("formats.mjs is qa-web's parser, byte for byte: the same requirements file and bug reports", () => {
  assert.equal(readFileSync(join(PLUGIN, 'scripts', 'lib', 'formats.mjs'), 'utf8'), readFileSync(join(ROOT, 'plugins', 'qa', 'web', 'scripts', 'lib', 'formats.mjs'), 'utf8'), 'copy plugins/qa/web/scripts/lib/formats.mjs over it');
});

test('flow names and paths: a role with an underscore is a check id, and a YAML comment is dropped as Maestro drops it', () => {
  assert.deepEqual(checkIds('P1/front_desk can cancel any booking'), ['P1/front_desk']);
  const f = parseFlow('appId: x.y # the app\nname: AC1.1 home # smoke\n---\n- assertScreenshot: shots/home.png # home\n- assertScreenshot: "a # b.png"\n');
  assert.equal(f.name, 'AC1.1 home');
  assert.deepEqual(f.shots, ['shots/home.png', 'a # b.png']);
});

test('run stops early: not run replaces the last results, and report never posts another PR\'s run', () => {
  const { dir, qa } = repo();
  assert.equal(qa(['run', '--pr', '7']).status, 0);
  const file = join(dir, 'qa', 'requirements.md');
  const good = readFileSync(file, 'utf8');
  writeFileSync(file, good.replace('ios-version: 26.0', 'ios-version: latest'));
  const bad = qa(['run', '--pr', '8']);
  assert.equal(bad.status, 1);
  assert.match(bad.json.summary, /^not run: the requirements file has problems/);
  assert.equal(JSON.parse(readFileSync(join(dir, '.qa-app', 'results.json'), 'utf8')).pr, '8');
  writeFileSync(file, good);
  assert.equal(qa(['run', '--pr', '7']).status, 0);
  qa(['report', '--pr', '9']);
  assert.match(readFileSync(join(dir, '.qa-app', 'comment.md'), 'utf8'), /\*\*not run: the last run was for #7, not #9\*\*/);
  // The record copies are ignored by git as well as removed.
  assert.match(readFileSync(join(dir, '.gitignore'), 'utf8'), /^\*\.qa-app-record\.yaml$/m);
});

test('--accept-ui moves the pinned simulator to the one the requirements name; without it the pin holds', () => {
  const { dir, qa } = repo();
  qa(['run']);
  const file = join(dir, 'qa', 'requirements.md');
  writeFileSync(file, readFileSync(file, 'utf8').replace('ios-version: 26.0', 'ios-version: 18.2'));
  const held = qa(['run']);
  assert.equal(held.json.device.udid, 'U26');
  const moved = qa(['run', '--accept-ui']);
  assert.equal(moved.json.device.udid, 'U18');
  assert.equal(JSON.parse(readFileSync(join(dir, 'qa', 'app', 'baseline.json'), 'utf8')).os, '18.2');
  assert.equal(qa(['run']).json.device.udid, 'U18');
});

test('a bug marked fixed whose flow fails again is a regression: it fails the run and is named in the report', () => {
  const { dir, qa } = repo();
  const f = join(dir, 'qa', 'bugs', 'BUG-1-no-phone.md');
  writeFileSync(f, readFileSync(f, 'utf8').replace('status: open', 'status: fixed'));
  const r = qa(['run', '--pr', '7'], { FAKE_FAIL: '^BUG-1' });
  assert.equal(r.json.summary, 'passed 2, failed 1 (regressed: BUG-1); bug flows: 0 still failing, 0 passing');
  assert.deepEqual(r.json.bugs.map((b) => b.status), ['regressed']);
  qa(['report', '--pr', '7']);
  assert.match(readFileSync(join(dir, '.qa-app', 'comment.md'), 'utf8'), /\*\*Regressed:\*\* bugs marked fixed whose flow fails again: BUG-1\./);
});

test("feature-map.mjs is qa-web's, byte for byte: both roles read and write the same qa/feature-map.md", () => {
  assert.equal(readFileSync(join(PLUGIN, 'scripts', 'lib', 'feature-map.mjs'), 'utf8'), readFileSync(join(ROOT, 'plugins', 'qa', 'web', 'scripts', 'lib', 'feature-map.mjs'), 'utf8'), 'copy plugins/qa/web/scripts/lib/feature-map.mjs over it');
});

test('map: no map is no problem, a screen entry is checked against the requirements, and report carries a broken entry', () => {
  const { dir, qa } = repo();
  const none = qa(['map']);
  assert.equal(none.status, 0);
  assert.deepEqual(none.json.unmapped, ['AC1.1', 'AC1.2', 'AC1.3', 'P1/staff', 'P1/patient']);
  const map = (checks) => `---\nqa-feature-map: 1\n---\n\n## Book an appointment\n- on: app\n- checks: [${checks}]\n- where: Home\n- reach: Launch the app fresh; the home screen lists the slots.\n- walked: 2026-11-01\n- broken: 2026-11-02 the Book tab is gone\n`;
  writeFileSync(join(dir, 'qa', 'feature-map.md'), map('AC1.1, AC1.9'));
  const bad = qa(['map']);
  assert.equal(bad.status, 1);
  assert.match(bad.json.problems.join(), /AC1\.9 is not in the requirements file/);
  writeFileSync(join(dir, 'qa', 'feature-map.md'), map('AC1.1, AC1.2'));
  const ok = qa(['map']);
  assert.equal(ok.status, 0, JSON.stringify(ok.json.problems));
  assert.deepEqual(ok.json.unmapped, ['AC1.3', 'P1/staff', 'P1/patient']);
  qa(['run', '--pr', '7']);
  qa(['report', '--pr', '7']);
  assert.match(readFileSync(join(dir, '.qa-app', 'comment.md'), 'utf8'), /### Feature map\n\n.*not app bugs by themselves\.\n\n- \*\*Book an appointment\*\*: 2026-11-02 the Book tab is gone\n/);
});

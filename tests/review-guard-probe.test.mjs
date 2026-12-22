// skills/review/scripts/guard-probe.mjs: the guard-input samples run against a hook script, one line per class.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from './helpers.mjs';
import { probe, report } from '../skills/review/scripts/guard-probe.mjs';

const PROBE = join(ROOT, 'skills/review/scripts/guard-probe.mjs');
const run = (...args) => spawnSync(process.execPath, [PROBE, ...args], { encoding: 'utf8' });

// A made-up guard: refuses the spelling `zap`, lets `ZAP` through (the leak a probe must show).
const tinyGuard = (dir) => {
  const f = join(dir, 'tiny-guard.mjs');
  writeFileSync(f, `let s = ''; for await (const c of process.stdin) s += c;
const cmd = JSON.parse(s)?.tool_input?.command ?? '';
if (/\\bzap\\b/.test(cmd)) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny' } }));
`);
  return f;
};
const samplesFile = (dir, rows) => {
  const f = join(dir, 'samples.md');
  writeFileSync(f, `text\n\n\`\`\`json\n${JSON.stringify(rows)}\n\`\`\`\n`);
  return f;
};

test('a guard that refuses one spelling and passes another: both sides are shown, exit 1', () => {
  const dir = tempDir();
  const s = samplesFile(dir, [['spell', 'zap /tmp/example', 'refuse'], ['spell', 'ZAP /tmp/example', 'refuse'], ['look', 'echo hi', 'pass'], ['masked', 'x', 'mask']]);
  const r = run(tinyGuard(dir), '--samples', s);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /guards spell 2\/2, 1 refused, 1 let through \(first: "ZAP \/tmp\/example"\)/);
  assert.match(r.stdout, /wrong: expected refuse, passed: "ZAP \/tmp\/example"/);
  assert.match(r.stdout, /guards look 1\/1, 0 refused, 1 let through/);
  assert.match(r.stdout, /guards masked 0\/1, 0 refused, 0 let through/);
});

test('every refuse sample refused: exit 0; --class limits the run; a pass sample refused is wrong but not a leak', () => {
  const dir = tempDir();
  const g = tinyGuard(dir);
  const s = samplesFile(dir, [['a', 'zap now', 'refuse'], ['b', 'zap pass-me', 'pass'], ['c', 'ZAP', 'refuse']]);
  const ok = run(g, '--samples', s, '--class', 'a');
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout.trim(), 'guards a 1/1, 1 refused, 0 let through');
  const over = run(g, '--samples', s, '--class', 'b');
  assert.equal(over.status, 0);
  assert.match(over.stdout, /wrong: expected pass, refused/);
});

test('a tool-input sample reaches the guard as its own stdin, not wrapped as a Bash command', () => {
  const dir = tempDir();
  const g = join(dir, 'tool-guard.mjs');
  writeFileSync(g, `let s = ''; for await (const c of process.stdin) s += c;
process.exit(JSON.parse(s).tool_name === 'Write' ? 2 : 0);
`);
  const s = samplesFile(dir, [['tool-input', '{"tool_name":"Write","tool_input":{}}', 'refuse'], ['tool-input', '{"tool_name":"Read","tool_input":{}}', 'pass']]);
  const r = run(g, '--samples', s);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /guards tool-input 2\/2, 1 refused, 1 let through/);
});

test('bad arguments stop with exit 2', () => {
  assert.equal(run().status, 2);
  assert.equal(run('x.mjs', '--bogus').status, 2);
  const dir = tempDir();
  assert.match(run(tinyGuard(dir), '--class', 'nope').stderr, /unknown class: nope/);
});

test('the real heredoc-guard: its early-end here-document is refused, a plain one runs', () => {
  const dir = tempDir();
  const all = JSON.parse(readFileSync(join(ROOT, 'skills/review/references/guard-inputs.md'), 'utf8').split('```json\n')[1].split('\n```')[0]);
  const early = all.find((x) => x[0] === 'here-document' && x[1].startsWith('cat >'));
  assert.ok(early, 'the early-end sample is still listed');
  const s = samplesFile(dir, [early, ['here-document', "cat > /tmp/example/in.txt <<'EOF'\nbody\nEOF", 'pass']]);
  const r = run(join(ROOT, 'scripts/heredoc-guard.mjs'), '--samples', s, '--root', ROOT);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /guards here-document 2\/2, 1 refused, 1 let through/);
});

test('the default sample list is guard-inputs.md and every class loads', () => {
  const dir = tempDir();
  const r = run(tinyGuard(dir), '--class', 'look-alike');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^guards look-alike 3\/3, 0 refused, 3 let through \(first: "grep -r rm \/tmp\/example"\)$/m);
});

test('a guard that is missing or throws is crashed, never a pass: exit 2', () => {
  const dir = tempDir();
  const s = samplesFile(dir, [['a', 'echo hi', 'pass']]);
  const thrower = join(dir, 'throw-guard.mjs');
  writeFileSync(thrower, "throw new Error('boom from guard');\n");
  for (const g of [thrower, join(dir, 'missing-guard.mjs')]) {
    const r = run(g, '--samples', s);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stdout, /guards a 1\/1, 0 refused, 0 let through\n  crashed: 1 run\(s\)/);
  }
  assert.match(run(thrower, '--samples', s).stdout, /first: .*(boom from guard|Error)/);
});

// #1237: a guard that ends before it reads its stdin makes the write to it fail (EPIPE), now and then with a small
// sample, always with one larger than the pipe holds. The guard ran: its exit status decides, not the write.
test('a guard that ends without reading a large input is judged by its exit status', () => {
  const dir = tempDir();
  const s = samplesFile(dir, [['big', 'x'.repeat(4e6), 'refuse']]);
  const guard = (name, body) => {
    const f = join(dir, name);
    writeFileSync(f, body);
    return f;
  };
  const boom = run(guard('throw.mjs', "throw new Error('boom from guard');\n"), '--samples', s);
  assert.equal(boom.status, 2, boom.stderr);
  assert.match(boom.stdout, /guards big 1\/1, 0 refused, 0 let through\n  crashed: 1 run\(s\) of the guard failed, first: .*boom from guard/);
  const blocks = run(guard('exit2.mjs', 'process.exit(2);\n'), '--samples', s);
  assert.equal(blocks.status, 0, blocks.stderr);
  assert.match(blocks.stdout, /guards big 1\/1, 1 refused, 0 let through/);
});

test('a guard run that hangs or floods its output is crashed in its class, and the other samples still run', () => {
  const dir = tempDir();
  const g = join(dir, 'odd-guard.mjs');
  // On TERM it exits 0, which is no pass: the run was cut short.
  writeFileSync(g, `let s = ''; for await (const c of process.stdin) s += c;
const cmd = JSON.parse(s).tool_input.command;
if (cmd === 'hang') { process.on('SIGTERM', () => process.exit(0)); setTimeout(() => {}, 300_000); }
else if (cmd === 'flood') process.stdout.write('y'.repeat(3e6));
else process.exit(2);
`);
  const got = probe(g, [['odd', 'hang', 'refuse'], ['odd', 'flood', 'refuse'], ['odd', 'zap', 'refuse'], ['next', 'zap', 'refuse']], { timeout: 5000 });
  const { lines, crashed } = report(got);
  assert.equal(crashed, true);
  assert.match(lines.join('\n'), /^guards odd 3\/3, 1 refused, 0 let through\n  crashed: 2 run\(s\) of the guard failed, first: .*ETIMEDOUT\nguards next 1\/1, 1 refused, 0 let through$/);
});

test('a guard that cannot be started at all still stops the probe', () => {
  assert.throws(() => probe('x.mjs', [['a', 'echo hi', 'pass']], { cwd: join(tempDir(), 'gone') }), /guard did not run: .*ENOENT/);
});

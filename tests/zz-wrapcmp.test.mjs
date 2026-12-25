// TEMPORARY, not for merge: the old and new wrappers on Linux (dash, GNU sed).
// old and new wrappers on the same inputs: status, stdout and stderr must match, for the real guards' stand-in, a missing script and no node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, symlinkSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
const [oldF, newF, samplesF, sedDir] = ['tests/fixtures/zz-hooks-before.json', 'hooks/hooks.json', 'skills/review/references/guard-inputs.md'];
const load = (f) => Object.values(JSON.parse(readFileSync(f, 'utf8')).hooks).flat().flatMap((g) => g.hooks).filter((h) => h.command === 'sh' && h.args[2] !== 'onscope-pane-watch');
const [A, B] = [load(oldF), load(newF)];
const T = mkdtempSync('/tmp/cmp-');
const stand = join(T, 'stand.mjs'); writeFileSync(stand, "console.log('NODE')");
const bin = join(T, 'bin'); mkdirSync(bin);
for (const t of ['sh', 'cat', 'sed', 'tr']) symlinkSync(spawnSync('/bin/sh', ['-c', `command -v ${t}`], { encoding: 'utf8' }).stdout.trim(), join(bin, t));
const pre = sedDir ? `${sedDir}:` : '';
const body = readFileSync(samplesF, 'utf8').split('```json\n')[1].split('\n```')[0];
const cmds = JSON.parse(body).filter((x) => x[0] !== 'tool-input').map((x) => x[1]);
cmds.push('g\\it commit', 'g"i"t push', "g'i't commit -m \"a \\\\ b\"", 'p\\kill x', "k'i'll 5", 'cat <<EOF\nkill 5\nEOF', 'ls\\\nkill 4', 'echo "\\\\"', 'gi\\\nt commit', 'kill -9 42', 'kill 0', 'ps -ax', 'pgrep x', "pgrep 'a b'", 'ls', '\\n', 'a\\nb kill', 'echo \\"git\\"', 'node safety.mjs');
const ch = ['g', 'i', 't', ' ', '\\', '"', "'", '\n', 'kill', 'pkill', ' 12', 'commit', 'push', 'ps', '<<', '$', '`', 'n', ';', '/', 'safety', 'é'];
let seed = 7; const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
for (let i = 0; i < 500; i++) cmds.push(Array.from({ length: 1 + rnd(9) }, () => ch[rnd(ch.length)]).join(''));
const envs = { node: `${pre}${process.env.PATH}`, noNode: `${pre}${bin}` };
let n = 0, bad = 0; const seen = {};
for (const c of cmds) for (const [pn, pretty] of [['c', 0], ['p', 1]]) {
  if (pretty && n % 7) continue;
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', permission_mode: 'default', tool_input: { command: c, description: 'x' } }, null, pretty);
  for (let i = 0; i < A.length; i++) for (const [en, PATH] of Object.entries(envs)) for (const script of [stand, join(T, 'gone.mjs')]) {
    const [r, s] = [A[i], B[i]].map((h) => { const x = spawnSync('/bin/sh', ['-c', h.args[1], h.args[2], script], { env: { PATH }, input, encoding: 'utf8' }); return JSON.stringify([x.status, x.stdout, x.stderr]); });
    n++; seen[r.slice(0, 12)] = (seen[r.slice(0, 12)] ?? 0) + 1;
    if (r !== s && bad++ < 5) console.log(A[i].args[2], en, JSON.stringify(c), r.slice(0, 200), s.slice(0, 200));
  }
}
if (bad) process.exitCode = 1; process.stderr.write(`WRAPCMP ${n} runs, ${bad} differ\n`); console.log(`${n} runs, ${bad} differ`, seen);
const time = (h) => { const input = JSON.stringify({ tool_input: { command: 'ls -la' } }); const t = process.hrtime.bigint(); for (let k = 0; k < 150; k++) spawnSync('/bin/sh', ['-c', h.args[1], h.args[2], stand], { env: { PATH: envs.node }, input }); return Number(process.hrtime.bigint() - t) / 150e6; };
for (let i = 0; i < 3; i++) console.log(A[i].args[2], 'ms per call: old', time(A[i]).toFixed(2), 'new', time(B[i]).toFixed(2), 'old', time(A[i]).toFixed(2), 'new', time(B[i]).toFixed(2));

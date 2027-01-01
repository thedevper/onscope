// A process that has ended and that its parent has not collected: it keeps its pid, which still answers signal 0. A loaded
// machine leaves one so for a moment (#1447, #1473); here the gap is held open.
import { spawn } from 'node:child_process';
import { once } from 'node:events';

// Runs `argv` under a parent that collects nothing until `until` (code, tried every 20 ms) is true and `holdMs` more have
// passed, then collects it and ends. { pid, parent }: end the parent after the test.
export async function uncollected(argv, { env = {}, until = 'true', holdMs }) {
  const code = `const fs = require('fs'), nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const k = require('child_process').spawn(${JSON.stringify(argv[0])}, ${JSON.stringify(argv.slice(1))}, { env: ${JSON.stringify(env)}, stdio: 'ignore' });
fs.writeSync(1, k.pid + '\\n');
for (const end = Date.now() + 300_000; Date.now() < end;) { try { if (${until}) break; } catch {} nap(20); }
nap(${holdMs});`;
  const parent = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  const [pid] = await once(parent.stdout, 'data');
  return { pid: Number(pid), parent };
}

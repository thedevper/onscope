// Preload for one master-start test (#537, #538): the waiter (master-start.mjs --end-when-idle, only it) is slowed as
// under heavy load. It starts late (ONSCOPE_TEST_LATE_MS, 8 s: wider than any fixed window a test could wait) and
// its first ps start checks (ONSCOPE_TEST_PS_CUTS, 2) read nothing, as a ps cut off at its timeout does (spawnSync:
// stdout '', signal SIGTERM). Each cut ps adds a line to the file named in ONSCOPE_TEST_PS_CUT: a waiter that signals
// on a read that gave nothing stops after one.
import cp from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { psStartArgv } from '../../scripts/lib/proc.mjs';

if (process.argv.includes('--end-when-idle')) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.ONSCOPE_TEST_LATE_MS ?? 8000));
  const [ps] = psStartArgv([]);
  const real = cp.spawnSync;
  let cut = Number(process.env.ONSCOPE_TEST_PS_CUTS ?? 2);
  cp.spawnSync = (cmd, args, opts) => {
    if (cmd !== ps || cut-- <= 0) return real(cmd, args, opts);
    fs.appendFileSync(process.env.ONSCOPE_TEST_PS_CUT, 'cut\n');
    return { pid: 0, output: [null, '', ''], stdout: '', stderr: '', status: null, signal: 'SIGTERM' };
  };
  syncBuiltinESMExports();
}

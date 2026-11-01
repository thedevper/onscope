// Test helper run as a subprocess: increments a counter file N times, each under withLock.
// argv: <counter file> <times> [hold ms]
import { readFileSync, writeFileSync } from 'node:fs';
import { withLock } from '../skills/map/scripts/store.mjs';

const [file, times, hold = '0'] = process.argv.slice(2);
for (let i = 0; i < Number(times); i++) {
  withLock(file, () => {
    let n = 0;
    try {
      n = Number(readFileSync(file, 'utf8')) || 0;
    } catch {}
    if (Number(hold)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(hold));
    writeFileSync(file, String(n + 1));
  });
}

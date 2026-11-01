// Preload for one setup test: a rename onto settings.json waits 1 s and then fails, so another run can start meanwhile.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const rename = fs.renameSync;
fs.renameSync = (from, to) => {
  if (String(to).endsWith('settings.json')) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
    throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
  }
  return rename(from, to);
};
syncBuiltinESMExports();

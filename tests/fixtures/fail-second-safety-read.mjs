// Preload for one safety test: the second read of safety.json fails, as a disk error after set has its yes.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

let reads = 0;
const read = fs.readFileSync;
fs.readFileSync = (path, ...rest) => {
  if (String(path).endsWith('safety.json') && ++reads === 2) throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
  return read(path, ...rest);
};
syncBuiltinESMExports();

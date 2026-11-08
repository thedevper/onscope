// Preload for the read-count tests: counts readFileSync calls on paths ending in $COUNT_READS and prints
// "reads=<n>" to stderr at exit.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const suffix = process.env.COUNT_READS;
let reads = 0;
const read = fs.readFileSync;
fs.readFileSync = (path, ...rest) => {
  if (suffix && String(path).endsWith(suffix)) reads++;
  return read(path, ...rest);
};
process.on('exit', () => process.stderr.write(`reads=${reads}\n`));
syncBuiltinESMExports();

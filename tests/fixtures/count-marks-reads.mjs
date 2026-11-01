// Preload for one safety test: counts reads of safety.confirmed.json and prints the number to stderr at exit.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

let reads = 0;
const read = fs.readFileSync;
fs.readFileSync = (path, ...rest) => {
  if (String(path).endsWith('safety.confirmed.json')) reads++;
  return read(path, ...rest);
};
process.on('exit', () => process.stderr.write(`marks-reads=${reads}\n`));
syncBuiltinESMExports();

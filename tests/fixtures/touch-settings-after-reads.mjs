// Preload for one setup test: after setup's second read of settings.json (its text, then its JSON), another
// process rewrites the file with the same JSON plus a trailing line, so only its size and mtime change.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

let reads = 0;
const read = fs.readFileSync;
fs.readFileSync = (path, ...rest) => {
  const out = read(path, ...rest);
  if (String(path).endsWith('settings.json') && ++reads === 2) fs.appendFileSync(path, '\n\n');
  return out;
};
syncBuiltinESMExports();

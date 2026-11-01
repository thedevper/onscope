// Preload for one setup test: a copy into the backup dies halfway, leaving a truncated file.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

fs.copyFileSync = (from, to) => {
  fs.writeFileSync(to, fs.readFileSync(from, 'utf8').slice(0, 5));
  throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
};
syncBuiltinESMExports();

// Preload for one setup test: any rename onto settings.json fails, as when the file changed mid-run.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const rename = fs.renameSync;
fs.renameSync = (from, to) => {
  if (String(to).endsWith('settings.json')) throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
  return rename(from, to);
};
syncBuiltinESMExports();

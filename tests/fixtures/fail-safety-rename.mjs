// Preload for one safety test: any rename onto safety.json fails, as when the disk gives out mid-set.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const rename = fs.renameSync;
fs.renameSync = (from, to) => {
  if (String(to).endsWith('safety.json')) throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
  return rename(from, to);
};
syncBuiltinESMExports();

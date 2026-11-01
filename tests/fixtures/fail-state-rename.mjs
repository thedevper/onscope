// Preload for one setup test: any rename onto setup-state.json fails, as on a full disk.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const rename = fs.renameSync;
fs.renameSync = (from, to) => {
  if (String(to).endsWith('setup-state.json')) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
  return rename(from, to);
};
syncBuiltinESMExports();

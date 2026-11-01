// Preload for one safety test: the atomic write of safety.json fails (EIO) and so does the rollback write (EROFS).
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const rename = fs.renameSync;
const write = fs.writeFileSync;
fs.renameSync = (from, to) => {
  if (String(to).endsWith('safety.json')) throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
  return rename(from, to);
};
fs.writeFileSync = (path, ...rest) => {
  if (String(path).endsWith('safety.json')) throw Object.assign(new Error('EROFS: read-only file system'), { code: 'EROFS' });
  return write(path, ...rest);
};
syncBuiltinESMExports();

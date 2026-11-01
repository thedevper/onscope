// Preload for one test: settings.json changes right after the script reads it, as when another process edits it mid-run.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const read = fs.readFileSync;
fs.readFileSync = (path, ...rest) => {
  const out = read(path, ...rest);
  if (String(path).endsWith('settings.json')) fs.writeFileSync(path, '{"edited": "elsewhere", "padding": "makes the size differ"}');
  return out;
};
syncBuiltinESMExports();

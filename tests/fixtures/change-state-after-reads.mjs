// Preload for one test: setup-state.json is rewritten to $CHANGE_STATE_TO right after the script's
// $CHANGE_STATE_AFTER-th read of it, as when /setup runs in another session mid-run.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const after = Number(process.env.CHANGE_STATE_AFTER);
let reads = 0;
const read = fs.readFileSync;
fs.readFileSync = (path, ...rest) => {
  const out = read(path, ...rest);
  if (String(path).endsWith('setup-state.json') && ++reads === after) fs.writeFileSync(path, process.env.CHANGE_STATE_TO);
  return out;
};
syncBuiltinESMExports();

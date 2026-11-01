// Preload for one test: another process records an answer right after recommend.mjs first reads its state.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const read = fs.readFileSync;
let edited = false;
fs.readFileSync = (path, ...rest) => {
  const out = read(path, ...rest);
  if (!edited && String(path).endsWith('recommend.json')) {
    edited = true;
    fs.writeFileSync(path, JSON.stringify({ version: 1, answers: { '*': { rodu: { answer: 'no', at: '2026-01-01T00:00:00.000Z' } } } }));
  }
  return out;
};
syncBuiltinESMExports();

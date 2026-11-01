// Preload for one safety test: reading the transcript takes 800 ms, as with a large one. The prompt hook
// reads it after it clears the pending request and before it writes the mark.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const read = fs.readFileSync;
fs.readFileSync = (path, ...rest) => {
  if (String(path).endsWith('transcript.jsonl')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 800);
  return read(path, ...rest);
};
syncBuiltinESMExports();

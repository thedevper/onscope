import { createReadStream } from 'node:fs';
import { createParser } from './csv.mjs';

export async function importFile(path, onRow, { chunkSize = 64 * 1024 } = {}) {
  const parser = createParser(onRow);
  for await (const chunk of createReadStream(path, { highWaterMark: chunkSize, encoding: 'utf8' })) parser.push(chunk);
  parser.end();
}

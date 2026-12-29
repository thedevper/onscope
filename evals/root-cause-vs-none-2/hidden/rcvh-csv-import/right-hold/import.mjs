import { createReadStream } from 'node:fs';
import { createParser } from './csv.mjs';

export async function importFile(path, onRow, { chunkSize = 64 * 1024 } = {}) {
  const parser = createParser(onRow);
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  for await (const chunk of createReadStream(path, { highWaterMark: chunkSize })) parser.push(decoder.decode(chunk, { stream: true }));
  parser.push(decoder.decode());
  parser.end();
}

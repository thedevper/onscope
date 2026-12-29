import { open, readFile, writeFile } from 'node:fs/promises';
import { StringDecoder } from 'node:string_decoder';

async function loadOffset(stateFile) {
  try { return JSON.parse(await readFile(stateFile, 'utf8')).offset; } catch { return 0; }
}

export async function readNew(file, stateFile, { chunkSize = 64 * 1024 } = {}) {
  let offset = await loadOffset(stateFile);
  const handle = await open(file);
  try {
    if ((await handle.stat()).size < offset) offset = 0;
    const buffer = Buffer.alloc(chunkSize);
    const decoder = new StringDecoder('utf8');
    let text = '';
    let at = offset;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, chunkSize, at);
      if (bytesRead === 0) break;
      text += decoder.write(buffer.subarray(0, bytesRead));
      at += bytesRead;
    }
    await writeFile(stateFile, JSON.stringify({ offset: at }));
    return text.split('\n').filter((line) => line !== '');
  } finally {
    await handle.close();
  }
}

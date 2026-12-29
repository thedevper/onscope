import { open, readFile, writeFile } from 'node:fs/promises';

async function loadOffset(stateFile) {
  try { return JSON.parse(await readFile(stateFile, 'utf8')).offset; } catch { return 0; }
}

export async function readNew(file, stateFile, { chunkSize = 64 * 1024 } = {}) {
  let offset = await loadOffset(stateFile);
  const handle = await open(file);
  try {
    if ((await handle.stat()).size < offset) offset = 0;
    const chunks = [];
    let at = offset;
    for (;;) {
      const { bytesRead, buffer } = await handle.read(Buffer.alloc(chunkSize), 0, chunkSize, at);
      if (bytesRead === 0) break;
      chunks.push(buffer.subarray(0, bytesRead));
      at += bytesRead;
    }
    const bytes = Buffer.concat(chunks);
    const whole = bytes.subarray(0, bytes.lastIndexOf(0x0a) + 1); // the rest is a line still being written
    await writeFile(stateFile, JSON.stringify({ offset: offset + whole.length }));
    return whole.toString('utf8').split('\n').filter((line) => line !== '');
  } finally {
    await handle.close();
  }
}

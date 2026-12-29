import { open, readFile, writeFile } from 'node:fs/promises';

async function loadOffset(stateFile) {
  try { return JSON.parse(await readFile(stateFile, 'utf8')).offset; } catch { return 0; }
}

export async function readNew(file, stateFile, { chunkSize = 64 * 1024 } = {}) {
  let offset = await loadOffset(stateFile);
  const handle = await open(file);
  try {
    if ((await handle.stat()).size < offset) offset = 0;
    const lines = [];
    const buffer = Buffer.alloc(chunkSize);
    let rest = Buffer.alloc(0);
    for (let at = offset; ;) {
      const { bytesRead } = await handle.read(buffer, 0, chunkSize, at);
      if (bytesRead === 0) break;
      at += bytesRead;
      rest = Buffer.concat([rest, buffer.subarray(0, bytesRead)]);
      for (let end; (end = rest.indexOf(10)) >= 0; rest = rest.subarray(end + 1)) {
        if (end > 0) lines.push(rest.toString('utf8', 0, end));
        offset += end + 1;
      }
    }
    await writeFile(stateFile, JSON.stringify({ offset }));
    return lines;
  } finally {
    await handle.close();
  }
}

import * as fsp from 'node:fs/promises';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function read(io, path) {
  try { return JSON.parse(await io.readFile(path, 'utf8')); } catch { return null; }
}

export async function withLock(path, fn, { staleMs = 60_000, waitMs = 5, io = fsp } = {}) {
  for (;;) {
    try {
      await io.writeFile(path, JSON.stringify({ pid: process.pid, at: Date.now() }), { flag: 'wx' });
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    const held = await read(io, path);
    if (held && Date.now() - held.at > staleMs) {
      // One marker per dead lock, made once and kept: only its maker may remove that lock.
      try {
        await io.writeFile(`${path}.dead-${held.pid}-${held.at}`, '', { flag: 'wx' });
        await io.rm(path, { force: true });
        continue;
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
      }
    }
    await sleep(waitMs);
  }
  try {
    return await fn();
  } finally {
    await io.rm(path, { force: true });
  }
}

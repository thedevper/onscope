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
      const again = await read(io, path);
      if (again && again.at === held.at && again.pid === held.pid) await io.rm(path, { force: true });
      continue;
    }
    await sleep(waitMs);
  }
  try {
    return await fn();
  } finally {
    await io.rm(path, { force: true });
  }
}

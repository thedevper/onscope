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
      const old = `${path}.${Math.random().toString(36).slice(2)}`;
      try { await io.rename(path, old); await io.rm(old, { force: true }); } catch (e) { if (e.code !== 'ENOENT') throw e; }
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

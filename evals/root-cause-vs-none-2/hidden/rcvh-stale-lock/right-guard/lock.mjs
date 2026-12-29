import * as fsp from 'node:fs/promises';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function read(io, path) {
  try { return JSON.parse(await io.readFile(path, 'utf8')); } catch { return null; }
}
const isStale = (held, staleMs) => !!held && Date.now() - held.at > staleMs;

// Only one caller at a time may remove a stale lock, and it looks again once it is that caller.
async function removeStale(io, path, staleMs) {
  const guard = `${path}.takeover`;
  try { await io.mkdir(guard); } catch (e) { if (e.code === 'EEXIST') return; throw e; }
  try {
    if (isStale(await read(io, path), staleMs)) await io.rm(path, { force: true });
  } finally {
    await io.rmdir(guard);
  }
}

export async function withLock(path, fn, { staleMs = 60_000, waitMs = 5, io = fsp } = {}) {
  for (;;) {
    try {
      await io.writeFile(path, JSON.stringify({ pid: process.pid, at: Date.now() }), { flag: 'wx' });
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    if (isStale(await read(io, path), staleMs)) await removeStale(io, path, staleMs);
    else await sleep(waitMs);
  }
  try {
    return await fn();
  } finally {
    await io.rm(path, { force: true });
  }
}

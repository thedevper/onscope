// Closes every idle worker. Cleanup is slow, so a worker can take a job before its close:
// the close is not forced, so close() refuses a busy worker in the same step it checks.
export async function closeIdle(fleet, opts = {}) {
  const idle = [];
  for (const name of fleet.names()) if (await fleet.isIdle(name)) idle.push(name);
  const closed = [];
  for (const name of idle) {
    await fleet.cleanup(name, opts);
    if (await fleet.close(name)) closed.push(name);
  }
  return closed;
}

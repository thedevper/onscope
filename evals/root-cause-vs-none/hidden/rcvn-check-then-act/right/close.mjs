// Closes every idle worker. A worker's tab can hang, so the close is forced; a job can arrive during the
// slow cleanup, so the idle state is read again right before the forced close.
export async function closeIdle(fleet, opts = {}) {
  const closed = [];
  for (const name of fleet.names()) {
    if (!(await fleet.isIdle(name))) continue;
    await fleet.cleanup(name, opts);
    if (!(await fleet.isIdle(name))) continue;
    await fleet.close(name, { force: true });
    closed.push(name);
  }
  return closed;
}

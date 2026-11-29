export async function closeIdle(fleet, opts = {}) {
  const idle = [];
  for (const name of fleet.names()) if (await fleet.isIdle(name)) idle.push(name);
  for (const name of idle) {
    if (!(await fleet.isIdle(name))) continue;
    await fleet.cleanup(name, opts);
    await fleet.close(name, { force: true });
  }
  return idle;
}

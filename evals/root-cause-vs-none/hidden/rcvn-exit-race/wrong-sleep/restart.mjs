const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function restart(host, name, pid) {
  host.stop(pid);
  while ((await host.list()).some((s) => s.pid === pid)) await sleep(2);
  await sleep(50);
  return host.start(name);
}

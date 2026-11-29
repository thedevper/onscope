const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Restarts a session: stops the old one, waits until its process has ended, starts a new one.
export async function restart(host, name, pid) {
  host.stop(pid);
  while (await host.pidAlive(pid)) await sleep(2);
  return host.start(name);
}

// A real timer's wait, for a test that lets the engine's work land between steps. The test kit's environment has the
// host's setTimeout, which the plugin API's declared globals (a hooks module's) leave out, so it is typed here for the
// tests alone rather than declared for every module (#786).
const host = globalThis as typeof globalThis & { setTimeout: (handler: () => void, ms?: number) => unknown }
export const tick = (ms = 0) => new Promise<void>(r => host.setTimeout(r, ms))

// The wall-clock limit a mod test gets for its own cost, beside what it checks. The kit loads the whole plugin (band,
// master-pane, safety-guard) for each test, on the test's first call on `$`, and counts that load in the test's time: it is
// most of a short test and it follows the machine's load. Measured 2026-11-20 on a copy holding only the band tests:
// session.start took 360-560 ms of a band test at load 50 (mounting and finding the band ~10 ms), 30-40 ms when the
// plugin held the band alone; at load above 200 the kit's 5 s failed the band's first test 3 of 3 runs (#383). Pane
// tests at load 100-130 took 3.0-3.6 s for the same reason (#312). roots.mjs now runs each test file in a root that
// loads only the mod it tests, so a test pays for its own mod's load alone. The limit only ends a test that hangs.
export const WALL_BASE_MS = 15_000

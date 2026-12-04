// Real samples, redacted (see README.md): names, folders and ids made up, keys and shapes as listed.
// Source: claude agents --json, Claude Code 2.1.336, 2026-12-04 (#924).
// dead: a background worker whose session died mid-turn (its job's restart after a usage-limit reset never came up):
//   listed for good as state working with no pid and no status.
// starting / resuming: a probe session in its first moments, before its pid showed (1.7 s after `claude --bg`, 2.2 s
//   after `claude --resume <id> --bg`; a resumed one keeps its old startedAt), then the same session once running.
export const dead = {
  "id": "0a1b2c3d",
  "cwd": "/Users/owner/work/example-app/.claude/worktrees/refund",
  "kind": "background",
  "startedAt": 1796279485243,
  "sessionId": "0a1b2c3d-0000-4000-8000-000000000924",
  "name": "refund",
  "state": "working"
}
export const starting = {
  "id": "5e6f7a8b",
  "cwd": "/Users/owner/work/example-app",
  "kind": "background",
  "startedAt": 1796380082241,
  "sessionId": "5e6f7a8b-0000-4000-8000-000000000925",
  "name": "probe",
  "state": "working"
}
export const running = { ...starting, "pid": 16175, "status": "idle" }

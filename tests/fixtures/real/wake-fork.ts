// Real sample, redacted (see README.md). A wake that forked a copy, 2026-11-06, Claude Code 2.1.319.
// Sources: claude agents --json --all (the two entries), <config>/daemon.log (the lines of the two sessions and the
// service's exit around the wake), <config>/jobs/<job>/state.json (the times only), <onscope data>/pane-events.jsonl
// (the wake's lookup and outcome). The timeline: the worker's turn ended (09:43:07.595Z); the pane's poll found it
// idle and stopped it; Claude Code marked the job stopped (firstTerminalAt) and `claude agents --json` dropped it, but
// the service settled its process only 2.3 s later, and the wake in between started a copy in the pane's folder,
// named after the answer.
export default {
  agents: [
    {
      "id": "a0000020",
      "cwd": "/Users/owner/work/onscope",
      "kind": "background",
      "startedAt": 1793957107555,
      "sessionId": "a0000020-0000-4000-8000-000000000020",
      "name": "worker-ggggggg",
      "state": "done"
    },
    {
      "id": "a0000021",
      "cwd": "/Users/owner/.claude",
      "kind": "background",
      "startedAt": 1793958190280,
      "sessionId": "a0000021-0000-4000-8000-000000000021",
      "name": "alpha bravo charlie (delta)",
      "state": "stopped"
    }
  ],
  jobs: {
    "a0000020": { "firstTerminalAt": "2026-11-06T09:43:09.442Z" },
    "a0000021": { "createdAt": "2026-11-06T09:43:10.280Z", "firstTerminalAt": "2026-11-06T09:43:11.025Z" }
  },
  daemon: [
    "[2026-11-06T09:25:07.598Z] [bg] bg claimed-spare a0000020 (shell)",
    "[2026-11-06T09:43:10.296Z] [bg] bg claimed-spare a0000021 (shell)",
    "[2026-11-06T09:43:10.305Z] [bg] bg spare spawned host pid=3001",
    "[2026-11-06T09:43:11.789Z] [bg] bg settled a0000020 (killed)",
    "[2026-11-06T09:43:12.496Z] [bg] bg settled a0000021 (killed)",
    "[2026-11-06T09:43:17.497Z] [supervisor] idle 5s with no clients — exiting"
  ],
  events: [
    {"at":"2026-11-06T09:43:08.926Z","kind":"lookup.result","worker":"worker-ggggggg","session":"a0000020-0000-4000-8000-000000000020","pid":20001,"where":{"bg":"a0000020-0000-4000-8000-000000000020","cwd":"/Users/owner/work/onscope/.claude/worktrees/worker-ggggggg","job":"a0000020"}},
    {"at":"2026-11-06T09:43:11.538Z","kind":"wake","session":"a0000020-0000-4000-8000-000000000020","outcome":"forked","detail":"a0000021"}
  ],
  // The one throwaway probe that confirmed it (the same day, the same version): after `claude stop`, ms from the stop.
  probe: { notListedButRunning: 938, settled: 1010, pidGone: 1192 },
}

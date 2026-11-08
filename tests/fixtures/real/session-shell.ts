// Real sample, redacted (see README.md). Captured 2026-11-08 with Claude Code 2.1.319 from a probe background
// session that ran `sleep 400` as a background Bash task and then ended its turn on a question: the shape of the
// 2026-11-08 incident (an answer held 40 minutes as busy while only a background wait loop ran).
// agents: its entry in `claude agents --json`. session: <config>/sessions/<pid>.json. job: <config>/jobs/<job>/state.json,
// the fields that say what runs (times as captured). midTurn: the same session's file and entry while its turn still
// ran (status busy, state working), a few seconds earlier.
export default {
  "agents": {
    "pid": 10019,
    "id": "a0000060",
    "cwd": "/Users/owner/.claude/jobs/00000000/tmp/probe",
    "kind": "background",
    "startedAt": 1794125947870,
    "sessionId": "a0000060-0000-4000-8000-000000000096",
    "name": "worker-iiiiiiiiiiiiiiiiiiiii",
    "status": "busy",
    "state": "blocked"
  },
  "session": {
    "pid": 10019,
    "sessionId": "a0000060-0000-4000-8000-000000000096",
    "cwd": "/Users/owner/.claude/jobs/00000000/tmp/probe",
    "startedAt": 1794125947870,
    "procStart": "Sun Nov  8 08:18:33 2026",
    "version": "2.1.319",
    "peerProtocol": 1,
    "peerFeatures": [
      "notify_idle",
      "reply_across_default_dirs",
      "artifact_yield"
    ],
    "kind": "bg",
    "entrypoint": "cli",
    "pidDomain": "darwin",
    "asksForConvertedSkills": false,
    "messagingSocketPath": "/tmp/cc-socks/10019.sock",
    "name": "worker-iiiiiiiiiiiiiiiiiiiii",
    "nameSince": 1794125947871,
    "jobId": "a0000060",
    "status": "shell",
    "updatedAt": 1794125952323,
    "statusUpdatedAt": 1794125952323,
    "nameSource": "auto"
  },
  "job": {
    "state": "blocked",
    "detail": "Alpha, bravo or charlie?",
    "tempo": "blocked",
    "inFlight": {
      "tasks": 2,
      "queued": 0,
      "kinds": [
        "local_bash"
      ],
      "drainableMonitors": 0
    },
    "fan": [
      {
        "id": "b00000001",
        "kind": "shell",
        "label": "alpha 400",
        "startedAt": 1794125948314
      },
      {
        "id": "b00000002",
        "kind": "shell",
        "label": "alpha 400",
        "startedAt": 1794125950652
      }
    ]
  },
  "midTurn": {
    "agents": { "status": "busy", "state": "working" },
    "session": { "status": "busy" }
  }
}

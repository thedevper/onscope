// Real sample, redacted (see README.md). Source: <onscope data>/workers.json
export default {
  "version": 1,
  "workers": [
    {
      "name": "worker-gggg",
      "kind": "bg",
      "session": "a0000005-0000-4000-8000-000000000005",
      "master": "a0000004-0000-4000-8000-000000000004",
      "repo": "onscope",
      "repoPath": "/Users/owner/work/onscope",
      "owns": "src/part-1/**",
      "worktree": "/Users/owner/work/onscope/.claude/worktrees/worker-gggg",
      "thread": "thread:worker-gggg",
      "brief": "/Users/owner/.claude/onscope/briefs/worker-gggg.md",
      "started": "2026-11-06T14:52:00+07:00",
      "check": "npm test && npm run budgets",
      "outOfScope": "alpha.bravo, charlie.delta, echo foxtrot"
    },
    {
      "name": "worker-iiiii",
      "kind": "bg",
      "session": "a0000007-0000-4000-8000-000000000007",
      "master": "a0000004-0000-4000-8000-000000000004",
      "repo": "onscope",
      "repoPath": "/Users/owner/work/onscope",
      "owns": "src/part-1/**,src/part-2/**,src/part-3/**",
      "worktree": "/Users/owner/work/onscope/.claude/worktrees/worker-iiiii",
      "thread": "thread:worker-iiiii",
      "brief": "/Users/owner/.claude/onscope/briefs/worker-iiiii.md",
      "started": "2026-11-06T14:52:02+07:00",
      "check": "npm test && npm run budgets",
      "outOfScope": "golf.hotel (india juliet), kilo/**, lima/mike/** (november oscar)"
    },
    {
      "name": "worker-hhhhhh",
      "kind": "bg",
      "session": "a0000006-0000-4000-8000-000000000006",
      "master": "a0000004-0000-4000-8000-000000000004",
      "repo": "onscope",
      "repoPath": "/Users/owner/work/onscope",
      "owns": "src/part-1/**,src/part-2/**,src/part-3/**",
      "worktree": "/Users/owner/work/onscope/.claude/worktrees/worker-hhhhhh",
      "thread": "thread:worker-hhhhhh",
      "brief": "/Users/owner/.claude/onscope/briefs/worker-hhhhhh.md",
      "started": "2026-11-06T14:52:02+07:00",
      "check": "npm test",
      "outOfScope": "papa quebec romeo (sierra tango uniform victor whiskey xray yankee; zulu alpha bravo charlie delta), echo.foxtrot, golf.hotel"
    }
  ]
}

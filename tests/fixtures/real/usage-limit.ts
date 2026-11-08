// Real sample, redacted (see README.md). A background worker's turn that ended on Claude Code's usage limit,
// 2026-11-08, Claude Code 2.1.319: the owner's answer woke it (a typed user message), the turn ran one second, and
// Claude Code wrote its limit message as a synthetic assistant entry (apiError usage_limit_reached, the reset as
// epoch seconds in apiErrorParams.rate_limit_info.resetsAt and quotaLimits.resetsAt, 1794166800 = 19:40Z = 2:40am
// Asia/Bangkok), then a system turn_duration line. Nothing came after it until a message 32 minutes later.
// Source: <config>/projects/<cwd slug>/<session>.jsonl, those three lines in order (others between them, such as
// attachment and last-prompt lines, left out).
export default [
  {
    "parentUuid": "a0000071-0000-4000-8000-000000000071",
    "isSidechain": false,
    "promptId": "a0000072-0000-4000-8000-000000000072",
    "type": "user",
    "message": {
      "role": "user",
      "content": "alpha: bravo charlie DE delta"
    },
    "uuid": "a0000073-0000-4000-8000-000000000073",
    "timestamp": "2026-11-08T19:33:59.580Z",
    "permissionMode": "bypassPermissions",
    "origin": {
      "kind": "human"
    },
    "promptSource": "typed",
    "turnOrigin": "human",
    "turnPosition": {
      "promptIndex": 2,
      "turnIndex": 5
    },
    "sessionKind": "bg",
    "userType": "external",
    "entrypoint": "cli",
    "cwd": "/Users/owner/work/onscope/.claude/worktrees/worker-gggggggg",
    "sessionId": "a0000070-0000-4000-8000-000000000070",
    "version": "2.1.319",
    "gitBranch": "fix/worker-gggggggg"
  },
  {
    "parentUuid": "a0000074-0000-4000-8000-000000000074",
    "isSidechain": false,
    "type": "assistant",
    "uuid": "a0000075-0000-4000-8000-000000000075",
    "timestamp": "2026-11-08T19:34:00.219Z",
    "message": {
      "diagnostics": null,
      "id": "a0000076-0000-4000-8000-000000000076",
      "container": null,
      "model": "<synthetic>",
      "role": "assistant",
      "stop_details": null,
      "stop_reason": "stop_sequence",
      "stop_sequence": "",
      "type": "message",
      "usage": {
        "output_tokens_details": null,
        "input_tokens": 0,
        "output_tokens": 0,
        "cache_creation_input_tokens": 0,
        "cache_read_input_tokens": 0,
        "server_tool_use": {
          "web_search_requests": 0,
          "web_fetch_requests": 0
        },
        "service_tier": null,
        "cache_creation": {
          "ephemeral_1h_input_tokens": 0,
          "ephemeral_5m_input_tokens": 0
        },
        "inference_geo": null,
        "iterations": null,
        "speed": null,
        "fallback_credit": null
      },
      "content": [
        {
          "type": "text",
          "text": "You've hit your 5-hour limit · resets 2:40am (Asia/Bangkok)"
        }
      ],
      "context_management": null
    },
    "requestId": "req_000000000000000000000001",
    "apiError": "usage_limit_reached",
    "apiErrorParams": {
      "rate_limit_info": {
        "status": "rejected",
        "resetsAt": 1794166800,
        "rateLimitType": "five_hour",
        "overageStatus": "rejected",
        "overageDisabledReason": "out_of_credits",
        "isUsingOverage": false
      }
    },
    "quotaLimits": {
      "status": "rejected",
      "resetsAt": 1794166800,
      "unifiedRateLimitFallbackAvailable": false,
      "rateLimitType": "five_hour",
      "overageStatus": "rejected",
      "overageDisabledReason": "out_of_credits",
      "upgradePaths": [
        "upgrade_plan",
        "overage"
      ],
      "isUsingOverage": false,
      "lowPriorityOffer": "control",
      "lowPriorityRetryAfterSeconds": 20,
      "lowPriorityMaxWaitSeconds": 1200
    },
    "error": "rate_limit",
    "isApiErrorMessage": true,
    "apiErrorStatus": 429,
    "perTurnEffort": "medium",
    "failedResponseHadNoToolCall": true,
    "session_id": "a0000070-0000-4000-8000-000000000070",
    "sessionKind": "bg",
    "userType": "external",
    "entrypoint": "cli",
    "cwd": "/Users/owner/work/onscope/.claude/worktrees/worker-gggggggg",
    "sessionId": "a0000070-0000-4000-8000-000000000070",
    "version": "2.1.319",
    "gitBranch": "fix/worker-gggggggg"
  },
  {
    "parentUuid": "a0000075-0000-4000-8000-000000000075",
    "isSidechain": false,
    "type": "system",
    "subtype": "turn_duration",
    "durationMs": 1024,
    "messageCount": 342,
    "timestamp": "2026-11-08T19:34:00.268Z",
    "uuid": "a0000077-0000-4000-8000-000000000077",
    "isMeta": false,
    "sessionKind": "bg",
    "userType": "external",
    "entrypoint": "cli",
    "cwd": "/Users/owner/work/onscope/.claude/worktrees/worker-gggggggg",
    "sessionId": "a0000070-0000-4000-8000-000000000070",
    "version": "2.1.319",
    "gitBranch": "fix/worker-gggggggg"
  }
]

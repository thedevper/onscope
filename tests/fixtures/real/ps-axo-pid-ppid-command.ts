// Real sample, redacted (see README.md). Source: ps -axo pid,ppid,command (header and claude lines)
export default [
  "  PID  PPID COMMAND",
  "  102 10007 claude bg-pty-host --bg-pty-host /tmp/cc-daemon-501/00000001/spare/00000002.pty.sock 200 50 -- /Users/owner/.local/share/claude/versions/2.1.319 --bg-spare /tmp/cc-daemon-501/00000001/spare/00000002.claim.sock",
  "  103   102 claude bg-spare --bg-spare /tmp/cc-daemon-501/00000001/spare/00000002.claim.sock",
  "10007     1 /Users/owner/.local/bin/claude daemon run --origin transient --spawned-by {\"label\":\"claude --bg\",\"cwd\":\"/Users/owner/work/onscope\",\"pid\":10008}",
  "10009 10007 claude bg-pty-host --bg-pty-host /tmp/cc-daemon-501/00000001/spare/00000003.pty.sock 200 50 -- /Users/owner/.local/share/claude/versions/2.1.319 --bg-spare /tmp/cc-daemon-501/00000001/spare/00000003.claim.sock",
  "10010 10007 claude bg-pty-host --bg-pty-host /tmp/cc-daemon-501/00000001/spare/00000004.pty.sock 200 50 -- /Users/owner/.local/share/claude/versions/2.1.319 --bg-spare /tmp/cc-daemon-501/00000001/spare/00000004.claim.sock",
  "10011 10007 claude bg-pty-host --bg-pty-host /tmp/cc-daemon-501/00000001/spare/00000005.pty.sock 200 50 -- /Users/owner/.local/share/claude/versions/2.1.319 --bg-spare /tmp/cc-daemon-501/00000001/spare/00000005.claim.sock",
  "10002  1001 claude --dangerously-skip-permissions --continue",
  "  101   104 /Users/owner/.local/bin/claude --strict-mcp-config --mcp-config {\"mcpServers\":{}} --setting-sources user --settings /Users/owner/.claude/onscope/master-settings.json --resume a0000004-0000-4000-8000-000000000004 --name onscope-master",
  "10004 10009 claude bg-spare --bg-spare /tmp/cc-daemon-501/00000001/spare/00000003.claim.sock",
  "10005 10010 claude bg-spare --bg-spare /tmp/cc-daemon-501/00000001/spare/00000004.claim.sock",
  "10006 10011 claude bg-spare --bg-spare /tmp/cc-daemon-501/00000001/spare/00000005.claim.sock",
  "10003 10012 /Users/owner/.local/bin/claude --session-id a0000003-0000-4000-8000-000000000003 --settings /Users/owner/.cmuxterm/claude-settings/00000000000000000000000000000006.json",
  "10001 10013 /Users/owner/.local/bin/claude --permission-mode bypassPermissions --name worker-fffffffffffffff Read your onscope worker brief at /Users/owner/.claude/onscope/briefs/worker-fffffffffffffff.md and start.",
].join('\n') + '\n'

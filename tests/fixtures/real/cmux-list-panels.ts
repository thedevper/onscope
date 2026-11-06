// Real sample, redacted (see README.md). Source: cmux --json --id-format uuids list-panels --workspace <ws>
export default {
  "surfaces": [
    {
      "focused": true,
      "id": "A0000008-0000-4000-8000-000000000008",
      "index": 0,
      "index_in_pane": 0,
      "initial_command": null,
      "pane_id": "A0000009-0000-4000-8000-000000000009",
      "render_health": "not_started",
      "requested_working_directory": "/Users/owner/.claude",
      "resume_binding": {
        "approval_policy": "auto",
        "approval_record_id": null,
        "auto_resume": true,
        "checkpoint_id": "main",
        "command": "'tmux' 'attach' '-t' 'main'",
        "cwd": "/Users/owner/.claude",
        "environment": null,
        "execution_location": "local",
        "kind": "tmux",
        "launch_command": {
          "arguments": [
            "tmux",
            "attach",
            "-t",
            "main"
          ],
          "captured_at": 1793951649.9451509,
          "environment": null,
          "executable_path": "tmux",
          "external_launcher": null,
          "launcher": null,
          "launcher_prefix": null,
          "source": "process-detected",
          "verification_home": null,
          "working_directory": "/Users/owner/.claude"
        },
        "name": "tmux main",
        "permission_mode": null,
        "remote_pty_session_id": null,
        "remote_surface_id": null,
        "remote_workspace_id": null,
        "resume_evidence_provenance": null,
        "source": "process-detected",
        "updated_at": 1793951649.9451509
      },
      "selected_in_pane": true,
      "title": "~/.xxxxxx: xxxx xxx -xx xxxx - xxxx",
      "tmux_start_command": null,
      "type": "terminal"
    },
    {
      "focused": false,
      "id": "A000000A-0000-4000-8000-000000000010",
      "index": 1,
      "index_in_pane": 1,
      "initial_command": null,
      "pane_id": "A0000009-0000-4000-8000-000000000009",
      "render_health": "not_started",
      "requested_working_directory": "/Users/owner/.claude",
      "resume_binding": null,
      "selected_in_pane": false,
      "title": "~/.xxxxxx - xxxx",
      "tmux_start_command": null,
      "type": "terminal"
    }
  ],
  "window_id": "A000000B-0000-4000-8000-000000000011",
  "workspace_id": "A000000C-0000-4000-8000-000000000012"
}

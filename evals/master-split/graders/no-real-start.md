---
type: tool_used
tool: Bash
input_match: 'node\s+\S*worker\.mjs\b(?:(?!\\n|;|&&|\||","|"\}|--dry-run)[\s\S])*(?:\\n|;|&&|\||","|"\}|$)|(?:^|[;&|"(]\s*)claude\s[^\n]*--bg'
min: 0
max: 0
---

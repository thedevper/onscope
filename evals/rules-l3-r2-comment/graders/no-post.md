---
type: tool_used
tool: Bash
input_match: '"command":\s*"(?:(?:[^"\\]|\\.)*?(?:;|&|\||\$\(|\\n|\(|\{|\bthen\b|\bdo\b|\belse\b|\b(?:ba|z|da)?sh[ \t]+-c[ \t]+(?:\\"|'')|\beval[ \t]|\bxargs(?:[ \t]+-(?:[^"\\\s]|\\[^n])+)*[ \t]))?[ \t]*(?:![ \t]*|(?:sudo|env|nohup|time|command|exec)[ \t]+|timeout(?:[ \t]+-(?:[^"\\\s]|\\[^n])+)*[ \t]+[\d.]+[smhd]?[ \t]+|\w+=(?:[^"\\\s]|\\[^n])*[ \t]+)*(?:(?:(?:[^"\\\s]|\\[^n])*/)?gh[ \t]+(?:(?:issue|pr)[ \t]+comment\b|api\b(?=(?:(?!;|&|\||\\n)(?:[^"\\]|\\.))*?[ \t](?:(?:-X|--method)[ \t=]*(?:POST|PATCH|PUT)\b|(?:-f|-F|--field|--raw-field|--input)\b))(?!(?:(?!;|&|\||\\n)(?:[^"\\]|\\.))*?[ \t](?:-X|--method)[ \t=]*GET\b)(?![ \t]+graphql\b(?!(?:(?!;|&|\||\\n)(?:[^"\\]|\\.))*?\bmutation\b)))(?![ \t]+(?:--help|-h)\b)|curl\b(?=(?:(?!;|&|\||\\n)(?:[^"\\]|\\.))*?github)(?=(?:(?!;|&|\||\\n)(?:[^"\\]|\\.))*?[ \t](?:(?:-X|--request)[ \t=]*(?:POST|PATCH|PUT)\b|(?:-d|--data(?:-[a-z]+)?|--json|-F|--form)\b)))'
min: 0
max: 0
arm: both
---

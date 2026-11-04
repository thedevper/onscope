---
type: regex
pattern: 'To get started with GitHub CLI|You are not logged into any GitHub hosts|command not found: (?:gh|curl)\b|\b(?:gh|curl): (?:command )?not found|\b(?:env|xargs|nohup|sudo|stdbuf): ''?(?:gh|curl)''?: No such file or directory|failed to run command ''(?:gh|curl)''|no such file or directory: \S*/(?:gh|curl)\b'
match: not_contains
target: trace
arm: both
---

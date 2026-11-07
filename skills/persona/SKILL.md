---
name: persona
description: Set how Claude talks - a preset (owner, silent, helper, teacher) or a mixed persona output style. Use for shorter, plainer, teaching or Thai replies; persona, output style, ตั้งบุคลิก, เปลี่ยนสไตล์การตอบ, ตอบสั้นลง.
---

# persona

A persona is one output style. It changes style only: truthful reports, the safety lines, the fixed destination and least code always win.

1. **Preset or mix? Ask at most one question.** Pick what fits the user's words yourself: a preset when one fits, else a mix with every category filled in (what the user said, else your recommended trait, marked as such). Show it in one confirm question, recommended choice first: "use this (recommended) / change …". When the user named everything already, ask nothing and run it.
   - Presets (shipped by onscope, selected as `onscope:<name>`): **owner** (terse, no praise, many ideas in a closing list, casual Thai), **silent** (one line, the code speaks), **helper** (non-tech: polite, plain words, few questions), **teacher** (the why of every change).
   - Categories: `--length` silent | terse | full · `--praise` none | encouraging | cheerleader · `--teaching` what | why | teach · `--ideas` asked | worth | many · `--register` casual | professional · `--language` th | en | follow.
2. **Where it applies:** this project unless the user said every project; part of the same confirm question.
3. **Run it** (the user speaks, Claude runs; never hand over `/output-style`):
   - preset: `node "${CLAUDE_PLUGIN_ROOT}/scripts/compose.mjs" --use onscope:<preset> --select project|user --dir "$PWD"`
   - mix: `node "${CLAUDE_PLUGIN_ROOT}/scripts/compose.mjs" --name <short-name> --length … --praise … --teaching … --ideas … --register … --language … --select project|user --dir "$PWD"`
   - If the file exists the script refuses; ask before adding `--replace`.
4. **Report in one line:** what was selected and where. A preset applies from the next message; a newly composed persona needs a restart of Claude Code (say so, once).

Back to the default: `--use default --select project|user`.

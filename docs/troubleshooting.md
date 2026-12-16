# Troubleshooting

## The master pane does not answer the mouse (no click, no text selection) (#1139)

**Seen:** on a user Mac with the master pane in an Orca tab, no pane button responded and text could not be selected.
Quitting and reopening Orca fixed it.

**What it is, and what is only a guess**

- Measured: answers the pane sends are fine (the pane logs `press` when a press arrives and `press.dropped` with the
  reason when one is dropped, so a press that left no line never reached the pane).
- Measured: the pane is drawn by Claude Code (`$.ui.open`); the mod has no access to the terminal, so it cannot read
  or reset the terminal's mouse mode.
- Guess: the terminal's mouse reporting got stuck in the host app (Orca) or in Claude Code's handling of it. Text
  selection failing too points at the host's mouse mode, not at the pane's buttons. Nothing in the mod can show it, so
  this is not claimed as the cause.

**Get it back without quitting Orca** (keyboard only; say it to Claude if you prefer)

1. In the pane press `x` (button วาดใหม่): it closes the pane and opens it again with the keyboard in it. It does not free
   a card whose earlier press is still running (freeing it could send a second answer): that card drops new presses
   and the pane log says so (`press.dropped` with `heldSecs`, and `locksHeld` in `pane.redraw`). Whether `Esc` closes
   whatever the host layers over the pane is unverified.
2. If no key reaches the pane either, press `Esc`, then type `/master-pane` in the master's prompt.
3. If the mouse is still dead, tell the master "restart master": it restarts itself in the same tab.

The pane also tells you: when something waits on you and no press reached the pane for 10 minutes, it shows a `⚠` line
with these steps. It cannot tell a mouse that is dead from a mouse nobody used, so the line can show when you were
simply away; pressing anything clears it.

**Report it** with `r` (รายงานปัญหา) in the pane, which writes `incidents/<time>.json` (the last 200 pane lines), or
tell Claude "report the pane problem".

**Upstream note (not filed; text for the owner to send to Orca and Claude Code if it happens again)**

> A Claude Code mod pane shown in an Orca tab stopped receiving mouse clicks and text selection while keyboard
> hotkeys were not tested; quitting Orca restored it. Please check whether the terminal's mouse reporting (1000/1002/
> 1006) can stay enabled after a pane close, a tab switch or a resize, and whether Claude Code re-sends its mouse
> enable sequences when a pane is opened again.

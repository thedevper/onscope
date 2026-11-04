// Reading a Claude Code prompt box off a screen, for the master pane's one automatic Enter (mods/master-pane.tsx,
// cmux) and terminal.mjs `enter <tty> <text>` (Terminal.app). No imports: the pane runs in the engine, which
// loads no node modules.
//
// Read against a real box in cmux (2026-11-04): an answer wider than the box wraps onto lines indented two
// spaces, breaking where the width runs out (inside a word, for Thai); a pasted line break shows as its own
// indented line; a long paste is drawn as `[Pasted text #1]` (or `[Pasted text #1 +3 lines]`) alone.

const RULE = /^\s*[─━]{3,}/;
const PROMPT = /^\s*[❯›]/;
const PLACEHOLDER = /^\[Pasted text #\d+(?: \+\d+ lines?)?\]$/;

// The box's text: the prompt line and every line under it up to the rule that closes the box, side borders cut,
// lines joined; undefined when no box closes on the last screen.
export function boxText(screen) {
  const lines = String(screen ?? '').split('\n').map((l) => l.split(/[│┃]/)[0] ?? '');
  const i = lines.findLastIndex((l) => PROMPT.test(l));
  if (i < 0) return undefined;
  const end = lines.findIndex((l, j) => j > i && RULE.test(l));
  if (end < 0) return undefined;
  return lines.slice(i, end).map((l, j) => (j ? l : l.replace(PROMPT, '')).trim()).join('\n').trim();
}

// True when the box holds `text` and nothing else: compared with all white space removed (a wrap may split a
// word or drop the space it broke at), or a paste placeholder alone (the pane pastes only into an empty box, so
// a placeholder there is its own paste). An empty box, a queued-message hint or any other draft is false.
export function boxHolds(screen, text) {
  const box = boxText(screen);
  if (!box || !String(text ?? '').trim()) return false;
  if (PLACEHOLDER.test(box)) return true;
  const bare = (s) => s.replace(/\s+/g, '');
  return bare(box) === bare(String(text));
}

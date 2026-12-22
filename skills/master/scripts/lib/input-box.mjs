// What Claude Code's input box holds, read from the screen of the terminal it runs in, so a restart onscope starts never
// throws away the owner's unsent draft (#1239). The text itself is never returned, printed or stored.
// Measured with Claude Code 2.1.354 in mock sessions (2026-12-22): the box is the last thing drawn between two rules of ─
// that start at column 0, where typed text never does (it is indented, a pasted rule too). Its first row starts with ❯, or
// with ! in shell mode; the upper rule may carry the session's name, and "↑ N more" when a long draft scrolled (no ❯ is
// drawn then). A draft put aside with Ctrl+S shows as "draft stashed" just above. A message sent while a turn runs waits
// as a row "❯ …" above the box, under the running tool's rows, with the hint "Press up to edit queued messages" in the
// empty box; it is gone when claude ends. A hint ("Try …", a suggestion) is drawn dim, which only a screen read with its
// colours can tell from a draft.

// boxState: 'draft', typed text or a message still waiting; 'maybe', a row that reads as Claude Code's own "Try …" hint;
// 'empty'; or 'unread' when no box is found (a dialog is open, another program, no screen). `screen` says what `lines`
// are: 'colours', with their SGR colours (tmux), so text that is not dim is a draft; 'cut', with what was typed cut out
// and given apart (Orca), so one row left after ❯ is a hint; 'plain' (cmux), where any other text counts as a draft.
// plugins/orca-bridge/scripts/orca.mjs, which imports nothing from onscope, holds the same function
// (tests/orca-bridge/orca.test.mjs keeps the two equal).
export function boxState(lines, screen) {
  // A row without its colours and, unless `all`, without its dim text (SGR 2, until 0 or 22). The 2 of a colour
  // (38;5;2, 48;2;r;g;b, 58:2::r:g:b) is not dim.
  const row = (line, all) => {
    let dim = false;
    return String(line).split(/(\x1b\[[0-9;:]*m)/).map((part) => {
      const sgr = /^\x1b\[([0-9;:]*)m$/.exec(part);
      if (!sgr) return dim && !all ? '' : part;
      for (const code of sgr[1].replace(/\b[345]8(?::[\d:]*|;5;\d*|;2;;?\d*;\d*;\d*)/g, '38').split(';')) {
        if (code === '2') dim = true;
        else if (code === '22' || code === '' || code === '0') dim = false;
      }
      return '';
    }).join('').trimEnd();
  };
  const raw = lines.map((l) => row(l, true));
  const bottom = raw.findLastIndex((r) => /^─{10,}$/.test(r));
  const rules = raw.flatMap((r, i) => (i < bottom && /^─{3,}.*─$/.test(r) ? [i] : []));
  const top = rules.at(-1) ?? -1;
  if (top < 0 || bottom - top < 2) return 'unread';
  if (/↑ \d+ more/.test(raw[top])) return 'draft';
  const prompt = (i) => /^[❯!]/.test(raw[i]);
  if (!prompt(top + 1)) return 'unread';
  if (rules.filter((i) => prompt(i + 1)).length > 1) return 'draft'; // two boxes: which one is live is not known
  if (raw.slice(Math.max(0, top - 3), top).some((r) => /\bdraft stashed\b/.test(r))) return 'draft';
  // Upwards from the box to the first row of the turn itself (a tool, its output, the spinner): a waiting message.
  for (let i = top - 1; i >= 0 && !/^\s*[⏺●⎿·✢✳✶✻✽*]/.test(raw[i]) && !rules.includes(i); i--) if (/^[❯!] ?\S/.test(raw[i])) return 'draft';
  const all = raw.slice(top + 1, bottom).filter((r) => r.trim());
  if (all[0].startsWith('!') || /Press up to edit queued messages|\[(?:Pasted text|Image)\b/.test(all.join(' '))) return 'draft';
  const typed = lines.slice(top + 1, bottom).map((l) => row(l, screen !== 'colours')).filter((r) => r.trim());
  const text = typed.join('\n').replace(/^[❯!]/, '').trim(); // a dim prompt sign is gone already
  if (!text) return 'empty';
  if (screen === 'colours' || typed.length > 1) return 'draft';
  if (screen === 'cut') return 'empty';
  return /^Try "[^"]*["…]$/.test(text) ? 'maybe' : 'draft';
}

// Why a restart must not end this claude now, or '' when it may. A draft always refuses; a box that could not be read, or
// a row that reads as a hint, refuses unless the owner asked for the restart in their last message (--owner-asked).
export const draftRefusal = (state, ownerAsked) => {
  if (state === 'draft') return 'the input box holds an unsent draft, text that looks like one, or a sent message still waiting its turn, and a restart would lose it; nothing was changed. Ask the owner to send, copy or clear it, then restart on their next message';
  if (state === 'empty' || ownerAsked) return '';
  return `the input box ${state === 'maybe' ? 'holds text that may be an unsent draft' : 'could not be read, so an unsent draft there could be lost'}; nothing was changed. Tell the owner in one line, and once they answer with a yes run it again with --owner-asked`;
};

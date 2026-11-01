// Autosave journal (async hook: UserPromptSubmit, PostToolUse, Stop, PreCompact, SessionEnd).
// Appends one line per event to domains/<domain>/journal/<date>-<session>.md. Never prints, never fails.
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { readStdin } from './lib/io.mjs';
import { domainForSession, journalDir, oneLine, sessionSlug, stamp } from '../skills/map/scripts/store.mjs';

function entry(input) {
  const tool = input.tool_input || {};
  switch (input.hook_event_name) {
    case 'UserPromptSubmit':
      return ['prompt', input.prompt, 200];
    case 'Stop':
      return ['stop', input.last_assistant_message, 500];
    case 'PreCompact':
      return ['compact', null];
    case 'SessionEnd':
      return ['end', null];
    case 'PostToolUse': {
      if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(input.tool_name)) return ['edit', tool.file_path || tool.notebook_path, 300];
      if (input.tool_name !== 'Bash' || !/\bgit\b[^|;&]*\bcommit\b/.test(tool.command || '')) return null;
      const r = input.tool_response;
      const out = typeof r === 'string' ? r : `${r?.stdout ?? ''}\n${r?.output ?? ''}`;
      const m = /\[[^\]\n]*?\b([0-9a-f]{7,40})\]\s+(.+)/.exec(out);
      return m ? ['commit', `${m[1]} ${m[2]}`, 200] : null;
    }
  }
  return null;
}

try {
  const input = await readStdin();
  const e = entry(input);
  if (e) {
    const [kind, raw, max] = e;
    const text = raw == null ? '' : oneLine(raw, max);
    if (raw == null || text) {
      const { date, time } = stamp();
      const dir = journalDir(domainForSession(input.session_id, input.cwd));
      mkdirSync(dir, { recursive: true });
      appendFileSync(join(dir, `${date}-${sessionSlug(input.session_id)}.md`), `${time} ${kind.padEnd(7)} ${text}`.trimEnd() + '\n');
    }
  }
} catch {}

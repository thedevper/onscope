// Throwaway spike: one Agent SDK session with streaming input. Logs every message type, every canUseTool
// call (approvals and AskUserQuestion), and a second user message sent while the first turn is busy.
// Usage: node sdk-probe.mjs <scratch cwd>
import { query } from '@anthropic-ai/claude-agent-sdk';

const cwd = process.argv[2];
const t0 = Date.now();
const log = (...a) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s`, ...a);

let release;
const secondGate = new Promise((r) => (release = r));
async function* input() {
  yield { type: 'user', message: { role: 'user', content: 'First run the Bash command: echo hi > probe.txt . Then use the AskUserQuestion tool to ask me one question: pick A or B. Then say which I picked.' }, parent_tool_use_id: null, session_id: '' };
  await secondGate; // sent while turn 1 is still busy
  yield { type: 'user', message: { role: 'user', content: 'Second message: reply SECOND.' }, parent_tool_use_id: null, session_id: '' };
}

const q = query({
  prompt: input(),
  options: {
    cwd,
    model: 'haiku',
    permissionMode: 'default',
    settingSources: [],
    persistSession: false,
    // The real binary, not a terminal's wrapper shim (see the note, Part 1).
    pathToClaudeCodeExecutable: process.env.CLAUDE_BIN || 'claude',
    canUseTool: async (toolName, input, { toolUseID }) => {
      log('canUseTool', toolName, JSON.stringify(input).slice(0, 160), toolUseID);
      if (toolName === 'AskUserQuestion') {
        const answers = Object.fromEntries(input.questions.map((x) => [x.question, x.options?.[0]?.label ?? 'A']));
        return { behavior: 'allow', updatedInput: { ...input, answers } };
      }
      release(); // turn 1 is busy now: queue the second message
      return { behavior: 'allow', updatedInput: input };
    },
  },
});

for await (const m of q) {
  const s = m.subtype ? `${m.type}/${m.subtype}` : m.type;
  if (m.type === 'assistant') log(s, m.message.content.map((c) => c.type + (c.text ? ':' + c.text.slice(0, 80) : c.name ? ':' + c.name : '')).join(' | '));
  else if (m.type === 'result') { log(s, JSON.stringify({ num_turns: m.num_turns, total_cost_usd: m.total_cost_usd, result: (m.result || '').slice(0, 80), permission_denials: m.permission_denials })); if (m.result?.includes('SECOND')) break; }
  else if (m.subtype === 'session_state_changed') log(s, m.state);
  else if (m.type === 'user') log(s, JSON.stringify(m.message.content).slice(0, 120));
  else log(s);
}
log('end');

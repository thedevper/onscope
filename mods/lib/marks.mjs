// A waiting_on_owner question's marks (docs/formats.md), one copy for the master pane and map.mjs.
// `[อนุมัติ]` marks a gate that holds a step; `[รีวิว]` a review item, already acted on, that holds nothing.

// The run of leading marks, doubled ones too (`[รีวิว] [อนุมัติ] q`, `[อนุมัติ] [รีวิว] [รีวิว] q`).
export const MARKS = /^(?:\s*\[(?:อนุมัติ|รีวิว)\])+\s*/;
const lead = (line) => MARKS.exec(line)?.[0] ?? '';

// A line whose leading marks carry [อนุมัติ] is a gate, whatever mark comes first (master review of #260): a review
// mark never hides an approval. Only the leading marks count, so a choice named อนุมัติ (`[รีวิว] q [อนุมัติ]`) or the
// word in the text never turns a review item into a gate.
export const isGate = (line) => lead(line).includes('[อนุมัติ]');
export const isReview = (line) => lead(line).includes('[รีวิว]') && !isGate(line);

// The line with its leading marks written as the one that wins, as map.mjs stores it.
export const oneMark = (line) => line.replace(MARKS, (m) => (m.includes('[อนุมัติ]') ? '[อนุมัติ] ' : '[รีวิว] '));

// A choice label that tells the owner to type text (`type the addresses`, `พิมพ์ที่อยู่`): the pane sends only the
// pressed label, so a typed answer never arrives (#1177). Narrow on purpose: only a label that addresses the owner as
// the typist counts. type/enter/paste/fill in need an article or pronoun after them; write/list/input/specify only
// when the label also says where (here, below, in the chat, your own); พิมพ์/กรอก count alone, ใส่/ระบุ only with
// เอง/ที่นี่/ในแชท. `TypeScript`, `type: fix`, `write a test`, `list all items`, `ใส่ test` pass.
const TYPED = new RegExp(
  '^\\s*(?:(?:type|enter|paste|fill in)\\s+(?:the|a|an|your|my|it|them|here|below|in|out|its|some|all|each|text|new|these|those)\\b' +
    '|(?:write|list|input|specify)\\b.*\\b(?:here|below|in the chat|in the pane|your own|yourself)\\b' +
    '|(?:พิมพ์|กรอก)|(?:ใส่|ระบุ).*(?:เอง|ที่นี่|ในแชท))',
  'i',
);
// `paste the logs into the PR` names where a worker puts something, so it is no typed text; a label that names the
// chat, the pane or a thing the owner would type (token, email, list...) stays refused (#1122).
const WORKER_ACTION = /^\s*(?:enter|paste)\b(?!.*\b(?:chat|pane|here|below|message|reply|token|key|password|email|address|name|list|text|value|url)\b).*\b(?:into|onto)\b/i;
export const typedChoice = (question) => {
  const m = /\[([^\]]*)\]\s*$/.exec(question);
  return m ? m[1].split('|').map((c) => c.trim()).find((c) => TYPED.test(c) && !WORKER_ACTION.test(c)) : undefined;
};

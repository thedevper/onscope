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

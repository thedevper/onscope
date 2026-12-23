// A Claude Code model name as `claude --model` takes it: an alias, or a model id that names claude (claude-opus-5-5,
// a Bedrock us.anthropic.claude-... id or ARN, a Vertex claude-...@<date>), with an optional [1m] suffix. One token of
// at most MODEL_MAX characters (it lands in workers.json, argv and every review-log row), never a flag or a shell
// word. Shared by worker.mjs --model and the review log's --model (#659).
export const MODEL_MAX = 120;
export const MODEL_HINT = `a Claude Code model alias (sonnet, opus, haiku, fable, opusplan, default) or a model id that names claude, at most ${MODEL_MAX} characters`;
export const isModel = (s) => typeof s === 'string' && s.length <= MODEL_MAX && /^(?:(?:sonnet|opus|haiku|fable|opusplan|default)|(?=[a-z0-9])[a-z0-9.:@/_-]*claude[a-z0-9.:@/_-]*)(?:\[1m\])?$/i.test(s);

export const FAMILIES = ['opus', 'sonnet', 'haiku', 'fable'];
// The family a model id or alias names: claude-sonnet-5-5 and sonnet are both sonnet; null when none or two.
export const familyOf = (model) => {
  const parts = String(model ?? '').toLowerCase().split(/[^a-z]+/);
  const hits = FAMILIES.filter((f) => parts.includes(f));
  return hits.length === 1 ? hits[0] : null;
};

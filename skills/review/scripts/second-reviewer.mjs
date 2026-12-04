// The second reviewer's model for a master's review of a worker's PR (#577): one more onscope:review-lens agent on a
// model other than the master's own, so the writer and the judge do not share one model's blind spots.
//   second-reviewer.mjs --depth <0|1|2> [--risky] --self <this session's model id>
// --risky: the master read the diff as in the riskiest depth-2 rows (approvals, a guard that allows or blocks a merge,
// push, deploy or delete, money, auth or secrets); other depth-2 diffs keep one reviewer (#956: tokens).
// Prints the Agent tool's model alias (opus, sonnet, haiku, fable) on stdout, or `none: <why>` when this review keeps one
// reviewer (depth 0 and 1, depth 2 without --risky, or the setting is off). The setting is ONSCOPE_SECOND_REVIEWER: a model id or alias
// (claude-fable-5-2, sonnet; an id's version is dropped, since the Agent tool takes only the family alias) or `off`; unset, fable. When it names the session's own model family, the first of
// fable and opus that differs runs instead (not sonnet: the first lens already runs on it), and stderr says so.
// Exit 1 on a bad flag or value: no guess (the Agent tool takes only these four aliases).
import { parseArgs } from 'node:util';

const FAMILIES = ['opus', 'sonnet', 'haiku', 'fable'];
const FALLBACK = ['fable', 'opus'];
const DEFAULT = FALLBACK[0];

function fail(msg) {
  console.error(`second reviewer: ${msg}`);
  process.exit(1);
}

// The family a model id or alias names: claude-sonnet-5-5 and sonnet are both sonnet; null when none or two.
const familyOf = (model) => {
  const parts = model.toLowerCase().split(/[^a-z]+/);
  const hits = FAMILIES.filter((f) => parts.includes(f));
  return hits.length === 1 ? hits[0] : null;
};

let values;
try {
  ({ values } = parseArgs({ options: { depth: { type: 'string' }, risky: { type: 'boolean' }, self: { type: 'string' } } }));
} catch (err) {
  fail(err.message);
}
if (!['0', '1', '2'].includes(values.depth)) fail(`--depth must be 0, 1 or 2; got "${values.depth ?? ''}"`);
if (values.depth !== '2') {
  console.log(`none: depth ${values.depth} keeps one reviewer`);
  process.exit(0);
}
const setting = (process.env.ONSCOPE_SECOND_REVIEWER ?? '').trim();
if (setting.toLowerCase() === 'off') {
  console.log('none: ONSCOPE_SECOND_REVIEWER is off');
  process.exit(0);
}
const self = familyOf(values.self ?? '');
if (!self) fail(`--self must name this session's model (such as claude-opus-5-5); got "${values.self ?? ''}"`);
const wanted = setting === '' ? DEFAULT : familyOf(setting);
if (!wanted) fail(`ONSCOPE_SECOND_REVIEWER must be off or name one of ${FAMILIES.join(', ')}; got "${setting}"`);
// After the checks, so a bad --self or setting is refused at every depth 2, not hidden until a risky one.
if (!values.risky) {
  console.log('none: depth 2 outside the riskiest rows keeps one reviewer');
  process.exit(0);
}
if (wanted !== self) {
  console.log(wanted);
} else {
  const other = FALLBACK.find((f) => f !== self);
  console.error(`second reviewer: ${wanted} is this session's own model; ${other} runs instead`);
  console.log(other);
}

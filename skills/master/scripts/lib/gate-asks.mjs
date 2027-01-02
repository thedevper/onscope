// The call a background worker raises by an ask rule of its settings while the approvals switch is judge, git clean, and the
// brief's words for it, from one list. A worker runs in bypassPermissions, where a call raises a permission request only by
// such a rule; the broker then holds it for the owner (gate.mjs). Measured 2026-12-22 (Claude Code 2.1.354, a background
// worker): each rule asks alone, before a pipe and after `&&` or `;`; `sh -c 'git clean …'` raises nothing.
import { defaults, effective, readSafety, scopesFor } from '../../../../scripts/safety.mjs';

const say = (text) => process.stderr.write(`onscope worker: ${text}\n`);

// [{ form, rules }]: `form` is how the brief names the call, `rules` the ask rules that make it raise a request.
const CLEAN = { form: 'git clean -f -d <path>', rules: ['Bash(git clean *)', 'Bash(git -C * clean *)'] };
// A switch that cannot be read keeps the rule.
export function askFormsFor(repo) {
  try {
    const state = readSafety();
    return effective(state, 'approvals', scopesFor(repo, {}, state), defaults()).value === 'judge' ? [CLEAN] : [];
  } catch (err) {
    say(`the approvals switch could not be read (${String(err?.message ?? err).split('\n')[0].slice(0, 200)}), so git clean asks by a rule.`);
    return [CLEAN];
  }
}

// A registry entry's judgeForms (the name is from when a judge could decide them), for its brief and its settings alike: the
// list whole, or [] (no line, no rules) when it has none or any of it has another shape, which is said on stderr.
const MERGE_FORM = 'a merge that deploys'; // an older list's, with no rule: its merge is the master's go, as any other
const filled = (v) => typeof v === 'string' && v.trim() !== '';
export function formsOf(worker) {
  const forms = worker?.judgeForms;
  if (forms === undefined) return [];
  if (Array.isArray(forms) && forms.every((f) => filled(f?.form) && Array.isArray(f.rules) && (f.rules.length || f.form === MERGE_FORM) && f.rules.every(filled))) return forms.filter((f) => f.rules.length);
  say(`the judgeForms of ${worker.name} in workers.json are malformed, so it gets no line about them and none of their ask rules.`);
  return [];
}
export const askRules = (forms) => forms.flatMap((f) => f.rules);

// brief.md's {{asks}}; '' (the line is left out) with no form.
export const askLine = (forms) => (!forms.length ? '' : `- **These calls ask the owner by themselves, as read at your start:** for exactly these the gate words above change: raise no \`[อนุมัติ]\`, run the call yourself, typed plainly and alone in its Bash call, word for word (only a \`…\` or \`<path>\` takes words of yours; the path is never the whole worktree): ${forms.map((f) => `\`${f.form}\``).join(', ')}. It waits for the owner's answer at the master, so never work around it. The same act with a word added, by a script, a wrapper, an env prefix or another tool may ask nobody: it stays an \`[อนุมัติ]\`, as does every other gate and any new spend.`);

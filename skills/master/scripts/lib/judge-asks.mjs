// docs/judge.md: what a background worker asks for while the approvals switch is judge, and the brief's words for it, from
// one list. A worker runs in bypassPermissions, where a call raises a permission request only by an ask rule of its
// settings, and the judge decides only a request. So a gate call moves from an [อนุมัติ] to the judge only when a rule
// here makes it ask; the brief names exactly those and every other gate stays an [อนุมัติ]. Measured 2026-12-22 (Claude
// Code 2.1.354, a background worker): each rule asks alone, before a pipe and after `&&` or `;`; `npm run x --silent` for
// a declared `npm run x`, and `sh -c 'git clean …'`, raise nothing. The list holds only what the
// judge can allow, from the owner's own judge config: a rule for more would only bring the owner more asks.
import { realpathSync } from 'node:fs';
import { configOf } from '../../../../scripts/judge.mjs';
import { mergeOf } from '../../../../scripts/lib/judge-merges.mjs';
import { defaults, effective, judgeOf, readSafety, scopesFor } from '../../../../scripts/safety.mjs';

const real = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};
const say = (text) => process.stderr.write(`onscope worker: ${text}\n`);

// [{ form, rules }]: `form` is how the brief names the call, `rules` the ask rules that make it raise a request.
// `config` is configOf()'s, which throws on a declared command that is not plain words: no `*` or parenthesis of one ever
// reads as a pattern here. `money`, `send`: the switch's own (judgeOf). With no monthly line every spend waits in the pane,
// and with no send pattern every send (docs/judge.md), so neither is named then.
const MERGE_FORM = 'a merge that deploys';
export function judgeForms(config, repo, { money = 0, send = [] } = {}) {
  const declared = [...config.deploys, ...(money ? config.spends : [])].filter((d) => real(d.repo) === real(repo));
  const hosts = send.length ? config.hosts : [];
  return [
    // No rule: the merge push and gh pr merge already ask, and the go is the master's to get (--deploys judged).
    ...(mergeOf(repo, config.merges) ? [{ form: MERGE_FORM, rules: [] }] : []),
    ...[...new Set(declared.map((d) => d.command))].map((command) => ({ form: command, rules: [`Bash(${command})`] })),
    // The forms are the ones gate.mjs judgeGate shows the judge: a wget that may follow a redirect, or a clean of the
    // whole worktree (no path), only waits in the pane.
    ...hosts.flatMap((h) => [['curl', 'curl'], ['wget', 'wget --max-redirect=0']].map(([p, call]) => ({ form: `${call} … ${h}…`, rules: [`Bash(${p} *${h}*)`] }))),
    { form: 'git clean -f -d <path>', rules: ['Bash(git clean *)', 'Bash(git -C * clean *)'] },
  ];
}

// The forms in force for a repo, or [] when the switch there is not judge. A switch or a config that cannot be read is
// [] too, said on stderr: the worker then keeps today's words, and every gate waits for the owner.
export function judgeFormsFor(repo, readConfig) {
  try {
    const state = readSafety();
    const { value, scope } = effective(state, 'approvals', scopesFor(repo, {}, state), defaults());
    if (value !== 'judge') return [];
    const config = configOf(readConfig());
    // #1302: what broker.json declares counts only under a judge switch the owner set, never under the default one.
    return judgeForms(scope === 'default' ? { ...config, deploys: [], merges: [], spends: [] } : config, repo, judgeOf(state, scope));
  } catch (err) {
    say(`the judge's list could not be read (${String(err?.message ?? err).split('\n')[0].slice(0, 200)}), so every gate stays an [อนุมัติ].`);
    return [];
  }
}

// A registry entry's judgeForms, for its brief and its settings alike: the list whole, or [] (no line, no rules) when it
// has none or any of it has another shape, which is said on stderr.
const filled = (v) => typeof v === 'string' && v.trim() !== '';
export function formsOf(worker) {
  const forms = worker?.judgeForms;
  if (forms === undefined) return [];
  if (Array.isArray(forms) && forms.every((f) => filled(f?.form) && Array.isArray(f.rules) && (f.rules.length || f.form === MERGE_FORM) && f.rules.every(filled))) return forms;
  say(`the judgeForms of ${worker.name} in workers.json are malformed, so it gets no judge line and no judge ask rules.`);
  return [];
}
export const askRules = (forms) => forms.flatMap((f) => f.rules);

const callLine = (forms) => (!forms.length ? '' : `- **Approvals are on \`judge\`, as read at your start:** for exactly these the gate words above change: raise no \`[อนุมัติ]\`, run the call yourself, typed plainly and alone in its Bash call, word for word (only a \`…\` or \`<path>\` takes words of yours; the path is never the whole worktree): ${forms.map((f) => `\`${f.form}\``).join(', ')}. It waits while a judge decides; one it does not allow waits in the pane, so never work around it. The same act with a word added, by a script, a wrapper, an env prefix or another tool is not seen by the judge: it stays an \`[อนุมัติ]\`, as does every other gate and any other new spend.`);
const MERGE_LINE = '- **A merge that deploys, while approvals are on `judge`:** the owner declared this repo for it, so raise no `[อนุมัติ]` merge question, whatever another line here says: report the PR as ready, and the master asks the judge for the go. Raise the question only when the master says the judge gave none. The go holds for 15 minutes and for exactly the files of the reviewed head: merge at once, with no other change.';
// brief.md's {{asks}}; '' (the line is left out) with no form.
export const judgeLine = (forms) => [callLine(forms.filter((f) => f.form !== MERGE_FORM)), forms.some((f) => f.form === MERGE_FORM) ? MERGE_LINE : ''].filter(Boolean).join('\n');

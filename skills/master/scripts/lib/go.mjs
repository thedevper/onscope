// worker.mjs --go: the master's go for a worker's merge or tag push, and every check it makes first.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { readJson } from '../../../../scripts/lib/io.mjs';
import { configDir, under } from '../../../../scripts/lib/paths.mjs';
import { readRegistry } from '../registry.mjs';
import { quiet } from '../../../../scripts/lib/sessions.mjs';
import { defaultBase, git } from './worktrees.mjs';
import { lastLive } from '../../../../scripts/lib/live.mjs';
import { withLock } from '../../../../scripts/lib/lock.mjs';
import { answersOf, APPROVALS_FILE, GO, TAG, TAG_GO, entries as transcriptEntries, lastDecision, noSince, mergeYes, mergeUntil, releaseOrder, questionId, record as recordApproval, RELAY_MS, choicesOf, choiceLabel, saidByOwner, SHIP, goVoid, sameRepo, approves, allYes, leavesYes, mergeAsk, saysNo, yesCarries } from './approve.mjs';
import { addedLines, beyondYes, isAbout, joinTask, prsIn, SHIP_DAYS, SHIP_MS, SHIP_YES, takesShipBack } from './ship.mjs';
import { defaults, effective, judgeOf, loosening, readSafety, scopesFor } from '../../../../scripts/safety.mjs';
import { configOf, historyOf, judgeMerge } from '../../../../scripts/judge.mjs';
import { ruleForGo } from './project-rule.mjs';
import { GO_MS, JUDGED, mergeOf, readChecks, requiredChecks } from '../../../../scripts/lib/judge-merges.mjs';
import { MASTER_BOX } from '../../../../scripts/lib/inbox.mjs';

// What worker.mjs holds and these use, set by the call below: this file never imports worker.mjs back.
let afterMerge, asksOf, brokerConfig, CFG, D, droppedOf, eachLine, fail, firstWords, goTarget, headlessLine,
  lastLiveIds, masterRecordFile, NUMBERS_FILE, o, openQuestions, originOf, panePressed, plain, pluginsFor, ready,
  recordedMaster, redOf, ROOT, seenAt, sessionMine, setReady, skippedRoles, stillYesOfAsk, transcriptOf, wakeWorker,
  wordsOf, WORKER_CMD;
export const goWith = (worker) => {
  ({ afterMerge, asksOf, brokerConfig, CFG, D, droppedOf, eachLine, fail, firstWords, goTarget, headlessLine,
  lastLiveIds, masterRecordFile, NUMBERS_FILE, o, openQuestions, originOf, panePressed, plain, pluginsFor, ready,
  recordedMaster, redOf, ROOT, seenAt, sessionMine, setReady, skippedRoles, stillYesOfAsk, transcriptOf, wakeWorker,
  wordsOf, WORKER_CMD } = worker);
  return go;
};

// #573: --go <worker> <reviewed head> --deploys no|<id>|full-control|judged: the master's merge go, after its review, as the go line is sent. It records a
// mark the broker spends on the worker's next `git push origin <its branch>:main` that fast-forwards origin/main, once
// (owner 2026-11-27: no nonce, no hour, no tree match). The head is only recorded, as the commit the master reviewed.
// #1278: --send "<merge rule>" then sends the go line with that rule, through --wake's own path; a refused go fails before it.
async function go(name, [rev, ...more]) {
  const began = new Date().toISOString(); // the go's time: a hold that lands while this reads voids it
  if (!rev || more.length) fail('--go takes the worker and the reviewed head: --go <worker> <commit>');
  const w = (readRegistry().workers ?? []).find((x) => x.name === name);
  if (!w) fail(`no worker named ${name}`);
  if (w.kind === 'headless') fail(`no go: ${name} is ${headlessLine(w)}, which cannot merge or be sent a go line. Its branch ${w.branch} is pushed after a clean run: open the PR and merge it from another worker`);
  if (!w.worktree || !existsSync(w.worktree)) fail(`${name} has no worktree to read ${rev} in`);
  const r = spawnSync('git', ['-C', w.worktree, 'rev-parse', '--verify', '--quiet', `${rev}^{commit}`], { encoding: 'utf8', timeout: 10_000 });
  const reviewed = r.status === 0 ? r.stdout.trim() : '';
  if (!/^[0-9a-f]{40}$/.test(reviewed)) fail(`${rev} is no commit in ${name}'s worktree ${w.worktree}`);
  if (o.tag !== undefined) return tagGo(w, reviewed, o.tag);
  // #1327: the owner was asked before the work, so only their yes ships it: a hold, or no answer, wins over every go that
  // rests on no word of theirs. The PR is told first: its branch or number may be one they hold, under any worker's name.
  let told;
  const target = () => (told ??= goTarget(w, reviewed));
  const here = { repoPath: w.repoPath, github: originOf(w.repoPath) };
  const asked = ready().some((x) => sameRepo(x, here)) ? askedOf(w, target()) : [];
  const held = asked.filter((s) => s.why);
  const again = (held.length ? held : asked).find((s) => s.x.line); // a hold made by --hold alone has no question to ask again
  // #1364: with no --deploys the project's rule names the way to go, and that way makes its own checks below.
  const rule = ruleForGo({ D, w, github: here.github, said: o.deploys, target, command: `node ${WORKER_CMD}` });
  if (rule.why) fail(`no go: ${plain(rule.why)}`);
  if (rule.note) process.stderr.write(`onscope worker: note: ${plain(rule.note)}${sessionMine() ? ' (from the onscope master: a session does not set the rule)' : ''}\n`);
  if (rule.deploys) {
    o.deploys = rule.deploys;
    o.send ??= rule.send;
    process.stdout.write(`by the project's rule of ${rule.at}: --deploys ${rule.deploys}${rule.outside ? ' (no file of this PR is in its deployPaths)' : ''}, merge by ${plain(o.send)}\n`);
  }
  if (o.seen !== undefined && o.deploys !== undefined && o.deploys !== SHIP) fail(`--seen goes only with a go by the owner's ship yes, and the project's rule makes this one --deploys ${o.deploys}: run it again without --seen. Nothing was changed`);
  const early = asked.length || o.deploys === SHIP ? shipYes(w, asked, target()) : undefined;
  if (early?.why && [SHIP, JUDGED, FULL_CONTROL, 'no'].includes(o.deploys)) fail(`no go: ${name} holds for the owner's word: ${plain(early.why)}. Put it on the ready list with --hold ${name} ${reviewed.slice(0, 12)}, which asks nothing. Once they type the order to ship it, --ship records their yes (then --deploys ${SHIP}). Else the way out is ${name}'s [อนุมัติ] question to merge PR #${target().pr ?? '<n>'}, naming that PR alone and pressed after the hold (--deploys <id>)${again ? `, or the same ship question asked again and answered "${SHIP_YES}" (--ship-ask ${name} "${plain(again.x.line)}", then --deploys ${SHIP})` : ''}`);
  const { deploys, yesAt, sameAs, read } = [JUDGED, SHIP].includes(o.deploys) ? { deploys: o.deploys } : deployYes(name, w, o.deploys, held.length ? { held, pr: target().pr } : undefined, target);
  const unproved = geminiUntried(w.worktree, reviewed);
  if (unproved) fail(unproved);
  // #719, #1322: the go line names the reviewed PR's real branch and base, not ones guessed.
  const { head, branch, into, pr, pushes, current, github } = target();
  let hits = [];
  if (deploys === SHIP) {
    hits = shipFits(w, early.ship, { head, into, pr, github });
    if (hits.length) process.stdout.write(`passed on your --seen, each to be inside "${plain(early.ship.line)}": ${plain(hits.join('; '))}\n`);
    process.stdout.write(`no stop found in the ${early.read} messages and answers of the owner's read since their yes. One in words no rule knows is yours to see: --hold ${name} voids this go until its merge is let through, and it lapses in an hour\n`);
  }
  // #1134: a worker moved to another branch than the one it was started on: the go names that branch, and the broker
  // lets the merge push of that branch (and of no other) through on it.
  const moved = typeof w.branch === 'string' && w.branch !== branch;
  const rec = { at: began, worker: name, id: `go-${randomBytes(4).toString('hex')}`, kind: GO, ...here, head, ...((moved || pr) && { branch }), into, ...(pr && { pr }), ...(into === 'main' && !pushes && { push: false }), deploys, ...(asked.length && { asks: asked.map((s) => s.x.id) }), ...(deploys === SHIP && { ship: early.ship.id, ...(hits.length && { hits }), ...(o.seen && { seen: o.seen.trim() }) }), ...(yesAt && { yesAt }), ...(sameAs && { sameAs }), ...(rule.deploys && { rule: rule.at }), by: 'master', via: 'master', master: quiet(() => readJson(masterRecordFile())?.sessionId, null) ?? null };
  // #1278: for --land, once the head itself is on the default branch: where the PR's change starts, as last fetched.
  const mergeBase = quiet(() => git(['-C', w.worktree, 'merge-base', head, pr ? `origin/${into}` : 'origin/HEAD']), undefined);
  if (mergeBase && mergeBase !== head) rec.mergeBase = mergeBase;
  // #1323: said once per repo, by the mark on the go; only the owner declares one.
  if (yesAt && quiet(() => !mergeOf(w.worktree, configOf(brokerConfig()).merges), false) && allYes(transcriptEntries(join(D, APPROVALS_FILE)), here)) rec.offer = true;
  // One yes, one PR: marked under the lock before the go is recorded, so of two gos read in the same moment the second finds it used (#1201).
  let used = '';
  if (deploys === SHIP) setReady((tasks) => {
    const now = (x) => tasks.find((y) => y.id === x.id);
    const lost = asked.map((s) => s.x).find((x) => early.uses.includes(x.id) && (!now(x) || (now(x).sent?.pr !== x.sent?.pr && now(x).sent?.pr !== pr)));
    if (lost) used = `the owner's yes ${lost.id} was ${now(lost)?.sent ? `used for PR #${now(lost).sent.pr}` : 'closed'} while this go was read: run --go again`;
    if (used) return tasks;
    Object.assign(rec, { uses: early.uses, usedAt: new Date().toISOString() }); // for putBack: what this write marks, and when
    return tasks.map((x) => (early.uses.includes(x.id) ? { ...x, sent: { pr, at: rec.at } } : x));
  });
  if (used) fail(`no go: ${used}`);
  if (deploys === JUDGED) judgedGo(w, head, rec);
  else recordApproval(D, rec);
  const gone = goVoid(rec, transcriptEntries(join(D, APPROVALS_FILE)));
  if (gone) fail(`no go: ${gone}`);
  if (sameAs) process.stdout.write(`the owner's yes ${deploys} of ${yesAt} still counts: the review stands on the same change as ${sameAs}, and no stop was found in the ${read} messages and answers of the owner's read since. One in words no rule knows is yours to see: --hold ${name} voids this go until its merge is let through\n`);
  if (rec.offer) process.stdout.write(`tell the owner once: their last 10 answers to merge questions in ${plain(here.github ?? here.repoPath)} were all yes, so they may declare it for judged merges (docs/judge.md, "A merge that deploys"); nothing is declared until they ask for it\n`);
  const pinned = `gh pr merge ${pr ?? '<n>'} --match-head-commit ${head}`;
  const onWhat = deploys === SHIP ? `the owner's yes to ship it (${early.ship.id})` : deploys === FULL_CONTROL ? 'FULL CONTROL' : deploys === JUDGED ? `the approvals judge's go, within ${GO_MS / 60_000} minutes and with exactly these files` : `the owner's yes ${deploys}`;
  const line = (rule) => `This is your go line: you may ${pushes ? `push to ${into}` : 'merge'} now, and you run it yourself at once. Merge by ${rule}; ${pushes ? `its final push is git push origin ${branch}:${into}, or ${pinned} where the repo merges on GitHub` : `its merge is ${pinned}, into ${into}, and no push to that base`}${deploys === 'no' ? '' : `. It deploys to live on ${onWhat}`}.`;
  const how = o.send !== undefined ? 'The go line goes to its inbox now (--send).' : `Send ${name} the go line now with --wake ${name} "<go line>", so it waits in its inbox (#572).\nGo line to send (#1128), fill in <RULE> first: "${line("<RULE> (the repo's own merge rule, or onscope's squash-and-fast-forward for onscope itself or a repo with no rule)")}"`;
  process.stdout.write(`go recorded for ${name} at ${head.slice(0, 12)} (${rec.id}): its next ${pushes ? 'git push origin <its branch>:main that fast-forwards origin/main, or one ' : ''}${pinned}, passes without a prompt, once: the go is spent when that ${pushes ? 'push' : 'merge'} is let through, so ${pushes ? 'a push' : 'one'} the remote refuses needs a new --go. ${pr ? `It is for PR #${pr}, ${branch} into ${into}${current === branch ? '' : ` (the worktree is on ${current || 'no branch'} now)`}${head === reviewed ? '' : `, whose head ${head.slice(0, 12)} holds the same files as ${reviewed.slice(0, 12)}`}. ` : `The base ${into} is assumed, as origin's default branch: origin is not on GitHub, so no PR was read. `}Its branch is ${branch}${moved ? ` (not ${w.branch}, the one it was started on: the go is recorded for ${branch} alone)` : ''}: name that one in the go line${deploys === 'no' ? '' : `, and say it deploys to live on ${onWhat}`}. ${how}${deploys === JUDGED ? ` Once it is merged run ${afterMerge(name)} in the background: it waits for the deploy, reads the health check and rolls back once when it is red.` : ''}${geminiSaid}${skippedRoles(w)}\n`);
  if (o.send !== undefined) await wakeWorker(name, [line(o.send.trim())]); // exits: 0 woken, 3 with the nudge to send
  process.exit(0);
}
// #1277 (docs/judge.md, "A merge that deploys"): fills `rec` with the judge's go for w's merge at `head` and records it, or
// records the judge's deny and fails with the owner's question as the way on. The switch must be judge at the worktree
// before the models are asked and, under the lock the go is written in, still the same one.
function judgedGo(w, head, rec) {
  const file = join(D, APPROVALS_FILE);
  const judgeSwitch = () => {
    const state = readSafety();
    const e = effective(state, 'approvals', scopesFor(w.worktree, {}, state), defaults());
    // #1302: the default judge carries no declared merge: only a judge switch the owner set gives a go.
    return e.value === 'judge' && e.scope !== 'default' ? JSON.stringify([e.scope, e.until ?? null, judgeOf(state, e.scope)]) : null;
  };
  const no = (why, pr) => fail(`no go from the judge: ${why}. Way on: ${w.name} raises [อนุมัติ] merge PR #${pr ?? '<n>'} into <default> (deploys to live) [merge | not yet], and the owner's yes is given as --deploys <id>`);
  let before;
  let out;
  try {
    before = judgeSwitch();
    if (before) out = judgeMerge({ worker: w, head, readConfig: brokerConfig, history: historyOf(file, w.name), deadline: Date.now() + 240_000 });
  } catch (err) {
    no(`it did not run (${String(err?.message ?? err).split('\n')[0].slice(0, 300)})`);
  }
  if (!before) no(`the approvals switch in ${w.worktree} is not judge, or is judge only by default, which gives no go`);
  if (out.stop) no(out.stop);
  const what = `merge PR ${out.pr ? `#${out.pr}` : `at ${head.slice(0, 12)}`} (deploys to live)`;
  const denied = (fields) => recordApproval(D, { at: new Date().toISOString(), worker: w.name, id: `${Date.now()}-${process.pid}`, kind: 'request', what, decision: 'deny', via: 'broker', by: 'judge', ...fields, fallback: 'pane' });
  let why = '';
  try {
    withLock(file, () => {
      const deny = out.deny ?? (judgeSwitch() === before ? undefined : { row: out.said.row, model: out.said.model, error: 'the approvals switch changed while the judge was asked' });
      if (deny) {
        why = out.missing?.join('; ') ?? deny.error ?? deny.second?.error ?? deny.second?.reason ?? deny.reason;
        denied(deny);
      } else recordApproval(D, Object.assign(rec, { what, decision: 'allow', by: 'judge', proof: 'approvals-judge', ...out.said, ...out.go }));
    });
  } catch (err) {
    no(`its decision could not be recorded (${String(err?.message ?? err).split('\n')[0]})`, out.pr);
  }
  if (why) no(why, out.pr);
}
// #1264: --go <worker> <commit> --tag <t>: the go for one tag push, on the owner's own typed release order that names the tag
// (releaseOrder, in this master's transcript). The broker checks the tag, its commit and the default branch at the push
// (tagPush); the go holds an hour, a push a hook refused spends nothing.
function tagGo(w, commit, tag) {
  if (o.deploys !== undefined) fail('--tag takes no --deploys: the owner\'s release order is the yes');
  if (!TAG.test(tag)) fail(`"${String(tag).slice(0, 60)}" is no tag name a go can carry`);
  const sid = recordedMaster();
  const file = transcriptOf(sid);
  const order = file ? releaseOrder(transcriptEntries(file), tag) : { ok: false, why: `no transcript of the master's session ${sid} under ${join(CFG, 'projects')}` };
  const ask = `[อนุมัติ] push tag ${tag} at ${commit.slice(0, 12)} and publish the release? [push and publish | not yet]`;
  if (!order.ok) fail(`no tag go: ${order.why}. Have ${w.name} ask it instead: ${ask}`);
  const rec = { at: new Date().toISOString(), worker: w.name, id: `tag-${randomBytes(4).toString('hex')}`, kind: TAG_GO, repoPath: w.repoPath, github: originOf(w.repoPath), tag, commit, by: 'master', via: 'master', master: sid, prompt: order.text.slice(0, 200), promptAt: order.entry.timestamp };
  recordApproval(D, rec);
  process.stdout.write(`tag go recorded for ${w.name} (${rec.id}): git push origin refs/tags/${tag} runs without a prompt while the tag is at ${commit.slice(0, 12)}, for an hour or until origin has it; a push its pre-push hook refuses may run again. Send it with --wake ${w.name} "This is your tag go: push it now with git push origin refs/tags/${tag}, as its own call, then publish the release."\n`);
  process.exit(0);
}
// The questions that rule worker `w`'s PR, each with the owner's word on it. What the look learned (the PR, its branch) is kept.
const askedOf = (w, target) => ((on) => wordsOf(setReady((tasks) => joinTask(tasks, on)), on, target.pr))(seenAt(w, target));
// The owner's live yes to ship worker `w`'s PR with no further question, { ship, uses, read }: the row it rests on, the ids it uses up and
// how many messages were read for a stop. Or { why } there is none. `asked`: the questions that rule the PR: each needs its own yes,
// and one that shipped another PR already is no yes for this one, but an order to ship this very PR (--ship) is.
function shipYes(w, asked, { pr, branch }) {
  const no = asked.filter((s) => s.why);
  if (no.length) return { why: no.map((s) => s.why).join('; ') };
  const mine = asked.filter((s) => !s.x.sent || s.x.sent.pr === pr || s.yes.kind === SHIP);
  let read = 0;
  for (const { x, yes } of mine) {
    const age = Date.now() - Date.parse(yes.promptAt);
    if (!(age < SHIP_MS)) return { why: `the owner's yes ${x.id} is from ${yes.promptAt}, over ${SHIP_DAYS} days old` };
    if (age < 0) return { why: `the owner's yes ${x.id} is dated ${yes.promptAt}, after now: the clock was set back, so a hold since it may read as older` };
    const stop = shipStop(w, x, yes, pr);
    if (stop.why) return stop;
    read = Math.max(read, stop.read);
  }
  const about = mine.filter((s) => s.x.own.includes(branch));
  const uses = (about.length ? about : mine.slice(-1)).map((s) => s.x);
  if (uses.length) return { ship: uses.at(-1), uses: uses.map((x) => x.id), read };
  return o.deploys !== SHIP ? {} : { why: asked.length ? `the owner's yes ${asked[0].x.id} was used for PR #${asked[0].x.sent.pr}, and another PR needs its own question (--ship-ask)` : 'the owner was never asked whether it ships when done (--ship-ask)' };
}
// { why } when something the owner typed since the yes takes it back, else { read }, the number of their messages read. Every session in the master's
// folders and in the worker's is read whole: the master restarts within days, and a tail could miss the stop. One that cannot be
// read may hold a stop, so it is one.
function shipStop(w, x, rec, pr) {
  const since = Date.parse(rec.promptAt);
  const session = lastLive(lastLiveIds(), w) ?? w.session;
  const sides = [[rec.master, false], [quiet(() => readJson(masterRecordFile())?.sessionId, null), false], [w.session, true], [session, true], ...(x.sessions ?? []).map((sid) => [sid, true])].filter(([sid], i) => sid || i !== 1);
  const files = new Map();
  for (const [sid, own] of sides) {
    const at = sid && transcriptOf(sid);
    if (!at) return { why: `no transcript of ${own ? `${w.name}'s` : "the master's"} session ${sid ?? '(none recorded)'}, so a stop since the owner's yes could not be looked for` };
    // The worker's own side wins where both sit in one folder: there every word is about it.
    for (const f of readdirSync(dirname(at)).filter((x) => x.endsWith('.jsonl'))) files.set(join(dirname(at), f), own || files.get(join(dirname(at), f)) || false);
  }
  const workers = (readRegistry().workers ?? []).map((x) => x.name);
  const names = [...new Set([w.name, ...x.names])];
  // A question that is another's: it starts with another worker's name ("<name> (<id>): …"), names one or a PR, or holds another ship question's id.
  const rows = ready().filter((y) => y.id !== x.id);
  const known = [...new Set([...workers, ...rows.flatMap((y) => y.names)])].filter((n) => !names.includes(n));
  const theirs = (q) => {
    const lead = /^([a-z0-9][a-z0-9-]{0,39}) \(/.exec(q)?.[1];
    return (lead !== undefined && lead !== MASTER_BOX && !names.includes(lead)) || known.some((name) => isAbout(q, { name })) || prsIn(q).length > 0 || rows.some((y) => q.includes(y.id));
  };
  let said;
  let read = 0;
  try {
    for (const [file, own] of files) {
      if (statSync(file).mtimeMs < since) continue;
      eachLine(file, (l) => {
        if (!/"type":\s*"(?:user|queued_command)"/.test(l)) return false;
        const e = quiet(() => JSON.parse(l), null);
        if (x.passes?.(e, own)) return false;
        for (const p of saidByOwner(e)) {
          const mine = (p.to ?? p.beside)?.includes(x.id);
          // One with no time that can be read may be after the yes, so it counts.
          // In the call that gave the yes, all but the yes itself counts: a note beside it, or their words to another question.
          if (Date.parse(p.at) < since || (Date.parse(p.at) === since && (!e.toolUseResult?.answers || (p.asked && mine)))) continue;
          // An answer counts by the question it answers. A choice pressed on one about another worker, PR or ship question is a word on
          // that one; pressed on one that names none, it is read like the same words typed.
          const about = p.to !== undefined && (mine || names.some((name) => isAbout(p.to, { name, pr })));
          if (p.asked !== undefined && (p.text === SHIP_YES || (!about && theirs(p.asked)))) continue;
          read++;
          // About this worker or PR, everything holds but a yes or the question's first choice, as takesBack reads a yes in doubt
          // (lib/approve.mjs); the words of those two are still read.
          const yes = approves(p.text, []) || (p.first !== undefined && choiceLabel(p.text) === choiceLabel(p.first));
          if ((about && !yes) || names.some((name) => takesShipBack(p.text, { name, pr, workers, own: own || about || mine, beside: p.beside !== undefined && mine }))) return (said = p), true;
        }
        return false;
      }, true);
      if (said) return { why: `the owner ${said.to === undefined ? 'typed' : 'answered'} "${plain(said.text).slice(0, 80)}"${said.to === undefined ? '' : ` to "${plain(said.to).slice(0, 80)}"`} after the yes, which takes it back` };
    }
  } catch (err) {
    return { why: `a transcript could not be read (${firstWords(err)}), so a stop since the owner's yes could not be looked for` };
  }
  return { read };
}
// The early yes carries this head, or the go fails: green checks, the default branch's newest work in it, and nothing in
// the diff that the question did not name. What only may be outside it is shown, and passes on the master's --seen.
function shipFits(w, ship, { head, into, pr, github }) {
  const ask = (more) => `${mergeAsk(pr ?? '<n>', into)}${more} [merge | not yet]`;
  if (!github) fail(`no go: origin is not on GitHub, so no check of ${head.slice(0, 12)} can be read and the early yes does not carry it: have ${w.name} ask ${ask('')}, and give its id: --deploys <id>`);
  const at = (...args) => git(['-C', w.worktree, ...args], true, 60_000);
  let files;
  let added;
  let checks;
  try {
    at('fetch', '--quiet', 'origin', `+refs/heads/${into}:refs/remotes/origin/${into}`);
    const base = at('merge-base', head, `origin/${into}`).trim();
    if (base !== at('rev-parse', `origin/${into}`).trim()) fail(`no go: ${into} moved on since ${head.slice(0, 12)}: have ${w.name} rebase onto origin/${into} and push, review it again unless same-change.mjs says the review stands, then --go the new head`);
    const diff = ['diff', '--no-ext-diff', '--no-textconv', '--no-renames'];
    files = at(...diff, '--name-only', '-z', base, head).split('\0').filter(Boolean);
    added = addedLines(at('-c', 'core.quotePath=false', ...diff, '--no-color', '--src-prefix=a/', '--dst-prefix=b/', '-U0', '--text', base, head));
    const deadline = Date.now() + 60_000;
    checks = readChecks(github, head, requiredChecks(github, into, deadline), deadline);
  } catch (err) {
    fail(`no go: the change could not be read (${firstWords(err)}): run --go again`);
  }
  const red = redOf(checks);
  if (red.length) fail(`no go: the checks are not green on ${head.slice(0, 12)}: ${plain(red.slice(0, 3).join('; '))}`);
  const { hard, soft } = beyondYes({ files, added, scope: ship.scope, repo: w.repoPath });
  const why = plain(hard.join('; it '));
  if (hard.length) fail(`no go: the owner's early yes did not name this: it ${why}. Have ${w.name} ask it in one line, then --go with that id: ${ask(`? It ${why.slice(0, 110)}`)}`);
  if (soft.length && !o.seen) fail(`no go yet: the owner was told "${plain(ship.line || ship.ready?.line || '')}". Read these against it: ${plain(soft.join('; '))}. Each inside it: the same --go with --seen "<why each is inside what the owner was told>". One that is not: have ${w.name} ask ${ask('')}`);
  return soft;
}
// #674: a merge that deploys is production, so a go says whether it does: `no` (the master read the deploy triggers),
// the id of the owner's allow of the worker's [อนุมัติ] merge question (a press in the pane or the owner's yes recorded
// by --approve), or `full-control` where the production switch for the worktree is FULL CONTROL. No answer (or
// "unknown") is no go. The master's `no` is trusted: code cannot read every hosting platform (a limit, docs/formats.md).
const FULL_CONTROL = 'full-control';
// Returns { deploys }, with the owner's yes also `yesAt`, when they gave it, and past its hour what carriedYes read.
function deployYes(name, w, said, rows, target) {
  const how = `--deploys no (read the repo's deploy triggers first: SKILL.md "Does a merge deploy"), --deploys <id> (the owner's yes to ${name}'s [อนุมัติ] merge question, from --pending), --deploys ${SHIP} (the owner's ship when done, asked with --ship-ask), --deploys ${JUDGED} (approvals judge, a repo the owner declared) or --deploys ${FULL_CONTROL}`;
  if (said === undefined || said === '' || said === 'unknown') fail(`no go: say whether merging ${name}'s PR deploys: ${how}. A deploy path nobody can tell is no go until a read settles it (#674)`);
  if (said === 'no') return { deploys: 'no' };
  if (said === FULL_CONTROL) {
    let v;
    try { v = effective(readSafety(), 'production', scopesFor(w.worktree)).value; } catch (e) { fail(`no go: the production switch could not be read (${e.message}): give ${name}'s merge question's id instead`); }
    if (!loosening('production', v)) fail(`no go: production is ${v} in ${w.worktree}, not FULL CONTROL: a merge that deploys needs the owner's yes, ${name}'s [อนุมัติ] merge question pressed in the pane, given as --deploys <id>`);
    return { deploys: FULL_CONTROL };
  }
  const last = lastDecision(D, name, said);
  const r = panePressed(name, said, last).rec ?? stillYesOfAsk(w, said, last);
  // An allow from before the question's current ask (the same words asked again for a later PR: a question's id is its
  // text's hash) is no yes for this one; nor is any while that ask is still open.
  // #1122: the master's own --ask of it counts too when the thread holds the same words (openQuestions lists that
  // one once, by the thread's stamp): an ask made after the allow is still unanswered, as --approved reads it.
  const since = [...openQuestions(w).filter((x) => questionId(x.what) === said).map((x) => x.at), ...asksOf(w).filter((x) => x.id === said).map((x) => x.at)].map((x) => Date.parse(x ?? '')).filter(Number.isFinite);
  const at = Date.parse(r?.via === 'pane' && r?.promptAt ? r.promptAt : r?.at ?? '');
  // #1327: a merge yes ships a PR that is held or waits for an answer only when the owner gave it after that, for this very PR.
  // By when they gave it: --approve may record, after the hold, a yes from before it.
  const given = Date.parse(r?.promptAt ?? r?.at);
  const lines = rows ? transcriptEntries(join(D, APPROVALS_FILE)) : [];
  const before = r && rows ? rows.held.filter((s) => !(given > s.since) || given > Date.now() || noSince(lines, r, given, (l) => l.id === s.x.id && (l.kind === SHIP || l.kind === 'question'))) : [];
  if (before.length) fail(`no go: ${name} holds for the owner's word: ${plain(before.map((s) => s.why).join('; '))}, and the yes ${said} is from before that: ask the owner again. ${how}`);
  // For the one PR its question names: one that names two ("merge PR #13 …? PR #12 stays held") is a way out for neither.
  const named = [...new Set(prsIn(String(r?.what ?? '')))];
  if (r && rows && rows.pr !== undefined && !(named.length === 1 && named[0] === rows.pr)) fail(`no go: ${name} holds for the owner's word: ${plain(rows.held.map((s) => s.why).join('; '))}, and the question of ${said} ${named.includes(rows.pr) ? `names PR #${named.find((n) => n !== rows.pr)} too` : `does not name PR #${rows.pr}`}: have ${name} ask it with that number and no other. ${how}`);
  if (r && since.some((t) => !(at >= t))) fail(`no go: ${said} is open again for ${name} since ${new Date(Math.max(...since)).toISOString()}, after its last decision (${r.at}): that yes was for an earlier ask. ${how}`);
  const picked = r?.choice ?? choicesOf(r?.what ?? '')[0];
  // #1138: the same merge-yes check --approved reads (mergeYes), so a press it recorded in any language is a go.
  if (!r || r.kind !== 'question' || r.decision !== 'allow' || r.by !== 'owner' || !mergeYes(r.what, picked)) {
    // #1294: the owner's allow is there, and the question's words or the label they pressed is the cause.
    const unread = !(r?.kind === 'question' && r.decision === 'allow' && r.by === 'owner') ? '' : !mergeYes(r.what) ? ', whose question names no merge' : `, with the choice "${picked}", which is not read as a yes to a merge`;
    fail(`no go: ${said} is no merge the owner allowed for ${name} (${r ? `its last decision is ${r.decision} by ${r.by}${r.what ? ` on "${String(r.what).slice(0, 80)}"` : ''}${r.takenBack ? `, taken back by the owner's "${String(r.prompt).replace(/\s+/g, ' ').slice(0, 80)}"` : ''}${unread}` : 'no decision recorded for it'}): ${how}`);
  }
  // #864: once the question has left the thread, its allow counts for an hour, as --approved reads one (RELAY_MS): an
  // older yes may be for an earlier PR asked in the same words.
  // #1135: a question that names a window holds its yes until the window's end (at most 24 h), not the hour.
  // The window's end binds while the question is still open too (the master's review of #1140).
  const until = mergeUntil(r.what, at);
  if (until !== null && !(Date.now() < until)) fail(`no go: the owner's yes ${said} for ${name} held until ${new Date(until).toISOString()}, the end of the window its question names, and that has passed: ask the owner again. ${how}`);
  const yes = { deploys: said, ...(Number.isFinite(given) && { yesAt: new Date(given).toISOString() }) };
  if (since.length || until !== null || Date.now() - at < RELAY_MS) return yes;
  const carried = carriedYes(w, r, given, target);
  if (carried.why) fail(`no go: the owner's yes ${said} for ${name} is from ${r.at}, over an hour old, and the question is no longer open: ask the owner again. It does not carry over to this head: ${plain(carried.why)}. ${how}`);
  return { ...yes, ...carried };
}
// #1323: past the hour the yes still counts for the change it was given for, rebased: { sameAs, read }, the go whose head
// same-change.mjs says the review stands from, or { why } the owner is asked again. Any read that fails is a why.
// Every message of the owner's since is read, and what may leave the yes standing is listed; anything else takes it back. The worker's
// sessions: leavesYes. The master's: what is plainly about another worker or PR, and a message about none that holds no no.
function carriedYes(w, r, given, target) {
  const { head, pr, into, github } = target();
  const check = () => {
    // A press in the pane since, or one taken back there, but for this yes's own row.
    const pressed = transcriptEntries(join(D, 'pane-presses.jsonl')).filter((x) => x?.by === 'pane' && x.worker === w.name && (x.what !== r.what || x.withdrawn || choiceLabel(x.choice ?? '') !== choiceLabel(r.choice ?? '')));
    const { rows: dropped, unread } = droppedOf(w, [], given);
    if (unread) return { why: unread };
    const asks = [...openQuestions(w).map((x) => ({ ...x, worker: w.name })), ...dropped.map((x) => ({ what: x.what, at: x.asked, worker: w.name })), ...[w, { name: MASTER_BOX }].flatMap((x) => asksOf(x, Infinity)), ...pressed];
    return yesCarries(transcriptEntries(join(D, APPROVALS_FILE)), r, given, { worker: w.name, repoPath: w.repoPath, github: github?.toLowerCase(), pr, into }, asks);
  };
  const { go: first, why } = check();
  if (why) return { why };
  try {
    git(['-C', w.worktree, 'fetch', '--quiet', 'origin', `+refs/heads/${into}:refs/remotes/origin/${into}`], true, 60_000);
  } catch (err) {
    return { why: `${into} could not be fetched (${firstWords(err)})` };
  }
  const same = spawnSync(process.execPath, [join(ROOT, 'skills', 'review', 'scripts', 'same-change.mjs'), first.head, head, '--base', `origin/${into}`], { cwd: w.worktree, encoding: 'utf8', timeout: 60_000 });
  if (same.status !== 0 || !same.stdout.startsWith('review stands')) return { why: (same.stdout || same.stderr || `same-change.mjs did not finish (${same.error?.message ?? same.signal ?? same.status})`).trim() };
  if (!r.session) return { why: 'it names no session of the worker, so what the owner said there since cannot be read' };
  let ran;
  try {
    const file = join(D, NUMBERS_FILE); // each restart's line names the session it ended
    ran = !existsSync(file) ? [] : readFileSync(file, 'utf8').split('\n').flatMap((l) => quiet(() => [JSON.parse(l)], [])).filter((x) => x?.worker === w.name && x.session && !(Date.parse(x.at) < given)).map((x) => x.session);
  } catch (err) {
    return { why: `${NUMBERS_FILE} could not be read (${firstWords(err)}), so the worker's sessions since are not known` };
  }
  const answers = answersOf(D, w.name);
  const workers = (readRegistry().workers ?? []).map((x) => x.name).filter((n) => n !== w.name);
  const names = (text) => isAbout(text, { name: w.name, pr });
  const others = (text) => !names(text) && (prsIn(text).length > 0 || workers.some((name) => isAbout(text, { name })));
  let no;
  const passes = (e, own) => {
    const pane = (e?.origin ?? e?.attachment?.origin)?.kind === 'plugin';
    // One with no time that can be read may be after the yes, so it counts.
    no ??= saidByOwner(e).filter((p) => !(Date.parse(p.at) <= given)).find((p) => {
      if (own) return !leavesYes(p, r, answers, pane);
      const asked = p.to ?? p.beside;
      return names(p.text) || (asked === undefined ? saysNo(p.text) && !others(p.text) : !others(asked));
    });
    return own;
  };
  const stop = shipStop(w, { id: r.id, names: [], sessions: [...new Set([r.session, ...ran])], passes }, { promptAt: new Date(given).toISOString(), master: first.master }, pr);
  if (no) return { why: `the owner ${no.to === undefined ? 'typed' : 'answered'} "${plain(no.text).slice(0, 80)}"${no.to === undefined ? '' : ` to "${plain(no.to).slice(0, 80)}"`} after the yes, which may take it back` };
  if (stop.why) return stop;
  // Read again: a no, a hold or a merge may have landed while the heads and transcripts were read.
  const late = check().why;
  return late ? { why: late } : { sameAs: first.id, read: stop.read };
}
// Owner 2026-11-30 (gemini-proof): the review skill runs Gemini at depth 1 and 2 when the gemini-review plugin is
// installed and on, and a go must not skip it. Why the go for `head` waits, else null: the plugin loads in the worktree
// (pluginsFor: installed for this user or this repo, not turned off in settings) from a folder in <config>/plugins, its
// status there is on, the run log its status names (docs/formats.md) holds no attempt for the head, and depth.mjs reads
// the head's diff against the default branch (defaultBase, as the worker's own base) as depth 1 or 2. Any attempt
// counts, a failed or timed-out one too: Gemini failing never blocks, skipping it does. A read that fails refuses, never
// passes. Stops a go given without trying Gemini; not a reviewer ignoring its findings (the review log shows that).
function geminiScript(tree) {
  const { plugins, on } = pluginsFor(tree);
  const inside = [join(CFG, 'plugins'), resolve(configDir(), 'plugins')];
  for (const id of Object.keys(plugins && typeof plugins === 'object' ? plugins : {})) {
    const at = id.startsWith('gemini-review@') ? on(id)?.installPath : null;
    if (typeof at !== 'string' || !isAbsolute(at)) continue;
    // Inside <config>/plugins as recorded or as its real path, as installedRoot (shim.mjs) takes onscope's own.
    const dir = resolve(at);
    const file = join(dir, 'scripts', 'gemini-review.mjs');
    if ([dir, quiet(() => realpathSync.native(dir), '')].some((d) => inside.some((i) => d !== i && under(d, i))) && existsSync(file)) return file;
  }
  return null;
}
let geminiSaid = '';
function geminiUntried(tree, head) {
  const script = geminiScript(tree);
  if (!script) return null;
  const st = spawnSync(process.execPath, [script, 'status'], { cwd: tree, encoding: 'utf8', timeout: 15_000 });
  const out = quiet(() => JSON.parse(st.stdout), null);
  if (st.status !== 0 || typeof out?.on !== 'boolean') return `no go: gemini-review's status could not be read in ${tree} (exit ${st.status}${st.stderr ? `: ${st.stderr.trim().split('\n')[0]}` : ''}); fix that and run --go again`;
  if (!out.on) return null;
  // A copy older than the run log (before 0.3.0) names none: past depth 0, no run of it could ever let the go through.
  const runs = typeof out.runs === 'string' && isAbsolute(out.runs) ? out.runs : null;
  const tried = runs ? transcriptEntries(runs).filter((r) => r?.head === head) : [];
  if (tried.length) {
    // #801: an attempt refused before sending (a secret-looking diff) counts, but Gemini never read the PR: said plainly.
    const last = tried.at(-1);
    if (!tried.some((r) => r.ok === true) && /nothing was sent/.test(String(last.why ?? ''))) geminiSaid = ` Gemini: refused, nothing sent (${String(last.why).slice(0, 160)}): Gemini never read this PR.`;
    return null;
  }
  let base;
  try { base = defaultBase(tree).ref; } catch (e) { return `no go: ${e.message}, to read ${head.slice(0, 12)}'s review depth against, and gemini-review is on there with no run for it`; }
  const d = spawnSync(process.execPath, [join(ROOT, 'skills', 'review', 'scripts', 'depth.mjs'), base, head], { cwd: tree, encoding: 'utf8', timeout: 60_000 });
  if (d.status === 0 && /^depth 0:/.test(d.stdout)) return null;
  if (d.status !== 0 || !/^table:/.test(d.stdout)) return `no go: the review depth of ${head.slice(0, 12)} could not be read (depth.mjs exit ${d.status}: ${(d.stderr || d.stdout).trim().split('\n')[0]}), and gemini-review is on in ${tree} with no run for it`;
  if (!runs) return `no go: the installed gemini-review (${script}) keeps no run log; update the gemini-review plugin to 0.3.0 or later, run its review on ${head.slice(0, 12)}, then --go again`;
  return `no go: Gemini was never tried on ${head.slice(0, 12)} (depth 1 or 2, gemini-review on in ${tree}). Run node '${script}' run ${base} ${head} in ${tree}, verify its findings, then --go again; a failed or timed-out run counts`;
}

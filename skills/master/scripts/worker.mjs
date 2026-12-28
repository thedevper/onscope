// Start one onscope worker from a master session, and end it:
//   node worker.mjs --repo <folder> --name <n> --domain <d> [--thread <thread>] [--parent <thread>]
//                   --destination <text> [--type feat|fix|hotfix|release|chore] [--owns <files>] [--shares <files>]
//                   [--check <command>] [--out-of-scope <text>] [--role <role>] [--model <alias>] [--harness agy] [--master <session id>] [--dry-run]
//                                       --shares: files other workers add their own entries to as well
//                                       --role: a role plugin's skills, rules, done-check and review questions
//                                       (its onscope-role.json, lib/role.mjs) go into the brief
//                                       --model: the worker's model, kept in its entry (#956: sonnet by default; none,
//                                       the master's own, only for the riskiest rows, SKILL.md Start workers)
//                   [--qa-for <worker> | --no-qa <reason>]
//                                       #1400: ties a --role qa start to its implementer, or says why a change a user can
//                                       exercise has none (also --pr <worker> --no-qa <reason>); never refuses a start
//                   [--priority high|normal|low] [--now]
//                                       a start with too little free memory or too much CPU load waits in the start
//                                       queue and starts by itself (lib/start-gate.mjs); --now starts it at once
//   node worker.mjs --starts            the starts that wait, in order, with why
//   node worker.mjs --unqueue <name>    take one out
//   node worker.mjs --takeover [<session id>]   the recorded sessions that ended with work left; with an id, that one's
//                                       workers, starts and reports become this session's, on the owner's typed order
//   node worker.mjs --job-add '<the owner's words>' --repo <folder> [--priority high|normal|low] [--after <id,id>] [--why '<why not now>']
//                                       one row per order of the owner in the job list (lib/jobs.mjs, docs/design/job-list.md)
//   node worker.mjs --jobs              every open job by project: its state, what it waits for and its next step
//                                       --job <id> on a start or --adopt links the worker, so the merge of its PR closes the job
//   node worker.mjs --job <id> --worker <name>   links a worker that runs already
//   node worker.mjs --job-done <id> '<what shows it>'   and --job-drop <id> '<why>': close one by hand; single quotes, so the shell runs nothing in the words
//   node worker.mjs --adopt <session id or name> --name <n> --domain <d> [--thread <thread>] [--parent <thread>]
//                   --destination <text> [--type …] [--owns <files>] [--check <command>] [--out-of-scope <text>]
//                   [--master <session id>] [--dry-run]
//                                       register a session already open that the owner named, as a worker
//                                       (never a background session: it would never be woken)
//   node worker.mjs --bind <name> --adopt <session id or name>   an adopted worker's session under its new id
//                                       (after the owner's /clear), bound by hand; nothing rebinds it by itself
//   node worker.mjs --end <name>        stop a worker's background session, then take it out of the registry
//                                       (an adopted one, and an old terminal worker from 0.3.10 or before, are
//                                       only taken out: their sessions stay open)
//                                       a background worker's worktree goes too (git worktree remove, its branch
//                                       kept) when it is clean and its work is in the default branch; else it is named
//   node worker.mjs --end <name> --remove-worktree   the same, but a worktree that must stay ends nothing
//   node worker.mjs --end <name> --keep-worktree     leave its worktree as it is
//   node worker.mjs --handoff <thread>  a worker's first read of its thread (thread:<name>), cut to size (#1214)
//   node worker.mjs --fresh <name>      a background worker that reported `restart me fresh`: once it is not mid-command,
//                                       --pending lists nothing of it, its inbox is read and its thread holds a handoff
//                                       note from its session, --end (worktree kept) and start it again with its entry's
//                                       arguments, its thread's domain and destination plus "Resume from the handoff in
//                                       thread:<name>."; else it says why and changes nothing. A worktree on another
//                                       <type>/… branch (stacked PRs) is reopened on it, which the brief names; one
//                                       on no such branch or not git's worktree of its repo is refused before --end.
//                                       Its --end stops the leftovers the old session started (a dev server) as any does
//   node worker.mjs --sweep [--dry-run]  every Claude Code worktree of the registered repos: removes the clean, merged,
//                                       idle ones (branches kept), names the rest with size and why
//   node worker.mjs --checks            in a worker's worktree: print the PR body's Checks block for its HEAD (head, tree,
//                                       each recorded check's exit and test totals, mutants killed and survived) from
//                                       the done-check's saved runs; the worker pastes it as printed (#821)
//   node worker.mjs --context <session> print `context <tokens>`, the session's last call's prompt (cost.mjs, #964)
//   node worker.mjs --deps              in a new worktree: clone node_modules from the main clone (APFS copy-on-write)
//                                       when the lockfiles match, else say why; run the install after either way
//   node worker.mjs --end <name> --stopped   one whose start never bound a session, its jobs stopped by hand: a ps
//                                       or claude agents --end could not read counts as nothing left
//   node worker.mjs --wake <name> "<message>"   the master's message to a background worker whose process has ended
//                                       (stop-then-wake, as the pane does); one that runs is left for SendMessage
//   node worker.mjs --pending           every approval a worker waits on (a broker request, an [อนุมัติ] question), with its id;
//                                       read only, so from any folder or session
//   node worker.mjs --missed-done <worker> <id>   the worker did the work of its missed call <id> (a request denied
//                                       while the owner was away) another way: the master pane drops its row (#1111)
//   node worker.mjs --ask <worker> "<question>" ["<choice>"…]   the master's own [อนุมัติ] question for a worker, for an
//                                       owner decision (#403; one the worker holds keeps its id): prints its id for
//                                       --approve; recorded in D/asks.jsonl, open an hour or until decided, whatever
//                                       the worker's thread does meanwhile (#1031)
//   node worker.mjs --approve <worker> <id> allow|deny ["<choice>"]   decide one, on the owner's own word in the master chat
//                                       (lib/approve.mjs); recorded in D/approvals.jsonl, then passed to the worker
//   node worker.mjs --approved <worker> <id>   run by a worker: prints APPROVED only when D/approvals.jsonl holds the
//                                       owner's allow for it; the owner's press in the master pane is recorded there first
//   node worker.mjs --after-merge <worker>   after a merge on a judged go (#1277): waits for the deploy, reads the health check, rolls back once when red
//   node worker.mjs --go <worker> <reviewed head> --deploys no|<id>|full-control|judged   the master's merge go (#573, #674): the broker passes that worker's next
//                                       <branch>:main push that fast-forwards origin/main, once
//   node worker.mjs --rule <repo folder>   the project's merge and deploy rule (#1364), and whether it is fresh; --go with no --deploys goes by it
//   node worker.mjs --rule-set <repo folder> ['<JSON>']   the master records that rule; with no JSON: the trigger files to read, and the form
//   node worker.mjs --ship-ask <worker> "<what changes for users>" [--repo <folder>]   where a merge deploys, before the work
//                                       (#1327): the question whether its PR ships when done or is held; --deploys ship is the go on that yes, with --seen "<why>" for what it shows
//   node worker.mjs --hold <worker> [<reviewed head>]   the owner said wait: voids its unspent go; with the head: its finished PR goes on the ready list
//   node worker.mjs --ready   the held PRs as GitHub has them now; one merged or closed there leaves the list
//   node worker.mjs --teammate <worker>   its finished PR waits on a teammate's merge (#1323): listed, the worker ends, the branch and worktree stay
//   node worker.mjs --teammates   those PRs, oldest first, with the command that starts a worker again; merged or closed leave the list
//   node worker.mjs --ship    the owner typed "ship all", "ship these" or "ship <name>" in the master chat: their yes for each of those PRs, and the next steps
//   node worker.mjs --go <worker> <commit> --tag <tag>   the master's tag go (#1264), on the owner's own release order naming
//                                       the tag: the broker passes that one tag's push, at that commit, for an hour
//                                       --send "<merge rule>" (#1278): once the go is recorded, its go line with that rule goes to
//                                       the worker as --wake sends it (exit 3: SendMessage the printed nudge)
//   node worker.mjs --pr <worker>       its PR in one block (#1278): head, draft, checks, size, issues, default branch held,
//                                       review depth, then every unread report as --inbox master prints them
//   node worker.mjs --land <worker>     after its merge report (#1278): the merge holds the reviewed change, the main clone is
//                                       fast-forwarded, then --reported and --end; any doubt ends nothing
//   node worker.mjs --report <worker> "<report>" [--kind plan|done|blocked|note]   into the master's inbox (none: done)
//   node worker.mjs --scope <name> [--owns <files>] [--shares <files>] [--replace]   add to the files an existing worker
//                                       owns or shares (--replace sets each list given instead, and names what it replaced)
//   node worker.mjs --rebrief <name>|all   rewrite a running worker's brief from the current brief.md
//   node worker.mjs --rethread <name> --thread <thread>   move a worker to its own thread (registry and brief)
//   node worker.mjs --trust <folder>    open a session in a registered repo not trusted yet, for its trust dialog
//   node worker.mjs --master-settings [--open [--tmux]]   write D/master-settings.json and print how to start a
//                                                master; --open turns this session into it in place (#590: restart.mjs
//                                                --into-master, in tmux, cmux, Terminal.app or iTerm), else starts it (a
//                                                new cmux workspace or Terminal window) with the reason; in Orca (a
//                                                tab, a chat or an agent pane, #829) only a new Orca tab: Orca's
//                                                refusal opens nothing else, an Orca tab's too (#892); in a desktop
//                                                session (#591) it records this one as the master, only in bypass;
//                                                --tmux, and --open alone when cmux has a local-tmux session
//                                                onscope-master, in cmux's local-tmux, where restart.mjs --self works
// Owner's model (2026-11-02): a worker is an ordinary Claude Code session in the repo's own folder, the
// folder the map binds or broker.json registers. A start writes the brief to D/briefs/<name>.md, then
// starts a new session there as a Claude Code background session (claude --bg, card D1-A, measured in
// docs/spikes/worker-event-stream.md), in bypassPermissions like the owner's own sessions, with the brief as
// its first prompt, in its own git worktree (.claude/worktrees/<name>, made here with git worktree add on its own
// branch from origin's default branch; claude --worktree, used before 2026-11-27, made Claude Code refuse many commands). A session already open is never taken on its own (owner 2026-11-04: it is likely the owner's own, with
// uncommitted work). The master hands new work only to a registered worker (owner 2026-11-16: work sent straight to
// an open session left the owner unable to tell where it went): a new one started here, or an open session the owner
// names, which --adopt first registers (kind "adopted": a name, its own thread, a pane row) and refuses while its
// folder holds uncommitted changes, so the master asks the owner first. --end only unregisters an adopted session.
// The worker commits, pushes its branch and opens a PR itself (a push of its own branch runs unasked; the merge push to main rides on the master's --go). Its
// questions go to the thread's waiting_on_owner; the master pane shows them and sends the owner's answer
// straight to the worker session.
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { appendFileSync, closeSync, copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { appendLine, readJson, writeJsonAtomic } from '../../../scripts/lib/io.mjs';
import { checksBlock } from '../../../scripts/lib/tested-trees.mjs';
import { configDir, dataDir, home, pluginRoot, real, under } from '../../../scripts/lib/paths.mjs';
import { isModel, MODEL_HINT } from '../../../scripts/lib/model.mjs';
import { boundDomains, checkName, domainDir, frontmatter, listDomains, readText, sessionSlug } from '../../map/scripts/store.mjs';
import { claudeLine, desktopEntry, desktopMaster, envNames, envPrefix, lastPermissionMode, MASTER_NAME, masterStartLine, modeFlags, namedWorkers, noBackslash, quote, ridesUnasked, SESSION_ID, sessionBox, sessionRecordFile, sessionRefusal, sessionRuns, WORKER_OWN } from '../../../scripts/lib/master.mjs';
import { isoLocal, markerPath, readRegistry, updateRegistry } from './registry.mjs';
import { openWindow } from './terminal.mjs';
import { answerOf, gitCommonDirArgs, inOrcaSession, openInOrca, ORCA_CLI, orcaArgv } from './lib/orca.mjs';
import { claudeArgv } from '../../../scripts/lib/caller.mjs';
import { jobsSince, liveSessions, quiet, sameDir, startedJobs, threadHolder, threadId } from '../../../scripts/lib/sessions.mjs';
import { adoptedFresh, asksFresh, githubRepo, isCarryOn, KINDS, watchRuns } from './lib/inbox-watch.mjs';
import { builtText, pruneBuilt, changedLines, cloneDeps, firstDifference, mergeTree, defaultBase, depsText, DETACHED, dirtyLine, dropPointers, foreignRepo, git, scratchFree, liveIn, lockHeld, mainTree, nestedIn, readLive, registeredRepos, sessionLock, sweep, sweepText, uncommitted, unmerged, who, worktreeList } from './lib/worktrees.mjs';
import { branchOk } from '../../git/branch.mjs';
import { missingTool, STALE_TOOL_KEYS as STALE, staleToolKeys } from '../../../scripts/lib/install.mjs';
import { which as findOnPath, refuseInside } from '../../../scripts/lib/tools.mjs';
import { grantsOf, openAsks, startedOk } from '../../../scripts/lib/push-grant.mjs';
import { installedRoot, writeShims } from './shim.mjs';
import { intoMasterFailure, masterProcess } from './restart.mjs';
import { ended, listAgents, MASTER_VAR, stateOf, stopAndWake, TAIL_BYTES, transcriptFile, userMessageIn } from '../../../scripts/lib/wake.mjs';
import { isPair, lastLive, liveAgents, othersOf } from '../../../scripts/lib/live.mjs';
import { bgArgs, claudeCode } from '../../../scripts/harness/claude-code.mjs';
import { absDir } from '../../../scripts/lib/posix.mjs';
import { withLock } from '../../../scripts/lib/lock.mjs';
import { APPROVAL_FROM, DENIAL_FROM, messageNudge, relayOf, reportNudge, startWith, wakeWith } from '../../../scripts/lib/own-texts.mjs';
import { answersById, ANSWERS_FILE as MISSED_ANSWERS, linesOf as missedLines, MISSED_FILE, TAIL as MISSED_TAIL } from '../../../scripts/lib/missed-rows.mjs';
import { answersOf, APPROVALS_FILE, GO, TAG, TAG_GO, WAKE_FAILED, isGate, isReview, approvalsOf, entries as transcriptEntries, lastDecision, noSince, ownerProof, paneProof, pressedProof, orderProof, isMerge, isStop, mergeYes, mergeLabel, mergeUntil, yesEnds, ownersLast, releaseOrder, mergePush, queued, questionId, record as recordApproval, pushAsksLine, requestLine, RELAY_MS, unTagged, choicesOf, choiceLabel, stopAfter, saidByOwner, SHIP, goVoid, sameRepo, sameTask, approves, allYes, leavesYes, mergeAsk, saysNo, yesCarries } from './lib/approve.mjs';
import { globsOf, ownsMatcher, pathy, scopeGlobs } from './lib/globs.mjs';
import { addedLines, askTask, beyondYes, datedBack, holdTask, isAbout, isAnswer, joinTask, laterAnswer, landTask, prsIn, putBack, READY_FILE, startTask, voidRow, wordOn, SHIP_DAYS, SHIP_MS, SHIP_YES, shipOrder, shipQuestion, takesShipBack } from './lib/ship.mjs';
import { expectedTime } from './lib/job-time.mjs';
import { freshQaEnv, qaPrLine, qaStartLine, queuedQa, takeFreshQa, withoutQaLink, withQaLinks } from './lib/qa.mjs';
import { addJob, claimJob, claimOver, closeJob, closeJobsOf, jobsOf, listText, mergeSeen, oneLine, prWaits, readJobs, readWorld } from './lib/jobs.mjs';
import { samePr, setTeammateRows, TEAMMATE_FILE, teammateRows, teammateView } from './lib/teammate.mjs';
import { ledgerLine, remoteOf, writeLedger } from './lib/work-ledger.mjs';
import { admit, commandOf, describeQueue, PRIORITIES, QUEUE_FROM, QUEUED_VAR, queuedStart, queueFile, releaseStarts, resumeQueue, startsOf, unqueue } from './lib/start-gate.mjs';
import { gone as goneSessions, hadText, knownIds, newestAsks, orderRefusal, refusal, settle, takeOver, takeOwnLate, writeRecord } from './lib/takeover.mjs';
import { familyOf, processes, sortLeftovers, startedBefore, stopLeftovers } from './lib/leftovers.mjs';
import { proposalLine, proposeTier, tierOf, tierRefusal, TIERS } from './lib/model-tier.mjs';
import { switchAsks } from '../../../scripts/harness/agy.mjs';
import { agyBrief, agyRefusal, startSupervisor, stopSupervisor, superviseArgs, supervisorRuns, treeRefusal } from './lib/harness-start.mjs';
import { catalogItems, findRole, fittedRoleBrief, invokeLine, namedRoleSkills, pluginOn as loadsIn, POINTS, reachedStacks, readRole, renamedRole, RENAMED, ROLE_FILE, roleBrief, surfacesOf } from './lib/role.mjs';
import { CREDENTIAL_SHAPES, dropPrivateSpans, PRIVATE_TAG, stripPrivate } from '../../../scripts/lib/redact.mjs';
import { defaults, effective, judgeOf, loosening, readSafety, scopesFor } from '../../../scripts/safety.mjs';
import { askRules, formsOf, judgeFormsFor, judgeLine } from './lib/judge-asks.mjs';
import { configOf, historyOf, judgeMerge } from '../../../scripts/judge.mjs';
import { canMergePush } from '../../../scripts/lib/merge-push.mjs';
import { githubRemote } from './lib/remote-host.mjs';
import { ruleForGo, setRule, showRule } from './lib/project-rule.mjs';
import { ghRead, GO_MS, JUDGED, mergeOf, readChecks, recordRun, requiredChecks, WATCH, watchGo } from '../../../scripts/lib/judge-merges.mjs';
import { batchText, boxOf as boxOfIn, dropSession, foldMaster, inboxFile, MASTER_BOX, messages as inboxMessages, roleOf, send as sendInbox, take as takeInbox, takeovers, unread as unreadInbox } from '../../../scripts/lib/inbox.mjs';

// #714: what a failed start leaves behind (its worktree and branch, once made), said after any failure's own words.
let failNote = '';
const fail = (msg) => {
  process.stderr.write(`onscope worker: ${msg}${failNote}\n`);
  process.exit(1);
};
// #602: a brief is a plain file the worker reads into its transcript, so it never holds a live token. A master that
// wrote a gh hint through a double-quoted shell string handed over `t="<the token>" && GH_TOKEN="" gh …`: the shell
// ran $(gh auth token …) and emptied $t. A hint emptied that way runs as no account, so it is refused as well: an empty
// value (nothing, "" or '') ended by a blank, ;, &, |, ) or the line's end, whatever comes next (an export, a command on
// the next line, any command word). Prose that names the variable without its = passes.
const EXPANDED_GH_HINT = /(?<![A-Za-z0-9_])(?:GH|GITHUB)_TOKEN=(?:""|'')?(?=[ \t;&|)]|$)/m;
// A key = value shape whose value is a $VAR, ${VAR} or $(…) reference or a plain number holds no token
// (NPM_TOKEN=$NPM_TOKEN npm publish, max_tokens=200000). Read only right after the key's first = or :, so a later
// :2024 or =$X inside a real value exempts nothing; a number is short, so an all-digit secret is still one.
const NO_SECRET_VALUE = /^[^=:]*[=:]\s*["']?(?:\$[{(A-Za-z_]|\d{1,9}["']?$)/;
// What a match is called, from its first characters only: never the value.
const SHAPE_NAMES = [
  [/^github_pat_/, 'a GitHub fine-grained token (github_pat_…)'],
  [/^gh[pousr]_/, 'a GitHub token (ghp_, gho_, ghu_, ghs_ or ghr_…)'],
  [/^AKIA/, 'an AWS access key id (AKIA…)'],
  [/^xox/, 'a Slack token (xox…)'],
  [/^(?:sk|rk|pk)_(?:live|test)_/, 'a Stripe key (sk_/rk_/pk_live_ or _test_…)'],
  [/^sk-/, 'a secret API key (sk-…)'],
  [/^eyJ/, 'a JWT (eyJ…)'],
  [/^-----BEGIN/, 'a PEM private key'],
  [/^Bearer/i, 'a bearer token'],
  [/^https:\/\/hooks\.slack\.com\//, 'a Slack webhook URL'],
  [/^[a-z][a-z0-9+.-]*:\/\//i, 'a URL with user:password@'],
];
// What a master does about text it passed on a command line.
const PASS_QUOTED = `Pass that text in single quotes ('…'), or write it with the Write tool, so the shell keeps $(...) and $t literal, e.g. 't="$(gh auth token -u <account>)" && GH_TOKEN="$t" gh …'; a real token there goes out of the text, and one that reached a brief is rotated by its owner`;
// The option each fill field comes from, for the refusal; a field not listed is named by its key.
const FIELD_OPTS = { destination: '--destination', check: '--check', outOfScope: '--out-of-scope', owns: '--owns', shares: '--shares', domain: '--domain', thread: '--thread', branch: 'the branch', repo: '--repo', where: 'the Where part', role: 'the role part', brief: 'existing brief', keepTools: '--keep-tools' };
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
mkdirSync(dataDir(), { recursive: true });
const D = realpathSync.native(dataDir());
// The lock on the per-worker settings files (#580), taken by a start and by --rebrief.
const SETTINGS_LOCK = join(D, 'worker-settings', 'files');
const askGuard = join(D, 'ask-guard.mjs'); // the copy every started worker's Stop hook runs (#562)
const CFG = realpathSync.native(configDir());
const ROOT = realpathSync.native(pluginRoot());
const SELF = realpathSync.native(fileURLToPath(import.meta.url));
const MAP = join(ROOT, 'skills', 'map', 'scripts', 'map.mjs');
const HOME = real(home());
const CWD = real(process.cwd());
const freshQa = takeFreshQa(process.env); // #1400: what --fresh hands the start it runs
const settingsFile = join(D, 'master-settings.json');
// What the master settings and the master's commands name: copies of shim.mjs in D/bin, which run the installed
// onscope's worker.mjs and map.mjs at call time, so neither the file nor the commands name a version. The data
// folder as given, not its real path: a shim finds the config folder from the path it is run by.
const SHIMS = join(dataDir(), 'bin');
const WORKER_CMD = join(SHIMS, 'worker.mjs');
const MAP_CMD = join(SHIMS, 'map.mjs');
// #1201: the same paths as a shell word, for a command line: quoted when a letter in them would split it (a space).
const shWord = (p) => (/^[\w./@+-]+$/.test(p) ? p : quote(p));
const [WORKER_SH, MAP_SH] = [WORKER_CMD, MAP_CMD].map(shWord);
// The check a worker runs on an approval the master relays (brief.md): named in its brief, never taken from a message.
const approvedLine = (name) => `node ${WORKER_SH} --approved ${name}`;
const PENDING_LINE = `node ${WORKER_SH} --pending`;
// #1130: the handoff note command whole, so --fresh finds it from the worker's own session (map.mjs writes `nosession`
// without --session). brief.md's {{handoff}}, with the shell's session id; --fresh's refusal, with the session's own.
const handoffLine = (domain, thread, sid = '"${CLAUDE_CODE_SESSION_ID}"', next = true) => `node ${MAP_SH} thread ${/^[\w.-]+$/.test(domain ?? '') ? domain : '<domain>'} ${/^[\w.-]+$/.test(String(thread ?? '').replace(/^thread:/, '')) ? String(thread).replace(/^thread:/, '') : '<thread>'} --session ${sid}${next ? ' --next "…"' : ''} --note "handoff: …"`;
// brief.md's {{restart}}: a background worker asks for a fresh restart; an adopted one, the owner's own open session that
// --fresh never restarts, carries on (#1136).
const restartLine = (kind) => (kind === 'adopted' ? "then go on: you are the owner's own open session, which the master never restarts fresh: carry on; Claude Code compacts your context itself (the owner may also type /compact in your session)" : '`--report` `restart me fresh` (the whole report, or its end after `;`): the master starts you again under your name on that handoff (a resume would carry the whole context over)');
// brief.md's {{rootCause}}: only a fix/ or hotfix/ branch has a first step to state (#1413).
const rootCauseLine = (branch) => (/^(fix|hotfix)\//.test(branch ?? '') ? `**On a \`fix/\` or \`hotfix/\` branch (${branch}), your first step before any edit is the Skill tool call \`onscope:root-cause\`** (no fix before a probe; name it in your report, or say \`not a bug: <why>\`); any bug or failing test goes through it too.` : 'Any bug or failing test goes through `onscope:root-cause`.');
const CHECKS_LINE = `node ${WORKER_SH} --checks`; // brief.md's {{checks}} (#821)
const CONTEXT_LINE = `node ${WORKER_SH} --context "\${CLAUDE_CODE_SESSION_ID}"`; // brief.md's {{context}} (#964)
// brief.md's {{drafts}} and {{draftsDoc}} (#1036 item 5): the plugin's skill-drafts script and its usage, by full path.
const DRAFTS_LINE = `node ${join(ROOT, 'scripts', 'skill-drafts.mjs')} write …`;
const DRAFTS_DOC = join(ROOT, 'docs', 'skill-drafts.md');
// brief.md's {{heavySlot}} (#1133): the queue a worker wraps each heavy command in, by full path.
const HEAVY_LINE = `node ${join(ROOT, 'scripts', 'lib', 'heavy-slot.mjs')} run --label "<what>" -- <command> <args…>`;
// What Claude Code's worktree guard refuses a worktree-isolated worker, probed in one (#544, #547; Claude Code 2.1.330):
// git aimed at the main clone (git -C <main>, cd <main> && git), a heredoc line with a quote inside {…}, and a
// command line holding the word bind once it has a redirect, a pipe, &&, ; or $(…) (read as the shell builtin). Each brief
// says how to do the same work from the worktree, so a worker does not find it by trial and error.
const WORKTREE_GUARD = (repo) => `Claude Code's worktree guard refuses git aimed at the main clone ${repo} (\`git -C\` it, \`cd\` into it and run git): do git work the destination names in the main clone from your worktree instead (commit the same change on your branch, push it, open the PR; the master fast-forwards or checks the main clone itself; a merge's fast-forward from here is \`git push origin <branch>:<default branch>\`, since \`git switch\` to the default branch fails while the main clone has it checked out). A done-check you cannot run here is reported \`unchecked: the master runs <the exact command> in the main clone\`, never run by a way around the guard. The guard also refuses a heredoc with a line that holds a quote between \`{\` and \`}\` (a JSON object, such as review log.mjs add's findings, or a Python dict in a python3 - script), and any command line with the word bind in it once it has a redirect, a pipe, \`&&\`, \`;\` or \`$(…)\`: write that text with the Write tool to a file under tmp/ in your worktree and pass the file (\`python3 tmp/x.py\`, \`… < tmp/review-findings.json\`; never stage tmp/, and move its files to the Trash before the done-check, since a check that reads the whole tree reads them too), and run map.mjs bind as a plain command on its own`;
const startLine = () => masterStartLine(settingsFile);
const noGlob = (paths) => {
  for (const p of paths) if (/[*?[\]{}]/.test(p)) throw new Error(`${p} has a glob character (* ? [ ] { }); it would widen a permission rule, so rename the folder`);
};
// git and claude, found on PATH when first needed (scripts/lib/tools.mjs); node is the one running this.
const found = {};
const which = (name) => (found[name] ??= findOnPath(name, { cwd: CWD }));
// #732: after --end, the processes whose command names the worker's worktree path as a whole, read once from ps, so
// the master reads one line instead of a grep of its own. `claude daemon run` is left out: Claude Code's one background
// supervisor for every session on the machine, whose --spawned-by names the cwd of whichever claude --bg started it; it
// exits by itself a few seconds after the last background session ends, and a kill of it stopped a running worker.
// Known by its words, not its argv0: a versioned binary path, or node and cli.js for an npm install.
// Those provably the worker's (lib/leftovers.mjs) are stopped and named; the rest are only named. `sessions`: the ids the
// worker ran under; `family`: what ran under its claude just before that was stopped; `before`: all that ran then, null when
// none was stopped.
const isDaemon = (cmd) => /(^|\s)daemon\s+run\s.*--spawned-by/.test(cmd);
const DAEMON_NOTE = "claude daemon run, Claude Code's shared background supervisor, is never the worker's: it exits by itself once no background session runs, so leave it";
const leftoverLine = (name, { worktree: tree, repoPath: repo }, sessions, family, before) => {
  // An empty or root path would name every process.
  if (!/^\/[^/]/.test(tree)) return `${name}'s worktree path ${JSON.stringify(tree)} is not a folder path, so no leftover was looked for; ${DAEMON_NOTE}\n`;
  // Before the path: a start, a separator, ps's octal escape of a newline or tab (`\012`, `\011`) in a multi-line command,
  // or macOS ps's caret form of another control character (`^M` carriage return, `^L`, `^K`, `^A`, `^_`; #734), which a
  // caret typed before the path takes too. Delete's `^?` (and `^[`) end in a separator already.
  const names = new RegExp(`(^|[^\\w./-]|\\\\[0-7]{3}|\\^[@-_])${tree.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[^\\w.-])`);
  const { rows, error } = processes();
  if (error) return `ps could not be read (${error}), so no leftover of ${name} was looked for: read ps -axo pid,ppid,command by hand for its worktree path; ${DAEMON_NOTE}\n`;
  // A real ps always lists itself: no row read is a failed read, never none.
  if (!rows.length) return `ps could not be read (it printed no process), so no leftover of ${name} was looked for: read ps -axo pid,ppid,command by hand for its worktree path; ${DAEMON_NOTE}\n`;
  const { mine, others: left, unread } = sortLeftovers(rows, { tree, repo, before, skip: (p) => p.pid === process.pid || p.pid === process.ppid || isDaemon(p.cmd), names: (cmd) => names.test(cmd), sessions, family });
  // The part of a command around the path: a Claude Code Bash tool's shell wrapper can fill its first 400 characters.
  const around = (cmd) => {
    const at = Math.max(0, cmd.search(names) - 120);
    return `${at ? '…' : ''}${cmd.slice(at, at + 400)}${cmd.length > at + 400 ? '…' : ''}`;
  };
  const shown = ({ pid, ppid, cmd }) => `pid ${pid} (ppid ${ppid}) ${around(cmd)}`;
  const doubt = unread.length ? `${unread.join(' and ')} could not be read, so a leftover ${name} started may be missing here or only named\n` : '';
  const did = mine.length ? `leftovers ${name} started, each checked again by its start time and command before its signal: ${stopLeftovers(mine).map((p) => `${p.how}: ${shown(p)}`).join('; ')}\n` : '';
  // Only the path in a command is seen: one started by a relative path from inside the worktree is not, unless it is
  // provably the worker's.
  if (!left.length) return (did || `no process names ${name}'s worktree in its command\n`) + doubt;
  return `${did}still running with ${name}'s worktree in its command: ${left.slice(0, 10).map(shown).join('; ')}${left.length > 10 ? ` and ${left.length - 10} more` : ''}. None of these was stopped: an editor, an app, an open shell, a claude, a shared server, something on a terminal or what a hook may have started, or not shown to be ${name}'s alone. Name them to the owner and stop none yourself; ${DAEMON_NOTE}\n${doubt}`;
};
// node: the master's shell runs `node worker.mjs` and `node map.mjs` by bare name (the allow rules name it so),
// so PATH's node and the one running this must both lie outside the working folder.
const checkNode = () => {
  which('node');
  refuseInside('node', process.execPath, CWD);
};
// The same, ending the run with its one line (ต้องติดตั้ง <tool>, or the cwd refusal) when it is not found.
const need = (name) => {
  try {
    return which(name);
  } catch (err) {
    fail(err.message);
  }
};

// The map writes the master runs without a prompt (its own permission mode is bypass; kept for a master
// the owner switches to another mode).
const MAP_WRITES = ['thread', 'propose', 'asked'].map((c) => `${MAP_CMD} ${c}`);

// The master session's settings, passed with --settings so only that session gets them. Owner decisions
// (2026-11-02): no sandbox and bypassPermissions, like the owner's own sessions. The env records the cwd the
// master must run in; node, git and claude are found on PATH when used, never recorded (since 0.3.1).
function masterSettings(cwd) {
  return {
    env: { ONSCOPE_MASTER: D, ONSCOPE_CWD: cwd },
    // Off by name, not by leaving the key out: cmux merges --settings onto its earlier copy of this file, so
    // a sandbox block from an older onscope stayed on (2026-11-02).
    sandbox: { enabled: false },
    // The master pane docks beside the transcript only in the fullscreen renderer (owner's design: right side, ~40%).
    tui: 'fullscreen',
    permissions: { defaultMode: 'bypassPermissions', allow: [WORKER_CMD, ...MAP_WRITES].map((s) => `Bash(node ${s} *)`) },
  };
}
// A copy in the plugin cache that is not the installed version: an older folder an update left behind, run by a
// command from before the update, or by an older master's session start (which would write its older shims over the
// newer ones). A dev copy (outside the cache) is left be.
function notInstalled() {
  if (!under(ROOT, real(join(CFG, 'plugins')))) return;
  const installed = installedRoot(CFG);
  if (ROOT !== (installed && real(installed))) throw new Error(`this is onscope from ${ROOT}, not the installed version${installed ? ` (${installed})` : ''}. ${installed ? `Run worker.mjs only as: node ${WORKER_SH}` : 'Install onscope first (claude plugin install onscope@onscope), then run worker.mjs as the master skill says'}`);
}
// Settings from before 0.3.1 recorded the tools' full paths (env ONSCOPE_GIT, ONSCOPE_CLAUDE, ONSCOPE_NODE)
// and named that node in the allow rules. Such a file, otherwise as onscope wrote it, is read as the current
// one: the keys are ignored with a note, and --master-settings writes the file without them.
function withoutStale(file) {
  const stale = staleToolKeys(file);
  if (!stale.length) return { file, stale };
  const env = Object.fromEntries(Object.entries(file.env).filter(([k]) => !STALE.includes(k)));
  // Each allow rule's `"Bash(<that node> ` becomes `"Bash(node `; anything else must then match as written.
  const node = file.env.ONSCOPE_NODE;
  const text = JSON.stringify({ ...file, env });
  return { file: typeof node === 'string' && node ? JSON.parse(text.replaceAll(JSON.stringify(`Bash(${node} `).slice(0, -1), '"Bash(node ')) : { ...file, env }, stale };
}

// The permission flags of the Claude Code session this script runs under. None found: [] (the master
// settings' defaultMode, bypassPermissions, applies).
const callerMode = () => modeFlags(claudeArgv());

// Runs `line` in a new terminal in `cwd`, brought to the front: a new cmux workspace inside cmux, else a new
// Terminal window on macOS (the master itself, and a trust session). Returns where it opened, plus a note to pass on
// (`note`), or { where: '' } when it could not.
// cmux is tried only from cmux's own terminal: cmux's bundle id and TERM_PROGRAM ghostty, as a shell there had
// them when read (2026-11-09). CMUX_SOCKET_PATH alone is inherited too: the master in cmux's local-tmux had it with
// TERM_PROGRAM tmux, and so would another terminal opened from cmux; cmux refuses both (it takes commands only from
// processes it started). A refusal from inside is said (owner 2026-11-04: a window opened unannounced).
const inCmux = () => !!process.env.CMUX_SOCKET_PATH && process.env.__CFBundleIdentifier === 'com.cmuxterm.app' && process.env.TERM_PROGRAM === 'ghostty';
// In Orca (an Orca tab, chat or agent pane: lib/orca.mjs inOrcaSession; owner 2026-11-25): a new Orca tab under the
// folder's project in Orca's sidebar, focused, its project added to Orca first when Orca does not know it
// (lib/orca.mjs). A refusal falls back to the paths below, said in the note, except for the master open (orcaOnly),
// where it opens nothing else; a call cut off by its timeout opens nothing else, as with cmux.
// ONSCOPE_ORCA_CLI is a test-only seam (a fake CLI); nothing else sets it.
function orcaCall(args, wait) {
  const [cmd, ...rest] = orcaArgv(args, { cli: process.env.ONSCOPE_ORCA_CLI || ORCA_CLI, home: home(), user: process.env.USER ?? '' });
  const r = spawnSync(cmd, rest, { encoding: 'utf8', timeout: wait });
  if (r.error?.code === 'ETIMEDOUT') return answerOf(args, undefined);
  return answerOf(args, { exitCode: r.status, stdout: r.stdout ?? '', stderr: r.stderr || r.error?.message || '' });
}
// orcaOnly (the master open from Orca, #829): an Orca that refuses opens nothing else; { where: '', orcaRefused } says why.
async function openTerminal(name, cwd, line, { orcaOnly = false } = {}) {
  // ONSCOPE_CMUX_TIMEOUT_MS is a test-only seam (the cut-off test); nothing else sets it.
  const wait = Number(process.env.ONSCOPE_CMUX_TIMEOUT_MS) >= 1000 ? Number(process.env.ONSCOPE_CMUX_TIMEOUT_MS) : 15000;
  const go = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', timeout: wait });
  let orca = '';
  // #829: an Orca chat or agent pane may have no TERM_PROGRAM=Orca; lib/orca.mjs inOrcaSession reads Orca's other marks.
  if (inOrcaSession(process.env)) {
    const commonDir = (d) => {
      const r = spawnSync('git', gitCommonDirArgs(d), { encoding: 'utf8', timeout: 5000 });
      return r.status === 0 ? r.stdout : '';
    };
    const t = await openInOrca({ call: (args) => orcaCall(args, args[0] === 'terminal' && wait === 15000 ? 20000 : wait), commonDir, dir: cwd, line, cfg: process.env.CLAUDE_CONFIG_DIR, title: name });
    if (t.handle !== undefined) return { where: `a new Orca tab, "${name}" (${cwd})`, note: '' };
    if (t.cut) return { where: '', cut: true, note: `${t.why} and may still open "${name}"; nothing else was opened, so it is not opened twice` };
    if (orcaOnly) return { where: '', orcaRefused: t.why, note: '' };
    orca = `Orca refused to open a tab (${t.why}).`;
  }
  let cmux = '';
  try {
    if (inCmux()) cmux = which('cmux');
  } catch {}
  let refused = '';
  let refusedByTimeout = false;
  if (cmux) {
    const r = go(cmux, ['new-workspace', '--name', name, '--cwd', cwd, '--command', line, '--focus', 'true']);
    if (r.status === 0) return { where: `a new cmux workspace, "${name}" (${cwd})`, note: orca };
    refusedByTimeout = r.error?.code === 'ETIMEDOUT';
    refused = firstLine(r);
  }
  // Not after a cmux run cut off by its timeout: it may still open the workspace, and a window would run the line twice.
  if (refusedByTimeout) return { where: '', cut: true, note: `${orca ? `${orca} ` : ''}cmux did not answer within ${Math.round(wait / 1000)} s and may still open "${name}"; no Terminal window was opened, so it is not opened twice` };
  if (openWindow(cwd, line)) {
    const outside = process.env.CMUX_SOCKET_PATH && !cmux ? `Not in cmux's own terminal (TERM_PROGRAM ${process.env.TERM_PROGRAM || 'unset'}), so no cmux workspace.` : '';
    const why = cmux ? `cmux refused to open a workspace${refused ? ` (${refused})` : ''}.` : outside;
    return { where: `a new Terminal window (${cwd})`, note: [orca, why].filter(Boolean).join(' ') };
  }
  return { where: '', note: [orca, refused ? `cmux refused: ${refused}; Terminal did not open either` : ''].filter(Boolean).join(' ') };
}

// The master in cmux's local-tmux (#444), where restart.mjs --self can respawn it: with --tmux, and by default when
// cmux has a local-tmux session of the master's name in this master folder (cmux lists its cwd; the name is cmux's
// alone, and another folder's master is never attached or closed). One that holds the master (a live session file
// named onscope-master whose tmux pane is in it, or one with no tmux field that runs under one of its panes) is attached, never started again (a second master would carry the
// name too, #445). One stale (left by a reboot), or live with no master in it (a shell left after the master quit:
// restart.mjs --self respawns the pane as `…; <start line>; exec <shell> -l`), is closed first. Then the start line
// runs there detached, in the master folder, and is attached in front. tmux runs it with its server's environment,
// which keeps the session that started the server (scripts/lib/master.mjs clearNames): those variables are cleared and this
// PATH is given, as restart.mjs --self does. The line is built before anything is closed, so a line that cannot be
// built closes nothing. Returns { where, note }, where '' when it did not open; undefined when no such session exists
// and --tmux was not given (the caller opens a workspace or a window as before).
function openTmux(want) {
  const miss = (note) => (want ? { where: '', note } : undefined);
  let cmux = '';
  try {
    cmux = which('cmux');
  } catch {
    return miss('--tmux needs cmux on PATH (cmux local-tmux)');
  }
  // Without --tmux the list is only a look: a cmux that does not answer soon is passed by.
  const go = (args, timeout = 15000) => spawnSync(cmux, ['local-tmux', ...args], { encoding: 'utf8', timeout });
  const said = (r) => (firstLine(r) ? ` (${firstLine(r)})` : '');
  const l = go(['list', '--json'], want ? 15000 : 5000);
  let list;
  try {
    list = l.status === 0 ? JSON.parse(l.stdout) : undefined;
  } catch {}
  if (!list) return miss(`cmux local-tmux list failed${said(l)}`);
  const entry = (Array.isArray(list.sessions) ? list.sessions : []).find((x) => x?.session_name === MASTER_NAME);
  if (!entry && !want) return undefined;
  if (entry && typeof entry.cwd === 'string' && !sameDir(entry.cwd, CWD)) return miss(`cmux's local-tmux session ${MASTER_NAME} runs in ${entry.cwd}, not in this master folder, so it was left as it is`);
  const socket = typeof list.socket_path === 'string' && isAbsolute(list.socket_path) ? list.socket_path : '';
  const masters = liveSessions(CFG).filter((x) => x.kind === 'interactive' && x.name === MASTER_NAME);
  let holds = entry?.live && masters.some((x) => String(x.tmux ?? '').startsWith(`${MASTER_NAME}:`));
  // A live master whose session file names no tmux pane (Claude Code writes it only when tmux answers within a second
  // at its start) is in this session when its process runs under one of the session's panes. Panes that cannot be
  // read close nothing: a master may run in it.
  const untagged = masters.filter((x) => !x.tmux);
  if (entry?.live && !holds && untagged.length) {
    const panes = socket ? spawnSync('tmux', ['-S', socket, 'list-panes', '-s', '-t', `=${MASTER_NAME}`, '-F', '#{pane_pid}'], { encoding: 'utf8', timeout: 10000 }) : undefined;
    const ps = panes?.status === 0 ? spawnSync('/bin/ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8', timeout: 5000 }) : undefined;
    if (panes?.status !== 0 || ps?.status !== 0) return { where: '', held: true, note: `cmux's local-tmux session ${MASTER_NAME} runs, and tmux could not read its panes, so it was not closed: a master whose session file names no tmux pane (${untagged.map((x) => x.sessionId).join(', ')}) may run in it` };
    const pids = new Set(panes.stdout.split('\n').map(Number).filter((n) => Number.isInteger(n) && n > 1));
    const parent = new Map(ps.stdout.split('\n').map((l) => l.trim().split(/\s+/).map(Number)).filter((r) => r.length === 2));
    const inPane = (pid) => {
      for (let p = pid, n = 0; Number.isInteger(p) && p > 1 && n < 64; p = parent.get(p), n++) if (pids.has(p)) return true;
      return false;
    };
    holds = untagged.some((x) => inPane(x.pid));
  }
  const attach = () => {
    const a = go(['attach', MASTER_NAME, '--focus', 'true']);
    return a.status === 0 ? '' : `cmux could not attach it${said(a)}; open it in cmux with: cmux local-tmux attach ${MASTER_NAME}`;
  };
  if (holds) {
    const note = attach();
    return { where: note ? '' : `the cmux local-tmux session "${MASTER_NAME}", attached (the master runs in it; nothing new was started)`, note };
  }
  let line;
  try {
    const server = socket ? spawnSync('tmux', ['-S', socket, 'show-environment', '-g'], { encoding: 'utf8', timeout: 10000 }).stdout : '';
    const path = process.env.PATH ?? '';
    noBackslash([path]);
    line = `${envPrefix([...Object.keys(process.env), ...envNames(server)], path)} ${masterStartLine(settingsFile, callerMode(), { claude: which('claude') })}`;
  } catch (err) {
    return miss(`the start line for local-tmux could not be built: ${err.message}`);
  }
  if (entry) {
    const c = go(['close', MASTER_NAME]);
    if (c.status !== 0) return { where: '', note: `cmux could not close the local-tmux session ${MASTER_NAME}${said(c)}` };
  }
  const st = go(['start', MASTER_NAME, '--cwd', CWD, '--command', line, '--detached']);
  if (st.status !== 0) return { where: '', note: `cmux local-tmux start failed${said(st)}` };
  const note = attach();
  const closed = !entry ? '' : entry.live ? ', after closing its session, which held no master' : ', after closing its stale entry';
  return { where: `the cmux local-tmux session "${MASTER_NAME}" (${CWD})${closed}${note ? ', started detached' : ''}`, note };
}
// The first line of what a command said (stderr, else stdout, else its spawn error), cut to 200 characters.
function firstLine(r) {
  return (r.stderr || r.stdout || r.error?.message || '').trim().split('\n')[0].slice(0, 200);
}

// An order that starts with a dash (a list) reads as an option too.
function dashHint() {
  const given = (f) => process.argv.some((a) => a === f);
  if (given('--job-add')) return "; an order or a why that starts with - goes with =: --job-add='<the owner's words>' --why='<why>'";
  const by = ['--job-done', '--job-drop'].find(given);
  return by ? `; a text that starts with - goes after --: ${by} <id> -- '<text>'` : '';
}
let parsed;
try {
  parsed = parseArgs({
    // --takeover alone lists the sessions, so its id may be left out.
    args: process.argv.slice(2).map((a, i, all) => (a === '--takeover' && (all[i + 1] === undefined || all[i + 1].startsWith('-')) ? '--takeover=' : a)),
    allowPositionals: true,
    options: Object.fromEntries(
      ['repo', 'name', 'domain', 'thread', 'destination', 'type', 'owns', 'master', 'end', 'bind', 'who', 'reported', 'scope', 'rebrief', 'rethread', 'check', 'out-of-scope', 'trust', 'parent', 'wake', 'adopt', 'approve', 'approved', 'ask', 'role', 'shares', 'go', 'inbox', 'report', 'nudge', 'model', 'deploys', 'tag', 'context', 'kind', 'pr', 'send', 'land', 'handoff', 'fresh', 'missed-done', 'after-merge', 'keep-tools', 'harness', 'why', 'ship-ask', 'hold', 'seen', 'teammate', 'rule', 'rule-set', 'priority', 'unqueue', 'job-add', 'job', 'job-done', 'job-drop', 'after', 'worker', 'takeover', 'qa-for'].map((k) => [k, { type: 'string' }])
        .concat([['dry-run', { type: 'boolean' }], ['pending', { type: 'boolean' }], ['master-settings', { type: 'boolean' }], ['session-master', { type: 'boolean' }], ['open', { type: 'boolean' }], ['tmux', { type: 'boolean' }], ['stopped', { type: 'boolean' }], ['remove-worktree', { type: 'boolean' }], ['keep-worktree', { type: 'boolean' }], ['sweep', { type: 'boolean' }], ['respawn-all', { type: 'boolean' }], ['deps', { type: 'boolean' }], ['checks', { type: 'boolean' }], ['ready', { type: 'boolean' }], ['teammates', { type: 'boolean' }], ['ship', { type: 'boolean' }], ['replace',{ type: 'boolean' }], ['starts', { type: 'boolean' }], ['now', { type: 'boolean' }], ['jobs', { type: 'boolean' }], ['no-qa', { type: 'boolean' }]]),
    ),
  });
} catch (err) {
  // A --wake message starting with - (a list, "-1 on that") reads as an option: `--` before it ends the options.
  fail(`${err.message.split('\n')[0]}${process.argv.includes('--wake') ? '; put -- before the message: --wake <name> -- "<message>"' : ''}${dashHint()}`);
}
const { values: o, positionals } = parsed;
// #1113: said to a worker too, so it says a worker never runs it; inside the master, the repair is named.
const redo = (inMaster) => inMaster ? `If the recorded folder is wrong, in this master session, run node ${existsSync(WORKER_CMD) ? WORKER_CMD : SELF} --master-settings: it writes this master's folder back` : `The owner's master is set up from a normal session in the master's project folder (a worker never runs it): node ${existsSync(WORKER_CMD) ? WORKER_CMD : SELF} --master-settings, then start the master with: ${startLine()}`;
if (o.stopped && !o.end) fail('--stopped goes with --end <name>');
if (o.tmux && !(o['master-settings'] && o.open)) fail('--tmux goes with --master-settings --open');
if (o['remove-worktree'] && !o.end) fail('--remove-worktree goes with --end <name>');
if (o['keep-worktree'] && (!o.end || o['remove-worktree'])) fail(o.end ? '--keep-worktree and --remove-worktree say opposite things: give one' : '--keep-worktree goes with --end <name>');
// A command that runs alone refuses any other flag or word (#864: --respawn-all --name refund respawned every worker).
const alone = (flag, said, allowed = []) => {
  const extra = Object.keys(o).filter((k) => o[k] !== undefined && k !== flag && !allowed.includes(k));
  if (extra.length || positionals.length) fail(`${said}: ${extra.length ? `--${extra[0]}` : `"${positionals[0].slice(0, 40)}"`} goes on a run of its own`);
};
// #821: --checks prints the PR body's Checks block for this worktree's HEAD from the saved run output (the tested-trees
// ledger and the mutation probe file, scripts/lib/tested-trees.mjs); the worker pastes it as printed.
if (o.checks) {
  alone('checks', '--checks takes nothing else');
  try {
    // The worker of this worktree, for its role's name in a repo with no done-check script (#1416).
    const role = (readRegistry().workers ?? []).find((w) => typeof w?.worktree === 'string' && quiet(() => under(CWD, real(w.worktree)), false))?.role;
    process.stdout.write(`${checksBlock(CWD, role)}\n`);
  } catch (err) {
    fail(`--checks reads the git worktree it runs in: ${String(err.stderr || err.message).trim().split('\n')[0]}`);
  }
  process.exit(0);
}
// #1214: --handoff <thread> prints what a worker needs of its thread at a start and no more: the head (front matter,
// destination) and each section before Notes, a long one cut to its newest lines, then the latest handoff note and the
// notes after it (with no handoff note, the newest notes). A thread file grows with every note (the largest measured:
// 78.5 KB, about 20k tokens); each part of this view has a ceiling, so a thread's usual four sections and any number of notes come to about 19,000
// characters at most (tests/cost-context-watch.test.mjs pins a 150 KB thread under 16 KB).
const HANDOFF_SECTION = 1500;
const HANDOFF_NOTES = 3;
const HANDOFF_NOTE = 3000;
// #1201: a thread's text before its Notes, the notes themselves and the name of the section that ends them, if one does. The
// head ends at the first `## Notes` line. A heading (`## Notes` too) or an unindented bullet inside a note is that note's
// text: a new note starts only at map.mjs's own `- <date> <time> <session>: `, and the notes end only at a section map.mjs
// writes, which it writes once: not one the head has already, nor one with a note after it. The view names that section.
const NOTE_START = /\n(?=- \d{4}-\d\d-\d\d \d\d:\d\d [^\s:]+: )/;
function splitNotes(text) {
  const m = /^## Notes$/m.exec(text);
  if (!m) return [text, ''];
  const head = text.slice(0, m.index);
  const rest = text.slice(m.index + m[0].length);
  const end = [...rest.matchAll(/^## (?:Next|Decisions|Blockers|Done list|Parked)$/gm)].find((h) => !head.split('\n').includes(h[0]) && !NOTE_START.test(rest.slice(h.index)));
  return end ? [head, rest.slice(0, end.index), end[0]] : [head, rest];
}
function handoffView(text, file = 'the thread file') {
  const cut = (s, max) => (s.length > max ? `${s.slice(0, max)}… (cut: ${s.length - max} more characters in ${file})` : s);
  const [head, rest, after] = splitNotes(text.replace(/\r\n?/g, '\n'));
  const parts = head.split(/^(?=## )/m).map((p, i) => {
    if (i === 0) return `${cut(p.trimEnd(), HANDOFF_NOTE)}\n\n`;
    if (p.length <= HANDOFF_SECTION) return p;
    const lines = p.trimEnd().split('\n');
    const kept = [];
    for (let n = 0; lines.length > 1 && n + lines.at(-1).length < HANDOFF_SECTION; n += kept[0].length) kept.unshift(lines.pop());
    // No whole line fits (a Next or Decisions line longer than the ceiling): the newest line, cut, never nothing.
    if (!kept.length && lines.length > 1) kept.push(cut(lines.pop(), HANDOFF_SECTION));
    return `${lines[0]}\n${lines.length > 1 ? `(${lines.length - 1} earlier lines left out: grep ${file})\n` : ''}${kept.join('\n')}\n\n`;
  });
  const notes = rest.split(NOTE_START).map((n) => n.trim()).filter(Boolean);
  const last = notes.findLastIndex((n) => /^- \S+ \S+ [^\s:]+: handoff[: ]/.test(n));
  const keep = last < 0 ? notes.slice(-HANDOFF_NOTES) : [notes[last], ...notes.slice(last + 1).slice(1 - HANDOFF_NOTES)];
  const left = notes.length - keep.length;
  return `${parts.join('')}## Notes\n${left ? `(${left} other notes left out: grep ${file})\n` : ''}${keep.map((n) => cut(n, HANDOFF_NOTE)).join('\n')}\n${after ? `(from "${after}" on left out: grep ${file})\n` : ''}`;
}
if (o.handoff !== undefined) {
  alone('handoff', '--handoff takes only the thread (thread:<name>)');
  const file = threadFileOf(o.handoff.trim());
  if (!file) fail(`no thread ${o.handoff.trim().slice(0, 80)} in a domain here: give it as thread:<name>`);
  process.stdout.write(handoffView(readText(file), file));
  process.exit(0);
}
// #964: --context <session> prints the session's context now (cost.mjs contextOf), for the brief's "Keep your context
// small" ({{context}}) and the master's restart step, through this copy's fixed path.
if (o.context !== undefined) {
  alone('context', '--context takes only the session id');
  try {
    const { contextLine, contextOf } = await import('./cost.mjs');
    process.stdout.write(`${contextLine(contextOf(o.context.trim()))}\n`);
  } catch (err) {
    fail(String(err.message));
  }
  process.exit(0);
}
if (o.sweep && o.deps) fail('--sweep and --deps are two commands: run one');
if (o.starts) alone('starts', '--starts takes nothing else');
if (o.takeover !== undefined) alone('takeover', '--takeover takes only the id of the session that ended, or nothing to list them');
if (o.unqueue !== undefined) alone('unqueue', '--unqueue takes only the name');
if ((o.now || o.priority !== undefined) && o.repo === undefined) fail(`--${o.now ? 'now' : 'priority'} goes with a start (--repo)`);
if (o.priority !== undefined && !PRIORITIES.includes(o.priority)) fail(`--priority must be ${PRIORITIES.join(', ')}`);
if (o.jobs) alone('jobs', '--jobs takes nothing else');
if (o['job-add'] !== undefined) alone('job-add', '--job-add takes the owner\'s words in quotes, --repo, --priority, --after and --why', ['repo', 'priority', 'after', 'why']);
for (const k of ['job-done', 'job-drop']) {
  const extra = Object.keys(o).find((x) => o[k] !== undefined && o[x] !== undefined && x !== k);
  if (extra) fail(`--${k} takes the job and one text in quotes: --${extra} is another command. Nothing was changed`);
}
if (o.after !== undefined && o['job-add'] === undefined) fail('--after goes only with --job-add');
if (o.worker !== undefined) o.job === undefined ? fail('--worker goes only with --job <id>') : alone('job', '--job <id> --worker <name> takes nothing else', ['worker']);
else if (o.job !== undefined && (o.name === undefined || (o.repo === undefined && o.adopt === undefined))) fail('--job goes on a start (--repo … --name …) or --adopt, or with --worker <name> for one that runs already');
const jobCmd = o.jobs || o.worker !== undefined || ['job-add', 'job-done', 'job-drop'].some((k) => o[k] !== undefined);
if (o['respawn-all']) alone('respawn-all', '--respawn-all takes nothing else');
if (o.sweep) alone('sweep', '--sweep takes only --dry-run', ['dry-run']);
if (o.deps) alone('deps', '--deps takes nothing else');
if (o.fresh !== undefined) alone('fresh', '--fresh takes only the worker name and --model <tier> (#1185) with --why "<reason>", or --keep-tools "<why>" (#1278)', ['model', 'why', 'keep-tools']);
if (o['after-merge'] !== undefined) alone('after-merge', '--after-merge takes only the worker name');
for (const k of ['ship-ask', 'hold', 'rule-set']) {
  const extra = Object.keys(o).find((x) => o[k] !== undefined && o[x] !== undefined && x !== k && !(k === 'ship-ask' && x === 'repo'));
  if (extra) fail(`--${k} goes on a run of its own: --${extra} is another command. Nothing was changed`);
}
if (o.ready) alone('ready', '--ready takes nothing else');
if (o.teammates) alone('teammates', '--teammates takes nothing else');
if (o.teammate !== undefined) alone('teammate', '--teammate takes only the worker name');
if (o.ship) alone('ship', '--ship takes no names: it reads the owner\'s own typed order');
const shipCmd = o['ship-ask'] !== undefined || o.hold !== undefined || o.ready || o.ship || o.teammate !== undefined || o.teammates || o['rule-set'] !== undefined;
if (o.tag !== undefined && o.go === undefined) fail('--tag goes only with --go <worker> <commit>: nothing was changed');
if (o.send !== undefined && (o.go === undefined || o.tag !== undefined)) fail('--send goes only with --go <worker> <reviewed head> --deploys …: nothing was changed');
if (o.send !== undefined && (!o.send.trim() || /[<>\p{C}\p{Zl}\p{Zp}]/u.test(o.send))) fail('--send takes the merge rule the go line names, in one line, as in --send "the repo\'s own rule: squash merge": nothing was changed');
if (o.seen !== undefined && (o.go === undefined || o.tag !== undefined || ![undefined, SHIP].includes(o.deploys) || !o.seen.trim() || /\p{C}/u.test(o.seen) || o.seen.length > 500)) fail('--seen goes only with --go <worker> <reviewed head> --deploys ship, and says in one line of up to 500 characters why each thing it showed is inside what the owner was told: nothing was changed');
if (o.kind !== undefined && (o.report === undefined || !KINDS.includes(o.kind))) fail(`--kind goes only with --report, and is one of ${KINDS.join(', ')}: nothing was sent`);
// #1400: --no-qa takes its one-line reason as the word after it, at a start, --adopt or --pr, checked as --why is. A leading
// - would read as an option in the start --fresh prints, so every one is cut.
if (o['no-qa'] && shapeOf(positionals[0] ?? '')) fail(`--no-qa holds ${shapeOf(positionals[0])}: give the reason without it`);
const noQa = o['no-qa'] ? oneLine(stripPrivate(positionals[0] ?? '')).replace(/^[-\s]+/, '').slice(0, 300) : '';
if (o['no-qa'] && !noQa) fail('--no-qa takes a one-line reason as the word after it: nothing was changed');
if (o['no-qa'] && o.pr === undefined && (o.name === undefined || o.bind !== undefined)) fail('--no-qa "<reason>" goes on a start, --adopt or --pr <worker>: nothing was changed');
if (o['qa-for'] !== undefined && (o.name === undefined || o.bind !== undefined)) fail('--qa-for <worker> goes on the start of a --role qa worker: nothing was changed');
for (const k of ['pr', 'land']) if (o[k] !== undefined && !(k === 'pr' && o['no-qa'] && positionals.length === 1 && Object.keys(o).every((x) => o[x] === undefined || x === 'pr' || x === 'no-qa'))) alone(k, `--${k} takes only the worker name`);
if (o.deploys !== undefined && o.go === undefined) fail('--deploys goes only with --go <worker> <reviewed head>: nothing was changed');
// #864, the master's review of #903: --go with --scope was dropped (the --scope run exits before --go is read).
if (o.go !== undefined) {
  const extra = Object.keys(o).filter((k) => o[k] !== undefined && k !== 'go' && k !== 'deploys' && k !== 'tag' && k !== 'send' && k !== 'seen');
  if (extra.length) fail(`--go takes only the worker, the reviewed head and --deploys: --${extra[0]} goes on a run of its own. Nothing was changed`);
}
// The master skill's allowed-tools match a command's first option: one that asks never runs behind an unasked one.
{
  const rides = ridesUnasked(process.argv.slice(2), o);
  if (rides) fail(`--${rides} goes on a run of its own, as the first option: behind another command it would run without the question it asks. Nothing was changed`);
}
// #1364: any session may read the rule, so this runs before the master's own check.
if (o.rule !== undefined) {
  alone('rule', '--rule takes only the repo folder');
  try {
    process.stdout.write(showRule(D, o.rule));
  } catch (err) {
    fail(err.message.split('\n')[0]);
  }
  process.exit(0);
}
// The sweep (#476): every Claude Code worktree of the registered repos, the clean, merged, idle ones removed (their
// branches kept), the rest named with why. --deps: node_modules cloned into this worktree from the main clone when
// the lockfiles match (APFS copy-on-write). Both are lib/worktrees.mjs's, here so the master and workers have one CLI.
if (o.sweep || o.deps) {
  try {
    const repos = o.sweep ? registeredRepos() : [];
    if (o.sweep && !repos.length) fail('no registered repos to sweep (broker.json lists none)');
    process.stdout.write(o.deps ? depsText(cloneDeps(CWD)) : sweepText(sweep(repos, { dryRun: o['dry-run'], read: () => readLive(CFG), workers: readRegistry().workers ?? [] }), o['dry-run']));
  } catch (err) {
    fail(err.message.split('\n')[0]);
  }
  process.exit(0);
}
// Only --wake, --ask, --approve, --approved, --go, --report and --missed-done take words that are no option's value.
if (positionals.length && !shipCmd && !jobCmd && !(o['no-qa'] && positionals.length === 1) && o.wake === undefined && o.ask === undefined && o.approve === undefined && o.approved === undefined && o.go === undefined && o.report === undefined && o['missed-done'] === undefined) fail(`unexpected argument "${positionals[0].slice(0, 40)}": only --wake <name> "<message>", --ask <worker> "<question>" ["<choice>"…], --approve <worker> <id> allow|deny, --approved <worker> <id>, --go <worker> <reviewed head> --deploys no|<id>|full-control, --report <worker> "<report>" and --missed-done <worker> <id> take one`);
// #572: the inbox commands are one each: --inbox <name> reads, --report <worker> writes the master's, --nudge <worker> wakes.
const boxCmds = ['inbox', 'report', 'nudge', 'missed-done'].filter((k) => o[k] !== undefined);
if (boxCmds.length) {
  const extra = Object.keys(o).filter((k) => o[k] !== undefined && k !== boxCmds[0] && !(k === 'kind' && boxCmds[0] === 'report'));
  if (extra.length) fail(`--${boxCmds[0]} goes on a run of its own: --${extra[0]} is another command`);
}
const master = !shipCmd && !jobCmd && o.pr === undefined && o.land === undefined && o.trust === undefined && o['after-merge'] === undefined && !boxCmds.length && !o['master-settings'] && !o.end && !o.bind && !o.who && o.wake === undefined && o.ask === undefined && o.approve === undefined && o.approved === undefined && o.go === undefined && !o.pending && !o.reported && !o.scope && !o.rebrief && !o.rethread && !o['dry-run'] && !o['respawn-all'] && !o['session-master'] && o.takeover === undefined;
// owns must name files: the pane's ON SCOPE strip reads only tokens with a slash, a wildcard or a file
// extension (lib/globs.mjs pathy), so prose alone ("blog repo") left it blind (owner 2026-11-03).
// No --owns means the whole clone.
// #800: a refusal never echoes a credential-shaped text back, only its shape's name (as the success lines do).
const shown80 = (s) => (shapeOf(s) ? `a text holding ${shapeOf(s)}` : `"${s.slice(0, 80)}"`);
const ownsOf = (v) => {
  const s = v?.trim() || '**';
  if (!s.split(/[\s,]+/).some(pathy)) fail(`--owns ${shown80(s)} names no files: give globs such as "src/**" or "/abs/repo/**" (prose alone is not checked)`);
  return s;
};
// --shares: files more than one worker adds its own entries to (a locale catalog, a changelog), so no merge order is
// forced on them (2026-11-17). Globs, as --owns; none given is none.
const sharesOf = (v) => {
  const s = v?.trim();
  if (!s) return undefined;
  if (!s.split(/[\s,]+/).every(pathy)) fail(`--shares ${shown80(s)} must be globs only, such as "messages/*.json CHANGELOG.md"`);
  return s;
};
// The repo's tracked test files that test an owned source file but fall outside owns: the same base name less
// .test/.spec (tabs/orders-tab.test.tsx tests orders-tab.tsx), or any file under __tests__. Named so the master
// widens --owns before the worker meets them (2026-11-17: owns gave a feature's folders and missed two of its tests
// kept elsewhere); never widened here.
const TEST_FILE = /(?:^|\/)(?:__tests__\/.+|[^/]+\.(?:test|spec)\.[^/]+)$/;
// `from`: the globs whose files' tests are meant, when fewer than `owns` (#1122: a start's --owns, not its --shares).
function unownedTests(repoDir, owns, from = owns) {
  const files = quiet(() => git(['-C', repoDir, 'ls-files', '-z'], true).split('\0').filter(Boolean), []);
  const match = ownsMatcher(globsOf(owns));
  const owned = (f) => match(f) || match(join(repoDir, f));
  const stem = (f) => basename(f).replace(/\.(?:test|spec)(?=\.)/, '').replace(/\.[^.]+$/, '');
  const source = ownsMatcher(globsOf(from));
  const stems = new Set(files.filter((f) => (source(f) || source(join(repoDir, f))) && !TEST_FILE.test(f)).map(stem));
  return files.filter((f) => TEST_FILE.test(f) && !owned(f) && stems.has(stem(f)));
}
// #1167: the model tiers a start's --model is picked from (the master skill's Model paragraph says the same).
const MODEL_TIERS = 'haiku: mechanical, small, low-risk (a version bump, docs only, a rename, a data move); sonnet: a normal code change; opus: the riskiest rows (approvals, guards, auth, money, spawn or kill, locks, migrations, data deletes) or a PR that went back twice; fable: the hardest work (a wide or cross-module design, a subtle race, a rewrite, or opus failed twice)';
// #1167 item 6: a start owns the tests of its owned files itself (before, only warned, so the master widened by
// --scope about 8 times a day). Returns what was added; o.owns and the brief carry it.
const widenTests = (repoDir) => {
  // A name owns would read as more than that file (a space or comma splits it, a wildcard widens it) is left out.
  const added = unownedTests(repoDir, scopeGlobs(o), globsOf(o.owns)).filter((f) => /^[^\s,*?]+$/.test(f));
  if (added.length) o.owns = `${o.owns},${added.join(',')}`;
  return added;
};
// The start line's note: the tests added, and the folders whose new files a /** glob already owns.
const ownedLine = (added, owns) => {
  const dirs = globsOf(owns).split(' ').filter((g) => g.endsWith('/**') && g.length > 3).map((g) => g.slice(0, -2));
  return `${added.length ? ` Owned too, as tests of owned files: ${added.slice(0, 10).join(', ')}${added.length > 10 ? ` and ${added.length - 10} more` : ''}.` : ''}${dirs.length ? ` New files under ${dirs.slice(0, 5).join(', ')}${dirs.length > 5 ? ` and ${dirs.length - 5} more` : ''} are owned by its /** globs.` : ''}`;
};
// The tests of the worker's owned files (its --owns, never its --shares: a shared file's test stays shared work) that
// neither list holds.
const testsLine = (repoDir, w) => {
  const t = unownedTests(repoDir, scopeGlobs(w), globsOf(w.owns));
  return t.length ? ` Tests of owned files not owned: ${t.slice(0, 10).join(', ')}${t.length > 10 ? ` and ${t.length - 10} more` : ''}; widen with --scope.` : '';
};
// Workers in one repo share its local services (2026-11-17: two workers in one web repo met each other's seed data,
// port and login rate limit, and one took the other's failing test for a bug). The others registered on repoDir.
const SHARED = "you share its local services: the database, seed files, ports and login rate limits. Run your server on a port of your own, rerun a failing test alone once before you call it a bug, and keep each migration additive and safe while another worker's server runs";
// #979: the line and the Tell messages are for a repo that has local services; a repo without them (onscope itself) got
// one SendMessage per peer for nothing. A few file checks: a compose file, an .env* naming a database, redis or port,
// or a package.json script that starts a server.
const hasServices = (repoDir) => quiet(() => {
  const names = readdirSync(repoDir);
  if (names.some((n) => /^(?:docker-)?compose(?:\.[\w-]+)?\.ya?ml$/i.test(n))) return true;
  // One unreadable entry (a .env.d/ folder) must not hide the other signs.
  if (names.some((n) => /^\.env(?:\..+)?$/.test(n) && quiet(() => /^\s*(?:export\s+)?(?:DATABASE_URL|REDIS_URL|PORT)\s*=/m.test(readFileSync(join(repoDir, n), 'utf8')), false))) return true;
  const scripts = quiet(() => readJson(join(repoDir, 'package.json'))?.scripts, {}) ?? {};
  return Object.entries(scripts).some(([k, v]) => /^(?:dev|start|serve|server)(?::|$)/.test(k) && typeof v === 'string' && v.trim() !== '');
}, false);
const peersOf = (ws, repoDir, self) => {
  if (typeof repoDir !== 'string') return []; // an old registry entry without repoPath
  if (!hasServices(repoDir)) return [];
  const here = real(repoDir);
  return ws.filter((w) => w.name !== self && typeof w.repoPath === 'string' && real(w.repoPath) === here);
};
const peersLine = (p) => {
  return p.length ? `**Shared repo:** ${p.map((w) => w.name).join(', ')} ${p.length > 1 ? 'work' : 'works'} in this repo too, so ${SHARED}.` : '';
};
const LIST_FILE = /\.(json|md|ya?ml|toml|txt|csv|po|arb|xml|strings)$/i;
const sharesLine = (shares) => (shares ? `**Files you share:** ${shares}. Other workers add to these too: add only your own entries (keys, lines), never edit or remove another's, and on a rebase conflict keep both sides' entries${shares.split(/[\s,]+/).filter(Boolean).every((g) => LIST_FILE.test(g)) ? '' : ". In a code file this is by function instead: edit only the functions your brief names (none named: your own entries), and on a conflict in the other's function take theirs, so no function ends up twice"}.` : '');
// The line the master sends each earlier worker in the repo, as --rebrief prints its own.
async function tellPeers(peers, name) {
  peers = peers.filter((w) => w.kind !== 'headless'); // it hears nothing once started
  if (!peers.length) return '';
  const { of, blind, running } = await liveOf(readRegistry().workers ?? []);
  return peers.map((w) => {
    const s = of(w);
    // #512: a message starts a turn, so a worker whose turn ended (idle, or waiting for input: master-start.mjs turnEnded)
    // is not told: each new worker in its repo woke it for nothing. It hears it with the next thing it is sent, or reads
    // it in a rebriefed brief. One waiting on a permission dialog is mid-turn and is told.
    if (turnEnded(s)) return ` ${w.name} works in this repo too but is ${s.status}, so it was not told (a message would wake it): add it to the next message you send ${w.name}, or run --rebrief ${w.name} then.`;
    return s
      ? ` Tell ${w.name} with SendMessage to "${sendTo(s, running)}": ${name} now works in your repo too, so ${SHARED}.`
      : ` ${w.name} works in this repo too but has no live session${blind}: run --rebrief ${w.name}, so it reads that it shares the repo when it resumes.`;
  }).join('');
}
// The brief from brief.md. A "**Done-check:** {{check}}." or "**Out of scope:** {{outOfScope}}." part
// whose value is not given is left out, and so is the line when nothing else is on it: each is printed
// only when known.
// #572: brief.md's {{inbox}} line.
const inboxBrief = (name) => `**Inbox (#572):** the master's messages, go lines and answers wait in your inbox until you read them, so a wake or a SendMessage from the master is only a nudge. Read it first, with ${inboxLine(name)}, when you start or are woken, and whenever a message says one waits; it prints each unread message once and marks it read. Send your report there too, with ${reportLine(name)} (or - to read it from stdin), then nudge the master with the SendMessage line it prints, if it prints one.`;
// #1432: --rebrief keeps the start's destination, Done-check and Out of scope words, which a later message of the master
// may have replaced. The brief names those messages by id, never their words (they could hold a secret, #602). Only
// MASTER_NAME, which every --wake writes, gives orders: the watches' rows (quoted GitHub text) and the pane's (an answer
// may be withdrawn or replaced later) are not named. --end moves a box to inbox/ended, --fresh too, where a name alone
// does not show whose it was: one that holds orders is named, not claimed. Each file is read apart, and one that cannot
// be read is said and hides no other. '' when there is nothing to say.
function newerOrders(name) {
  const row = `"from":"${MASTER_NAME}"`;
  const dir = join(D, 'inbox', 'ended');
  const unread = [];
  const tryRead = (what, fn, none) => {
    try {
      return fn();
    } catch (err) {
      unread.push(`${what} (${String(err.message).split('\n')[0].slice(0, 160)})`);
      return none;
    }
  };
  const file = inboxFile(D, name);
  const ids = tryRead(file, () => inboxMessages(D, name).filter((m) => m.from === MASTER_NAME).map((m) => m.id), []);
  const ended = tryRead(dir, () => (existsSync(dir) ? readdirSync(dir) : []), [])
    .filter((f) => f.startsWith(`${name}-`) && /^\d+\.jsonl$/.test(f.slice(name.length + 1))).sort().map((f) => join(dir, f))
    .filter((f) => tryRead(f, () => readFileSync(f, 'utf8').includes(row), false));
  const parts = [
    ids.length && `the lines above keep the start's words. Your master's messages up to this brief, oldest first: ${ids.join(', ')}. Where one of them changes the "at your start" destination, the Done-check or the Out of scope line, the message wins, and a later one wins over an earlier one. Read them all again, read ones too, with \`grep -F '${row}' ${quote(file)}\`; one it prints that is newer than those named here is an order too, and wins the same way. The owner's answers are not listed here: they are in your thread and your inbox.`,
    ended.length && `If you were restarted fresh, the ${row} messages to your earlier session win over the start's words the same way: they are in the inbox set aside then (a worker that had your name before you may have left one too: go by its dates and your thread): ${ended.join(', ')}.`,
    unread.length && `Could not be read, so an order there may have replaced the lines above: ${unread.join('; ')}. Ask the master which of its messages win before you rely on them.`,
  ].filter(Boolean);
  return parts.length ? `**Newer orders (#1432):** ${parts.join(' ')}` : '';
}
// Who the brief names as the worker's master: the one master by its fixed name, or the recorded session that started it
// (`sid`, docs/design/any-session.md) by its id, and by its name now when it has one of its own. Such a session has no
// pane, and may end or be renamed, so the brief says where a report waits when the name reaches nobody.
function briefMaster(sid) {
  if (!recorded(sid)) return { master: `"${MASTER_NAME}"`, masterLine: `Your master is the session "${MASTER_NAME}", a fixed name that survives a master restart; the owner watches you in its pane.` };
  const live = liveSessions(CFG);
  const name = ownName(live, sid);
  return {
    master: name ? `"${name}"` : 'the session that started you',
    masterLine: `Your master is the interactive session that started you, ${name ? `"${name}" now, ` : ''}session id ${sid}. It is not "${MASTER_NAME}", though inbox and wake texts use that name for it: send "${MASTER_NAME}" nothing unless --report names it. It has no pane: where a rule says the pane, the owner answers in that session's chat. Send it a SendMessage only when --report prints one: it prints none when that session has no name of its own in plain Latin letters and digits (a Thai name is one), and then you send nothing. Your report is not lost when no nudge goes or the name reaches nobody: it waits in that session's inbox, so send it to no other session and go on with what needs no answer.`,
  };
}
const render = (template, fill) => template.split('\n').flatMap((l) => {
  const out = l.replace(/\*\*[^*\n]+:\*\* \{\{(check|outOfScope)\}\}\. ?/g, (m, k) => (fill[k] ? m : '')).replace(/\{\{(\w+)\}\}/g, (_, k) => fill[k] ?? '');
  return /\{\{(check|outOfScope|newer|skills|role|peers|shares|inbox|mods|asks|record|off|ship)\}\}/.test(l) && !out.trim() ? [] : [out.trimEnd()];
}).join('\n');

// Read by --rebrief too, which runs above the start code, so they stand here.
const declared = (h) => (typeof h === 'string' || Array.isArray(h) ? h.length > 0 : !!h && typeof h === 'object' && Object.keys(h).length > 0);
const manifest = (dir) => quiet(() => readJson(join(dir, '.claude-plugin', 'plugin.json')), {}) ?? {};
const hasMcp = (dir) => typeof dir === 'string' && (existsSync(join(dir, '.mcp.json')) || declared(manifest(dir).mcpServers));
// A missing file or folder is no error; any other one is said once, with what it leaves on, and the start goes on.
const saidUnread = new Set();
function readOr(path, read, fallback, stays) {
  try {
    return read(path);
  } catch (err) {
    if (err.code !== 'ENOENT' && !saidUnread.has(path)) {
      saidUnread.add(path);
      process.stderr.write(`onscope worker: ${path} could not be read (${err.code ?? String(err.message).split('\n')[0].slice(0, 160)}): ${stays}.\n`);
    }
    return fallback;
  }
}
// The brief's line for a worker started with its tools off (#1278).
const toolsLine = (name) => `**Off for this worker (#1278):** claude.ai connectors and synced skills, the user's MCP servers, Claude in Chrome, artifacts and workflows. Need one: ask the master in your report for \`worker.mjs --fresh ${name} --keep-tools "<why>"\` (write your handoff first). Read code by symbol, in narrow ranges.`;

// A worker whose files take in a plugin's mods/ or hooks/ folder is told to use Claude Code's plugin-authoring skill for
// them, a role or not (owner 2026-11-25). A plugin is a folder holding .claude-plugin/plugin.json, the root or a nested
// one (plugins/<name>/), so a React app's src/hooks/ is none. Its files count when what the worker owns or shares
// matches a tracked one there or a file a new mod or hook would be (`**`, `plugins/demo/**` before demo has hooks/), or
// a glob names that folder (a new mods/theme.tsx), read relative or under repoDir as unownedTests reads it. owns with
// no file in it is the whole clone, as ownsOf's default.
const MANIFEST = /(?:^|\/)\.claude-plugin\/plugin\.json$/;
const NEW_FILES = ['hooks.json', 'x.tsx', 'x.ts', 'x.mjs', 'x.js'];
function modsLine(owns, shares, repoDir) {
  if (typeof repoDir !== 'string') return ''; // an old registry entry without repoPath
  const files = quiet(() => git(['-C', repoDir, 'ls-files', '-z'], true).split('\0').filter(Boolean), []);
  const parts = files.filter((f) => MANIFEST.test(f)).flatMap((f) => ['mods/', 'hooks/'].map((d) => f.slice(0, -'.claude-plugin/plugin.json'.length) + d));
  if (!parts.length) return '';
  const globs = globsOf(owns) ? [globsOf(owns), globsOf(shares)].filter(Boolean).join(' ') : '**';
  const match = ownsMatcher(globs);
  const named = globs.split(' ').map((g) => (g.startsWith(`${repoDir}/`) ? g.slice(repoDir.length + 1) : g));
  const inside = [...files.filter((f) => parts.some((d) => f.startsWith(d))), ...parts.flatMap((d) => NEW_FILES.map((n) => d + n))];
  const touches = named.some((g) => parts.some((d) => g.startsWith(d))) || inside.some((f) => match(f) || match(join(repoDir, f)));
  return touches ? "**Mods and hooks:** your files take in a plugin's `mods/` or `hooks/` folder. Before your first edit there, invoke the `plugin-authoring` skill with the Skill tool and follow it for those files, with a role or without; name it in your report." : '';
}
// Workers reached only for the skills the brief made them think of, so the brief names the installed skills
// that fit the repo's stack, matched as the recommend catalog's triggers are (root files, package.json
// dependencies), plus the stack names the catalog does not list. Only skills installed for this user or this
// repo, and not turned off, are named; nothing is installed or offered here (that is the recommend skill's).
// ALIAS and MIGRATIONS stand in for catalog triggers the catalog does not list yet; they belong there.
const ALIAS = { nuxt: 'vue', expo: 'react', 'react-native': 'react', '@prisma/client': 'prisma', 'drizzle-kit': 'drizzle-orm' };
const APP_DEPS = ['next', 'react', 'vue', 'svelte', 'astro', 'electron', 'express', 'fastify'];
const MONO = ['apps', 'packages', 'services'];
const MANIFESTS = ['go.mod', 'package.json', 'pubspec.yaml'];
const MIGRATIONS = ['migrations', 'db/migrations', 'prisma/migrations', 'supabase/migrations', 'drizzle'];
// A file or folder that cannot be read counts as not there (quiet): a brief is never held up by it.
const isDir = (p) => quiet(() => statSync(p).isDirectory(), false);
const skillDirs = (dir) => quiet(() => readdirSync(dir).filter((n) => existsSync(join(dir, n, 'SKILL.md'))), []);
// The plugins installed for this user or this repo, and `on(id)`: the entry of one that loads in repoDir, or nothing.
function pluginsFor(repoDir) {
  const plugins = quiet(() => readJson(join(CFG, 'plugins', 'installed_plugins.json'))?.plugins, {});
  // Turned off (enabledPlugins id: false) where Claude Code reads it: the repo's settings.local.json, then its
  // settings.json, then the user's, the first that names it deciding (#801: a local-only off used to read as on).
  const off = (id) => [join(repoDir, '.claude', 'settings.local.json'), join(repoDir, '.claude', 'settings.json'), join(CFG, 'settings.json')].map((f) => quiet(() => readJson(f)?.enabledPlugins?.[id], null)).find((v) => typeof v === 'boolean') === false;
  const here = real(repoDir);
  const on = (id) => !off(id) && (Array.isArray(plugins[id]) ? plugins[id] : []).find((e) => ['user', 'managed'].includes(e?.scope) || (typeof e?.projectPath === 'string' && real(e.projectPath) === here));
  return { plugins, on };
}
// A role's connection points (lib/role.mjs) for a worker in repoDir; throws with the reason when none can be read.
// An old role name (qa-web, dev-app, po-pm…; an entry started before the merge too) is read as its merged role, with
// the surface it named and a note (lib/role.mjs RENAMED); `surfaces` adds to it (--rebrief keeps an entry's).
// A machine with only the old plugin still installed (not yet moved) reads that one, with a note to move.
function roleFor(role, repoDir, surfaces = []) {
  const { plugins, on } = pluginsFor(repoDir);
  const n = renamedRole(role);
  let found;
  try {
    found = findRole(n.role, plugins, on);
  } catch (err) {
    if (!n.note) throw err;
    try {
      found = findRole(role, plugins, on);
    } catch {
      throw err;
    }
    const old = readRole(found, repoDir);
    return { ...old, surfaces: [], notes: [`role ${role} is now role ${n.role}: read from the old ${role} plugin still installed; install ${n.role}@onscope and uninstall ${role}@onscope`, ...old.notes] };
  }
  const r = readRole(found, repoDir);
  return { ...r, surfaces: [...new Set([...surfaces, ...(n.surface ? [n.surface] : [])])], notes: n.note ? [n.note, ...r.notes] : r.notes };
}
// Role names in order (the lead first), old names of one merged role read once as one role with each surface (--role
// qa-web,qa-cli; a pre-merge entry's qa-web lead and qa-cli helper); `leadSurfaces` join the lead's. A group read from
// an old plugin still installed (roleFor's fallback) reads its other names as their own roles. `bad(name, err)` gives
// what a name that cannot be read becomes: it fails or throws, or returns null to leave the name out.
function readRoles(names, repoDir, leadSurfaces, bad) {
  const groups = new Map();
  for (const name of names) {
    const n = renamedRole(name);
    const g = groups.get(n.role) ?? { names: [], surfaces: groups.size ? [] : [...leadSurfaces], notes: [] };
    g.names.push(name);
    if (n.surface) g.surfaces.push(n.surface);
    if (n.note) g.notes.push(n.note);
    groups.set(n.role, g);
  }
  const one = (name, surfaces) => {
    try {
      return roleFor(name, repoDir, surfaces);
    } catch (err) {
      return bad(name, err);
    }
  };
  return [...groups].flatMap(([r, g]) => {
    // A name left out (bad gave null) passes the group to its next name: with only dev-backend's old plugin installed,
    // a fit of app and backend still reads dev-backend.
    let read = null;
    let i = 0;
    while (!read && i < g.names.length) read = one(g.names[i++], g.surfaces);
    if (!read) return [];
    // Read from the merged plugin: each old name's note once; from an old plugin still installed, its own note.
    if (read.role === r) return [{ ...read, notes: [...new Set([...g.notes, ...read.notes])] }];
    return [read, ...g.names.slice(i).flatMap((n) => one(n, []) ?? [])];
  });
}
// What the start says of a role: the plugin, the points it took and the notes (a point skipped as newer, a skill left out).
const rolePoints = (r) => Object.keys(POINTS).filter((k) => r[k]);
const roleSummary = (r) => r ? { name: r.role, plugin: r.plugin, version: r.version, points: rolePoints(r), notes: r.notes } : undefined;
// A helper with a note (an old name read as its merged role, #1122) is said after the lead.
const roleLine = (r, hs = []) => {
  if (!r) return '';
  const points = rolePoints(r);
  return ` Role ${r.role} from ${r.plugin}${r.version ? ` ${r.version}` : ''}: ${points.length ? points.join(', ') : 'no point this onscope reads'}${r.notes.length ? `; note: ${r.notes.join('; ')}` : ''}.${hs.filter((h) => h.notes?.length).map((h) => ` Helper role ${h.role}: note: ${h.notes.join('; ')}.`).join('')}`;
};
// The names an entry keeps for a helper: the old names that stood for its surfaces (dev + web -> dev-web), so
// --rebrief and --fresh read the surfaces back (#1122); a helper with none keeps its own name.
const helperNames = (r) => {
  const olds = Object.keys(RENAMED).filter((k) => RENAMED[k][0] === r.role && r.surfaces?.includes(RENAMED[k][1]));
  return olds.length ? olds : [r.role];
};
// What a start without --role says of the roles that fit its repo (fitRoles): the master sees the pick, which the brief
// alone hid (#381), and can give the role's rules and review questions with --role; its done-check is in the brief
// either way (#933). Several (a monorepo): --role would keep only one of them, so the line says so.
const fittedLine = (roles) => {
  if (!roles.length) return '';
  const what = roles.map((r) => `${r.role} (${r.why})`).join(', ');
  const checks = roles.filter((r) => r.doneCheck && !r.doneCheck.notApplicable).map((r) => r.role);
  const say = ` ${roles.length > 1 ? 'Roles that fit' : 'Role that fits'} this repo: ${what}; its brief says to invoke ${roles.flatMap((r) => r.brief.skills).join(', ')} before the first edit${checks.length ? ` and gives the role done-check of ${checks.join(', ')}` : ''}.`;
  return roles.length > 1
    ? `${say} A start with --role keeps one role's skills and drops the others: for each role's rules and review questions, start one worker per role, each owning that role's part.`
    : `${say} Its rules and review questions come only with --role ${roles[0].role} at the start.`;
};
// #934: onscope:git is named only where its standard is more than the brief's short form: a release. Said on the
// invokeLine form, so --go reads it back as a skill the brief named (namedRoleSkills) and warns when it was skipped.
const gitLine = (branch) => (/^release\//.test(branch ?? '') ? ` This is a release worker: besides any role skill above, ${invokeLine(['onscope:git'])} It holds the release steps (version, tag, notes).` : '');
// A role worker's line names only its own role's skills: `roleId` (the role plugin's id, '' when its role could not be
// read) limits the catalogs read to onscope's and that plugin's, so a web worker is not handed a server plugin's skills
// (2026-11-17). Without a role, every role plugin loading here is read.
// What a repo holds, read once for its skills and its role: its stacks (a monorepo keeps them one level down, as
// apps/web/package.json, services/api/go.mod: the root, each folder in apps/, packages/ and services/, and any
// first-level folder holding a manifest are read, merged), their file names and package.json dependencies.
// `owns` (#919): only the stacks the task's --owns globs reach (reachedStacks), when it names files.
function repoFacts(repoDir, owns) {
  const list = (d) => quiet(() => readdirSync(d, { withFileTypes: true }), []);
  const sub = (d) => list(d).filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules').map((e) => join(d, e.name));
  const all = [repoDir, ...sub(repoDir).flatMap((d) => (MONO.includes(basename(d)) ? sub(d) : MANIFESTS.some((m) => existsSync(join(d, m))) ? [d] : []))];
  const rel = (d) => (d === repoDir ? '' : d.slice(repoDir.length + 1));
  const reached = reachedStacks(all.map(rel), owns, repoDir);
  const stacks = reached ? all.filter((d) => reached.has(rel(d))) : all;
  const files = new Set(stacks.flatMap((d) => list(d).map((e) => e.name.toLowerCase())));
  const pkgNames = stacks.flatMap((d) => {
    const pkg = quiet(() => readJson(join(d, 'package.json')), {});
    return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  });
  return { stacks, files, pkgNames, deps: new Set([...pkgNames, ...pkgNames.map((d) => ALIAS[d]).filter(Boolean)]) };
}
// The roles that fit a repo by what it holds, in this order (onscope 2026-11-19): briefs that only named a role were
// never followed (its skill invoked 0 times in 16 briefs), so a start without --role names the installed role that
// fits as a skill to invoke first. An app, a web frontend and a server can share one monorepo, so each that fits is
// named; CI or infra files make dev-ops the role only where none of the three fits, since most repos have CI.
// 2026-12-08: the three are surfaces of one dev role; each that fits is named as a surface in play in its brief line.
const ROLE_FIT = [
  ['app', 'a Flutter, React Native or Swift app', ({ files, pkgNames }) => files.has('pubspec.yaml') || [...files].some((f) => f.endsWith('.xcodeproj') || f.endsWith('.xcworkspace')) || pkgNames.some((d) => d === 'react-native' || d === 'expo')],
  ['web', 'a web frontend', ({ pkgNames }) => pkgNames.some((d) => ['next', 'nuxt', 'vue', 'svelte', '@sveltejs/kit', 'astro', 'vite', '@angular/core', 'solid-js', 'react-dom', '@remix-run/react'].includes(d))],
  ['backend', 'a server', ({ files, pkgNames }) => ['go.mod', 'manage.py', 'composer.json', 'gemfile'].some((f) => files.has(f)) || pkgNames.some((d) => ['express', 'fastify', 'koa', 'hono', '@nestjs/core', '@hapi/hapi'].includes(d))],
];
// A CI workflow alone is no fit: libraries, CLIs and plugins have one too, and their work is not deploys.
const OPS_FIT = ['dev-ops', 'infra files', ({ files }) => ['dockerfile', 'docker-compose.yml', 'compose.yaml'].some((f) => files.has(f)) || [...files].some((f) => f.endsWith('.tf'))];
// #919: the app, web and server roles fit by the stacks the task's --owns reaches, so a server-only task is no web
// worker and a docs-only one fits none of them; dev-ops stays the fallback by what the whole repo holds.
function fitRoles(repoDir, owns) {
  if (typeof repoDir !== 'string') return [];
  const facts = { ...repoFacts(repoDir, typeof owns === 'string' ? owns : undefined), repoDir };
  const fit = ROLE_FIT.filter(([, , has]) => has(facts));
  // Only a role whose plugin is installed and on here, with a skill to invoke; one that cannot be read is left out.
  const got = (name, why, surfaces) => quiet(() => [{ ...roleFor(name, repoDir, surfaces), why }], []).filter((r) => r.brief?.skills.length);
  // Each surface that fits is read by its old name (dev-web…), so a machine with only the old dev plugins still fits
  // them (roleFor's fallback); with dev installed they read as one dev role with each surface.
  if (fit.length) {
    const old = (surface) => Object.keys(RENAMED).find((k) => RENAMED[k][0] === 'dev' && RENAMED[k][1] === surface);
    const why = (r) => (r.role === 'dev' ? fit : fit.filter(([s]) => old(s) === r.role)).map(([, w]) => w).join(' and ');
    return readRoles(fit.map(([s]) => old(s)), repoDir, [], () => null).filter((r) => r.brief?.skills.length).map((r) => ({ ...r, why: why(r) }));
  }
  return [OPS_FIT].filter(([, , has]) => has({ ...repoFacts(repoDir), repoDir })).flatMap(([name, why]) => got(name, why));
}
// A catalog item whose triggers match what the repo holds (a root file, a package.json dependency).
const fitsRepo = (it, { files, deps }) => (it.triggers?.files ?? []).some((f) => files.has(f.toLowerCase())) || (it.triggers?.packages ?? []).some((p) => deps.has(p));
function fitSkills(repoDir, roleId) {
  if (typeof repoDir !== 'string') return ''; // an old registry entry without repoPath
  const { stacks, files, deps } = repoFacts(repoDir);
  const own = new Set([...skillDirs(join(CFG, 'skills')), ...skillDirs(join(repoDir, '.claude', 'skills'))]);
  const { plugins: all } = pluginsFor(repoDir);
  const plugins = roleId === undefined ? all : Object.hasOwn(all, roleId) ? { [roleId]: all[roleId] } : {};
  const pluginOn = loadsIn(all, CFG, repoDir); // the one rule recommend.mjs uses too
  const names = new Set();
  let docs = false;
  // onscope's catalog plus the catalogs of role plugins that load here, as the recommend skill reads them.
  const items = quiet(() => catalogItems(ROOT, plugins, pluginOn).items, []);
  for (const it of items) {
    if (!fitsRepo(it, { files, deps })) continue;
    if (it.install?.plugin) {
      const e = pluginOn(it.install.plugin);
      if (!e) continue;
      if (it.name === 'context7') docs = true; // library docs over MCP: named in the 6b line
      for (const s of typeof e.installPath === 'string' ? skillDirs(join(e.installPath, 'skills')) : []) names.add(s);
    } else {
      for (const s of (it.install?.skills ?? []).map((p) => (p === '.' ? it.name : basename(p)))) if (own.has(s)) names.add(s);
    }
  }
  // With a role, only when a catalog read for it holds the skill: a migrations folder is no web worker's.
  const migrationsFit = roleId === undefined || items.some((it) => (it.install?.skills ?? []).some((p) => basename(p) === 'database-migrations'));
  if (migrationsFit && stacks.some((d) => MIGRATIONS.some((m) => isDir(join(d, m)))) && own.has('database-migrations')) names.add('database-migrations');
  // run ships with Claude Code: named when the repo has an app to launch and watch (owner 2026-11-06).
  if (APP_DEPS.some((d) => deps.has(d)) || [...files].some((f) => /^(playwright\.config\.|dockerfile$|pubspec\.yaml$|main\.go$)/.test(f)) || stacks.some((d) => isDir(join(d, 'cmd')))) names.add('run');
  if (!names.size && !docs) return '';
  // An installed MCP may still be unusable (signed out), so the line does not promise it.
  const api = `**An API you are unsure of** is read from the library's docs${docs ? ' (context7 if it is connected)' : ''} or looked up with the research skill first (rule 6b), never guessed.`;
  return names.size ? `**Skills that fit this repo:** ${[...names].join(', ')}. Use each where it fits.\n${api}` : api;
}

// Any session (docs/design/any-session.md): the Claude Code session file of the claude this command runs under.
// With that claude's command line, the second signal of a headless or background one (master.mjs sessionRefusal), and
// `why` when there is no file to read, so the refusal says the true reason.
function ownInteractive() {
  const proc = masterProcess();
  if (!proc) return { why: 'no claude process is found above this command (a shell outside Claude Code, or ps could not be read)' };
  const live = liveSessions(CFG);
  return { self: live.find((x) => x.pid === proc.pid), argv: proc.argv, proc, live };
}
// Why this is no session to record, or '', and its session file.
function ownRefusal() {
  const own = quiet(() => ownInteractive(), { why: 'the claude process above this command could not be read' });
  // A background session or a worker is said first (its environment); then no process, then what the file says.
  const no = sessionRefusal(process.env, own.self, own.argv);
  return { self: own.self, proc: own.proc, no: own.why && !process.env.CLAUDE_JOB_DIR && !process.env.ONSCOPE_CLAIM ? own.why : no };
}
// Whether `sid` is a recorded session by the one identity rule (inbox.mjs roleOf: the one master first, then a
// registered worker, then a session record), read at each use: a record alone does not say so.
const recorded = (sid) => roleOf(D, sid) === 'session';
// This session's id when worker.mjs --session-master recorded it, else ''. Looked up once, and only where a record
// can be: never in a master (ONSCOPE_MASTER), a worker or a background session, whatever file is there. The session
// file is checked here too, at the read and not only when the record was written: a headless resume of a recorded id
// (`claude -p --resume <id>`) is not that session, nor is one that became the master or a worker since.
// A start the start queue's runner runs for a recorded session has no claude above it: it is its owner by the queue
// file's own entry (lib/start-gate.mjs queuedStart), and by the same identity rule on the owner's id.
let mineIs;
function sessionMine() {
  if (mineIs !== undefined) return mineIs;
  mineIs = '';
  const queued = process.env[QUEUED_VAR] && typeof o.name === 'string' ? quiet(() => queuedStart(o.name), null) : null;
  if (queued?.session === true) return (mineIs = recorded(queued.owner) ? queued.owner : '');
  if (process.env.ONSCOPE_MASTER || process.env.CLAUDE_JOB_DIR || process.env.ONSCOPE_CLAIM || !existsSync(join(D, 'masters'))) return mineIs;
  const { self, no } = ownRefusal();
  if (!no && recorded(self.sessionId)) mineIs = self.sessionId;
  return mineIs;
}
// The master's record as this session reads it: its own when it is a recorded session, else the one master's. So
// --approve proves the owner's yes in this session's transcript, and --go and --land name this session.
const masterRecordFile = () => (sessionMine() ? sessionRecordFile(D, sessionMine()) : join(D, 'master-session.json'));
// The inbox box worker `w` reports to: its own session's when a recorded session started it, else the master's.
const boxOf = (w) => boxOfIn(D, w);
// The one master: started with the master settings, or the recorded desktop master (#591).
function oneMaster() {
  if (process.env.ONSCOPE_MASTER === D) return true;
  const own = ownSession();
  return desktopMaster(quiet(() => readJson(join(D, 'master-session.json'))), own.sid, own.home);
}
// Whether `sid` is a recorded session that no longer runs (it ended, or /clear gave it a new id); each id looked up
// once. What is such a session's (a worker, an ask) is shown to the one master, so nothing is hidden from everybody.
const goneIs = new Map();
let liveNow;
function sessionGone(sid) {
  if (!goneIs.has(sid)) goneIs.set(sid, recorded(sid) && !sessionRuns(liveNow ??= liveSessions(CFG), sid));
  return goneIs.get(sid);
}
// An ask under the name master (--ship-ask, the master's own --ask) is its asker's, the `master` id it carries: a
// recorded session sees and answers its own, every other caller those of no recorded session that still runs.
const askShown = (r) => (sessionMine() ? r.master === sessionMine() : !recorded(r.master) || sessionGone(r.master));
// A start that waits in the start queue is its asker's the same way (--starts, --unqueue, --end, --now). Who this
// session is and which sessions run are read here, before the queue's lock is taken: no ps runs under it.
// The one master's are its own and those of a session that is gone; any other caller's (an unrecorded session, a
// worker) are none.
function startShown() {
  const mine = sessionMine();
  const one = !mine && oneMaster();
  if (one && existsSync(join(D, 'masters'))) liveNow ??= liveSessions(CFG);
  return (e) => (mine ? e.session === true && e.owner === mine : one && (e.session !== true || !recorded(e.owner) || sessionGone(e.owner)));
}
// --takeover [<session id>]: what a recorded session that no longer runs had becomes this session's (or the one master's),
// on the owner's order typed in this chat. That order is read in the transcript, as an approval is: a subagent runs under
// its session's process and cannot be told from it, but it cannot type. With no id, the sessions there are to take over.
function takeover(id) {
  const me = sessionMine() || (oneMaster() ? recordedMaster() : '');
  if (!me) fail(`only a session that hands work to workers takes another's over: ${ownRefusal().no || `run node ${WORKER_SH} --session-master first`}. Nothing was changed`);
  const runs = (sid) => sessionRuns(liveSessions(CFG), sid);
  const all = goneSessions(D, me, runs);
  if (!id) {
    process.stdout.write(all.length ? `${all.map((x) => `${x.id} | ${plain(x.cwd) || '(folder unknown)'} | since ${dayTime(x.at)} | ${plain(hadText(x.had))}`).join('\n')}\nThese sessions no longer run. Tell the owner each one's folder and workers in this chat; on their typed order for one ("take over <first 8 characters>"), run --takeover <session id>\n` : 'no session that ended has work left to take over\n');
    process.exit(0);
  }
  if (!SESSION_ID.test(id)) fail(`${plain(id)} is no session id: --takeover lists them`);
  const x = all.find((y) => y.id === id);
  // Not listed: refused here for good, whatever a later look would say, since no order was read for it (it may end just now).
  if (!x) fail(`${plain(refusal(D, id, me, runs)) || `session ${id} has nothing left to take over, or ended just now: --takeover lists what there is`}. Nothing was changed`);
  const file = transcriptOf(me);
  const said = file ? ownersLast(transcriptEntries(file)) : { why: `no transcript of this session (${me}) under ${join(CFG, 'projects')}` };
  const no = said.why ?? orderRefusal(said.text, said.reply, x, all, knownIds(D));
  if (no) fail(`session ${id} is taken over only on the owner's own order, typed in this chat: ${plain(no)}. Nothing was changed`);
  const order = said.at;
  try {
    const had = takeOver(D, id, me, { runs, by: 'order', order, ...(sessionMine() ? {} : { home: quiet(() => readJson(settingsFile).env.ONSCOPE_CWD) ?? ownSession().home }) });
    process.stdout.write(`took over session ${id}: ${plain(hadText(had))}. They are this session's from now on, and their reports come here: read them with --inbox ${MASTER_BOX}, see --pending, and keep one broker.mjs --watch --once running\n`);
  } catch (err) {
    // The row is the takeover (lib/takeover.mjs): once it is written, a step that failed after it is only late.
    if (takeovers(D).some((m) => m.from === id && m.to === me)) fail(`session ${id} is taken over and its work is this session's, but a step after that failed (${firstWords(err)}): the next worker.mjs command finishes the rest, so run --pending now and do not order it again`);
    fail(`${firstWords(err)}. Nothing was changed`);
  }
  process.exit(0);
}
// The refusal for a waiting start that is not this caller's: who takes it out.
function startTheirs(name, e) {
  const who = e.session !== true ? "the onscope master's start: only the master takes it out or starts it now"
    : !recorded(e.owner) || sessionGone(e.owner) ? `the start of session ${e.owner}, which is gone (it ended, /clear gave it a new id, or it hands no work on any more), so it is not started: a session that takes that one over on the owner's typed order has it then (--takeover ${e.owner}), or the onscope master takes it out (--unqueue ${name})`
      : `the start of session ${e.owner}, which still runs: only that session takes it out or starts it now`;
  return `${name} waits in the start queue as ${who}. Nothing was done; tell the owner in one line`;
}
// What the master is told when it takes a gone session's start out: whose it was, and its command.
const startTaken = (e) => (e?.session === true ? `. It was the start of session ${e.owner}, which is gone. Its command, to run again as the master's: ${commandOf(e)}` : '');
// Whether this command runs in worker `w`'s own session: by its id (the registry's, or the last live one the pane
// listed), or in its worktree; one whose start bound no session yet, as a background or claimed session. A folder is no
// proof for a session that hands work on: a recorded session (by its record, whatever runs it now) or the master whose
// Bash folder is in another's worker's worktree would report and read as that worker, and --approved would spend its yes.
function ownSessionOf(w) {
  const me = ownSession().sid;
  if (me && [w.session, lastLive(lastLiveIds(), w)].includes(me)) return true;
  if (sessionMine() || recorded(me) || oneMaster()) return false;
  if (typeof w.worktree === 'string' && quiet(() => under(CWD, real(w.worktree)), false)) return true;
  return !w.session && Boolean(process.env.CLAUDE_JOB_DIR || process.env.ONSCOPE_CLAIM);
}
// A worker belongs to the session that started it: with several sessions open none acts on another's, the one master on
// none of a recorded session's, and a session on none of the master's. One check for every command, before any runs:
// each option whose value is a registered worker's name (master.mjs namedWorkers: every string option but the listed
// reads and texts, so a new command is refused here until it is classed) is refused unless this session reads that
// worker's box, or is the worker itself on a command a worker runs on its own name (WORKER_OWN). The one
// master may act on a worker whose session no longer runs (ended, or /clear gave it a new id) without a takeover, so
// none is left that no session can end or land; another session takes it over first (--takeover).
// With no session ever recorded (no D/masters) every worker is the master's, and nothing here runs, as before any
// session; the registry is read only for a command that names a worker, and never for a read of the master's inbox.
function ownWorkersOnly() {
  const named = namedWorkers(o).filter((x) => !(x.opt === 'inbox' && x.name === MASTER_BOX));
  if (!named.length || !existsSync(join(D, 'masters'))) return;
  const reg = readRegistry().workers ?? [];
  for (const { opt, name } of named) {
    const w = reg.find((x) => x?.name === name);
    if (!w) continue;
    const box = boxOf(w);
    const mine = sessionMine();
    if (box === (mine ? sessionBox(mine) : MASTER_BOX)) continue;
    if (WORKER_OWN.includes(opt) && ownSessionOf(w)) continue;
    const gone = sessionGone(w.master);
    if (gone && oneMaster()) continue;
    const whose = box === MASTER_BOX ? 'the onscope master started it, and only the master' : gone ? `session ${w.master} started it and no longer runs (it ended, or /clear gave it a new id): a session that hands work on takes its workers over first, on the owner's typed order (worker.mjs --takeover ${w.master}), and until then only the onscope master` : `session ${w.master} started it and still runs, and only that session`;
    throw new Error(`${name} is not this session's worker: ${whose} wakes it, answers it, approves for it, changes it, ends it and lands it. Nothing was done (--${opt}); tell the owner in one line`);
  }
}

// A session that ran --session-master and is the one master now reads one box under one record (inbox.mjs foldMaster):
// here for whichever command runs first, since a desktop master has no start hook that knows it. A failure changes
// nothing: the identity rule alone already gives it the master's box, and the next command tries again.
// Then what a takeover left (lib/takeover.mjs): one that was cut off is finished, and a session whose id /clear changed has
// its own past back when no hook did it. Neither stops the command: the next one tries again.
if (existsSync(join(D, 'masters'))) {
  quiet(() => foldMaster(D));
  try {
    settle(D);
    if (!process.env.ONSCOPE_MASTER && !process.env.CLAUDE_JOB_DIR && !process.env.ONSCOPE_CLAIM) for (const { from, had } of takeOwnLate(D, CFG, ownInteractive)) process.stderr.write(`onscope worker: note: this session was ${from} before its id changed: ${hadText(had)} are its own again\n`);
    // Its starts that were held while it was not here (its claude had gone on to another session) wait as before.
    if (startsOf(process.env.CLAUDE_CODE_SESSION_ID).some((e) => e.held) && sessionMine()) releaseStarts(sessionMine());
  } catch (err) {
    process.stderr.write(`onscope worker: note: a takeover could not be finished (${String(err.message).split('\n')[0].slice(0, 200)}); the next command tries again\n`);
  }
}
try {
  ownWorkersOnly();
  if (o['master-settings']) {
    // #1113: a worker ran --master-settings in its own worktree, and every master call was refused after. A registered
    // worker's session or worktree (a folder below it too) never writes them. The master session itself (its id the
    // recorded one) may, without --open: the repair when the file names another folder; it writes its own folder.
    const sid = process.env.CLAUDE_CODE_SESSION_ID;
    const worker = (readRegistry().workers ?? []).find((w) => (sid && w?.session === sid) || (typeof w?.worktree === 'string' && quiet(() => under(CWD, real(w.worktree)), false)));
    if (worker) throw new Error(`this session is onscope worker ${worker.name}, and a worker never writes the master settings: nothing was written. If the master's calls are refused, tell the master in your report; the master repairs them itself`);
    if (process.env.ONSCOPE_MASTER && (o.open || process.env.ONSCOPE_MASTER !== D || !sid || ownSession().sid !== quiet(() => readJson(join(D, 'master-session.json'))?.sessionId))) throw new Error('this is already a master session; run --master-settings from a normal session');
    noBackslash([CFG, D, settingsFile]);
    if (under(HOME, CWD)) throw new Error('the master must run in a project folder, not your home folder or a folder that holds it');
    // The master needs both: said now, not after a master opens that cannot start workers.
    which('git');
    // #829: a session in an app's own claude (Orca's bundled runtime, the desktop app) has none on PATH; that one is
    // not used, since onscope starts its workers, and a master it opens in a new tab, from PATH (a desktop master is
    // the session itself, #892).
    try {
      which('claude');
    } catch (err) {
      // Outside a Claude Code session (no CLAUDE_CODE_ENTRYPOINT) there is no session's claude to name: the plain line.
      if (err.message !== missingTool('claude') || !process.env.CLAUDE_CODE_ENTRYPOINT) throw err;
      throw new Error(`${err.message}: onscope starts its workers, and a master it opens in a new tab, with the claude on PATH, and the claude this session runs in${process.env.CLAUDE_CODE_ENTRYPOINT === 'orca' ? " (Orca's bundled one)" : ''} is not on PATH, so it cannot be used. Install Claude Code, or if it is installed in a folder this PATH lacks (the native installer uses ~/.local/bin), put that folder on PATH; then ask for the master again`);
    }
    checkNode();
    noGlob([CWD, D, ROOT]);
    noBackslash([SHIMS]);
    noGlob([SHIMS]);
    notInstalled();
  } else if (master || o.wake !== undefined || o.nudge !== undefined || o['respawn-all'] || o.inbox === MASTER_BOX || o.ask !== undefined || o.approve !== undefined || o.go !== undefined || shipCmd || o.pr !== undefined || o.land !== undefined || (o.bind && o.adopt !== undefined)) {
    // --bind --adopt points a worker at a session the owner named, and safety-confirm takes a registered session's word
    // as the master's: only the master runs it, as only the master wakes. --pending only reads (the registry, the
    // queue, the threads, all in the data folder), so it runs from any folder and any session: the master in a
    // worktree, a worker looking up its question's id for --approved.
    const { file, stale } = withoutStale(readJson(settingsFile));
    const recorded = file?.env?.ONSCOPE_CWD;
    // A desktop master (#591) has no ONSCOPE_MASTER: its record in D/master-session.json names this session and folder,
    // read from the same source the open wrote them from.
    const own = process.env.ONSCOPE_MASTER === D ? { home: CWD } : ownSession();
    // Any session: a recorded session needs no settings file and no master folder, and its workers are its own.
    const mine = own.sid !== undefined && sessionMine();
    if (mine && o.master && o.master !== mine) throw new Error(`--master ${o.master} is not this session (${mine}): a session starts and answers only its own workers; leave --master out`);
    if (mine) o.master = mine;
    if (!mine && own.sid !== undefined && !desktopMaster(quiet(() => readJson(join(D, 'master-session.json'))), own.sid, own.home)) throw new Error(`this is not an onscope master session. In an interactive session the owner types in, run node ${existsSync(WORKER_CMD) ? WORKER_CMD : SELF} --session-master once, then this again. ${redo()}`);
    if (!mine && (typeof recorded !== 'string' || !isAbsolute(recorded) || JSON.stringify(file ?? null) !== JSON.stringify(masterSettings(recorded)))) throw new Error(`${settingsFile} is missing or differs from what onscope generates. ${redo()}`);
    if (!mine && own.home !== recorded) throw new Error(`the master runs in ${own.home}, not the folder recorded in ${settingsFile} (${recorded}). ${redo(process.env.ONSCOPE_MASTER === D)}`);
    notInstalled();
    checkNode();
    if (stale.length) process.stderr.write(`onscope worker: note: ${settingsFile} still records ${stale.join(', ')}; onscope finds these tools on PATH now, so they were ignored. ${redo()}\n`);
  }
} catch (err) {
  fail(err.message);
}
// The repo is its main working tree (also when --repo is a linked worktree).
function resolveRepo(path) {
  const repo = mainTree(path);
  if (repo === HOME) throw new Error(`${path} resolves to your home folder as its git repo; pass the project's own repo`);
  // A worker's worktree needs a commit to branch from.
  try {
    git(['-C', repo, 'rev-parse', '--verify', '-q', 'HEAD']);
  } catch {
    throw new Error(`${repo} has no commit yet; a worker's worktree branches from one, so commit first`);
  }
  return repo;
}

// Who holds `thread`, other than worker `except` ({ who, worker? }): a registered worker on it while it lives (its own
// session runs, a bg one until closed, or still null while its start or its job runs: sessions.mjs threadHolder), else the map's owner of the thread when that
// is the master or any live session. A second worker on a held thread could only add notes and its questions never
// reached the pane (2026-11-05); one on the master's umbrella thread took it over, and the master's Next was lost (2026-11-06).
// `self`: the session --adopt registers, which may already own the thread in the map (its own work, not another's).
function holderOf(thread, except, workers = readRegistry().workers ?? [], self = undefined) {
  let live;
  const sessions = () => (live ??= liveSessions(CFG)); // read only when a worker or a map owner is on the thread
  const owner = mapOwner(thread);
  const mine = workers.find((x) => x.name === except)?.session ?? self;
  const theirs = owner && !(mine && sessionSlug(mine) === owner); // a map owner that is not worker `except` itself
  const h = threadHolder(thread, { workers, except: (x) => x.name === except, isOwner: theirs ? (x) => sessionSlug(x.sessionId) === owner : undefined, live: sessions, jobs: unboundJob });
  const w = h?.worker;
  if (w) return { worker: w, who: `worker ${w.name} (${w.session ? `session ${w.session}, ${w.kind === 'bg' ? 'a background worker, running or stopped between answers until it is closed' : w.kind === 'adopted' ? 'an open session the master adopted, held until --end even when its session id changed' : 'running'}` : w.kind === 'headless' ? `a headless ${w.harness} worker, held until --end` : 'its session not bound yet, its start or its job still running: --bind or --end it'})` };
  if (!theirs) return undefined;
  const s = h?.session;
  // The master: the --master session (it runs this start), or a live one a worker records as its master or named as
  // the master is (--rethread has no --master). An ended master holds nothing.
  if ((o.master && sessionSlug(o.master) === owner) || (s && (s.name === MASTER_NAME || workers.some((x) => x.master && sessionSlug(x.master) === owner)))) return { who: `the master (session ${owner}${s?.name ? `, ${s.name}` : ''})` };
  if (s) return { who: `session ${s.name ? `${s.name} (${s.sessionId})` : s.sessionId}, which owns it in the map` };
  return undefined;
}
// The map's owner session of a thread (its file's `owner:`), '' when no thread file has that id. Thread ids are
// one namespace across domains (the pane matches `id:`), so every domain's threads/<name>.md is read.
function mapOwner(thread) {
  const { owner } = threadFront(thread);
  return typeof owner === 'string' ? owner : '';
}
// Does an unbound entry's start still run a job no session file shows: its claude --bg still starting (ps), or a job of
// its name started since and not done (claude agents --json; a background session stopped between answers has no live
// pid). Either one unreadable counts as running, so a thread is never freed on a guess.
function unboundJob(w) {
  const pids = startingPids(w);
  if (pids === null || pids.length) return true;
  const { jobs, error } = quiet(() => jobsNamed(w.name, jobsSince(w)), { error: 'no claude' }); // claude not on PATH: unreadable
  return !!error || jobs.length > 0;
}
// One line: the holder, and the way out (`way`).
const held = (thread, h, way) => `${thread} is held by ${h.who}; a second session there could only add notes, and its questions would never reach the pane. ${way}${h.worker ? `, or move ${h.worker.name} with --rethread ${h.worker.name} --thread <thread>` : ''}`;

const startWay = (thread, name) => (thread === threadId(name) ? `Give ${name} another --thread, or end that session first` : `Start ${name} on its own thread: --thread ${name} --parent ${thread}`);
const moveWay = (thread, name) => (thread === threadId(name) ? `Give ${name} another --thread, or end that session first` : `Move ${name} to its own thread instead: --rethread ${name} --thread ${name}`);
// The brief's Thread line: the id, then its parent when it has one (--rethread keeps what follows the id).
const threadLine = (thread, parent) => (parent ? `${thread} (part of ${parent}, read that too)` : thread);

// The environment a worker's claude runs with: the master's own variables left out, so a worker never reads as a
// master (ONSCOPE_MASTER) or as inside the master's cmux surface. A declaration: --wake runs before the start code.
function workerEnv() {
  return Object.fromEntries(Object.entries(process.env).filter(([k]) => !MASTER_VAR.test(k)));
}
// The engine's process.run, as the pane gives it (scripts/lib/wake.mjs): undefined when the program cannot start or
// runs past its time. Run without the master's variables (workerEnv): a `claude --resume --bg` that starts Claude
// Code's background service gives it this environment, and every background session after takes it (issue #401).
const runFor = async (argv, timeoutMs) => {
  const r = spawnSync(argv[0], argv.slice(1), { encoding: 'utf8', env: workerEnv(), timeout: timeoutMs, maxBuffer: 2 * TAIL_BYTES });
  return r.error ? undefined : { exitCode: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
};
// The pane's last live id of each worker (D/last-live.json, docs/formats.md): `[[name, [registry id, last live id]]]`,
// written by the pane alone. An entry of another shape is skipped, and a file that cannot be read means none.
function lastLiveIds() {
  const raw = quiet(() => readJson(join(D, 'last-live.json')), []);
  return new Map(Array.isArray(raw) ? raw.filter(isPair) : []);
}

// The SendMessage address of live session `s`: its name, or its id when another open session has that name too
// (SendMessage to a shared name reaches either; owner 2026-11-03: two sessions shared one name).
const sendTo = (s, live = liveSessions(CFG)) => (s.name && !live.some((x) => x.sessionId !== s.sessionId && x.name === s.name) ? s.name : s.sessionId);
// The name a worker may send session `sid` a nudge by: plain, and carried by that one running session only; else ''.
function ownName(live, sid) {
  const to = live.find((x) => x.sessionId === sid)?.name;
  return typeof to === 'string' && /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,79}$/.test(to) && live.filter((x) => x.name === to).length === 1 ? to : '';
}
// An adopted session the owner cleared (/clear) or resumed runs under a new id: bound again by hand.
const rebindHint = (name) => `If the owner's session runs on under a new id (after /clear), bind it: --bind ${name} --adopt <its new session id>`;

// --wake <name> "<message>": the master's message to a worker. #572: the words go into the worker's inbox first
// (scripts/lib/inbox.mjs), so they survive a session that dies before it reads them; what reaches the session is only
// a nudge to read its inbox. A background worker whose process has ended, which a SendMessage cannot reach (it reached
// nothing 4 times on 2026-11-11, and the master may not resume a worker itself), is woken with that nudge by the pane's
// own wake rules (scripts/lib/wake.mjs, one copy): stop-then-wake, never a second process on a running session, a
// forked copy found by its words or its transcript and stopped. A worker that runs, under its registry id or a moved
// one (scripts/lib/live.mjs), is not woken: the master sends it the nudge with SendMessage (exit 3). The nudge goes in
// as a user message, so it says it is the master's, never the owner's approval. Exit 0: woken, its transcript showing
// the nudge (#1115); 3: up again but not shown woken (unconfirmed), so the nudge line too; 1: not woken, or it may
// have reached the worker (forked: never sent again). Either way a recorded message stays in the inbox,
// and the broker's watch names a worker whose session ended with it unread. --nudge <name> (record: false) records
// nothing: it wakes a worker the watch named, to read its inbox and send a report it owes.
const inboxLine = (name) => `node ${WORKER_SH} --inbox ${name}`;
const reportLine = (name) => `node ${WORKER_SH} --report ${name} "<report>"`;
const nudgeText = (name, id) => (id
  ? messageNudge(id, MASTER_NAME, inboxLine(name))
  : reportNudge(MASTER_NAME, inboxLine(name), reportLine(name), new Date().toISOString().slice(11, 19)));
// #743: Claude Code drops a peer message identical to the sender's previous one, so a nudge with no message id carries
// its time: two nudges are never the same words.
// #969: why a go line for worker w would carry no go, else null: no go recorded since it started, or its latest one
// spent by a merge the broker let through (as broker.mjs unspentGo reads them).
function goLineRefused(w) {
  const { go, spent, gone, why } = latestGo(w);
  return why ?? (spent ? `its go ${go.id} was spent on an earlier merge push` : gone || null);
}
// The worker's latest go since it started, { go, spent, gone } (`gone`: why it carries no merge any more, or ''), or { why } there is none.
function latestGo(w) {
  const since = startedOk(w) ? Date.parse(w.started) : NaN;
  if (!Number.isFinite(since)) return { why: 'its started in workers.json is not an ISO time, so no go can be dated after it' };
  const all = transcriptEntries(join(D, APPROVALS_FILE));
  const recs = all.filter((r) => r?.worker === w.name);
  const go = recs.findLast((r) => r.kind === GO && Date.parse(r.at) >= since);
  if (!go || typeof go.id !== 'string') return { why: 'no go is recorded for it since it started' };
  return { go, spent: recs.some((r) => r.carried === go.id && r.proof === 'go-merge'), gone: goVoid(go, all) };
}
// #1240: what a headless worker (lib/harness-start.mjs) is, for the commands that only a session can follow.
const headlessLine = (w) => `a headless ${w.harness} worker (${w.state === 'running' && supervisorRuns(w) === false ? 'its supervisor ended with no result' : w.state})`;
async function wakeWorker(name, words, { record = true } = {}) {
  const said = words.join(' ').trim();
  if (record && (!said || words.length > 1)) throw new Error('--wake takes the worker\'s name and one quoted message: --wake <name> "<message>"');
  const reg = readRegistry().workers ?? [];
  const w = reg.find((x) => x.name === name);
  if (!w) throw new Error(`no worker named ${name}`);
  if (w.kind === 'headless') throw new Error(`${name} is ${headlessLine(w)}: it reads no inbox and takes no message, so nothing was sent. To give it other words, --end ${name} and start it again`);
  if (record && /^\s*go:/i.test(said)) {
    const why = goLineRefused(w);
    if (why) throw new Error(`no go line sent to ${name}: ${why}. Run --go ${name} <reviewed head> --deploys … first, on its own line (never piped), and send the go line only once it prints "go recorded" (#969)`);
  }
  let m;
  if (record) {
    try {
      m = sendInbox(D, name, { from: MASTER_NAME, text: said });
    } catch (err) {
      throw new Error(`could not put the message in ${name}'s inbox (${String(err.message).split('\n')[0].slice(0, 200)}); nothing was sent`);
    }
  }
  const nudge = nudgeText(name, m?.id);
  const kept = m ? `; message ${m.id} waits in its inbox, and the broker's watch names ${name} while it stays unread` : '';
  const inBox = m ? `; message ${m.id} is in its inbox` : '';
  // An adopted worker is the owner's own open session: nothing stops or wakes it. Open, it takes a SendMessage.
  if (w.kind === 'adopted') {
    const s = liveSessions(CFG).find((x) => x.sessionId === w.session);
    if (!s) throw new Error(`${name} is an open session the master adopted, and session ${w.session} is no longer open: nothing wakes it${kept}. Tell the owner in one line; they reopen it, or close it with --end ${name}. ${rebindHint(name)}`);
    process.stdout.write(`${name} is an open session the master adopted: not woken${inBox}. Nudge it with SendMessage to "${sendTo(s)}", word for word: ${nudge}\n`);
    process.exit(3);
  }
  if (w.kind !== 'bg') throw new Error(`${name} is a terminal worker from onscope 0.3.10 or before: nothing can wake it; the owner answers in its tab${kept}`);
  if (!w.session) throw new Error(`${name} has no session bound; bind it with --bind ${name}${kept}`);
  const claude = need('claude');
  const list = await listAgents(runFor, claude);
  if (!list) throw new Error(`claude agents --json failed; ${name} was not woken${kept}`);
  const found = liveAgents(reg, list);
  const live = found.get(name);
  const moved = lastLiveIds();
  // Running: left for SendMessage, to the name it is listed under (a resume without --name renames it).
  const notWoken = (why) => {
    process.stdout.write(`${name} is ${why}: not woken${inBox}. Nudge it with SendMessage to "${live ? sendTo(live, list.filter((x) => !ended(x))) : name}", word for word: ${nudge}\n`);
    process.exit(3);
  };
  if (live && !ended(live)) notWoken(`running (session ${live.sessionId}, ${stateOf(live)})`);
  // Ended, still listed: its own id. Not listed: the last live id the pane listed for it while the registry still
  // names the same id (a moved worker stopped since), else the registry's.
  const session = live?.sessionId ?? lastLive(moved, w) ?? w.session;
  const text = wakeWith(MASTER_NAME, nudge);
  const has = userMessageIn(runFor, configDir(), text);
  const r = await stopAndWake(runFor, claude, session, text, {
    pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: async () => Date.now(),
    landed: (since) => has(session, live?.cwd ?? w.worktree, since),
    // #1115: "woke session" alone is no proof; woken only once its transcript shows the nudge.
    confirm: Number(process.env.ONSCOPE_WAKE_CONFIRM_MS) >= 1000 ? Number(process.env.ONSCOPE_WAKE_CONFIRM_MS) : 15000,
    copied: (a, since) => has(a.sessionId, a.cwd, since),
    others: othersOf(reg, found, moved, session),
    // #423: a process still holding the session the listing calls ended (its session file, alive) is waited for, and
    // one that runs on is left for SendMessage, so --approve never starts a copy of it.
    pidOf: async (sid) => liveSessions(CFG).find((s) => s.sessionId === sid),
  });
  const detail = r.detail ? ` (${r.detail})` : '';
  if (r.outcome === 'sent') {
    process.stdout.write(`woke ${name} (session ${session}) ${m ? `with a nudge to read message ${m.id} in its inbox` : 'to read its inbox and send a report it owes'}${detail}\n`);
    process.exit(0);
  }
  if (r.outcome === 'busy' || r.outcome === 'open') notWoken(`${r.outcome === 'open' ? 'open in a terminal' : 'running'}${detail}`);
  // #1115: up again but no turn shown on the nudge: the nudge line to send. It only says to read the inbox, which
  // prints each message once, so it is safe to send even if the wake did reach the worker.
  if (r.outcome === 'unconfirmed') {
    process.stdout.write(`${name} was woken but its transcript does not show the nudge${detail}: not confirmed${inBox}. Nudge it with SendMessage to "${name}", word for word: ${nudge}\n`);
    process.exit(3);
  }
  if (r.outcome === 'unreached') throw new Error(`could not wake ${name}${detail}${m ? kept : '; nothing was sent'}. Try once more later with --nudge ${name}, then tell the owner`);
  throw Object.assign(new Error(`Claude Code started a copy of the session instead of waking it${detail}. It may have reached ${name}: do not send it again${kept}; tell the owner in one line`), { mayHaveReached: true });
}

// --respawn-all (#743): a running background session keeps the login it read when its process started; a usage-limit
// error makes it read none again, so after the owner's /login elsewhere every wake still runs on the old account.
// `claude respawn <job>` gives each running registered background worker a new process on the current login (never
// `claude respawn --all`, which restarts the owner's own background sessions too, nor a daemon restart, which ends
// them all); each then gets its own nudge line, its time in it. One not running needs none: its next wake starts it.
async function respawnAll() {
  // #864: with two masters, one restarted the other's workers. A worker is skipped only when its master is another
  // session that still runs: not this one (its own id, else the one master-session.json records: with two masters on one
  // data folder that file names only one of them), so a worker left on an ended master's id (a handoff that did not run)
  // is still respawned, as is one that names no master.
  const me = [ownSession().sid || quiet(() => readJson(masterRecordFile())?.sessionId, null)].filter(Boolean).map((x) => sessionSlug(x));
  const running = new Set(liveSessions(CFG).map((x) => sessionSlug(x.sessionId)));
  const bg = (readRegistry().workers ?? []).filter((w) => w.kind === 'bg' && w.session);
  // Any session (round 2 on PR #1359): a recorded session respawns only the workers it started (those that report to its
  // box), never the master's, also with the master closed; the master none of a recorded session's that still runs.
  const mine = sessionMine();
  const theirs = (w) => (mine ? boxOf(w) !== sessionBox(mine) : typeof w.master === 'string' && !me.includes(sessionSlug(w.master)) && running.has(sessionSlug(w.master)));
  const reg = bg.filter((w) => !theirs(w));
  const others = bg.filter(theirs).map((w) => `${w.name}: ${mine ? (boxOf(w) === MASTER_BOX ? "the onscope master's worker, not this session's" : `session ${w.master}'s worker, not this session's`) : `another master's (session ${w.master}, running)`}: not respawned\n`).join('');
  const live = await liveOf(reg);
  if (!live.read) fail('claude agents --json could not be read, so no running worker can be told apart: nothing was respawned');
  const claude = need('claude');
  let out = others;
  for (const w of reg) {
    const s = live.of(w);
    if (s?.kind !== 'bg') {
      out += `${w.name}: ${s ? 'open in a terminal, its own process: not respawned' : 'not running: its next wake starts it on the current login'}\n`;
      continue;
    }
    const job = s.jobId || s.sessionId.slice(0, 8);
    const r = spawnSync(claude, ['respawn', job], { encoding: 'utf8', timeout: 60e3 });
    out += r.status === 0
      ? `${w.name}: respawned (job ${job}). Nudge it with SendMessage to "${w.name}", word for word: ${nudgeText(w.name)}\n`
      : `${w.name}: claude respawn ${job} failed (${(r.stderr || r.stdout || r.error?.message || `exit ${r.status}`).trim().split('\n')[0].slice(0, 200)}): not respawned\n`;
  }
  process.stdout.write(`${out || 'no background worker is registered\n'}A nudge SendMessage cannot deliver right after a respawn (Failed to send) goes again in a minute with --nudge <name>.\n`);
  process.exit(0);
}

// --inbox <name>: run by a worker on its own name (its brief says when), or by the master on `master` (and on
// `master.<session id>`, the box of a recorded session that is gone): every unread message as one batch, marked read as it is printed. A report in the master's inbox is marked unverified when the
// session that wrote it is not one onscope knows for that worker (its registry id, or the last live id the pane
// listed), or when no session wrote it (a plain shell, #628).
// #572: a session onscope knows as one worker's never reads another's inbox (marking it read) or reports as it.
function notAnothers(reg, name, cmd) {
  const me = ownSession().sid;
  const moved = lastLiveIds();
  const w = me && reg.find((x) => x.name !== name && [x.session, lastLive(moved, x)].includes(me));
  if (w) fail(`this session is worker ${w.name}'s, not ${name}'s: run --${cmd} ${w.name}`);
}
// All of `text` on stdout before returning, or a throw: a pipe stdout may be non-blocking, so EAGAIN is tried again.
function writeAll(text) {
  const buf = Buffer.from(text);
  for (let at = 0; at < buf.length;) {
    try {
      at += writeSync(1, buf, at);
    } catch (err) {
      if (err.code !== 'EAGAIN') throw err;
    }
  }
}
// #1048, measure only: one line per worker report the master reads and per --fresh restart, in D/worker-numbers.jsonl
// (docs/formats.md): the worker's context then (cost.mjs contextOf, null with the reason when it cannot be read, never
// 0) and its fresh restarts so far on that thread. A line that cannot be written is a stderr warning, never a failure.
const NUMBERS_FILE = 'worker-numbers.jsonl';
function numbersLine(w, event, session, { why, prior = 0, at = new Date().toISOString(), read } = {}) {
  let context = null;
  let reason = why ?? (session ? null : 'no session id to read');
  if (!reason) {
    try {
      context = read(session);
      if (context === null) reason = 'no usage line read';
    } catch (err) {
      reason = String(err.message).split('\n')[0].slice(0, 200);
    }
  }
  return { at, worker: w.name, thread: w.thread ?? null, event, session: session ?? null, context, ...(context === null ? { reason } : {}), fresh: prior + (event === 'fresh' ? 1 : 0) };
}
async function logNumbers(entries) {
  if (!entries.length) return;
  try {
    const file = join(D, NUMBERS_FILE);
    const { contextOf } = await import('./cost.mjs');
    // The whole file, never a tail: a fresh count read short would be wrong with no warning. Only a missing file is
    // empty; any other read error lands in the catch below, and no line is written.
    let text = '';
    try {
      text = readFileSync(file, 'utf8');
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    const had = text.split('\n').flatMap((l) => quiet(() => [JSON.parse(l)], []));
    const out = entries.map(({ w, event, session, why }) => {
      const prior = had.filter((x) => x?.event === 'fresh' && x.worker === w.name && x.thread === (w.thread ?? null)).length;
      return JSON.stringify(numbersLine(w, event, session, { why, prior, read: (id) => contextOf(id) }));
    });
    if (out.length) appendFileSync(file, `${out.join('\n')}\n`, { mode: 0o600 });
  } catch (err) {
    process.stderr.write(`worker-numbers.jsonl not written: ${String(err.message).split('\n')[0].slice(0, 200)}\n`);
  }
}
async function readInbox(name) {
  const reg = readRegistry().workers ?? [];
  // master.<session id>: the box of a recorded session that is gone, which the one master reads in its place, as its own.
  const of = name.startsWith(sessionBox('')) ? name.slice(sessionBox('').length) : '';
  if (of && (sessionMine() || !oneMaster())) fail(`--inbox ${name} is the inbox of session ${of}: only the onscope master reads it, once that session is gone; nothing was read`);
  if (of && !recorded(of)) fail(`no session ${of} hands work to workers, so it has no inbox; nothing was read`);
  if (of && !sessionGone(of)) fail(`session ${of} still runs and reads its own inbox; nothing was read`);
  const masters = name === MASTER_BOX || Boolean(of);
  if (!masters && !reg.some((x) => x.name === name)) fail(`no worker named ${name}`);
  if (!masters) notAnothers(reg, name, 'inbox');
  const moved = masters ? lastLiveIds() : null;
  // The batch is written to stdout before it is marked read, under the inbox lock, so a session killed between the two
  // reads it again on its next --inbox rather than losing it.
  const deliver = (batch) => {
    if (moved) for (const x of batch) {
      if (x.from === QUEUE_FROM) continue;
      const w = reg.find((y) => y.name === x.from);
      if (!w) x.note = 'no registered worker has this name now';
      else if (!x.session) x.note = `unverified: written outside any Claude session, so not shown to be ${w.name}'s`;
      else if (![w.session, lastLive(moved, w), w.run].includes(x.session)) x.note = `unverified: written by session ${x.session}, not one onscope knows for ${w.name}`;
    }
    // A verified report that asks for a fresh restart (brief.md) names the command that does it.
    // Only the request form (asksFresh), and for an adopted worker what to do instead (#1130, #1136).
    const asks = moved ? [...new Set(batch.filter((x) => !x.note && asksFresh(x.text)).map((x) => x.from))] : [];
    writeAll(batchText(batch, name) + asks.map((n) => (reg.find((y) => y.name === n)?.kind === 'adopted' ? `${adoptedFresh(n)}\n` : `${n} asks to restart fresh: run --fresh ${n}; it checks first that ${n} is not mid-command, has no approval open, has read its inbox and wrote its handoff\n`)).join(''));
    // #1048: each report of a registered worker, logged once the batch is marked read (outside the inbox lock).
    if (moved) for (const x of batch) {
      const w = reg.find((y) => y.name === x.from);
      if (w) read.push({ w, event: 'report', session: x.note || w.run ? null : x.session, why: x.note });
    }
  };
  const read = [];
  try {
    // A recorded session reads its own box as `master`: only its own workers report there.
    takeInbox(D, name === MASTER_BOX && sessionMine() ? sessionBox(sessionMine()) : name, { session: ownSession().sid || undefined, deliver });
  } catch (err) {
    fail(`could not read ${name === MASTER_BOX ? "the master's" : `${name}'s`} inbox: ${String(err.message).split('\n')[0].slice(0, 200)}; nothing was marked read, run it again`);
  }
  await logNumbers(read);
  // Starts may wait with no runner left (a reboot): the master's own read starts one again.
  if (moved) try {
    resumeQueue();
  } catch (err) {
    process.stderr.write(`the start queue was not looked at: ${err.message}\n`);
  }
  process.exit(0);
}
// --report <worker> "<report>", or - to read it from stdin: a worker's report into the master's inbox, where it waits
// until the master reads it; the SendMessage the worker sends after it is only a nudge.
async function report(name, words) {
  const reg = readRegistry().workers ?? [];
  if (!reg.some((x) => x.name === name)) fail(`no worker named ${name}`);
  notAnothers(reg, name, 'report');
  let text = words.join(' ');
  if (words.length === 1 && words[0] === '-') {
    const chunks = [];
    for await (const c of process.stdin) chunks.push(c);
    text = Buffer.concat(chunks).toString('utf8');
  }
  if (words.length !== 1 || !text.trim()) fail('--report takes the worker and one quoted report, or - to read it from stdin: --report <worker> "<report>"');
  const owner = reg.find((x) => x.name === name);
  const box = boxOf(owner);
  let m;
  try {
    m = sendInbox(D, box, { from: name, text, session: ownSession().sid || undefined, kind: o.kind === 'done' ? undefined : o.kind });
  } catch (err) {
    fail(box === MASTER_BOX ? `could not put the report in the master's inbox (${String(err.message).split('\n')[0].slice(0, 200)}); send it with SendMessage to "${MASTER_NAME}" instead` : `could not put the report in the inbox of the session that started you (${owner.master}): ${String(err.message).split('\n')[0].slice(0, 200)}; nothing was sent, run it again`);
  }
  // Any session: the session that started this worker has no fixed name. Its inbox holds the report until it reads it;
  // the nudge goes by its name only when one live session carries it, else none is sent.
  if (box !== MASTER_BOX) {
    const live = liveSessions(CFG);
    const to = ownName(live, owner.master);
    process.stdout.write(`report ${m.id} is in the inbox of the session that started you (${owner.master}), which reads it with worker.mjs --inbox ${MASTER_BOX}. ${to ? `Nudge it with SendMessage to "${to}", word for word: Report ${m.id} from ${name} waits in your inbox: read it with worker.mjs --inbox ${MASTER_BOX}` : 'It has no name of its own to send to, or is not running: send no nudge'}\n`);
    process.exit(0);
  }
  // #1278: one wake per report: the master's running watch names it, so the nudge would be a second one.
  if (watchRuns(D)) {
    process.stdout.write(`report ${m.id} is in the master's inbox, and the master's running watch wakes it: send no nudge\n`);
    process.exit(0);
  }
  process.stdout.write(`report ${m.id} is in the master's inbox. Nudge the master with SendMessage to "${MASTER_NAME}", word for word: Report ${m.id} from ${name} waits in your inbox: read it with worker.mjs --inbox ${MASTER_BOX}\n`);
  process.exit(0);
}

// --pending, --approve, --approved (lib/approve.mjs): the owner approves from the master chat (owner 2026-11-16).
// A thread's file text, by its id, read in every domain; '' when none has that id (a name no map thread can have too).
function threadFileOf(thread) {
  const name = quiet(() => checkName(String(thread ?? '').slice('thread:'.length)), '');
  for (const d of name ? quiet(() => listDomains(), []) : []) {
    const file = join(domainDir(d), 'threads', `${name}.md`);
    if (frontmatter(readText(file)).id === thread) return file;
  }
  return '';
}
function threadText(thread) {
  const file = threadFileOf(thread);
  return file ? readText(file) : '';
}
const threadFront = (thread) => frontmatter(threadText(thread));
// One front-matter line as written: frontmatter() takes a line in brackets for a list, and `[อนุมัติ] q [a | b]` is one
// (map.mjs reads waiting_on_owner the same way).
const rawLine = (text, k) => new RegExp(`^${k}:[ \\t]*(.*)$`, 'm').exec(/^---\n([\s\S]*?)\n---/.exec(text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'))?.[1] ?? '')?.[1].trim() ?? '';
// Everything one worker waits on the owner's approval for: its broker requests and its thread's [อนุมัติ] questions.
const requestsOf = (w, all) => all.filter((r) => r.worker === w.name || (w.session && r.session === w.session));
// As the pane draws them (#439): a request a newer one of the same worker session asks again (the same tool and input)
// is left out, only the newest of them listed; an older one the broker still waits on comes back once that is decided.
function newestOf(reqs) {
  const newest = new Map();
  for (const r of reqs) {
    const k = `${r.session}\n${r.worker}\n${r.tool}\n${JSON.stringify(r.input)}`;
    const o = newest.get(k);
    const [t, ot] = [Date.parse(r.created), Date.parse(o?.created)];
    if (!o || t > ot || (t === ot && r.id > o.id)) newest.set(k, r);
  }
  const kept = new Set(newest.values());
  return reqs.filter((r) => kept.has(r));
}
// #403: the master's own [อนุมัติ] questions for an owner decision the worker never asked (the owner's "run the
// migration on staging" with no question of it open): D/asks.jsonl, one line each. One is open for an hour, until a decision is recorded for
// its id after it was asked; the newest ask of an id counts.
const ASKS_FILE = 'asks.jsonl';
const SHIP_ASK_MS = 24 * 3_600_000; // #1327: a ship question may be answered through the day, as its worker works
const USED_FILE = 'approvals-used.jsonl'; // #994: one line per allow a worker read with --approved
const SCOPE_EVENTS_FILE = 'scope-events.jsonl'; // one line per --scope that changed a worker's owns or shares (#659)
function asksOf(w, within = RELAY_MS) {
  const now = Date.now();
  const rows = transcriptEntries(join(D, ASKS_FILE)).filter((r) => r?.worker === w.name && typeof r.what === 'string' && r.id === questionId(r.what));
  // Which line of an asker's id counts first, then whose is shown: one that a takeover moved is the old asker's no more.
  const mine = new Map((w.name === MASTER_BOX ? newestAsks(rows).filter(askShown) : rows).map((r) => [r.id, r]));
  return [...mine.values()].filter((r) => now - Date.parse(r.at) < (r.ship ? SHIP_ASK_MS : within) && !(Date.parse(lastDecision(D, w.name, r.id)?.at) >= Date.parse(r.at)));
}
// #1122: when question `id` was last asked: its thread stamp `stamp`, or the master's open --ask of it when that is
// newer, so a decision (a pane press) from before the master's re-ask is no answer to it. Undefined when neither is known.
const newestAsk = (w, id, stamp) => [stamp, ...(w ? asksOf(w) : []).filter((r) => r.id === id).map((r) => r.at)].filter((x) => Number.isFinite(Date.parse(x))).reduce((x, y) => (x === undefined || Date.parse(y) > Date.parse(x) ? y : x), undefined);
// A worker's open questions and when each was asked: its thread's, stamped there, then the master's asks the thread
// does not hold (the same text is one question, one id).
// #820 item 8: every thread the pane shows the worker's questions from (heldTexts), not only its registered one, so
// --pending lists, --approve finds and --go's re-ask check sees a question on a second thread its session wrote.
function openQuestions(w) {
  const held = heldTexts(w).flatMap((text) => approvalsOf(rawLine(text, 'waiting_on_owner')).map((what) => ({ what, at: askedAt(text, what), stamp: stampOf(text, what) })));
  const mine = held.map((x) => x.what);
  const asks = asksOf(w).filter((r) => !mine.includes(r.what));
  // #1122: a question the thread asked again after the master's --ask and then let go was last asked at that thread
  // stamp (map.mjs logs it with the drop), so a yes from between the two asks is from before it.
  // A drop log that cannot be read leaves that last ask unknown: it is taken as asked now, so no earlier yes answers it.
  const { rows: dropped, unread } = asks.length ? droppedOf(w, mine) : { rows: [] };
  const lastAsk = (r) => (unread ? new Date().toISOString() : [r.at, ...dropped.filter((d) => d.id === r.id).map((d) => d.asked)].reduce((x, y) => (Date.parse(y) > Date.parse(x) ? y : x)));
  // #1122: an ask the thread held and took out after it, in a write that put a newer question in (the worker reworded
  // it: a new id), is that newer question now; kept open, it stood beside the new id and a plain yes named two items.
  // That write is the drop row's own thread holding a question whose own stamp is the row's `at` (map.mjs gives both
  // one `at`); never waiting_at. One the thread let go with no newer question stays open its hour (#1031).
  const own = dropped.length ? quiet(() => threadText(w.thread), '') : '';
  const writes = new Set(approvalsOf(rawLine(own, 'waiting_on_owner')).map((q) => stampOf(own, q)).filter(Boolean));
  const replaced = (r) => dropped.some((d) => d.id === r.id && Date.parse(d.at) >= Date.parse(r.at) && writes.has(d.at));
  return [...held, ...asks.filter((r) => !replaced(r)).map((r) => ({ ...r, at: lastAsk(r), stamp: lastAsk(r) }))];
}
// The master's own --ask question the worker's thread does not hold, so the pane does not show it (#1031: an ask of a
// held question is recorded too).
const masterOnly = (w, q) => asksOf(w).some((r) => r.what === q) && !heldTexts(w).some((t) => approvalsOf(rawLine(t, 'waiting_on_owner')).includes(q));
const questionsOf = (w) => openQuestions(w).map((x) => x.what);
// #1109: the master's own --ask questions (its own paid media batch, which gen.mjs gates by an approval for
// --worker master) sit under the name master, which no worker may take (--name refuses it): a worker with no thread,
// session or worktree, so only D/asks.jsonl holds its questions. --ask, --approve and --pending see it.
const withMaster = (reg) => (reg.some((x) => x.name === MASTER_BOX) ? reg : [...reg, { name: MASTER_BOX }]);
const hhmm = (t) => new Date(t).toTimeString().slice(0, 5);
// HH:MM, with its local date before it when that is not today (#1122: a days-old press read as today's).
const dayTime = (t) => {
  const d = new Date(t);
  return d.toDateString() === new Date().toDateString() ? hhmm(t) : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${hhmm(t)}`;
};
function pendingList() {
  const all = queued(D);
  // Any session: a recorded session lists its own workers' and its own asks under the name master (asksOf) only; the
  // one master (a desktop one too) none of a recorded session's that still runs, and those of one that is gone, which
  // it alone may act on. A worker looking up its own id (any other caller) reads all, as before.
  const reg = readRegistry().workers ?? [];
  const mine = sessionMine();
  const shown = withMaster(mine ? reg.filter((w) => boxOf(w) === sessionBox(mine)) : oneMaster() ? reg.filter((w) => boxOf(w) === MASTER_BOX || sessionGone(w.master)) : reg);
  const lines = shown.flatMap((w) => pendingOf(w, all));
  process.stdout.write(lines.length ? `${lines.join('\n')}\n` : 'nothing waits on the owner\'s approval\n');
  process.exit(0);
}
// #1111: --missed-done <worker> <id>: the worker did the work of its missed call <id> another way. Appends
// { decision: done, by: worker } to D/missed-answers.jsonl under its lock (docs/formats.md Timeout), so the master pane
// drops the row and the broker never runs the call on an allow written after it (scripts/lib/missed-rows.mjs
// answersById: done is final). Here, not in missed.mjs: the broker loads that file, and its writers are pinned
// (tests/broker-writers.test.mjs). Refused, writing nothing, for a worker not registered, a malformed id or an id that
// is no miss of that worker; a miss whose allow already ran, or already done, writes nothing more.
function missedDone(name, rest) {
  const [id, ...more] = rest;
  if (!(readRegistry().workers ?? []).some((w) => w.name === name)) fail(`no worker named ${name}`);
  if (!/^[\w.-]{1,80}$/.test(id ?? '') || more.length) fail('--missed-done takes the worker and the missed call\'s id the pane\'s message named: --missed-done <worker> <id>');
  const ledger = join(D, MISSED_FILE);
  const tailOf = (f) => quiet(() => readFileSync(f, 'utf8'), '').slice(-MISSED_TAIL);
  if (!missedLines(tailOf(ledger)).some((r) => r.id === id && r.worker === name)) fail(`no missed call ${id} of ${name} in ${ledger}`);
  const file = join(D, MISSED_ANSWERS);
  const done = withLock(file, () => {
    const text = quiet(() => readFileSync(file, 'utf8'), '');
    const a = answersById(missedLines(text.slice(-MISSED_TAIL))).get(id);
    if (a?.used || a?.decision === 'done') return false;
    appendLine(file, JSON.stringify({ at: new Date().toISOString(), id, worker: name, decision: 'done', by: 'worker' }), { mode: 0o600 });
    return true;
  });
  process.stdout.write(done ? `${name}'s missed call ${id} is recorded done another way: the master pane drops its row\n` : `${name}'s missed call ${id} was already done or run: nothing more recorded\n`);
  process.exit(0);
}
// #1099/#1100: an allow a worker read with --approved before #994's mark (onscope 0.4.23 and older) left no
// approvals-used line. Its own transcript still holds the read: a Bash result `APPROVED <record>` whose record is this
// decision (worker, id and at). Returns that result's time, else undefined.
// Every transcript the worker may have read it in: its registry and last live sessions', and every session's in its
// worktree's project folder (an earlier session before a --fresh or a respawn), as skippedRoles finds them. Each file
// whole (a real one runs past entries()' 4 MiB tail), line by line, parsing only a line that holds the id and
// `APPROVED {`.
function readByWorker(w, id, d) {
  const tree = absDir(w.worktree);
  const folders = [...new Set([tree, tree && quiet(() => realpathSync.native(tree), null)].map((x) => x && transcriptFile(CFG, 'x', x)).filter(Boolean).map(dirname))];
  const files = new Set([...[w.session, lastLive(lastLiveIds(), w)].filter(Boolean).map(transcriptOf), ...folders.flatMap((f) => quiet(() => readdirSync(f), []).filter((x) => x.endsWith('.jsonl')).map((x) => join(f, x)))].filter(Boolean));
  for (const f of files) {
    let found;
    eachLine(f, (line) => {
      if (!line.includes('APPROVED {') || !line.includes(id)) return false;
      const e = quiet(() => JSON.parse(line), null);
      for (const p of Array.isArray(e?.message?.content) ? e.message.content : []) {
        if (p?.type !== 'tool_result') continue;
        const text = typeof p.content === 'string' ? p.content : Array.isArray(p.content) ? p.content.map((c) => (typeof c?.text === 'string' ? c.text : '')).join('\n') : '';
        for (const m of text.matchAll(/^APPROVED (\{.*\})$/gm)) {
          const r = quiet(() => JSON.parse(m[1]), null);
          if (r?.worker === w.name && r.id === id && r.at === d.at) return (found = e.timestamp ?? d.at), true;
        }
      }
      return false;
    });
    if (found) return found;
  }
  return undefined;
}
// Calls `fn` on each line of a file, read in 1 MiB chunks, until it returns true; a file that cannot be opened or read
// (a folder named *.jsonl: EISDIR on the read) has no more lines.
// `strict`: a file that cannot be read throws, for a caller to whom a missed line matters.
function eachLine(file, fn, strict = false) {
  let fd;
  try {
    fd = openSync(file, 'r');
  } catch (err) {
    if (strict) throw err;
    return;
  }
  const read = (buf) => readSync(fd, buf, 0, buf.length, null);
  try {
    const buf = Buffer.alloc(1 << 20);
    let rest = Buffer.alloc(0);
    for (let n; (n = strict ? read(buf) : quiet(() => read(buf), 0)) > 0; ) {
      const chunk = Buffer.concat([rest, buf.subarray(0, n)]);
      let start = 0;
      for (let i; (i = chunk.indexOf(10, start)) !== -1; start = i + 1) if (fn(chunk.toString('utf8', start, i))) return;
      rest = chunk.subarray(start);
    }
    if (rest.length) fn(rest.toString('utf8'));
  } finally {
    closeSync(fd);
  }
}
// #1098: an open question the owner already pressed in the pane, which the worker never read with --approved (its
// session ended first). The pane draws it with no choices (a kept answer) or not at all (a woken answer), so it is no
// "question" waiting in the pane. Within the hour the press still approves once recorded (the master's --approved
// records it); past it, --approved no longer takes it, so the owner is asked in chat. Only a question a thread the pane
// draws holds (pressOf finds none other, so the master's own --ask ones are never read as pressed), a threadless
// worker's session's thread too (#1122); reads only: nothing is recorded here. Undefined: no press.
function pressedLines(w, q, last) {
  const id = questionId(q);
  const p = quiet(() => pressOf(w.name, id, last, { within: Infinity }), {});
  if (!p.decision) return undefined;
  const at = Date.parse(p.entry.timestamp);
  // #1122: one line whatever the choice holds (a ไม่ทำ: reason with a line break would print as a row of its own).
  const flat = (x) => String(x).replace(/\s+/g, ' ').trim();
  const word = flat(p.choice ?? p.decision);
  // A plain yes or no the owner typed in the worker's own session (paneProof, #676) is no press in the pane: the
  // pane's wake is typed too, but its text is the choice itself or a `<question> → <choice>` item.
  const typed = p.entry.promptSource === 'typed' && choiceLabel(flat(p.text)) !== choiceLabel(word) && !p.text.includes(' → ');
  // A typed answer never went through the pane, so its line says nothing of the pane (the master's review of #1175):
  // the worker's session got it and did not read it with --approved, so the master records it and wakes the worker.
  const said = typed ? `${w.name} ${id} answered ${p.decision}${p.choice ? ` (${word})` : ''}, typed in its own session at ${dayTime(at)}` : `${w.name} ${id} pressed ${word} in the pane at ${dayTime(at)}`;
  // #1312: a yes the owner took back is told as that, with the words that did it: they may be an ordinary message.
  if (p.takenBack) {
    const words = flat(p.text);
    const back = `${w.name} ${id} had its yes taken back by the owner's "${words.length > 80 ? `${words.slice(0, 79)}…` : words}" at ${dayTime(at)}`;
    const again = 'tell the owner which words took it back, and ask again if they still want the step';
    return [Date.now() - at < RELAY_MS
      ? `${back}, not read by the worker yet; run --approved ${w.name} ${id} to record it (it prints DENIED), then --wake ${w.name}; ${again}: ${q}`
      : `${back}, over an hour ago and never read by the worker: --wake ${w.name} to tell it the answer; ${again}: ${q}`];
  }
  // The owner's no is an answer too: recorded within the hour as an allow is, and never asked again after it.
  if (p.decision === 'deny') {
    return [Date.now() - at < RELAY_MS
      ? `${said}, a no, not read by the worker yet; ${typed ? '' : `nothing to press in the pane: the pane sends it once ${w.name} is idle; if its session ended, `}run --approved ${w.name} ${id} to record it (it prints DENIED), then --wake ${w.name}: ${q}`
      : `${said}, a no, over an hour ago and never read by the worker; the owner's no stands${typed ? '' : ' and the pane has nothing to press'}: do not ask it again, --wake ${w.name} to tell it the answer: ${q}`];
  }
  return [Date.now() - at < RELAY_MS
    ? `${said}, not read by the worker yet; ${typed ? '' : `nothing to press in the pane: the pane sends it once ${w.name} is idle; if its session ended, `}run --approved ${w.name} ${id} to record it, then --wake ${w.name}: ${q}`
    : `${said}, over an hour ago and never read by the worker; ${typed ? 'that answer no longer approves' : 'the press no longer approves and the pane has nothing to press'}: ask it in chat (AskUserQuestion), then --approve and --wake: ${q}`];
}
// One worker's --pending lines (`all`: the broker queue, read once for every worker).
function pendingOf(w, all = queued(D)) {
  return [
    ...newestOf(requestsOf(w, all)).map((r) => `${w.name} ${r.id} request ${requestLine(r)} (${pushAsksLine(r)}its wait ends at ${hhmm(r.expires)}, then it is denied)`),
    ...openQuestions(w).flatMap(({ what: q, stamp }) => {
      // #605: a question the owner already answered is closed as the pane closes it (master-pane.tsx chatDecisionOf): a
      // record after its own stamp, else one within the hour (RELAY_MS; the same words asked later are a new ask). It
      // is left out for that hour, then marked, never listed as open, so the master never sends the owner to a pane
      // with nothing to press. One whose wake failed (WAKE_FAILED of that record, with its text) is listed at once as
      // the pane draws it, with ส่งซ้ำ, and is open again after the hour, as there.
      const d = lastDecision(D, w.name, questionId(q));
      const when = Date.parse(d?.at);
      const age = Date.now() - when;
      const open = [`${w.name} ${questionId(q)} question ${q}`];
      if (!(stamp ? when >= Date.parse(stamp) : age < RELAY_MS)) return pressedLines(w, q, d) ?? open;
      // #994: an allow the worker read with --approved was used: it is no longer listed, nor offered for a resend.
      if (transcriptEntries(join(D, USED_FILE)).some((r) => r?.worker === w.name && r.id === questionId(q) && r.of === d.at)) return [];
      const said = `${w.name} ${questionId(q)} answered ${d.decision}${d.choice ? ` (${d.choice})` : ''} at ${hhmm(when)}`;
      if (transcriptEntries(join(D, APPROVALS_FILE)).some((r) => r?.kind === WAKE_FAILED && r.worker === w.name && typeof r.text === 'string' && Date.parse(r.of) === when)) {
        return age >= RELAY_MS ? open : [`${said}, wake failed: press ส่งซ้ำ in the pane: ${q}`];
      }
      // #1122: the hour --approved counts (expired: from the press, for a pane record), so the two never disagree.
      if (!expired(d)) return [];
      // #1157: the owner pressed it again after that answer expired (a question --fresh carried to a new session).
      const again = pressedLines(w, q, d);
      if (again) return again;
      // #1099: read with no mark (an older onscope): never "expired unused", which told the owner nothing ran.
      const read = readByWorker(w, questionId(q), d);
      if (read) return [`${said}, read by the worker with --approved at ${hhmm(read)}; use not tracked: ask the worker before asking again: ${q}`];
      return [`${said}, expired unused: ${q}`];
    }),
    ...droppedLines(w),
  ];
}
// A worker whose context passed about 200k (#1214) reports `restart me fresh` once its handoff is in its thread (brief.md): the
// master starts it again under its name on that handoff (SKILL.md), a new session whose context is empty, its worktree
// and branch reopened. Refused, with the reason and nothing changed, while it is mid-command, an approval of it is still
// listed (--pending; a dropped question is only a notice), its inbox holds unread messages, or its thread has no handoff note from its own session (an
// earlier run's never counts). The start gets the entry's arguments, the thread's domain and its latest destination
// (the brief's at its start when the thread has none) plus "Resume from the handoff in <thread>.", once.
// Kept in step with master-start.mjs turnEnded. Status shell (#1051, Claude Code 2.1.339, measured): the turn ended while
// a background task of the session (a Bash, a Monitor) still runs, and Claude Code can leave the file at shell after the
// last one ended. Its job's <config>/jobs/<jobId>/state.json lists each task in `fan`, `doneAt` set once it ended
// (claude agents --json `state` is no such signal: blocked or working with a shell alive, 2.1.319 and 2.1.339). Shell
// counts as ended only when that file was read (`tasks`) and lists none still running.
const turnEnded = (s, tasks) => s?.status === 'idle' || (s?.status === 'waiting' && s.waitingFor === 'input needed') || (s?.status === 'shell' && tasks?.length === 0);
// The tasks a session's job still runs, from its state.json; undefined when it cannot be read.
const runningTasks = (s) => {
  const id = s?.jobId || s?.sessionId?.slice(0, 8);
  if (!/^[0-9a-f]{8}$/.test(id ?? '')) return undefined;
  const job = quiet(() => readJson(join(CFG, 'jobs', id, 'state.json')), undefined);
  if (!job || typeof job !== 'object') return undefined;
  // A task or message its inFlight still counts is running work, whatever fan says.
  if ((job.inFlight?.tasks ?? 0) !== 0 || (job.inFlight?.queued ?? 0) !== 0) {
    const open = Array.isArray(job.fan) ? job.fan.filter((t) => t?.doneAt == null) : [];
    return open.length ? open : undefined; // undefined: refused, with no task to name
  }
  if (job.fan == null) return []; // no task was started (measured: an idle job without the key)
  return Array.isArray(job.fan) ? job.fan.filter((t) => !t || typeof t !== 'object' || t.doneAt == null) : undefined;
};
// The arguments that start worker `w` again as it was: its registry entry, with its thread's `domain` and its branch's `type`.
function startArgs(w, destination) {
  // A merged role's surfaces go back as the old names that stood for them (qa + web, cli -> qa-web,qa-cli), so the
  // new start keeps them (lib/role.mjs RENAMED); a surface no old name has keeps the role's own name.
  const surfaces = Array.isArray(w.surfaces) ? w.surfaces : [];
  const olds = Object.keys(RENAMED).filter((k) => RENAMED[k][0] === w.role && surfaces.includes(RENAMED[k][1]));
  const lead = olds.length && olds.length === surfaces.length ? olds : [w.role];
  // #1167: a start needs --model; an entry started before that has none and ran on Claude Code's default model, which
  // `--model default` keeps.
  const given = [['--repo', w.repoPath], ['--name', w.name], ['--domain', w.domain], ['--thread', w.thread], ['--destination', destination], ['--type', w.type], ['--owns', w.owns], ['--parent', w.parent], ['--shares', w.shares], ['--check', w.check], ['--out-of-scope', w.outOfScope], ['--role', w.role && [...lead, ...(w.helpers ?? [])].join(',')], ['--model', w.model || 'default'], ['--keep-tools', w.keepTools], ['--master', w.master], ['--why', w.why], ['--qa-for', w.qaFor]];
  // --flag=value: a value starting with - (a destination "- refunds …") is no option to parseArgs then.
  return [...given.flatMap(([f, v]) => (v ? [`${f}=${v}`] : [])), ...(w.noQa ? ['--no-qa', w.noQa] : [])];
}
async function fresh(name) {
  const reg = readRegistry().workers ?? [];
  const w = reg.find((x) => x.name === name);
  if (!w) fail(`no worker named ${name}`);
  const no = (why) => fail(`${name} was not restarted: ${why}. Nothing was changed`);
  if (w.kind !== 'bg') no(`it is ${w.kind === 'adopted' ? "an adopted session, the owner's own" : 'no background worker'}, and only a background worker is restarted fresh${w.kind === 'adopted' ? `; tell ${name} to keep its handoff in its thread and carry on: Claude Code compacts its context itself` : ''}`);
  const type = /^(feat|fix|hotfix|release|chore)\/(.+)$/.exec(w.branch ?? '');
  if (type?.[2] !== name || typeof w.thread !== 'string' || typeof w.repoPath !== 'string') no(`its registry entry does not hold a thread, a repo and a <type>/${name} branch to start it again with`);
  const live = await liveOf(reg);
  if (!live.read) no(`claude agents --json could not be read, so a session ${name} moved to cannot be seen: run --fresh ${name} again once it can`);
  const s = live.of(w);
  // One open in the owner's terminal (claude --resume) stays open through --end, and would hold the thread.
  if (s && s.kind !== 'bg') no(`its session ${s.sessionId} is open as ${s.kind}, which --end leaves running: it is restarted once that session is closed`);
  const tasks = s?.status === 'shell' ? runningTasks(s) : undefined;
  if (s && !turnEnded(s, tasks)) {
    // A wait loop whose condition never holds (#1051: `until grep -q "^# fail" <output>` on a runner that prints no such
    // line) runs for good: named, so the master can have the worker stop it.
    const what = !tasks ? '' : ` (still running: ${tasks.map((t) => `${t?.kind ?? 'task'} ${t?.id ?? '?'} "${String(t?.label ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').slice(0, 80)}"`).join(', ')}; a wait loop may never end: tell ${name} to stop what it no longer needs with TaskStop)`;
    no(`its session ${s.sessionId} is ${s.status ?? 'running'}${s.waitingFor ? ` (${s.waitingFor})` : ''}${what}, mid-command: run --fresh ${name} again once its turn has ended`);
  }
  // An answer the owner gave that the worker never used is no open approval: its question waits in the thread for the new session.
  const listed = pendingOf(w).filter((l) => !/^\S+ \S+ answered .*, (expired unused|read by the worker with --approved at \d\d:\d\d; use not tracked): /.test(l));
  // #1370: one taken out of its thread can no longer be answered: a notice for the master, never an open approval.
  const dropped = (l) => /^\S+ \S+ taken out of \S+ thread at \d\d:\d\d: dropped before a recorded answer, not approved: /.test(l);
  const pending = listed.filter((l) => !dropped(l));
  if (pending.length) no(`it has approvals listed by --pending:\n${pending.join('\n')}\nRun --fresh ${name} again once none is listed`);
  writeAll(listed.filter(dropped).map((l) => `notice: ${l}\n`).join(''));
  const unread = unreadInbox(D, name).filter((m) => !isCarryOn(m)).length;
  if (unread) no(`its inbox holds ${unread} unread message${unread > 1 ? 's' : ''}: wake it with --nudge ${name} to read ${unread > 1 ? 'them' : 'it'} first`);
  const text = threadText(w.thread).replace(/\r\n?/g, '\n');
  if (!text) no(`its thread ${w.thread} could not be read`);
  const mine = new Set([w.session, s?.sessionId, lastLive(lastLiveIds(), w)].filter(Boolean).map(sessionSlug));
  const notes = splitNotes(text)[1];
  // #1122: after "handoff " free text up to a colon that ends a word ("handoff 2:", "handoff update:", "handoff
  // (context ~160k):"); a colon inside a time (03:05) is text. "handoff blocked on thread:main" is none.
  const own = [...notes.matchAll(/^- (\S+ \S+) ([^\s:]+): (handoff(?::| (?:[^:\n]|(?<=\d):(?=\d{2}))*:(?= |$)))?/gm)].filter((m) => mine.has(sessionSlug(m[2])));
  const domain = frontmatter(text).domain;
  const sid = s?.sessionId ?? w.session;
  if (!own.some((m) => m[3])) no(`its thread ${w.thread} has no handoff note from session ${sid} (a note written with --session ${sid} whose text starts with "handoff:" or "handoff <text>:"): ask it to run \`${handoffLine(domain, w.thread, sid, false)}\`, then run --fresh ${name} again`);
  if (typeof domain !== 'string' || !domain) no(`its thread ${w.thread} names no domain`);
  // #1130: the session's last handoff passes although later notes of its own follow (#996 item 2 refused them); the start
  // names those notes, so what they hold reaches the new session (the master, 2026-12-15).
  const after = own.slice(own.findLastIndex((m) => m[3]) + 1).map((m) => m[1]);
  const tail = `Resume from the handoff in ${w.thread}.${after.length ? ` Read the ${after.length > 1 ? `${after.length} notes` : 'note'} your earlier session wrote after that handoff too (${after.join(', ')}).` : ''}`;
  // The brief's line, rewritten by --rebrief, holds the start's destination in "(at your start: …)" (or none).
  const briefSaid = /^\*\*Destination \(the owner's words\):\*\* (.*)$/m.exec(quiet(() => readFileSync(w.brief, 'utf8'), ''))?.[1].replace(/^the latest Destination line in your thread(?: \(at your start: (.*)\))?$/, '$1');
  const said = (/^\*\*Destination:\*\*[ \t]*(\S.*)$/m.exec(text)?.[1] ?? briefSaid)?.trim();
  if (!said) no(`neither its thread ${w.thread} nor its brief holds a destination`);
  // An earlier restart's line (with its later notes) is replaced in place, never doubled.
  const was = new RegExp(`Resume from the handoff in ${w.thread.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.(?: Read the [^()]* too \\([^)]*\\)\\.)?`);
  const destination = was.test(said) ? said.replace(was, () => tail) : `${said} ${tail}`;
  // #1088: the start again reopens its worktree on the work branch it has checked out (stacked PRs) and refuses any
  // other (reopenAt): checked here before --end, so that refusal changes nothing. A missing folder is made again.
  const at = typeof w.worktree === 'string' && existsSync(w.worktree) ? reopenAt(w.repoPath, w.worktree) : undefined;
  if (at?.why) no(`its worktree ${w.worktree} ${at.why}, so a start again would not reopen it: run --fresh ${name} again once it is the worker's worktree on a work branch`);
  // #1281: the model it will run on, given or kept, is held against today's proposal before --end, so a refusal
  // changes nothing: an owned riskiest file is never run below it, and a lower tier given needs --why, as at a start.
  const model = o.model || w.model || 'default';
  const proposal = proposeTier({ owns: w.owns, shares: w.shares, type: type[1], destination, role: w.role });
  const rank = (m) => TIERS.indexOf(tierOf(m));
  const raised = Boolean(o.model) && rank(w.model) >= 0 && rank(o.model) > rank(w.model);
  const lowered = Boolean(o.model) && (rank(w.model) < 0 || rank(o.model) < rank(w.model));
  const refused = tierRefusal({ model, proposal, why: lowered ? o.why : 'kept or raised' });
  if (refused) no(refused);
  // The start again gets a reason whenever its own check needs one, so its printed command works by hand too.
  const why = o.why || (raised ? 'raised at --fresh' : model === (w.model || 'default') ? w.why : undefined) || (tierRefusal({ model, proposal }) ? 'kept at --fresh' : undefined);
  // --now: it takes the place of the session it ends, whose memory comes back, so it never waits in the start queue.
  const args = [...startArgs({ ...w, domain, type: type[1], model, why, keepTools: o['keep-tools'] || w.keepTools }, destination), '--now'];
  // A `reported` mark would let --end mark its thread done (closeEndedThread): the work goes on in the new session. It
  // comes back when --end fails, so a refusal still changes nothing.
  const mark = (reported) => updateRegistry((ws) => ws.map((x) => {
    if (x.name !== name) return x;
    const { reported: _r, ...rest } = x;
    return reported ? { ...rest, reported } : rest;
  }));
  mark(undefined);
  // #1048: the session it leaves, named before --end (the pane may move its last live id once a new one starts).
  const left = s?.sessionId ?? lastLive(lastLiveIds(), w) ?? w.session;
  const child = (a, ms) => spawnSync(process.execPath, [SELF, ...a], { encoding: 'utf8', env: { ...process.env, ...freshQaEnv(w) }, cwd: CWD, timeout: ms, maxBuffer: 10e6 });
  // #1400: a start by hand does not know the QA workers its entry had, so a failure names them.
  const hadQa = w.qa?.length ? `. Its QA workers were ${w.qa.join(', ')}` : '';
  // Each child's stdout, and its stderr (--end's "stop … by hand" warnings), passed on whether it worked or not.
  const pass = (r) => {
    writeAll(r.stdout ?? '');
    if (r.stderr) process.stderr.write(r.stderr);
  };
  // Its work-ledger line says end "fresh": one session's segment of the task, not the task's end.
  const end = spawnSync(process.execPath, [SELF, '--end', name, '--keep-worktree'], { encoding: 'utf8', env: { ...process.env, ONSCOPE_LEDGER_END: 'fresh' }, cwd: CWD, timeout: 120e3, maxBuffer: 10e6 });
  pass(end);
  if (end.status !== 0) {
    const stays = (readRegistry().workers ?? []).some((x) => x.name === name);
    if (stays && w.reported) mark(w.reported);
    fail(stays ? `${name} was not restarted: --end ${name} failed (${firstLine(end)}); it stays registered` : `${name} was not restarted: --end ${name} did not finish (${firstLine(end) || `exit ${end.status ?? end.signal}`}) but removed it from the registry${hadQa}; start it with: node ${WORKER_SH} ${args.map(quote).join(' ')}`);
  }
  // #1048: logged once its session ended, so a start again that fails still counts the restart (its transcript stays).
  await logNumbers([{ w, event: 'fresh', session: left }]);
  const again = child(args, 600e3);
  pass(again);
  if (again.status !== 0) fail(`${name} was ended, but its start again failed (${firstLine(again)}). Its worktree and branch stay${hadQa}; start it with: node ${WORKER_SH} ${args.map(quote).join(' ')}`);
  writeAll(`restarted ${name} fresh: a new session on its handoff in ${w.thread}\n`);
  process.exit(0);
}
// #685: one the worker took out of its thread leaves only on a decision recorded since it was asked; until then it is
// named for the hour as dropped before a recorded answer (#707: the owner may have pressed it before it left; that
// press stays unrecorded, so the worker asks again). A press is never looked for here: a dropped one is no gate a press can
// answer, so nothing offers or records an allow for it.
function droppedLines(w) {
  const { rows, unread } = droppedOf(w, questionsOf(w));
  if (unread) return [`${w.name}: the [อนุมัติ] questions taken out of its thread could not be checked (${unread})`];
  return rows.flatMap(({ what: q, at, asked, id }) => {
    const d = lastDecision(D, w.name, id);
    if (d && Date.parse(d.at) >= Date.parse(asked)) return [];
    return [`${w.name} ${id} taken out of ${w.name}'s thread at ${hhmm(at)}: dropped before a recorded answer, not approved: ${q}`];
  });
}
// The master's own transcript: <config>/projects/<its cwd's folder>/<session>.jsonl, else any folder (a session moved by
// EnterWorktree writes under another one); null for an id that cannot be a session's.
function transcriptOf(sid) {
  const own = transcriptFile(CFG, sid, process.cwd());
  if (!own) return null;
  if (existsSync(own)) return own;
  const dir = join(CFG, 'projects');
  for (const d of quiet(() => readdirSync(dir), [])) {
    const f = join(dir, d, `${sid}.jsonl`);
    if (existsSync(f)) return f;
  }
  return null;
}
// Why an id is not open: decided already (its record here), or a request whose wait ended (denied unanswered), else
// unknown.
function goneWhy(name, id) {
  const done = lastDecision(D, name, id);
  if (done) return `${name}'s ${id} was decided already (${done.decision} by ${done.by} at ${done.at}): nothing changed`;
  const asked = /^\d{13}-\d+$/.test(id) ? Number(id.split('-')[0]) : 0;
  const wait = Number(quiet(() => readJson(join(D, 'broker.json'))?.timeoutSeconds, null) ?? 600) * 1000;
  if (asked && Date.now() >= asked + wait) return `${name}'s request ${id} is no longer in the queue: its wait ended at ${hhmm(asked + wait)} with no answer, so it was denied and did not run. ${name} asks the master in its thread for it; run --pending for the ids now`;
  return `${name} has no open request or [อนุมัติ] question ${id} (decided in the pane, or reworded): run --pending for the ids now`;
}
// #1322: where a go at `rev` merges: { head, branch, into, pr, pushes, current }, or a refusal that names the next step: a
// go never names a branch or base nobody proved, nor a push the guard holds. On GitHub it is the open PR whose head `rev` is,
// never the branch the worktree happens to be on; off GitHub the current branch into origin's default branch, assumed.
// `head` is the PR's own head: another commit than `rev` only when a squash left the same files under it.
function goTarget(w, rev) {
  const no = (why) => fail(`no go: ${why}`);
  const at = (...args) => quiet(() => git(['-C', w.worktree, ...args]), '');
  // One change: the same commit, or a squash of it, which has its files and starts from the same commit of the base. Equal
  // files on a base that moved would take the base's newer work out.
  const both = (a, b, read) => ((x) => x !== '' && x === read(b))(read(a));
  const same = (a, b, into) => a === b || (both(a, b, (c) => at('rev-parse', '--verify', '--quiet', `${c}^{tree}`)) && both(a, b, (c) => at('merge-base', c, `origin/${into}`)));
  const short = (sha) => plain(sha).slice(0, 12);
  const current = at('branch', '--show-current');
  // Where a fetch from origin and a push to it go, as git resolves them with the owner's whole config (insteadOf, pushurl).
  let urls = [];
  if (at('config', '--get-regexp', '^remote\\.origin\\.')) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
    try {
      urls = [[], ['--push', '--all']].flatMap((o) => git(['-C', w.worktree, 'remote', 'get-url', ...o, 'origin'], false, 10_000, env).split('\n'));
    } catch (err) {
      no(`origin's URL could not be read (${plain(err.message)}): fix it, then --go again`);
    }
  }
  const remotes = urls.map(githubRemote);
  const unknown = remotes.find((r) => r.unknown)?.unknown;
  const repo = remotes.find((r) => r.repo)?.repo;
  if (unknown) no(`the remote's host ${plain(unknown)} could not be told, or names no owner/repo: set origin to a github.com URL (https://github.com/<owner>/<repo>.git), or merge it by hand`);
  if (repo && remotes.some((r) => r.repo?.toLowerCase() !== repo.toLowerCase())) no('origin\'s fetch and push URLs do not name the same GitHub repo: make them one (git remote set-url [--push] origin <url>), then --go again');
  if (!repo) {
    if (!current) no(`${w.name}'s worktree is on no branch (detached HEAD), so there is no branch to name: have ${w.name} git switch to it, then --go again`);
    let base;
    try {
      base = defaultBase(w.worktree);
    } catch (err) {
      no(plain(err.message));
    }
    if (base.failed) no(`origin's default branch could not be told, since git fetch origin failed (${plain(base.failed)}): fix that, then --go again`);
    if (base.note) no('origin names no default branch this clone has: point origin\'s HEAD at main (git symbolic-ref HEAD refs/heads/main in the bare repo), git fetch origin, then --go again');
    const into = base.ref.replace(/^origin\//, '');
    if (into !== 'main') no(`origin's default branch is ${plain(into)}, and the guard passes a push to main alone: the owner merges this one`);
    if (!same(at('rev-parse', 'HEAD'), rev, into)) no(`${short(rev)} is not the tip of ${plain(current)}, which ${w.name}'s worktree is on, nor a squash of it: review its new head, then --go that`);
    if (!canMergePush(current)) no(`the guard cannot read the branch name ${plain(current)} in a push to main: have ${w.name} rename it (letters, digits, . _ / -; not main), then --go again`);
    return { head: rev, branch: current, into, pushes: true, current };
  }
  let prs;
  try {
    prs = ghRead(`repos/${repo}/pulls?state=open&per_page=100`, { pages: true }).flat();
    // Told by the PR's own base repo: GitHub answers a renamed repo's old name under the new one.
    for (const p of prs) p.own = p.head.repo?.full_name === p.base.repo.full_name;
  } catch (err) {
    const why = plain(err.message).slice(0, 200);
    no(`${why.startsWith('GitHub could not be read') ? why : `GitHub could not be read (${why})`}: run --go again`);
  }
  const mine = prs.filter((p) => p.own && p.head.sha === rev);
  // A squash of the current branch, pushed or not: the same files under another commit.
  if (!mine.length) mine.push(...prs.filter((p) => p.own && current && p.head.ref === current && same(p.head.sha, rev, p.base.ref)));
  if (mine.length > 1) no(`${mine.length} open PRs are at ${short(rev)}: ${mine.map((p) => `#${Number(p.number)} ${plain(p.head.ref)} into ${plain(p.base.ref)}`).join(', ')}. Close the ones that are not to be merged, then --go again`);
  if (!mine.length) {
    const fork = prs.find((p) => p.head.sha === rev);
    if (fork) no(`PR #${Number(fork.number)} at ${short(rev)} is a fork's (${plain(fork.head.repo?.full_name ?? 'a deleted repo')}), whose branch no worker here can push: the owner merges it on GitHub`);
    const moved = prs.find((p) => p.own && current && p.head.ref === current);
    if (moved) no(`PR #${Number(moved.number)} of ${plain(current)} is at ${short(moved.head.sha)}, which is not ${short(rev)} nor a squash of it: push the reviewed head, or review the new one, then --go again`);
    no(`no open PR at ${short(rev)}: have ${w.name} push the branch and open it, then --go again`);
  }
  const [{ number, head: { ref, sha: head }, base }] = mine;
  const into = base.ref;
  const pr = Number(number);
  if (!/^(?!-)[\w./@#+-]+$/.test(into)) no(`PR #${pr} has a base name no go line can carry: ${plain(into)}`);
  // The main clone's checkout counts too; worktreeList leaves it out.
  const main = quiet(() => mainTree(w.worktree), '');
  const trees = main ? [{ path: main, branch: quiet(() => git(['-C', main, 'symbolic-ref', '-q', 'HEAD']), '') }, ...worktreeList(main)] : [];
  const here = realpathSync.native(w.worktree);
  const holder = trees.find((x) => x.branch === `refs/heads/${ref}` && existsSync(x.path) && realpathSync.native(x.path) !== here);
  if (holder) no(`PR #${pr}'s branch is checked out in ${plain(holder.path)}: --go the worker that holds it`);
  // The guard passes a push to main alone, and a push skips the PR's base unless main is the default branch.
  if (into !== 'main' || base.repo.default_branch !== 'main') return { head, branch: ref, into, pr, pushes: false, current, github: repo, title: mine[0].title };
  // The push sends the local branch: the PR's own name, or the current one when it holds the head under another name.
  const tip = at('rev-parse', '--verify', '--quiet', `refs/heads/${ref}`);
  const branch = tip ? ref : same(at('rev-parse', 'HEAD'), head, into) ? current : '';
  if (!branch) no(`${w.name}'s clone has no branch ${plain(ref)}, which PR #${pr} is on: have ${w.name} git switch to it, then --go again`);
  if (tip && !same(tip, head, into)) no(`${plain(ref)} in ${w.name}'s clone is at ${short(tip)}, not the tip that was reviewed: it is not ${short(head)} nor a squash of it (new work, or a rebase onto a moved main), so it is a new head: have ${w.name} push it, review it, then --go that`);
  if (!canMergePush(branch)) no(`the guard cannot read the branch name ${plain(branch)} in a push to main: have ${w.name} rename it (letters, digits, . _ / -; not main), then --go again`);
  return { head, branch, into, pr, pushes: true, current, github: repo, title: mine[0].title };
}
// #1364: --rule-set <repo folder> ['<JSON>'] (lib/project-rule.mjs).
function ruleSet(path, [json, ...more]) {
  if (more.length) fail('--rule-set takes the repo folder and one JSON object in quotes: nothing was changed');
  // Any session: a project's rule is every session's, and it stands in for the owner's answer on each later go there
  // (the master's workers too), so a recorded session, which is not the master, does not write one. It reads the rule
  // and the trigger files, and its own --go follows the rule or, with none, takes --deploys as before there were rules.
  if (json !== undefined && sessionMine()) fail(`a project's merge and deploy rule is set from the onscope master, and this session hands work to workers by its own record (worker.mjs --session-master), so it is not the master: nothing was changed. Here it reads the rule (--rule ${JSON.stringify(path)}) and the trigger files (--rule-set ${JSON.stringify(path)} with no JSON), and --go on its own worker follows the rule, or with none takes --deploys. Tell the owner in one line: the rule is set from the onscope master`);
  const sid = recordedMaster();
  process.stdout.write(setRule({ D, path, json, declared: (repo) => Boolean(mergeOf(repo, configOf(brokerConfig()).merges)), master: sid }));
  process.exit(0);
}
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
    process.stdout.write(`by the project's rule of ${rule.at}: --deploys ${rule.deploys}, merge by ${plain(o.send)}\n`);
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
// Text from GitHub or a commit, on one line and with nothing a terminal obeys.
const plain = (s) => String(s).replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, ' ').trim();
// #1278: --pr <name>: what the master reads before a review or a go, in one block, each fact read now and one that could
// not be read said as failed, never as none. It ends with --inbox master's own read, so the reports come with it. It
// decides nothing: the review and --go's own checks stay as they are.
async function prBlock(name) {
  if (noQa) updateRegistry((ws) => ws.map((x) => (x.name === name ? { ...x, noQa } : x)));
  const workers = readRegistry().workers ?? [];
  const w = workers.find((x) => x.name === name);
  if (!w) fail(`no worker named ${name}`);
  if (!w.worktree || !existsSync(w.worktree)) fail(`${name} has no worktree to read its branch in`);
  const say = (what, read) => {
    let text;
    try {
      text = read();
    } catch (err) {
      text = `READ FAILED: ${String(err.stderr || err.message).trim().split('\n')[0].slice(0, 200)}`;
    }
    process.stdout.write(`${what}: ${plain(text)}\n`);
  };
  let pr;
  let why = '';
  try {
    const branch = git(['-C', w.worktree, 'branch', '--show-current']);
    if (!branch) throw new Error('its worktree is on no branch (detached HEAD)');
    const repo = githubRepo(git(['-C', w.worktree, 'config', '--get', 'remote.origin.url']));
    if (!repo) throw new Error('origin is no GitHub repo');
    // #1304: GitHub counts the limit times every nested list before it runs a query, and refuses 50 PRs with their
    // commits, issues and checks: the list takes plain fields, and the one PR is read with the nested ones.
    const gh = async (...args) => {
      const r = await runFor([which('gh'), 'pr', ...args], 30_000);
      if (r?.exitCode !== 0) throw new Error(r ? r.stderr.trim() || `gh exited ${r.exitCode}` : 'gh did not run or ran past 30 s');
      return JSON.parse(r.stdout);
    };
    const all = await gh('list', '-R', repo, '--head', branch, '--state', 'all', '--limit', '50', '--json', 'number,state,isCrossRepository,headRefOid');
    // --head matches a fork's branch of the same name too: only this repo's own count, the one at the worktree's head first.
    const list = all.filter((x) => x.isCrossRepository === false && /^[0-9a-f]{40}$/.test(x.headRefOid));
    const at = git(['-C', w.worktree, 'rev-parse', 'HEAD']);
    pr = list.find((x) => x.state === 'OPEN' && x.headRefOid === at) ?? list.find((x) => x.state === 'OPEN') ?? list.find((x) => x.headRefOid === at) ?? list[0];
    if (!pr) why = `no PR on ${branch} in ${repo}`;
    else {
      const { number } = pr;
      pr = undefined; // a failed read of it is no PR read, below
      const one = await gh('view', String(Number(number)), '-R', repo, '--json', 'number,url,state,isDraft,headRefOid,changedFiles,additions,deletions,commits,closingIssuesReferences,statusCheckRollup');
      if (!/^[0-9a-f]{40}$/.test(one?.headRefOid)) throw new Error(`gh gave no head for #${Number(number)}`);
      pr = one;
    }
  } catch (err) {
    why = `READ FAILED: ${String(err.message).split('\n')[0].slice(0, 200)}`;
  }
  const head = pr?.headRefOid;
  if (!pr) process.stdout.write(`PR of ${name}: ${plain(why)}\n`);
  else {
    const checks = (pr.statusCheckRollup ?? []).map((c) => `${JSON.stringify(plain(c.name ?? c.context))} ${plain(c.conclusion || c.state || c.status || 'unknown')}`);
    process.stdout.write(`PR of ${name}: #${Number(pr.number)} ${plain(pr.state)}${pr.isDraft ? ' DRAFT' : ''} ${plain(pr.url)}\nhead: ${head}\nchecks: ${checks.join(', ') || 'none on this head'}\nsize: ${Number(pr.changedFiles)} files, +${Number(pr.additions)} -${Number(pr.deletions)}, ${pr.commits.length} commits\ncloses: ${pr.closingIssuesReferences.map((i) => `#${Number(i.number)}`).join(', ') || 'no issue'}\n`);
    say('worktree', () => {
      const at = git(['-C', w.worktree, 'rev-parse', 'HEAD']);
      const planted = foreignRepo(w.worktree);
      if (planted !== undefined) return `not read: it holds a git repo of its own at ${JSON.stringify(planted)}, which git status would run programs from`;
      const n = uncommitted(w.worktree).length;
      return `${at === head ? 'on the PR head' : `HEAD ${at.slice(0, 12)} is not the PR head`}, ${n ? `${n} uncommitted files` : 'clean'}`;
    });
    let base;
    say('contains the default branch', () => {
      const b = defaultBase(w.worktree);
      base = b.ref; // as last fetched, when the fetch failed: good enough for the depth, never for this line
      if (b.failed) throw new Error(`git fetch origin: ${b.failed}`);
      const n = Number(git(['-C', w.worktree, 'rev-list', '--count', `${head}..${b.ref}`]));
      return n ? `NO, ${n} commits of ${b.ref} are missing` : `yes, all of ${b.ref}`;
    });
    say('review depth', () => {
      if (!base) throw new Error('no default branch to read it against');
      const d = spawnSync(process.execPath, [join(ROOT, 'skills', 'review', 'scripts', 'depth.mjs'), base, head], { cwd: w.worktree, encoding: 'utf8', timeout: 60_000 });
      if (d.status !== 0) throw new Error((d.stderr || d.stdout || `depth.mjs exit ${d.status}`).trim());
      return d.stdout.trim();
    });
  }
  try {
    process.stdout.write(`${plain(qaPrLine(w, workers, queuedQa(queueEntries())))}\n`);
  } catch (err) {
    process.stdout.write(`QA: the start queue could not be read (${firstWords(err)})\n`);
  }
  const skipped = skippedRoles(w).trim();
  if (skipped) process.stdout.write(`${skipped}\n`);
  await readInbox(MASTER_BOX);
}
// #1278: --land <name>: the steps after a worker's merge report, in one call: a commit on origin's default branch brought
// exactly the reviewed change, no later one took it back out (later commits are listed), the main clone is fast-forwarded, then --reported and --end run as their own commands, with
// their own checks. Everything is read before anything changes, and any doubt ends nothing.
function land(name) {
  const w = (readRegistry().workers ?? []).find((x) => x.name === name);
  if (!w) fail(`no worker named ${name}`);
  let unspent = '';
  const no = (why) => fail(`${name} was not landed: ${why}${unspent}. Nothing was ended`);
  const { go, spent, why } = latestGo(w);
  if (why) no(why);
  // #1305: the guard spends a go on the merge push it sees, never on one inside a merge script. So an unspent go is no
  // refusal by itself: the reads below say whether the reviewed change is on origin's default branch, and only then is
  // the go spent here. A judged go's deploy watch (--after-merge) starts from the guard's own spend: refused, as before.
  if (!spent && go.deploys === JUDGED) no(`its go ${go.id} is not spent, so no merge went through on it`);
  if (!spent) unspent = ` (its go ${go.id} is not spent either: the guard saw no merge push on it)`;
  if (go.reverts) no(`its merge was rolled back (${go.id} reverts ${go.reverts})`);
  if (go.deploys === JUDGED && !transcriptEntries(join(D, APPROVALS_FILE)).some((r) => r?.worker === name && r.kind === WATCH && r.carried === go.id && r.result === 'healthy')) no(`the judge gave its go and no watch of the deploy ended healthy: run ${afterMerge(name)} first`);
  let main;
  let ref;
  let merged;
  // The merge's time, for a hold set before it. The commit's own date is read only for a merge the guard did not see (by hand, by a
  // script): the worker can write that date, and on a merge it did see nothing was held between the go and it.
  let when = go.at;
  let note = '';
  try {
    main = mainTree(w.repoPath ?? w.worktree);
    const at = (...args) => git(['-C', main, ...args]);
    const def = defaultBase(main);
    if (def.failed) no(`git fetch origin failed (${def.failed})`);
    if (def.note || !def.ref.startsWith('origin/')) no(`origin's default branch could not be told (${def.note.trim() || def.ref})`);
    ref = def.ref;
    // The PR's own change: from its merge base, or the one the go recorded when the reviewed commits are on the default
    // branch themselves (a fast-forward, a merge commit). Compared by its changed lines (#1387: changedLines).
    const from = at('merge-base', go.head, ref);
    const held = from === go.head;
    const base = held ? go.mergeBase : from;
    if (!base) no(`${go.head.slice(0, 12)} is on ${ref} already and its go names no merge base to read the PR's change from: check it by hand`);
    const own = changedLines(main, base, go.head);
    const files = [...own.keys()];
    if (!files.length) no(`the reviewed head ${go.head.slice(0, 12)} changes no file against ${base.slice(0, 12)}`);
    const merge = (under, ours, theirs) => {
      try {
        return mergeTree(main, under, ours, theirs);
      } catch (err) {
        return no(`git could not tell where the change is: git merge-tree failed (${plain(String(err.reason ?? err.message).split('\n')[0])}); it needs git 2.40 or newer`);
      }
    };
    // Equal lines do not say where they are: the commit must also be the reviewed head merged into its parent. On the
    // PR's own base that merge is the reviewed tree, so no merge-tree is run.
    const placed = (c) => {
      const tree = at('rev-parse', `${c}^{tree}`);
      if (at('rev-parse', `${c}^1`) === at('rev-parse', base)) return tree === at('rev-parse', `${go.head}^{tree}`);
      const m = merge(base, `${c}^1`, go.head);
      return !m.conflicts.length && m.tree === tree;
    };
    const differs = (c) => firstDifference(own, changedLines(main, `${c}^1`, c)) || (placed(c) ? '' : 'its tree is not the reviewed head merged into its parent');
    const line = at('log', '--first-parent', '--format=%H %T %s', `${base}..${ref}`).split('\n').filter(Boolean).reverse().map((l) => { const [c, tree, ...subject] = l.split(' '); return [c, tree, subject.join(' ')]; }); // oldest first
    const names = (list) => `${list.slice(0, 5).map(plain).join(', ')}${list.length > 5 ? ` and ${list.length - 5} more` : ''}`;
    if (held && line.some(([c]) => c === go.head)) merged = go.head;
    else if (held) {
      // A merge commit: the oldest one on the default branch that holds the head, and it brought the PR's change alone.
      const by = at('rev-list', '--first-parent', '--ancestry-path', `${go.head}..${ref}`).split('\n').at(-1);
      const not = differs(by);
      if (not) no(`the merge commit ${by.slice(0, 12)} did not bring exactly the PR's change (${plain(not)}): compare them by hand`);
      merged = by;
    } else {
      const tree = at('rev-parse', `${go.head}^{tree}`);
      const same = line.filter(([, x]) => x === tree).map(([c]) => c);
      if (same.length) {
        // A squash changes exactly what the PR does; a rebase leaves only the PR's own commits before it. Anything else
        // that landed in between is undone by the reviewed tree, which never held it.
        const others = (c) => (differs(c) ? at('cherry', go.head, c, from).split('\n').filter((l) => l.startsWith('+ ') && l.slice(2) !== c).map((l) => at('log', '-1', '--format=%h %s', l.slice(2))) : []);
        merged = same.find((c) => !others(c).length);
        if (!merged) no(`${names(others(same[0]))} landed before its merge ${same[0].slice(0, 12)} and the reviewed head never held it, so this merge may have undone it: tell the owner, and have ${name} send the fix`);
      } else {
        // #1387: main moved between the review and the merge. The newest commit that changes the same files by the same lines.
        const sameFiles = (c) => git(['-C', main, 'diff-tree', '-r', '-z', '--no-renames', '--name-only', '--ignore-submodules=none', `${c}^1`, c], true).split('\0').filter(Boolean).join('\0') === files.join('\0');
        merged = line.findLast(([c]) => sameFiles(c) && !differs(c))?.[0];
        if (!merged) {
          const named = go.pr && line.findLast(([, , subject]) => subject.endsWith(`(#${go.pr})`))?.[0];
          const why = named ? `its merge ${named.slice(0, 12)} (#${go.pr}) did not bring exactly the PR's change (${plain(differs(named))})` : `no commit in ${from.slice(0, 12)}..${ref} has the tree of the reviewed head ${go.head.slice(0, 12)} or its changed lines`;
          no(`${why}: compare them by hand`);
        }
      }
    }
    if (!spent) when = new Date(Math.max(Date.parse(go.at), 1000 * Number(at('log', '-1', '--format=%ct', merged)))).toISOString();
    const after = (...paths) => git(['-C', main, '--literal-pathspecs', 'log', '--first-parent', '--format=%h %s', `${merged}..${ref}`, ...paths]).split('\n').filter(Boolean);
    // A later commit on the same files is no reason to refuse (#1387), unless it took the change, or part of it, back out:
    // merging the merged change into the default branch again then changes a file, or the file is deleted. A file that
    // conflicts has later edits on the same lines, which this cannot judge: named, to be read.
    const touched = after('--', ...files);
    let edited = [];
    if (touched.length) {
      const has = (rev) => new Set(git(['-C', main, '--literal-pathspecs', 'ls-tree', '-r', '-z', '--full-tree', '--name-only', rev, '--', ...files], true).split('\0').filter(Boolean));
      const [now, then] = [ref, merged].map(has);
      // A commit that is not the whole change by itself (a fast-forward, a rebase) is judged from the PR's base.
      const again = merge(differs(merged) ? base : `${merged}^1`, ref, merged);
      edited = files.filter((f) => again.conflicts.includes(f));
      const back = git(['-C', main, '--literal-pathspecs', 'diff-tree', '-r', '-z', '--no-renames', '--name-only', '--ignore-submodules=none', ref, again.tree, '--', ...files], true).split('\0').filter(Boolean);
      const gone = files.filter((f) => (then.has(f) && !now.has(f)) || (back.includes(f) && !edited.includes(f)));
      if (gone.length) no(`later commit${touched.length > 1 ? 's' : ''} on ${ref} took the change, or part of it, back out of ${names(gone)}, or deleted it: ${names(touched)}: read them first`);
      note += `later on ${ref}, on its files: ${names(touched)}\n`;
    }
    if (edited.length) note += `later commits edit the same lines of ${names(edited)}: check they kept the change\n`;
    const later = after().filter((c) => !touched.includes(c));
    if (later.length) note += `later on ${ref}, on other files: ${names(later)}\n`;
    const dirty = uncommitted(main);
    if (dirty.length) no(`the main clone ${main} has ${dirty.length} uncommitted file${dirty.length > 1 ? 's' : ''} (${dirty.slice(0, 3).join(', ')})`);
    const on = at('branch', '--show-current');
    // #1346: a local branch of another name is as good when its upstream is that very ref.
    if (on !== ref.slice('origin/'.length) && !(on && at('for-each-ref', '--format=%(upstream)', `refs/heads/${on}`) === `refs/remotes/${ref}`)) no(`the main clone ${main} is on ${on || 'no branch'}, not ${ref.slice('origin/'.length)} or a branch that tracks ${ref}`);
    // A branch ahead of the ref would pass the ff merge below as "already up to date", and a diverged one fail it after the go is spent.
    if (at('rev-list', '--count', `${ref}..HEAD`) !== '0') no(`the main clone ${main} is on ${on}, which has commits ${ref} does not`);
    // Spent before anything moves, so the go cannot carry one more push. Read again under the lock the guard spends it in,
    // and recorded as the guard's own spend is (via broker: no decision of the owner's, lastDecision).
    if (!spent) {
      const changed = withLock(join(D, APPROVALS_FILE), () => {
        const now = latestGo(w);
        if (now.go?.id !== go.id) return 'a newer go was recorded while it read';
        if (now.spent) return `the guard spent ${go.id} while it read`;
        recordApproval(D, { at: new Date().toISOString(), worker: name, id: `${Date.now()}-${process.pid}`, kind: 'request', what: `merge ${merged.slice(0, 12)} on ${ref}, pushed out of the guard's sight`, decision: 'allow', by: 'master', via: 'broker', proof: 'go-merge', carried: go.id });
        return '';
      });
      unspent = '';
      if (changed) no(`${changed}: run --land again`);
      unspent = ` (its go ${go.id} is spent now: one more push needs a new go, --land does not)`;
      note += `its go ${go.id} was not spent by a push the guard saw (a merge script), so it is spent now\n`;
    }
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
    git(['-C', main, 'merge', '-q', '--ff-only', ref], false, 120_000, env); // the owner's own config: a filter such as LFS needs it
  } catch (err) {
    no(String(err.stderr || err.message).trim().split('\n')[0].slice(0, 300));
  }
  process.stdout.write(`${name}'s merge is ${merged.slice(0, 12)} on ${ref}, with the change of the reviewed head ${go.head.slice(0, 12)}; ${main} is at ${ref}\n${note}`);
  // #1327: merged, so the ship questions about that branch are over. Any other of its name stays open, and so does one held since the merge.
  const left = setReady((tasks) => landTask(tasks, { repoPath: w.repoPath, github: originOf(w.repoPath), branch: go.branch ?? w.branch, pr: go.pr, at: go.at, merged: when })).filter((x) => sameTask(x, seenAt(w)));
  if (left.length) process.stdout.write(`still open under its name, for work not merged: ${left.map((x) => `${x.id} ("${plain(x.line || 'held')}")`).join(', ')}\n`);
  process.stdout.write(jobsDone(w, `merged as ${merged.slice(0, 12)}`, go.at));
  for (const step of ['--reported', '--end']) {
    const r = spawnSync(process.execPath, [SELF, step, name], { encoding: 'utf8', maxBuffer: 2 * TAIL_BYTES, env: { ...process.env, [JOBS_SAID]: '1' } });
    process.stdout.write(step === '--end' ? r.stdout ?? '' : '');
    process.stderr.write(r.stderr ?? '');
    if (r.status !== 0) fail(`${step} ${name} failed (${r.error?.message ?? `exit ${r.status}`}): run it by hand`);
  }
  process.exit(0);
}
const afterMerge = (name) => `node ${existsSync(WORKER_CMD) ? WORKER_CMD : SELF} --after-merge ${name}`;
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
// #1277: --after-merge <worker>: the watch of the worker's newest judged go, once its merge was let through. Exit 0 healthy, 2
// rolled back, 1 a failure for the owner. Each step is a merge-watch line in approvals.jsonl (via broker: no owner's decision).
function afterMergeOf(name) {
  const w = (readRegistry().workers ?? []).find((x) => x.name === name);
  if (!w) fail(`no worker named ${name}: --after-merge runs before --end`);
  if (!w.worktree || !existsSync(w.worktree)) fail(`${name} has no worktree to watch its merge from`);
  const file = join(D, APPROVALS_FILE);
  const mine = () => transcriptEntries(file).filter((r) => r?.worker === name);
  const recs = mine();
  const go = recs.findLast((r) => r.kind === GO && r.deploys === JUDGED && Date.parse(r.at) >= Date.parse(w.started ?? ''));
  if (!go) fail(`the judge gave ${name} no go since it started: nothing to watch`);
  if (!recs.some((r) => r.carried === go.id && r.proof === 'go-merge')) fail(`the go ${go.id} was not used: no merge ran on it, so there is nothing to watch yet`);
  let d;
  try {
    d = mergeOf(w.worktree, configOf(brokerConfig()).merges);
  } catch (err) {
    fail(`the merge of #${go.pr} is NOT watched: ${err.message}`);
  }
  if (!d) fail(`the merge of #${go.pr} is NOT watched: the owner's declaration of this repo is gone from broker.json`);
  const { code, line } = watchGo(d, go, { worktree: w.worktree, worker: name, rows: mine, record: (rec) => recordApproval(D, rec), lock: (fn) => withLock(file, fn) });
  process.stdout.write(`${line}\n${code === 0 ? jobsMerged(w, go.pr, go.at) : ''}`);
  process.exit(code);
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
// #1327: whether a finished PR ships by itself, asked before the work (lib/ship.mjs has the words, and each step of the rows of
// D/ready.json, one per question, which hold everything known of it). The question is the master's own: --approve master <id> records
// the answer, with its proof. No file is no row; one that cannot be read is an error, never an empty list.
const asksShip = (id) => transcriptEntries(join(D, ASKS_FILE)).some((r) => r?.id === id && r.ship);
const READY = join(D, READY_FILE);
function ready() {
  // #1201: the file is written before any hold's line and never removed, so a line without it is a list that was lost.
  const lines = [];
  eachLine(join(D, APPROVALS_FILE), (l) => {
    const r = l.includes(`"${SHIP}"`) && quiet(() => JSON.parse(l), null);
    if ((r?.kind === SHIP && r.decision === 'deny') || (r?.kind === GO && r.deploys === SHIP)) lines.push(r);
  });
  if (!existsSync(READY)) {
    const held = lines.findLast((r) => r.kind === SHIP);
    if (held) throw new Error(`${READY} is gone, and ${APPROVALS_FILE} holds PRs kept for the owner's word (the last: ${held.worker}, ${held.id}). Put it back from a backup; with none, ask the owner which PRs still wait, write {"version":1,"tasks":[]} there, and --hold each one's worker, started again where it has ended`);
    return [];
  }
  const { tasks, written } = readJson(READY) ?? {};
  if (!Array.isArray(tasks)) throw new Error(`${READY} could not be read as the ready list`);
  const got = putBack(tasks, lines, written);
  if (got.back.length && !toldBack) {
    toldBack = true;
    process.stderr.write(`${READY} is older than ${got.back.length} hold or ask line${got.back.length > 1 ? 's' : ''} of ${APPROVALS_FILE} (put back from a backup?), so those lines count over it (a hold holds, and a question asked again needs a new answer): ${plain(got.back.map((r) => `${r.worker} ${r.id} (${r.at})`).join(', '))}\n`);
  }
  return got.tasks;
}
let toldBack = false;
const setReady = (fn) => withLock(READY, () => {
  const was = ready();
  const tasks = fn(was);
  if (was.length || tasks.length) writeJsonAtomic(READY, { version: 1, written: new Date().toISOString(), tasks });
  return tasks;
});
// origin's owner/name on GitHub, in small letters, or undefined: a second registered clone of a repo is that repo (lib/approve.mjs, sameRepo).
const originOf = (dir) => quiet(() => githubRemote(git(['-C', dir, 'remote', 'get-url', 'origin'])).repo?.toLowerCase(), undefined) || undefined;
// Where worker `w`'s task is seen now: its repo, its name, its branches (the one it started on, the one checked out, the PR's) and its PR.
const seenAt = (w, { branch, pr } = {}) => ({ repoPath: w.repoPath, github: originOf(w.repoPath), names: [w.name], branches: [...new Set([w.branch, typeof w.worktree === 'string' && existsSync(w.worktree) ? quiet(() => git(['-C', w.worktree, 'branch', '--show-current']), '') : '', branch].filter(Boolean))], prs: pr === undefined ? [] : [pr], sessions: [w.session] });
// The newest answer recorded for a row since it was asked, for PR `pr` where one is meant (isAnswer): of the whole file, however old.
function shipAnswer(x, pr) {
  const file = join(D, APPROVALS_FILE);
  if (existsSync(file)) quiet(() => readFileSync(file).length, null) ?? fail(`${file} could not be read. Nothing was changed`);
  let rec;
  eachLine(file, (l) => {
    if (!l.includes(x.id) && !l.includes('"allow"')) return;
    const r = quiet(() => JSON.parse(l), null);
    if (isAnswer(r, x, pr) || datedBack(r, x, rec)) rec = laterAnswer(rec, r);
  });
  return rec;
}
const wordsOf = (tasks, on, pr) => tasks.filter((x) => sameTask(x, on)).map((x) => ({ x, ...wordOn(x, shipAnswer(x, pr)) })).filter((s) => s.why || s.yes);
// The questions that rule worker `w`'s PR, each with the owner's word on it. What the look learned (the PR, its branch) is kept.
const askedOf = (w, target) => ((on) => wordsOf(setReady((tasks) => joinTask(tasks, on)), on, target.pr))(seenAt(w, target));
function shipAsk(name, [line, ...more]) {
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(name) || name === MASTER_BOX || more.length) fail('--ship-ask takes one worker name and one line: --ship-ask <name> "<what changes for users>" [--repo <folder>, for a worker not started yet]');
  const said = String(line ?? '').replace(/\s+/g, ' ').trim();
  if (!said || /[[\]|\p{C}]|;;/u.test(said) || [...said].length > 100) fail('say what changes for users in one line of 1 to 100 characters, with no [ ] | or ;;');
  const w = (readRegistry().workers ?? []).find((x) => x.name === name);
  if (!w && !o.repo) fail(`no worker named ${name} runs: give --repo <folder>, the repo it will start in`);
  const repoPath = o.repo ? resolveRepo(o.repo) : w.repoPath;
  if (w && repoPath !== w.repoPath) fail(`${name} runs in ${w.repoPath}, not ${repoPath}: leave --repo out to ask about it, or --end it first`);
  const what = shipQuestion(name, basename(repoPath), said);
  const id = questionId(what);
  const at = new Date().toISOString();
  const there = { repoPath, github: originOf(repoPath), names: [name], branches: [] };
  if (ready().some((x) => x.id === id && !sameRepo(x, there))) fail('another repo of that name has this very question open: say the line in other words');
  const rows = setReady((tasks) => askTask(tasks, w ? seenAt(w) : there, { id, at, line: said, scope: w && scopeGlobs(w), runs: Boolean(w) }));
  // Asked now, so no go from before it carries the merge; dated after the row is written, as in hold().
  withLock(join(D, APPROVALS_FILE), () => recordApproval(D, voidRow(rows.at(-1), { at: new Date().toISOString(), worker: name, asked: true })));
  appendFileSync(join(D, ASKS_FILE), `${JSON.stringify({ at, worker: MASTER_BOX, id, what, ship: true, master: quiet(() => readJson(masterRecordFile())?.sessionId, null) ?? null })}\n`, { mode: 0o600 });
  process.stdout.write(`${MASTER_BOX} ${id} question ${what}\nask the owner once, with the plan: AskUserQuestion, its question starting "${MASTER_BOX} (${id})", with the options ${choicesOf(what).map((c) => `"${c}"`).join(', ')}; several workers: one call, one question each. On "${SHIP_YES}": node ${WORKER_SH} --approve ${MASTER_BOX} ${id} allow "${SHIP_YES}". On the other: the same with deny. No answer is a hold: ${w ? name : `start ${name} within the hour (it takes this question with it)`}${w ? ' works on' : ''} and do not ask again.${w ? ` Then run --rebrief ${name}, so it raises no merge question of its own.` : ''}\n`);
  process.exit(0);
}
// The ship questions a start takes with it, { live, said }: `said` tells of one that lapsed and of one of the unmerged task before.
// Written (`keep`) only once the start stands, so one that fails leaves them for the next.
function takeAsks(w, branches, keep) {
  const on = { repoPath: w.repoPath, github: originOf(w.repoPath), names: [w.name], branches: branches.filter(Boolean) };
  let was;
  const step = (tasks) => startTask((was = tasks), on, { at: new Date().toISOString(), scope: scopeGlobs(w), answered: (x) => shipAnswer(x) });
  const live = wordsOf(keep ? setReady(step) : step(ready()), on).map((s) => s.x);
  const show = (x) => `${x.id} ("${plain(x.line || 'held')}")`;
  const carried = live.filter((x) => !was.find((y) => y.id === x.id).waits);
  const lapsed = step(was).filter((x) => x.lapsed && !was.find((y) => y.id === x.id).lapsed);
  return { live, said: `${carried.length ? ` It carries the owner's ship question ${carried.map(show).join(', ')} of the unmerged task before it: another task needs its own --ship-ask.` : ''}${lapsed.length ? ` The ship question ${lapsed.map(show).join(', ')} was over an hour old with no answer, so it lapsed: ask again with --ship-ask if its merge deploys.` : ''}` };
}
// The brief's line on it: a merge question of the worker's own would ask the owner twice.
const shipLine = (live) => (live.length ? `- **Ship or hold (#1327):** the owner was asked before the work whether this PR goes live once done (${live.map((x) => x.id).join(', ')}), so this wins over the lines above and RULES "Merge": raise no \`[อนุมัติ]\` to merge it. Report it done; the master sends the go or keeps the PR ready. Raise one only when the master passes on that the go was refused.` : undefined);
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
const firstWords = (err) => plain(String(err?.stderr || err?.message || err).trim().split('\n')[0]).slice(0, 200);
// Why a commit's checks (readChecks) are not green, or none. A workflow run still queued has no check run yet, and a head no check ran on is not green.
const redOf = (checks) => [...new Set([...checks.problems, ...checks.states.filter((c) => !['success', 'neutral', 'skipped'].includes(c.state)).map((c) => `${c.name} is ${c.state}`), ...(checks.passed ? [] : ['no check run has passed on it'])])];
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
// What the ready list keeps of a held worker's entry, which ends with it, so --ship can print the start that brings it back (startArgs).
const startOf = (w) => ({
  ...Object.fromEntries(['name', 'repoPath', 'thread', 'parent', 'owns', 'shares', 'check', 'outOfScope', 'role', 'surfaces', 'helpers', 'model', 'why', 'keepTools', 'noQa', 'qaFor', 'qa'].map((k) => [k, w[k]])),
  domain: (typeof w.thread === 'string' && frontmatter(threadText(w.thread)).domain) || /^\*\*Domain:\*\* (.+)$/m.exec(quiet(() => readFileSync(w.brief, 'utf8'), ''))?.[1].trim(),
  type: /^(feat|fix|hotfix|release|chore)\//.exec(w.branch ?? '')?.[1],
});
// The line that starts the worker of a held PR again: the start must stand, so its model is one today's proposal lets it run on.
// A row that kept no start, or one no line can be made of, is started by hand from what the row says.
function shipStart(r, sid, repoPath, kept = 'kept at --ship') {
  const branch = plain(r.branch);
  const destination = `PR #${r.pr} is on the branch ${branch}: work there (git fetch origin, then git switch to it where the worktree is on another). Before any work check that git rev-parse HEAD is the commit of origin/${branch}, the head of the PR; where it is not, git merge --ff-only origin/${branch}, and if that fails stop and report it. Take origin/${plain(r.base)} into it, run its checks, push and report the head; change nothing else`;
  const byHand = `start it by hand (its row keeps no start that can be printed): a worker named ${plain(r.worker)} in ${plain(repoPath)}, told: ${destination}`;
  if (!r.start?.name || !r.start.repoPath) return byHand;
  const w = { ...r.start, model: r.start.model || 'default', master: sid };
  const proposal = proposeTier({ owns: w.owns, shares: w.shares, type: w.type, destination, role: w.role });
  const why = w.why || kept;
  if (tierRefusal({ model: w.model, proposal, why })) w.model = proposal.tier;
  return `start it again: node ${WORKER_SH} ${startArgs({ ...w, why: tierRefusal({ model: w.model, proposal }) ? why : w.why }, destination).map(quote).join(' ')}`;
}
// --hold <worker>: the owner said wait, in any words: the early yes is off, and so is every go and
// merge yes from before it. With the reviewed head: its finished PR goes on the ready list and the worker ends. A hold only ever keeps a PR back, so it asks for no proof.
// Any session: a PR put on the ready list or the teammate list by a recorded session carries that session's id
// (`master`), so --ready, --ship and --teammates, which name no worker, take a session's own rows only (askShown).
const heldBy = () => (sessionMine() ? { master: sessionMine() } : {});
function hold(name, [rev, ...more]) {
  if (more.length) fail('--hold takes the worker, and the reviewed head once its PR is finished: --hold <worker> [<reviewed head>]');
  const w = (readRegistry().workers ?? []).find((x) => x.name === name);
  const rows = ready().filter((x) => x.names.includes(name));
  if (!w && (rev || !rows.length)) fail(`no worker named ${name}${rows.some((x) => x.ready) ? ': its PR is on the ready list already' : rows.length ? ' runs: leave the head out to hold its task' : ''}`);
  const t = rev && goTarget(w, quiet(() => git(['-C', w.worktree, 'rev-parse', '--verify', '--quiet', `${rev}^{commit}`]), '') || fail(`${rev} is no commit in ${name}'s worktree`));
  if (t && !t.pr) fail(`${name} has no open PR on GitHub to put on the ready list`);
  const at = new Date().toISOString();
  const line = t && { worker: name, at, repo: w.repo ?? basename(w.repoPath), github: t.github, pr: t.pr, branch: t.branch, base: t.into, head: t.head, line: plain(t.title ?? '').slice(0, 100), start: startOf(w), ...heldBy() };
  // An ended worker's task is found by its questions, in each repo that has one.
  const ons = w ? [seenAt(w, t || {})] : [...new Set(rows.map((x) => x.repoPath))].map((repoPath) => ({ repoPath, github: rows.find((x) => x.repoPath === repoPath).github, names: [name], branches: [] }));
  const tasks = setReady((all) => ons.reduce((list, on) => holdTask(list, on, { id: `s-${randomBytes(4).toString('hex')}`, at, scope: w && scopeGlobs(w), ready: line }), all));
  const held = tasks.filter((x) => x.heldAt === at);
  // Dated after the rows are written: a go that read them before is older than this, so void. Under the lock the guard spends a
  // go in: from here the go is either used already or void.
  const { go, spent } = withLock(join(D, APPROVALS_FILE), () => {
    const now = new Date().toISOString();
    for (const x of held) recordApproval(D, voidRow(x, { at: now, worker: name }));
    return w ? latestGo(w) : {};
  });
  const was = !go ? '' : spent ? `; its go ${go.id} was used already, so that merge may be out: read origin now and tell the owner` : `; its go ${go.id} is void`;
  if (!t) {
    process.stdout.write(`${name} is on hold (${held.map((x) => x.id).join(', ')}): nothing ships it before the owner's own word${was}${keepPrs(held)}\n`);
    process.exit(0);
  }
  process.stdout.write(`${name}'s PR #${t.pr} is on the ready list (${READY})${was}; ask the owner nothing about it\n`);
  reportAndEnd(name);
}
// --reported, then --end with the worktree kept, each as its own command with its own checks. Ends this run.
function reportAndEnd(name) {
  for (const step of [['--reported', name], ['--end', name, '--keep-worktree']]) {
    const r = spawnSync(process.execPath, [SELF, ...step], { encoding: 'utf8', maxBuffer: 2 * TAIL_BYTES });
    process.stdout.write(step[0] === '--end' ? r.stdout ?? '' : '');
    process.stderr.write(r.stderr ?? '');
    if (r.status !== 0) fail(`${step[0]} ${name} failed (${r.error?.message ?? `exit ${r.status}`}): run it by hand`);
  }
  process.exit(0);
}
// --teammate <worker> (#1323): a finished PR a colleague reviews and merges goes on the teammate list and the worker
// ends. Its branch and worktree stay. Finished: open, no draft, and at the worktree's own HEAD. Only GitHub reads.
async function teammate(name) {
  const reg = readRegistry().workers ?? [];
  const w = reg.find((x) => x.name === name);
  if (!w) fail(`no worker named ${name}`);
  const no = (why) => fail(`${name} was not parked: ${why}. Nothing was changed`);
  const asked = openQuestions(w);
  if (asked.length) no(`it has an open question, which its end would leave behind: ${asked.map((q) => plain(q.what).slice(0, 120)).join('; ')}`);
  const live = await liveOf(reg);
  if (!live.read) no('claude agents --json could not be read, so whether its session is busy cannot be told');
  const s = live.of(w);
  if (s && !turnEnded(s, s.status === 'shell' ? runningTasks(s) : undefined)) no(`its session is ${s.status ?? 'running'}, mid-command: run it again once its turn has ended`);
  let unsaved;
  try {
    unsaved = uncommitted(w.worktree);
  } catch (err) {
    no(`its worktree's status could not be read (${firstWords(err)})`);
  }
  if (unsaved.length) no(`its worktree has uncommitted or untracked files: ${plain(unsaved.slice(0, 3).join(', '))}`);
  const reopens = reopenAt(w.repoPath, w.worktree);
  if (reopens.why) no(`its worktree ${w.worktree} ${reopens.why}, so no start would reopen it`);
  const github = originOf(w.repoPath) ?? no(`${w.repoPath} has no GitHub origin`);
  const branch = quiet(() => git(['-C', w.worktree, 'branch', '--show-current']), '') || no('its worktree is on no branch');
  let open;
  try {
    open = ghRead(`repos/${github}/pulls?state=open&per_page=100`, { pages: true, deadline: Date.now() + 30_000 }).flat().filter((p) => p.head.ref === branch && p.head.repo?.full_name === p.base.repo.full_name);
  } catch (err) {
    no(`GitHub could not be read (${firstWords(err)})`);
  }
  if (open.length !== 1) no(open.length ? `${open.length} open PRs are on ${plain(branch)}` : `no open PR is on ${plain(branch)}`);
  const [p] = open;
  if (p.draft) no(`PR #${p.number} is a draft, so it is not finished`);
  const held = ready().find((x) => (x.heldAt || x.ready) && sameTask(x, seenAt(w, { branch, pr: Number(p.number) })));
  if (held) no(`its task is held for the owner's word (${held.id} on the ready list), and the two lists are not mixed`);
  if (quiet(() => git(['-C', w.worktree, 'rev-parse', 'HEAD']), '') !== p.head.sha) no(`its worktree is not at the head of PR #${p.number}: push or take in the PR's commits first`);
  const row = { worker: name, at: new Date().toISOString(), repo: w.repo ?? basename(w.repoPath), repoPath: w.repoPath, github, pr: Number(p.number), branch, base: p.base.ref, title: plain(p.title ?? '').slice(0, 100), opened: p.created_at, start: startOf(w), ...heldBy() };
  setTeammateRows(D, (rows) => [...rows.filter((x) => !samePr(x, row)), row]);
  process.stdout.write(`${name}'s PR #${row.pr} waits on a teammate (${join(D, TEAMMATE_FILE)}); --teammates lists it\n`);
  reportAndEnd(name);
}
// --land sets it for its own --end: it has closed the worker's jobs by the go already, and named the ones that stay open.
const JOBS_SAID = 'ONSCOPE_JOBS_SAID';
// The job list (lib/jobs.mjs, docs/design/job-list.md). A worker reads it and changes nothing: its orders come from the master.
async function jobList() {
  const sid = process.env.CLAUDE_CODE_SESSION_ID;
  const workers = readRegistry().workers ?? [];
  if (o.jobs) {
    const next = (w) => /^## Next[ \t]*\n+(?!#)(.+)$/m.exec(threadText(w.thread).replace(/\r\n?/g, '\n'))?.[1].replace(/^- /, '') ?? '';
    const world = readWorld(D);
    const live = world.workers.length ? await liveOf(world.workers) : undefined;
    const runs = (w) => {
      if (w.kind === 'headless') return w.state === 'running' && supervisorRuns(w);
      const s = live.of(w);
      return s && !ended(s) ? true : live.read ? false : undefined;
    };
    process.stdout.write(listText(world, { asks: questionsOf, next, runs }));
    process.exit(0);
  }
  const marker = markerPath(sid);
  if (process.env.ONSCOPE_CLAIM || (sid && workers.some((w) => w.session === sid)) || (marker && existsSync(marker))) fail('a worker does not change the job list: say it in your report to the master. Nothing was changed');
  if (o.worker !== undefined) {
    const w = workers.find((x) => x.name === o.worker) ?? fail(`no worker named ${o.worker}: nothing was changed`);
    const { job, needs } = claimJob(D, o.job.trim(), { name: w.name, repoPath: w.repoPath });
    process.stdout.write(`${job.id} is ${w.name}'s now${needs ? `; it was to come after ${needs}, still open` : ''}\n`);
    process.exit(0);
  }
  let hid = false;
  // The words as they are stored: private spans out, on one line. A tag left over (never closed) could
  // hide words the owner meant or store private ones, so it is refused. Credentials are looked for as typed and as stored:
  // a key and its value on two lines meet only there.
  const keep = (t = '') => {
    const open = dropPrivateSpans(t);
    if (PRIVATE_TAG.test(open)) fail('the text holds a <private> tag without its other half: close it, or leave those words out. Nothing was changed');
    const said = oneLine(open);
    const shape = shapeOf(t) || shapeOf(said);
    if (shape) fail(`the text holds ${shape}: give it without that. Nothing was changed`);
    hid ||= open !== t;
    return said;
  };
  const kept = (...said) => (hid ? `the private part was left out; stored: ${said.filter(Boolean).map((x) => `"${x}"`).join(', why: ')}\n` : '');
  if (o['job-add'] !== undefined) {
    if (!o.repo || !isDir(resolve(o.repo))) fail('--job-add needs --repo <the project\'s folder>, a folder that is there: nothing was added');
    const { job, was } = addJob(D, { text: keep(o['job-add']), repoPath: quiet(() => mainTree(o.repo), undefined) ?? real(resolve(o.repo)), priority: o.priority, after: o.after?.split(/[\s,]+/).filter(Boolean), why: keep(o.why), by: sid });
    process.stdout.write(was ? `${job.id} holds that order already: nothing was added\n` : `${job.id} added for ${basename(job.repoPath)}. Start it with --job ${job.id}\n`);
    if (!was) process.stdout.write(kept(job.text, job.why));
    process.exit(0);
  }
  const as = o['job-done'] !== undefined ? 'done' : 'dropped';
  if (positionals.length > 1) fail(`--job-${as === 'done' ? 'done' : 'drop'} takes the job and one text in single quotes: nothing was changed`);
  const job = closeJob(D, (o['job-done'] ?? o['job-drop']).trim(), as, keep(positionals[0]));
  process.stdout.write(`${job.id} ${as}: "${job.text}"${workerLeft(job, workers)}\n${kept(job.closed.how)}`);
  process.exit(0);
}
// What a job closed by hand leaves behind. The job is closed by now, so a file that cannot be read is said and fails nothing.
function workerLeft(job, workers) {
  if (!job.worker) return '';
  if (workers.some((w) => w.name === job.worker && w.repoPath === job.repoPath)) return `. Its worker ${job.worker} still runs: --end it if nothing else is its work`;
  try {
    const waits = readWorld(D).queue.some((q) => q.name === job.worker && (q.repoPath === undefined || q.repoPath === job.repoPath));
    return waits ? `. Its worker ${job.worker} still waits to start: --unqueue ${job.worker}` : '';
  } catch (err) {
    return `. Whether its worker ${job.worker} still waits to start could not be read (${firstWords(err)})`;
  }
}
// #1400: what a new entry keeps of --no-qa and --qa-for (only a QA worker is tied to another).
let qaUnread = '';
function qaKept() {
  let qa = freshQa;
  try {
    qa = [...new Set([...freshQa, ...heldQa()])];
  } catch (err) {
    qaUnread = ` The QA record kept for ${o.name} could not be read (${firstWords(err)}).`;
  }
  return { ...(qa.length ? { qa } : {}), ...(noQa ? { noQa } : {}), ...(o['qa-for'] !== undefined && role && renamedRole(role.role).role === 'qa' ? { qaFor: o['qa-for'].trim() } : {}) };
}
// The starts that wait, read strictly: a queue that cannot be read is never read as none.
const queueEntries = () => (existsSync(queueFile()) ? (readJson(queueFile())?.entries ?? []) : []);
// The QA workers a held PR's row (--teammate, --hold) kept for this name while it had no entry. The start that brings it
// back takes them up again.
function heldQa() {
  const rows = [...teammateRows(D), ...ready().map((t) => t.ready).filter(Boolean)];
  return rows.flatMap((r) => (r.start?.name === o.name && r.start.repoPath === repo ? (r.start.qa ?? []) : []));
}
// The QA line and the expected time of a start, each read apart. The worker runs by now, so a file that cannot be read is
// said, never a stop.
function qaTimeLine(entry) {
  const read = (what, line) => {
    try {
      return line();
    } catch (err) {
      return ` ${what} could not be read (${firstWords(err)}).`;
    }
  };
  const workers = () => readRegistry().workers ?? [];
  const queued = [];
  const unread = read('The start queue', () => (queued.push(...queuedQa(queueEntries())), ''));
  const qa = read('The QA line', () => qaStartLine(workers().find((x) => x.name === entry.name && x.repoPath === entry.repoPath) ?? entry, workers(), o['qa-for'], queued));
  return `${qaUnread}${unread}${qa}${read('The expected time', () => expectedTime(readJobs(D), repo))}`;
}
// What a start prints of its job, once its worker is registered or queued. With no --job, an open job under that name is taken
// up, and said. The worker runs by now, so nothing here fails the start.
function jobLine() {
  if (order) return `${o.name} has job ${order.id}\n`;
  try {
    const had = jobsOf(readJobs(D), { name: o.name, repoPath: repo });
    return had.length ? `${o.name} takes up ${had.map((j) => `${j.id} ("${j.text.slice(0, 100)}")`).join(', ')}, linked to that name\n` : '';
  } catch (err) {
    return `the job list could not be read (${firstWords(err)})\n`;
  }
}
const openStill = (ids, why) => `job ${ids} is open still: ${why}. Close it with --job-done <id> '<what shows it>' once the owner has the result; if it is no longer wanted, --job-drop <id> '<why>'\n`;
const doneLines = (jobs) => jobs.map((j) => `job ${j.id} is done: "${j.text}"\n`).join('');
const idsOf = (jobs) => jobs.map((j) => j.id).join(', ');
// The jobs worker `w` had by `before` closed as done, its work shown merged: the lines that say so, and name the ones it got
// later, which stay open. Never fails its command.
function jobsDone(w, how, before) {
  try {
    const { closed, left } = closeJobsOf(D, w, how, { before });
    return doneLines(closed) + (left.length ? openStill(idsOf(left), `${w.name} got it later than what was shown done (${how})`) : '');
  } catch (err) {
    return `the job list was not updated (${firstWords(err)}): --job-done closes ${w.name}'s job by hand\n`;
  }
}
// A PR on a list (--ready, --teammates) counts as merged for its job only in the base it was listed for.
const mergedInto = (p, base) => p.merged === true && p.base?.ref === base && Number.isFinite(Date.parse(p.merged_at));
// A PR of `{ name, repoPath }`, listed or given its go `at`, that is seen merged: its job is done. While a worker of that name runs
// (it may be on more of the job) the merge is kept on the job instead, and that worker's own --land or --end closes it.
function jobsMerged(w, pr, at) {
  if (!(readRegistry().workers ?? []).some((x) => x.name === w.name && x.repoPath === w.repoPath)) return jobsDone(w, `PR #${pr} is merged`, at);
  try {
    const { closed } = closeJobsOf(D, w, '', { before: at, merged: pr });
    return closed.length ? `job ${idsOf(closed)} is open still: its PR #${pr} is merged, and ${w.name} runs, so its end after a done report closes it; --jobs shows the merge\n` : '';
  } catch (err) {
    return `the job list was not updated (${firstWords(err)}): PR #${pr} of ${w.name} is merged\n`;
  }
}
// Why the work in worker `w`'s worktree is not shown to be in the default branch, or ''. For any kind of worker, also one whose
// worktree --end never removes.
function workLeft(w) {
  const tree = typeof w.worktree === 'string' ? w.worktree : '';
  if (!tree || !existsSync(tree)) return 'its worktree is not there, so its work was not looked at';
  const dirty = dirtyLine(tree, { scratch: true });
  if (dirty) return dirty;
  if (!quiet(() => git(['-C', tree, 'symbolic-ref', '-q', 'HEAD']), '')) return DETACHED;
  try {
    const base = defaultBase(tree);
    const n = unmerged(tree, base.ref);
    return n ? `its work is not merged: ${n} commit${n === 1 ? '' : 's'} hold changes ${base.ref} lacks` : '';
  } catch (err) {
    return `it cannot be told whether its work is merged (${firstWords(err)})`;
  }
}
// --end: a job is done only by a merge of its own that onscope saw while this worker ran (jobsMerged), once its done report was
// taken and nothing unmerged is left in its worktree; any other stays open (docs/design/job-list.md). `removed`: its worktree
// went, which --end does only after that same look.
function jobsAtEnd(w, removed) {
  if (process.env.ONSCOPE_LEDGER_END === 'fresh' || process.env[JOBS_SAID]) return '';
  try {
    const mine = jobsOf(readJobs(D), w);
    if (!mine.length) return '';
    if (prWaits(readWorld(D), w)) return `job ${idsOf(mine)} stays open: its PR waits to be merged\n`;
    if (!w.reported) return openStill(idsOf(mine), 'no done report of its worker was taken (--reported)');
    const own = mine.filter((j) => mergeSeen(j, w));
    const why = own.length && !removed ? workLeft(w) : '';
    if (why) return openStill(idsOf(mine), why);
    const { closed, left } = own.length ? closeJobsOf(D, w, `${w.name} ended after its done report, its PR merged`, { ended: w }) : { closed: [], left: mine };
    return doneLines(closed) + (left.length ? openStill(idsOf(left), 'no merge of its own was seen') : '');
  } catch (err) {
    return `the job list was not updated (${firstWords(err)}): see --jobs\n`;
  }
}
// --teammates: the PRs that wait on a teammate, oldest first. Merged or closed ones leave the list; a failed read keeps its row.
function teammatesList() {
  const workers = readRegistry().workers ?? [];
  const sid = process.env.CLAUDE_CODE_SESSION_ID;
  const merged = [];
  const { lines, gone } = teammateView(teammateRows(D).filter(askShown), {
    read: (r) => {
      const p = pullNow(r, true);
      if (mergedInto(p, r.base)) merged.push(r);
      return p;
    },
    clean: plain,
    start: (r) => (workers.some((w) => w.name === r.worker && w.repoPath === r.repoPath) ? `${plain(r.worker)} runs: --wake it to take origin/${plain(r.base)} in, run its checks and push` : shipStart(r, sid, r.repoPath, 'kept at --teammates')),
  });
  if (gone.length) setTeammateRows(D, (rows) => rows.filter((x) => !gone.some((g) => samePr(g, x) && g.at === x.at)));
  process.stdout.write(lines.length ? `${lines.join('\n')}\n` : 'nothing waits on a teammate\n');
  for (const r of merged) process.stdout.write(jobsMerged({ name: r.worker, repoPath: r.repoPath }, r.pr, r.at));
  process.exit(0);
}
// #1201: the numbers of the open PRs on the held rows' branches, kept on the rows once the hold stands, so a branch renamed on GitHub is
// still found by its PR. What could not be read is said; the hold never waits for it.
function keepPrs(held) {
  try {
    const found = new Map();
    for (const github of new Set(held.map((x) => x.github).filter(Boolean))) {
      const open = ghRead(`repos/${github}/pulls?state=open&per_page=100`, { pages: true, deadline: Date.now() + 15_000 }).flat().filter((p) => p.head.repo?.full_name === p.base.repo.full_name);
      for (const x of held.filter((y) => y.github === github)) found.set(x.id, open.filter((p) => x.branches.includes(p.head.ref)).map((p) => Number(p.number)));
    }
    setReady((tasks) => tasks.map((x) => (found.get(x.id)?.length ? { ...x, prs: [...new Set([...x.prs, ...found.get(x.id)])] } : x)));
    return '';
  } catch (err) {
    return `. Its PR's number could not be read (${firstWords(err)}), so a branch renamed from here on is not found: run --hold again`;
  }
}
// A held PR as GitHub has it now. `settled`: asked again while GitHub works out whether it merges cleanly (`mergeable` is null till then).
function pullNow({ github, pr }, settled = false) {
  for (let i = 0; ; i++) {
    const p = ghRead(`repos/${github}/pulls/${pr}`, { deadline: Date.now() + 30_000 });
    if (!['open', 'closed'].includes(p?.state) || typeof p.head?.sha !== 'string') throw new Error(`GitHub's answer holds no state and head of #${pr}`);
    if (!settled || p.state !== 'open' || typeof p.mergeable === 'boolean' || i === 3) return p;
    sleep(1500);
  }
}
// --ready: the held PRs as GitHub has them now. One merged or closed there leaves the list, and a merge takes the hold from before it
// along (landTask); one that could not be read
// stays, and says so. What was printed goes to approvals.jsonl (kind `ready`), so --ship can tell what the owner had been shown.
function readyList() {
  const [gone, shown] = [[], []];
  const lines = ready().filter((x) => x.ready && askShown(x.ready)).map((x) => {
    const r = x.ready;
    let lead = `${plain(r.worker)} PR #${r.pr}`;
    try {
      lead += ` https://github.com/${r.github}/pull/${r.pr} | ${plain(r.repo)} | ${plain(r.line) || '(no line)'} | waits since ${dayTime(r.at)}`;
      const p = pullNow(r, true);
      if (p.state !== 'open') {
        // Merged into another base, it is not live by the merge it was held for. With no time of the merge the hold may be from after it.
        const over = mergedInto(p, r.base) ? { repoPath: x.repoPath, github: r.github, branch: r.branch, pr: r.pr, at: r.at, merged: p.merged_at } : undefined;
        gone.push({ ...x, over });
        const stays = !over || landTask([x], over).length > 0;
        return `${lead} | ${p.merged ? `merged${p.base?.ref === r.base ? '' : ` into ${plain(p.base?.ref)}`}` : 'closed'} on GitHub: off the list now, ${stays ? 'its hold stays' : 'and its hold with it'}`;
      }
      shown.push({ id: x.id, pr: r.pr, head: p.head.sha });
      const base = plain(p.base.ref);
      let checks;
      try {
        const deadline = Date.now() + 60_000;
        const red = redOf(readChecks(r.github, p.head.sha, requiredChecks(r.github, p.base.ref, deadline), deadline));
        checks = red.length ? `checks NOT green: ${plain(red.slice(0, 3).join('; '))}` : 'checks green';
      } catch (err) {
        checks = `checks: READ FAILED (${firstWords(err)})`;
      }
      return `${lead} | ${p.mergeable === true ? `merges cleanly into ${base}` : p.mergeable === false ? `CONFLICTS with ${base}` : 'GitHub does not say yet whether it merges cleanly'} | ${checks}${p.head.sha === r.head ? '' : ' | has commits newer than the reviewed head'}`;
    } catch (err) {
      return `${lead} | READ FAILED: ${firstWords(err)}`;
    }
  });
  if (gone.length) setReady((tasks) => gone.filter((g) => g.over).reduce((list, g) => landTask(list, g.over), tasks).map((x) => (gone.some((g) => g.id === x.id && g.ready.pr === x.ready?.pr && g.ready.at === x.ready.at) ? { ...x, ready: undefined } : x)));
  recordApproval(D, { at: new Date().toISOString(), kind: 'ready', by: 'master', via: 'master', rows: shown, ...heldBy() });
  for (const g of gone.filter((x) => x.over)) process.stdout.write(jobsMerged({ name: g.ready.worker, repoPath: g.repoPath }, g.ready.pr, g.ready.at));
  process.stdout.write(lines.length ? `${lines.join('\n')}\nShow the owner each one by its name and PR number. Once they type "ship all", "ship these" or "ship <name>", run --ship\n` : 'nothing is held for production\n');
  process.exit(0);
}
// --ship: the owner's newest typed message orders held PRs live (shipOrder): their yes is recorded for each PR, for that PR alone, and
// the next steps are printed. It is a yes as any other: a hold or a stop after the message takes it back, and --go checks the rest.
function shipOrdered() {
  const sid = recordedMaster();
  const file = transcriptOf(sid);
  const said = file ? ownersLast(transcriptEntries(file)) : { why: `no transcript of the master's session ${sid} under ${join(CFG, 'projects')}` };
  const tasks = ready();
  const got = said.why ? said : shipOrder(said.text, { rows: tasks.filter((x) => x.ready && askShown(x.ready)), reply: said.reply, shown: transcriptEntries(join(D, APPROVALS_FILE)).findLast((r) => r?.kind === 'ready' && askShown(r) && Date.parse(r.at) < Date.parse(said.at)) });
  if (got.why) fail(`nothing ships: ${plain(got.why)}. The owner's words that do: "ship all" or "ship these" after a --ready list, "ship <name>", "ship #<PR>", and nothing more`);
  // #1201: the order has no line in the file to compare a hold's with, so one dated after now is no order.
  if (Date.parse(said.at) > Date.now()) fail(`nothing ships: the owner's message is dated ${said.at}, after now: the clock was set back, so a hold since it may read as older. Have them order again`);
  const left = [...got.left];
  // Each step is made before its yes is recorded, so a row that cannot be read leaves no yes behind, and stops no other.
  const stepOf = ({ x, head }) => {
    const r = x.ready;
    const tag = `${r.worker} PR #${r.pr}`;
    const rec = { at: new Date().toISOString(), worker: r.worker, id: `ship-${randomBytes(4).toString('hex')}`, kind: SHIP, decision: 'allow', by: 'owner', via: 'master', master: sid, repoPath: x.repoPath, github: r.github, pr: r.pr, prompt: said.text.slice(0, 200), promptAt: said.at };
    const held = tasks.filter((y) => sameTask(y, { repoPath: x.repoPath, github: r.github, names: [r.worker], branches: [r.branch], prs: [r.pr] })).map((y) => wordOn(y, laterAnswer(shipAnswer(y, r.pr), rec)).why).find(Boolean);
    let why = held && `asked or held since that message: ${held}`;
    try {
      const p = why ? undefined : pullNow(r);
      if (p && p.state !== 'open') why = `${p.merged ? 'merged' : 'closed'} on GitHub`;
      else if (p && head && p.head.sha !== head) why = 'it has new commits since the list the owner was shown';
    } catch (err) {
      why = `READ FAILED (${firstWords(err)}): run --ship again`;
    }
    if (why) return left.push(`${tag}: ${why}`), [];
    const start = (readRegistry().workers ?? []).some((w) => w.name === r.worker && w.repoPath === x.repoPath) ? `it runs: --wake it to take origin/${plain(r.base)} in, run its checks, push and report the head`
      : shipStart(r, sid, x.repoPath);
    const step = `${tag} of ${plain(r.repo)}, branch ${plain(r.branch)}: ${start}\n   A diff changed since ${r.head.slice(0, 12)} is reviewed again (same-change.mjs), then --go ${r.worker} <reviewed head> --deploys ${SHIP}, and --land ${r.worker} once merged`;
    recordApproval(D, rec);
    return [step];
  };
  const steps = got.picks.flatMap((pick) => {
    try {
      return stepOf(pick);
    } catch (err) {
      return left.push(`${pick.x.ready.worker} PR #${pick.x.ready.pr}: its row on the ready list could not be read (${firstWords(err)})`), [];
    }
  });
  if (left.length) process.stdout.write(`left out, tell the owner: ${plain(left.join('; '))}\n`);
  if (!steps.length) fail('nothing ships');
  process.stdout.write(`the owner's yes is recorded for ${steps.length === 1 ? 'this PR' : `each of these ${steps.length} PRs`}. One at a time, each landed before the next starts:\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n`);
  process.exit(0);
}
// #919: a warning, never a refusal: the role skills the worker's brief named (namedRoleSkills) with no row in
// skill-usage.jsonl from its session, or from any session whose transcript sits in its worktree's project folder (a
// respawned worker's earlier session). A log or brief that cannot be read says so.
function skippedRoles(w) {
  const named = namedRoleSkills(quiet(() => readFileSync(w.brief || join(D, 'briefs', `${w.name}.md`), 'utf8'), ''));
  if (!named.length) return '';
  // The worktree's project folder name, as registered and as its real path (Claude Code names it from the cwd it sees);
  // a subagent's row sits in <project>/<session>/subagents/, so any folder of the row's path may be it.
  const tree = absDir(w.worktree);
  const folders = new Set([tree, quiet(() => realpathSync.native(tree), null)].map((d) => d && transcriptFile(CFG, 'x', d)).filter(Boolean).map((f) => basename(dirname(f))));
  const own = (r) => (typeof w.session === 'string' && r?.session === w.session) || (typeof r?.transcript === 'string' && r.transcript.split('/').some((p) => folders.has(p)));
  const file = join(D, 'skill-usage.jsonl');
  if (!existsSync(file)) return ` Warning (report-only): ${file} is not there, so whether ${w.name} invoked the role skills its brief named (${named.join(', ')}) is unchecked.`;
  // A skill called by its bare name (`dev`) is the plugin's skill of that name.
  const used = new Set(transcriptEntries(file).filter(own).flatMap((r) => (typeof r.skill !== 'string' ? [] : r.skill.includes(':') ? [r.skill] : [r.skill, `${r.skill}:${r.skill}`])));
  const missed = named.filter((s) => !used.has(s));
  if (!missed.length) return '';
  return ` Warning (report-only): ${w.name}'s brief named role skill${missed.length > 1 ? 's' : ''} ${missed.join(', ')} that it never invoked (${file}, its session and worktree): ask it why, or check its report names why, before you send the go line.`;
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
// #1323: a merge question's answer keeps the repo it was about, so a repo's own answers can be counted (allYes).
const repoOf = (w, q) => (w?.repoPath && isMerge(q) ? { repoPath: w.repoPath, github: originOf(w.repoPath) } : {});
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
// --ask <worker> "<question>" ["<choice>"…]: the master's own [อนุมัติ] question, so the owner's AskUserQuestion that
// holds its id (or the owner's typed yes to it) is a decision --approve records and passes to the worker, as for a
// question the worker asked. It decides nothing itself: --approve still needs the owner's own yes.
function askOwner(name, [question, ...given]) {
  const w = withMaster(readRegistry().workers ?? []).find((x) => x.name === name);
  if (!w) fail(`no worker named ${name}`);
  const q = unTagged(String(question ?? '')).replace(/\s+/g, ' ').trim();
  if (!q) fail('--ask takes the worker and the question: --ask <worker> "<question>" ["<choice>"…]');
  if (q.length > 200) fail(`the question is ${q.length} characters; keep it to 200, as a worker's question`);
  // ` ;; ` splits waiting_on_owner, and the last [a | b] holds the choices: a choice may hold neither, nor a bracket.
  if (q.includes(';;')) fail('a question may not hold ";;"');
  const choices = given.map((c) => c.replace(/\s+/g, ' ').trim());
  if (choices.some((c) => !choiceLabel(c) || /[[\]|]|;;/.test(c) || c.length > 60)) fail('each choice is 1 to 60 characters, with no [ ] | or ;;, and more than a (แนะนำ) mark');
  if (choices.length === 1) fail('give two choices or more (the yes first), or none for a plain yes or no');
  if (choices.length && choicesOf(q).length) fail('the question already ends in [choices]: give them there or as arguments, not both');
  if (new Set(choices.map(choiceLabel)).size !== choices.length) fail('two choices are the same');
  const asked = `[อนุมัติ] ${q}${choices.length ? ` [${choices.join(' | ')}]` : ''}`;
  const yes = choicesOf(asked)[0];
  const fix = yes === undefined ? undefined : mergeLabel(asked, yes);
  if (fix) fail(`--go would not read "${yes}" as the owner's yes to this merge, so the owner would be asked twice: ${fix.ask ? `ask it as "${fix.ask}" and ` : ''}give the yes first, such as "${fix.label}" (or "${fix.label} ขึ้น production"). Not asking to merge a PR? Reword it so it does not read as one`);
  // The worker's own question with the same words and choices, its spacing or (แนะนำ) marks aside, is this one: its id.
  const same = (x) => `${unTagged(x).replace(/\s*\[[^\]]*\|[^\]]*\][^[]*$/, '').replace(/\s+/g, ' ').trim()} [${choicesOf(x).join(' | ')}]`;
  const held = questionsOf(w).find((x) => same(x) === same(asked));
  const what = held ?? asked;
  const id = questionId(what);
  const open = held !== undefined;
  // #1031: recorded even when the worker's thread holds it, so it stays open its hour though the worker clears or
  // rewrites its thread; an ask of the id still open here is not recorded twice.
  if (!asksOf(w).some((r) => r.id === id)) appendFileSync(join(D, ASKS_FILE), `${JSON.stringify({ at: new Date().toISOString(), worker: name, id, what, master: quiet(() => readJson(masterRecordFile())?.sessionId, null) ?? null })}\n`, { mode: 0o600 });
  const labels = choicesOf(what);
  process.stdout.write(`${name} ${id} question ${what}\n${open ? 'already open: ' : ''}ask the owner now: run ${PENDING_LINE} first, then AskUserQuestion with the question starting "${name} (${id})"${labels.length ? ` and the options ${labels.map((c) => `"${c}"`).join(', ')}` : ' and a yes and a no option'}; on the owner's yes, node ${WORKER_SH} --approve ${name} ${id} allow${labels.length ? ' "<choice>"' : ''}. Open for an hour.\n`);
  process.exit(0);
}
async function approve(name, [id, verdict, choice, ...more]) {
  if (!id || !/^(allow|deny)$/.test(verdict ?? '') || more.length) throw new Error('--approve takes the worker, an id --pending printed and allow or deny: --approve <worker> <id> allow|deny ["<choice>"]');
  const reg = withMaster(readRegistry().workers ?? []);
  const w = reg.find((x) => x.name === name);
  if (!w) throw new Error(`no worker named ${name}`);
  const all = queued(D);
  const req = requestsOf(w, all).find((r) => r.id === id);
  const q = req ? undefined : questionsOf(w).find((x) => questionId(x) === id);
  if (!req && !q) throw new Error(goneWhy(name, id));
  if (req && choice !== undefined) throw new Error('a choice goes only with an [อนุมัติ] question; a request is allow or deny');
  const choices = q ? choicesOf(q) : [];
  // The label as the question shows it, its (แนะนำ) mark and all, is the same choice (#295).
  if (choice !== undefined) choice = choiceLabel(choice);
  // #863: a fallback AskUserQuestion with options of the master's own gets a label none of them, so the owner is asked
  // twice: each refusal names the labels to offer, word for word.
  // Raw inside the quotes, never JSON-escaped: a label holding a backslash or a quote is printed word for word (#881).
  const quoted = choices.map((c) => `"${c}"`);
  const exactly = quoted.length ? ` and whose options are exactly ${quoted.join(' and ')}` : '';
  // The master's own --ask question is not in the pane (SKILL.md Approvals): it is asked here whether the pane runs or not.
  const askAgain = `ask the owner again in one AskUserQuestion whose question starts "${name} (${id})"${exactly}, nothing of your own, then pass the pressed label`;
  const next = verdict === 'deny' ? '. A no takes no choice: run this again with deny alone'
    : !exactly ? '. A question with no choices takes a plain yes: run this again with allow alone'
    : q && masterOnly(w, q) ? `. Pass one of those labels word for word; ${id} is the master's own --ask question, which the pane does not show: ${askAgain}`
    : `. Pass one of those labels word for word; it still waits in the pane. Only if the pane is not running, ${askAgain}`;
  if (choice !== undefined && !choices.includes(choice)) throw new Error(`${id} offers ${quoted.length ? quoted.join(' or ') : 'no choices'}; "${choice}" is none of them${next}`);
  // #425: the pane is the one place to answer. A question the owner already answered there the same way is not decided
  // again here: nothing is recorded and the worker is not woken a second time. Another answer (a later no) goes on.
  const inPane = q ? paneDecided(w, id, q) : undefined;
  const same = (p) => p.decision === verdict && (verdict === 'deny' || (p.choice ?? choices[0]) === (choice ?? choices[0]));
  if (inPane && same(inPane)) {
    process.stdout.write(`${name}'s ${id} was decided in the pane: ${inPane.said}. Nothing recorded or sent here; say so in one line.\n`);
    process.exit(0);
  }
  const allow = verdict === 'allow';
  const sid = allow ? recordedMaster() : quiet(() => readJson(masterRecordFile())?.sessionId, null) ?? null;
  // #737: an open push-grant ask (push-grant.mjs --ask) waits too, so a yes after a reply that showed one beside this id
  // is no yes for this id.
  const grantAsks = quiet(() => openAsks(grantsOf(D)), []);
  const others = [...reg.flatMap((x) => [...requestsOf(x, all).map((r) => r.id), ...questionsOf(x).map(questionId)]), ...grantAsks.map((r) => r.id)].filter((x) => x !== id);
  const file = allow ? transcriptOf(sid) : null;
  const rows = file ? transcriptEntries(file) : [];
  const owners = Object.fromEntries([...reg.flatMap((x) => [...requestsOf(x, all).map((r) => [r.id, x.name]), ...questionsOf(x).map((y) => [questionId(y), x.name])]), ...grantAsks.map((r) => [r.id, r.worker])]);
  const siblings = [...requestsOf(w, all).map((r) => r.id), ...questionsOf(w).map(questionId), ...grantAsks.filter((r) => r.worker === w.name).map((r) => r.id)].filter((x) => x !== id);
  // #819: a typed yes from before the id's last decision (a later pane deny of it) is no yes for it, as for a press.
  const decidedAt = lastDecision(D, name, id)?.at;
  let proof = !allow ? { ok: false } : file ? ownerProof(rows, id, name, Date.now(), { choice, plain: choices[0], others, siblings, workers: reg.map((x) => x.name), owners, since: decidedAt, byName: name !== MASTER_BOX }) : { ok: false, why: `no transcript of the master's session ${sid} under ${join(CFG, 'projects')}` };
  // #352: the owner's press in the master's own AskUserQuestion that holds the id, a peer's message after it or not.
  // #371: a question the worker reworded (a new id) takes the owner's press on its old wording when its text differs
  // only in spacing, --pending listed the old id for this worker alone, no worker asked anything between that run and
  // the press (`asks`: when each open request and question was asked, in ms), and nothing was recorded for this worker
  // since.
  const asks = reg.flatMap((x) => [
    ...requestsOf(x, all).map((r) => ({ worker: x.name, id: r.id, at: Number(r.id.split('-')[0]) })),
    // #1122: dated by its newest ask (the master's --ask of a held id included), so a yes from before a re-ask is old.
    ...openQuestions(x).map((y) => ({ worker: x.name, id: questionId(y.what), at: Date.parse(newestAsk(x, questionId(y.what), y.at)) })),
  ]);
  // The --pending run it reads names this master's own worker command (PENDING_LINE), as given or with `~` for home.
  const worker = [WORKER_CMD, ...(WORKER_CMD.startsWith(`${home()}/`) ? [`~${WORKER_CMD.slice(home().length)}`] : [])];
  const reworded = q ? { text: q, choices, since: lastDecision(D, name)?.at, asks, worker } : undefined;
  // #763: a typed yes from before this id was asked is no yes for it, though only peers' messages came since. When the
  // ask's time is not recorded, a yes a peer's message, a notification or a meta line came after is refused: it may be that
  // old one (#819: the refusal names the meta line too).
  const askedAt = asks.find((a) => a.worker === name && a.id === id)?.at;
  if (proof.ok && (Number.isFinite(askedAt) ? !(Date.parse(proof.entry.timestamp) >= askedAt) : proof.skipped)) proof = { ok: false, why: Number.isFinite(askedAt) ? `the owner's latest prompt is from before ${id} was asked` : `a peer's message, a notification or a meta line came after the owner's latest prompt, and when ${id} was asked is not recorded, so the yes may be older than it` };
  const pressed = allow && file ? pressedProof(rows, id, name, Date.now(), { choice, plain: choices[0], others, since: decidedAt, reworded }) : null;
  if (pressed && !proof.ok) proof = pressed.ok ? pressed : { ok: false, why: `${proof.why}; nor did the owner press it: ${pressed.why}` };
  // Not the latest prompt: the owner's earlier merge order for this worker's merge question or push (#295, #299).
  if (allow && !proof.ok && file) {
    const chosen = choice ?? choices[0];
    const mergeQ = q !== undefined && isMerge(unTagged(q));
    // #1138: mergeYes, as --go reads the allow; a typed earlier order passes only a plain one (no condition: isStop).
    if (mergeQ ? mergeYes(q, chosen) && !isStop(chosen ?? '') : mergePush(req)) {
      const o = orderProof(rows, name, Date.now(), { pr: /#(\d+)/.exec(q ?? '')?.[1], since: decidedAt });
      proof = o.ok ? { ...o, via: 'order' } : { ok: false, why: `${proof.why}; nor is there an earlier order: ${o.why}` };
    } else if (mergeQ) proof.why += `; an earlier merge order passes only a plain merge choice, and "${chosen}" is none`;
  }
  // The owner's own no about the id (another choice pressed, or a stop or no typed after the press) undoes every yes
  // older than it: a typed yes, an earlier merge order.
  if (allow && proof.ok && pressed?.noAt && !(Date.parse(pressed.noAt) < Date.parse(proof.entry.timestamp))) proof = { ok: false, why: `the owner's later no: ${pressed.why}` };
  // The master's own --ask question is not in the pane: it is asked here (SKILL.md Approvals).
  if (allow && !proof.ok && masterOnly(w, q)) throw new Error(`not approved: ${proof.why}. Nothing was decided. ${id} is the master's own --ask question, which the pane does not show: ask it here as SKILL.md Approvals says, then run this again on the owner's yes`);
  if (allow && !proof.ok) throw new Error(`not approved: ${proof.why}. Nothing was decided. It waits in the pane: tell the owner in one line (${name}'s ${id}, รอในแท็บ pane) and never ask it again in chat; run this again only on a yes the owner types here unasked. If the pane is not running, ask it with AskUserQuestion whose question starts "${name} (${id})"${exactly}, then run this again on the owner's press (#763)`);
  const at = new Date().toISOString();
  const rec = {
    at, worker: name, id, kind: req ? 'request' : 'question', what: req ? requestLine(req) : q, decision: verdict, ...(choice !== undefined ? { choice } : {}),
    by: proof.ok ? 'owner' : 'master', via: 'master', master: sid, ...(!req && { ...(w.session && { session: w.session }), ...repoOf(w, q) }),
    ...(proof.ok ? { prompt: proof.text.slice(0, 200), promptAt: proof.entry.timestamp, promptSource: proof.entry.promptSource ?? 'mid-turn' } : {}),
    ...(proof.via ? { proof: proof.via } : {}), ...(proof.from ? { from: proof.from } : {}),
  };
  if (req) {
    // As the pane writes it: a temp file linked into place, so the broker never reads a half-written decision and
    // link(2) refuses one already there (the pane's press, another run).
    const target = join(D, 'queue', `${id}.decision`);
    const tmp = join(D, 'queue', `.${id}.${process.pid}-${Date.now().toString(36)}.tmp`);
    try {
      writeFileSync(tmp, allow ? `allow ${req.nonce}` : 'deny', { mode: 0o600 });
      linkSync(tmp, target);
    } catch (err) {
      throw new Error(err.code === 'EEXIST' ? `${id} was decided meanwhile (the pane, or another run): nothing changed` : `could not write the decision: ${err.message}`);
    } finally {
      quiet(() => rmSync(tmp, { force: true }));
    }
    try {
      recordApproval(D, rec);
    } catch (err) {
      throw new Error(`${id} is ${allow ? 'allowed' : 'denied'} (its decision is written), but ${join(D, APPROVALS_FILE)} could not record it: ${err.message}. Tell the owner in one line`);
    }
    process.stdout.write(`${verdict === 'allow' ? 'allowed' : 'denied'} ${name}'s ${id} (${rec.what}); recorded in ${join(D, APPROVALS_FILE)}. The broker answers the worker within a second.\n`);
    process.exit(0);
  }
  recordApproval(D, rec);
  // #1109: the master's own question (its own paid batch): the master asked it and acts on it, so nobody is woken.
  if (name === MASTER_BOX) {
    process.stdout.write(`${verdict === 'allow' ? 'allowed' : 'denied'} the master's own ${id} (${q}); recorded in ${join(D, APPROVALS_FILE)}.${!allow ? '' : asksShip(id) ? (choiceLabel(choice ?? choices[0] ?? '') === SHIP_YES ? ' Once that worker\'s PR is reviewed and green, its go is --deploys ship, with no further question' : ' That worker\'s PR is held: once reviewed, --hold it with its head') : ` Use it within the hour: --worker ${MASTER_BOX} --approval ${id}`}\n`);
    process.exit(0);
  }
  const asked = unTagged(q);
  const pick = choice ?? (allow ? choices[0] || 'อนุมัติ' : 'ไม่อนุมัติ');
  const text = relayOf(allow ? APPROVAL_FROM : DENIAL_FROM, at, id, `${approvedLine(name)} ${id}`, asked, pick);
  try {
    await wakeWorker(name, [text]);
  } catch (err) {
    // Recorded, not delivered: the record stands, and the pane offers ส่งซ้ำ of these same words (#425), never a new answer.
    // A wake that may have reached the worker (a copy started, the transcript unconfirmed) gets no line: never twice.
    let kept = !err.mayHaveReached;
    if (kept) {
      try {
        recordApproval(D, { at: new Date().toISOString(), worker: name, kind: WAKE_FAILED, of: at, what: q, why: String(err.message).slice(0, 300), text });
      } catch {
        kept = false;
      }
    }
    throw new Error(`${err.message}. The ${verdict} on ${id} stays recorded${kept ? '; the pane offers ส่งซ้ำ of it' : ''}`);
  }
}
// #425: how the owner already answered question `q` (id `id`) of worker `w` in the pane, or undefined: a press recorded
// since it was asked, a press in the worker's own session (recorded now, as --approved would), or the pane's delivery
// of an answer to it that has not reached the session yet.
function paneDecided(w, id, q) {
  const last = lastDecision(D, w.name, id);
  const since = Date.parse(newestAsk(w, id, openQuestions(w).find((x) => x.what === q)?.at));
  // For this ask only: since its stamp, else (no stamp) within the hour, as the pane reads a record.
  const fresh = (iso) => (Number.isFinite(since) ? Date.parse(iso) >= since : Date.now() - Date.parse(iso) < RELAY_MS);
  const said = (r, how) => ({ decision: r.decision, choice: r.choice, said: `${r.decision}${r.choice ? ` "${r.choice}"` : ''} ${how}` });
  if (last?.via === 'pane' && fresh(last.at)) return said(last, `(${hhmm(last.promptAt ?? last.at)}), recorded`);
  const p = panePressed(w.name, id, last);
  if (p.rec) return said(p.rec, `(${hhmm(p.rec.promptAt)}), recorded now`);
  // The pane's delivery not yet in the session, read as paneProof reads a delivered press: the pane's own shapes and
  // one of the question's choices, so a free-text reply is none.
  const deliveries = transcriptEntries(join(D, 'pane-deliveries.jsonl')).filter((d) => d?.by === 'pane' && d.worker === w.name && fresh(d.at));
  const asPrompt = (d) => ({ type: 'user', timestamp: d.at, origin: { kind: 'plugin', name: 'onscope', asUser: true }, message: { content: String(d.text ?? '').trim() } });
  const sent = paneProof(deliveries.map(asPrompt), q, w.name, Date.now(), { deliveries, others: questionsOf(w).filter((x) => x !== q), answers: answersOf(D, w.name) });
  if (!sent.decision) return undefined;
  const r = said(sent, `at ${hhmm(sent.entry.timestamp)}, not in ${w.name}'s session yet`);
  return { ...r, said: `the pane sent the owner's ${r.said}` };
}
// Run by a worker, before it acts on a relayed approval: the record, not the message, is the proof.
// #356: the owner's press in the master pane is recorded here too, on the worker's first --approved after it: the
// question still open in its thread, the press in its own session after the question was asked (lib/approve.mjs
// paneProof). The record is the proof either way, so the worker acts on a recorded decision only.
const isoOr = (x) => (Number.isFinite(Date.parse(x)) ? x : undefined);
// The question's own waiting_stamps stamp (the pane's `stamped`), or undefined.
function stampOf(text, q) {
  const all = rawLine(text, 'waiting_on_owner').split(' ;; ').map((x) => x.trim());
  const stamps = rawLine(text, 'waiting_stamps').split(' ;; ').map((x) => x.trim());
  const [wasAt, tag] = [rawLine(text, 'waiting_at'), rawLine(text, 'waiting_stamps_at')];
  return (stamps.length === all.length && (!tag || tag === wasAt) && isoOr(stamps[all.indexOf(q)])) || undefined;
}
const askedAt = (text, q) => stampOf(text, q) || isoOr(rawLine(text, 'waiting_at'));
// #685: the [อนุมัติ] questions a worker's thread took out within the hour (map.mjs logs each in its domain's dropped-asks.jsonl
// with its ask's stamp) that it does not hold again, the newest of each id.
const DROPPED_FILE = 'dropped-asks.jsonl';
// `from` (ms): every one since then instead, an earlier start of the worker on this thread included (#1323).
function droppedOf(w, open, from) {
  const now = Date.now();
  const mine = new Map();
  // Its thread's own domain only (a thread of the same name elsewhere is another's), and since this worker started (a
  // worker ended earlier on the same thread name is another's). `started` is floored to the second, so a row written
  // since the start is never before it.
  const domain = frontmatter(threadText(w.thread)).domain;
  const since = from ?? (Date.parse(w.started) || 0);
  const within = from === undefined ? RELAY_MS : Infinity;
  const file = typeof domain === 'string' ? join(domainDir(domain), DROPPED_FILE) : '';
  // A file there that cannot be read is told, never read as no dropped question (a failed read is not "none found").
  if (file && existsSync(file) && !quiet(() => (readFileSync(file).length, true), false)) return { rows: [], unread: `${file} could not be read` };
  for (const r of file ? transcriptEntries(file) : []) {
    // A question is one line: a `what` with a line break would print as rows of its own (a forged open question).
    if (r?.thread !== w.thread || !(Date.parse(r.at) >= since) || typeof r.what !== 'string' || /[\r\n]/.test(r.what) || !approvalsOf(r.what).length || !(now - Date.parse(r.at) < within)) continue;
    // No stamp (a thread from an older map.mjs): a decision within the hour before the drop answers it, as for an open one.
    const asked = isoOr(r.asked) ?? new Date(Date.parse(r.at) - RELAY_MS).toISOString();
    mine.set(questionId(r.what), { id: questionId(r.what), what: r.what, at: r.at, asked });
  }
  return { rows: [...mine.values()].filter((r) => !open.includes(r.what)) };
}
// The pane's newest line in pane-presses.jsonl (mods/lib/pane-delivery.mjs) for this worker's question, since it was
// asked and within the hour, as paneProof's answer; a withdrawn press (ทิ้ง) or a choice the question does not offer is
// none (undefined: the transcript is read as before).
function heldPress(name, q, asked, within = RELAY_MS) {
  // The pane appends in press order, so the last line is the newest. A line dated ahead of now (a skewed clock, a
  // hand-written one) is none: it would beat every newer answer typed in the worker's session.
  const now = Date.now();
  const r = transcriptEntries(join(D, 'pane-presses.jsonl')).filter((x) => x?.by === 'pane' && x.worker === name && x.what === q && Date.parse(x.at) > Date.parse(asked) && now - Date.parse(x.at) < within && Date.parse(x.at) <= now + 5000).at(-1);
  if (!r || r.withdrawn || typeof r.choice !== 'string') return undefined;
  const choices = choicesOf(q);
  const choice = choiceLabel(r.choice);
  if (!choices.includes(choice) && !/^(?:ไม่ทำ|เก็บไว้ทำทีหลัง):/.test(choice)) return undefined;
  return { decision: choice === choices[0] ? 'allow' : 'deny', choice, entry: { timestamp: r.at, promptSource: 'pane-press' }, text: String(r.text ?? choice) };
}
// #820 item 8: the threads the pane shows a worker's questions from (mods/master-pane.tsx heldThreads): its registered
// thread, and one its session (the registry's or the last live id) wrote that no registered worker holds.
function heldTexts(w) {
  const reg = readRegistry().workers ?? [];
  const registered = new Set(reg.map((x) => x.thread).filter(Boolean));
  const ids = new Set([w.session, lastLive(lastLiveIds(), w)].filter(Boolean).map((x) => quiet(() => sessionSlug(x), x)));
  const own = threadText(w.thread);
  const more = quiet(() => listDomains(), []).flatMap((d) => {
    const dir = join(domainDir(d), 'threads');
    return quiet(() => readdirSync(dir), []).filter((f) => f.endsWith('.md')).map((f) => readText(join(dir, f)));
  }).filter((t) => { const f = frontmatter(t); return f.id !== w.thread && ids.has(f.session) && !registered.has(f.id); });
  return [own, ...more];
}
function panePressed(name, id, last) {
  const p = pressOf(name, id, last);
  if (!p.decision) return p;
  return recordPress(p, name, id);
}
function recordPress(p, name, id) {
  const { w, q } = p;
  const rec = { at: new Date().toISOString(), worker: name, id, kind: 'question', what: q, decision: p.decision, choice: p.choice, by: 'owner', via: 'pane', session: w.session, prompt: p.text.slice(0, 200), promptAt: p.entry.timestamp, promptSource: p.entry.promptSource, ...(p.takenBack && { takenBack: true }), ...repoOf(w, q) };
  try {
    recordApproval(D, rec);
  } catch (e) {
    // A worker that cannot write the data folder: the press stays unrecorded, so nothing is approved; the master,
    // which may, records it with the same command.
    return { why: `the owner's press (${p.choice ?? p.decision}) is in ${name}'s session, but this session cannot record it (${e.code ?? e.message}): send the master one line asking it to run --approved ${name} ${id}, which records it` };
  }
  return { rec };
}
// #1316: the decision `r` recorded for worker `w`, or, when it is the owner's allow on a question and the owner typed a
// message in the worker's session since that takes it back (approve.mjs takesBack), the deny recorded now in its place.
// The question may have left the thread (takeOut), so its words are the record's.
function stillYes(w, id, r) {
  if (!w || r?.kind !== 'question' || r.decision !== 'allow' || r.by !== 'owner') return r;
  const files = [...new Set([w.session, lastLive(lastLiveIds(), w), r.session].filter(Boolean))].map(transcriptOf).filter(Boolean);
  const all = files.flatMap((f) => transcriptEntries(f)).sort((a, b) => (Date.parse(a?.timestamp) || 0) - (Date.parse(b?.timestamp) || 0));
  const others = heldTexts(w).flatMap((t) => rawLine(t, 'waiting_on_owner').split(' ;; ').map((x) => x.trim())).filter((x) => x && x !== 'null' && x !== r.what);
  const back = stopAfter(all, r.what, r.via === 'pane' ? r.promptAt : r.at, others, answersOf(D, w.name));
  if (!back) return r;
  // One that cannot be recorded is a deny here all the same.
  return recordPress({ ...back, w, q: r.what }, w.name, id).rec ?? { ...r, decision: 'deny', takenBack: true, prompt: back.text.slice(0, 200) };
}
// As stillYes, for an allow of the question's current ask only: one asked again after it (its thread stamp, or the
// master's --ask) waits for the owner's answer, and a deny recorded now would read as that answer (--approved checks the
// ask first by itself). waiting_at proves no new ask, so a thread with no stamps is read as before.
function stillYesOfAsk(w, id, r) {
  const at = Date.parse((r?.via === 'pane' && r.promptAt) || r?.at);
  const asked = [...openQuestions(w).filter((x) => questionId(x.what) === id).map((x) => x.stamp), ...asksOf(w).filter((x) => x.id === id).map((x) => x.at)];
  return asked.some((t) => Date.parse(t) > at) ? r : stillYes(w, id, r);
}
// The owner's press on question `id` since it was asked, in the pane's held presses or the worker's own session
// (paneProof's { decision, choice, entry, text } plus the worker `w` and the question `q`), or { why }. Reads only.
// `within`: how old a press may be; only --pending passes more than the hour (#1098), and records nothing from it.
// The pane's newest press on `q` made at or before `before` (its choice and time) with no withdraw line after it in
// pane-presses.jsonl, or undefined. The pane writes no line when it delivers one: the caller checks the transcripts.
function keptBefore(name, q, before) {
  const rows = transcriptEntries(join(D, 'pane-presses.jsonl')).filter((x) => x?.by === 'pane' && x.worker === name && x.what === q);
  const i = rows.findLastIndex((x) => !x.withdrawn && typeof x.choice === 'string' && Date.parse(x.at) <= Date.parse(before));
  return i < 0 || rows.slice(i + 1).some((x) => x.withdrawn) ? undefined : { choice: choiceLabel(rows[i].choice), at: rows[i].at };
}
// A decision --approved no longer takes: an hour past the press it records (a pane one), else past its own time.
// #1261: an owner's yes to a merge question that names a window holds to the window's end instead, as --go reads it.
const expired = (r) => !(Date.now() < yesEnds(r));
function pressOf(name, id, last, { within = RELAY_MS } = {}) {
  const w = (readRegistry().workers ?? []).find((x) => x.name === name);
  const texts = w ? heldTexts(w) : [''];
  const text = texts.find((t) => approvalsOf(rawLine(t, 'waiting_on_owner')).some((x) => questionId(x) === id)) ?? texts[0];
  const open = rawLine(text, 'waiting_on_owner').split(' ;; ').map((x) => x.trim()).filter(Boolean);
  const q = approvalsOf(rawLine(text, 'waiting_on_owner')).find((x) => questionId(x) === id);
  if (!q) return { why: `${id} is no open [อนุมัติ] question in ${name}'s thread (keep it there until --approved prints APPROVED or DENIED)` };
  const asked = askedAt(text, q) && newestAsk(w, id, askedAt(text, q));
  if (!asked) return { why: `${name}'s thread does not say when ${id} was asked` };
  // A decision recorded since it was asked stands: only the question asked again (a newer stamp) is open to a press.
  // #1157: one past the hour no longer does (--approved refuses it: "ask again"), so a press after it answers this ask
  // (a question --fresh carried to a new session word for word keeps its stamp). A press before it never does.
  const decided = last && Date.parse(last.at) >= Date.parse(asked);
  if (decided && !expired(last)) return {};
  const since = decided ? last.at : asked;
  // The registry's id and the pane's last live one (a resumed worker runs on under a new id; the pane reaches it there).
  const sessions = [...new Set([w.session, lastLive(lastLiveIds(), w)].filter(Boolean))];
  // #693: a press the pane holds for a busy worker is in no transcript yet; the pane wrote it to pane-presses.jsonl.
  // An answer in the transcript newer than that press (the owner's own words in the worker's session) wins over it.
  const held = heldPress(name, q, since, within);
  // The hour says whether a press may be used, never whether a stop after it is seen: its copy may land past it.
  const kept = held ?? heldPress(name, q, since, Infinity);
  const files = sessions.map(transcriptOf).filter(Boolean);
  if (!files.length && !held) return { why: `no transcript of ${name}'s session ${w.session} under ${join(CFG, 'projects')}` };
  const all = files.flatMap((f) => transcriptEntries(f)).sort((a, b) => (Date.parse(a?.timestamp) || 0) - (Date.parse(b?.timestamp) || 0));
  const others = open.filter((x) => x !== q);
  const answers = answersOf(D, name);
  const proof = files.length ? paneProof(all, q, name, Date.now(), { since, deliveries: transcriptEntries(join(D, 'pane-deliveries.jsonl')), sessions, others, answers, within }) : {};
  // #1159 review: the pane keeps a press for a session that cannot take it yet and delivers it later, so a prompt
  // dated after the expired record may be a press made before it. One with the decision of such a kept press, still
  // not withdrawn, is that old press: no proof of a new one. A kept press was used, so it explains no later prompt,
  // when it is the record's own press (round 3: an --approved that read it from pane-presses.jsonl, #693,
  // leaves no answer in any transcript), or when its answer reached this session or the recording one before the
  // record, typed or submitted by the pane (pane-deliveries.jsonl).
  const row = decided ? keptBefore(name, q, last.at) : undefined;
  const decisionOf = (choice) => (choice === choicesOf(q)[0] ? 'allow' : 'deny');
  // Round 4: the record's own press only, the same time and decision (--approved stamps promptAt with the row's time).
  const recorded = row && Date.parse(row.at) === Date.parse(last.promptAt) && decisionOf(row.choice) === last.decision;
  const before = row && !recorded && [...new Set([...files, last.session && transcriptOf(last.session)].filter(Boolean))].flatMap((f) => transcriptEntries(f)).filter((e) => Date.parse(e?.timestamp) <= Date.parse(last.at)).sort((a, b) => (Date.parse(a?.timestamp) || 0) - (Date.parse(b?.timestamp) || 0));
  const delivered = row && (recorded || paneProof(before, q, name, Date.parse(last.at), { since: row.at, deliveries: transcriptEntries(join(D, 'pane-deliveries.jsonl')), sessions: [...sessions, last.session].filter(Boolean), others, answers, within: Infinity }).decision === decisionOf(row.choice));
  // Round 4: the pane still delivers a kept press the record took from pane-presses.jsonl once the session is idle,
  // up to LATE_MARGIN_MS before that press's hour (deliverQueued drops one older), and the prompt lands soon after: a
  // prompt of its decision within the hour is that delivery. The window stays the hour: a press after it is new.
  const late = recorded && proof.decision === last.decision && Date.parse(proof.entry.timestamp) <= Date.parse(row.at) + RELAY_MS;
  const said = late || (row && !delivered && proof.decision === decisionOf(row.choice)) ? {} : proof;
  const p = held && !(said.decision && Date.parse(said.entry.timestamp) > Date.parse(held.entry.timestamp)) ? held : said;
  // #1312: a stop the owner typed after the held press takes it back, and the pane's copy of that press delivered after
  // the stop too (the choice, or `<question> → <choice>`). A new press writes a newer row, so it passes; a plain yes typed
  // after the stop passes unless that copy lands after it, which is a deny (the safe side).
  const copy = p === held || choiceLabel(p.text ?? '') === kept?.choice || p.text?.includes(' → ');
  // #1318: a kept press past the hour with no copy delivered is no answer, but a stop after it is the deny --pending names.
  const back = kept?.decision === 'allow' && (p.decision === 'allow' ? copy : !p.decision) ? stopAfter(all, q, kept.entry.timestamp, others, answers) : undefined;
  return p.decision || back ? { ...p, ...(back && { choice: undefined, ...back }), w, q } : p;
}
// #689: --end marks an ended background worker's thread done (through map.mjs as that session, once its session is
// stopped or gone) when the worker had reported since the thread's last write, it is in progress or waiting, and
// nothing else waits but review items. Only a thread that session owns, and no other registered worker is on, is
// touched. Returns the line to print, or ''.
function closeEndedThread(w, others, gone) {
  // Only once its session was stopped here or is shown gone (known only for a kind "bg" worker with a session, so an
  // adopted or terminal one never gets here): one left open, as the owner's own terminal, is still at work.
  if (!gone || typeof w.thread !== 'string') return '';
  const id = w.thread;
  if (others.some((x) => x.thread === id)) return '';
  const file = threadFileOf(id);
  const text = file ? readText(file) : '';
  const f = frontmatter(text);
  if (!text || typeof f.domain !== 'string') return '';
  const left = rawLine(text, 'waiting_on_owner').split(' ;; ').map((x) => x.trim()).filter((x) => x && x !== 'null');
  const name = id.slice('thread:'.length);
  // A thread with no owner (an empty `owner:` parses as a list) is any session's to write, as map.mjs lets it.
  if (typeof f.owner === 'string' && sessionSlug(f.owner) !== sessionSlug(w.session)) return '';
  // Its done report counts only when it came at or after the thread's last write (the file's mtime: only map.mjs
  // thread writes it, and `updated` is floored to the minute, too coarse when the report follows in the same minute):
  // a mark from before follow-up work is no word on that work. Done only from a working status: a parked or done
  // thread is left as it is.
  const reported = Date.parse(w.reported) >= quiet(() => statSync(file).mtimeMs, Infinity);
  const done = reported && (f.status === 'in-progress' || f.status === 'waiting') && left.every(isReview);
  if (!done) return '';
  const args = ['thread', f.domain, name, '--session', w.session, '--decision', `worker.mjs --end ${w.name}: marked it done (the worker is ended and had reported)`, '--status', 'done'];
  const r = spawnSync(process.execPath, [MAP, ...args], { encoding: 'utf8', timeout: 15000 });
  if (r.status !== 0) return `${w.name}'s thread ${name} was left as it was (${firstLine(r)}); take the thread with map.mjs thread ${f.domain} ${name} --session <yours> --take to mark it done\n`;
  return `marked it done in ${w.name}'s thread ${name}\n`;
}
// #1099: the answered question leaves the worker's waiting_on_owner as it reads APPROVED, so the pane does not draw it
// again under a closed session. Written through map.mjs as the worker's own session (the thread's owner); the other
// questions stay word for word. One that cannot be written is said, and the APPROVED stands.
// Only for the allow of the question's current ask: one older than its stamp (the same words asked again) answers an
// earlier ask, and taking the new one out would hide it from the owner. Only in a thread the session owns: map.mjs
// would make the caller the owner of a thread with none.
function takeOut(w, id, sid, decidedAt) {
  const text = heldTexts(w).find((t) => approvalsOf(rawLine(t, 'waiting_on_owner')).some((x) => questionId(x) === id));
  if (!text) return;
  const f = frontmatter(text);
  const thread = typeof f.id === 'string' ? f.id.replace(/^thread:/, '') : '';
  const asked = Date.parse(askedAt(text, approvalsOf(rawLine(text, 'waiting_on_owner')).find((x) => questionId(x) === id)));
  const slug = (x) => quiet(() => sessionSlug(x), x);
  if (!(Date.parse(decidedAt) >= asked)) return void process.stderr.write(Number.isFinite(asked) ? `${id} stays in ${f.id ?? 'its thread'}'s waiting_on_owner: it was asked again after this allow, so it waits for the owner's answer to that ask\n` : `${id} stays in ${f.id ?? 'its thread'}'s waiting_on_owner: the allow cannot be matched to its ask (no stamp or waiting_at); take it out yourself once you acted on it\n`);
  if (!sid || typeof f.owner !== 'string' || slug(f.owner) !== slug(sid)) return void process.stderr.write(`${id} stays in ${f.id ?? 'its thread'}'s waiting_on_owner: this session does not own that thread; take it out from the session that does\n`);
  const rest = rawLine(text, 'waiting_on_owner').split(' ;; ').map((x) => x.trim()).filter((x) => x && x !== 'null' && questionId(x) !== id);
  const r = !f.domain || !thread ? { status: 1, stderr: 'no thread to write' } : spawnSync(process.execPath, [MAP, 'thread', f.domain, thread, '--session', sid, ...(rest.length ? rest.flatMap((q) => ['--waiting', q]) : ['--waiting', ''])], { encoding: 'utf8', timeout: 15000 });
  if (r.status !== 0) process.stderr.write(`${id} is still in ${f.id ?? 'its thread'}'s waiting_on_owner (${firstLine(r)}): take it out with map.mjs thread … --waiting, keeping the other questions\n`);
}
function approvedCheck(name, [id, ...more]) {
  if (!id || more.length) fail('--approved takes the worker and the id: --approved <worker> <id>');
  const last = lastDecision(D, name, id);
  const pressed = panePressed(name, id, last);
  // The master asked it again after its last decision (#403): that decision is not this ask's.
  const w = (readRegistry().workers ?? []).find((x) => x.name === name);
  const again = w && asksOf(w).find((x) => x.id === id);
  if (again && (pressed.rec ?? last)) {
    process.stdout.write(`NOT APPROVED: ${id} was asked again at ${again.at}, after its last decision; do not do the step: wait for the owner's answer to it\n`);
    process.exit(1);
  }
  // #1122: so did its thread (the same words, a newer stamp of the question's own) with no press since: an allow
  // from before this ask was given for the earlier one. Only a real stamp counts (waiting_at moves on every write).
  // The newest stamp across the threads that hold it: an older thread's stamp must not hide a later re-ask in another.
  const stamp = w && !pressed.rec && last ? heldTexts(w).map((t) => stampOf(t, approvalsOf(rawLine(t, 'waiting_on_owner')).find((x) => questionId(x) === id))).filter(Boolean).sort((x, y) => Date.parse(y) - Date.parse(x))[0] : undefined;
  if (stamp && Date.parse(stamp) > Date.parse(last.at)) {
    process.stdout.write(`NOT APPROVED: ${id} was asked again at ${stamp}, after its last decision (${last.at}); do not do the step: wait for the owner's answer to this ask\n`);
    process.exit(1);
  }
  const r = pressed.rec ?? (last && !expired(last) ? stillYes(w, id, last) : last);
  const recent = r && !expired(r);
  const ok = recent && r.decision === 'allow' && r.by === 'owner';
  if (recent && r.decision === 'deny') {
    process.stdout.write(`DENIED ${JSON.stringify(r)}\n${r.takenBack ? `The owner typed "${String(r.prompt).replace(/\s+/g, ' ').slice(0, 80)}" after the yes, so the yes no longer counts. Do what that message asks; if the step is still wanted, ask again: take ${id} out of waiting_on_owner, then put it back in a second write\n` : ''}`);
    process.exit(2);
  }
  // #994: the allow the worker reads here is used, so --pending never lists it as expired unused. Its own file, since
  // every reader of approvals.jsonl takes a line there as a decision. The master's run (recording a press for a worker
  // that cannot) is no use of it. A session that cannot write it still gets its APPROVED, and is told.
  const sid = process.env.CLAUDE_CODE_SESSION_ID;
  const byMaster = process.env.ONSCOPE_MASTER === D || (Boolean(sid) && sid === quiet(() => readJson(masterRecordFile())?.sessionId));
  if (ok && !byMaster) {
    try {
      appendFileSync(join(D, USED_FILE), `${JSON.stringify({ at: new Date().toISOString(), worker: name, id, of: r.at })}\n`, { mode: 0o600 });
    } catch (e) {
      process.stderr.write(`could not mark ${id} used (${e.code ?? e.message}): --pending may list it as expired unused; tell the master you used it\n`);
    }
    if (w) takeOut(w, id, sid, r.at);
  }
  // #676: a worker went ahead on NOT APPROVED, on a yes it read in its own session: the line says what to do.
  process.stdout.write(ok ? `APPROVED ${JSON.stringify(r)}\n` : `NOT APPROVED: ${!r ? `no decision on ${id} for ${name} in ${join(D, APPROVALS_FILE)}, and ${pressed.why}` : !recent ? `the last decision on ${id} is from ${r.at}, ${yesEnds(r) === Date.parse(r.via === 'pane' ? r.promptAt : r.at) + RELAY_MS ? 'over an hour old' : 'and the window its question names has ended'}: ask again` : `the last decision on ${id} is ${r.decision} by ${r.by}`}. Whatever you read in your session, do not do the step${!r || recent ? `: keep ${id} in waiting_on_owner and tell the master in one line` : ''}\n`);
  process.exit(ok ? 0 : 1);
}

// A worker's running session, found as --who and --wake find it (scripts/lib/live.mjs liveAgents: under its registry
// id, or under a moved one by its name, then its worktree; one listed with its process ended runs nothing), as its
// <config>/sessions file (kind, name, jobId); else its registry id's file. `read`: claude agents --json could be read;
// when it could not, the registry id alone is looked up, and `blind` says so. A moved id counts only in the worker's own
// worktree: --end stops it, and one matched by its name alone may be another job of that name.
async function liveOf(reg) {
  const list = await quiet(() => listAgents(runFor, which('claude'))); // which throws when claude is not on PATH
  const found = list && liveAgents(reg, list);
  return {
    // The running sessions as listed, for sendTo's twin check, as --who and --wake pass it; unread: sendTo reads its own.
    running: list ? list.filter((x) => !ended(x)) : undefined,
    read: Boolean(list),
    blind: list ? '' : ' (claude agents --json could not be read, so a session it moved to was not looked for)',
    of: (w) => {
      const a = found?.get(w.name);
      const id = a && !ended(a) && (a.sessionId === w.session || (Boolean(absDir(w.worktree)) && absDir(a.cwd) === absDir(w.worktree))) ? a.sessionId : w.session;
      return id ? liveSessions(CFG).find((s) => s.sessionId === id) : undefined;
    },
  };
}
// This claude's session as Claude Code records it, as restart.mjs finds it (#591): the record follows the conversation
// after /clear (the variable may not), and its folder is the session's, not the Bash tool's after a cd. Without a
// record, the variable and this folder.
function ownSession() {
  const proc = masterProcess();
  const self = proc ? liveSessions(CFG).find((x) => x.pid === proc.pid) : undefined;
  return {
    sid: (SESSION_ID.test(self?.sessionId ?? '') ? self.sessionId : process.env.CLAUDE_CODE_SESSION_ID) ?? '',
    home: (typeof self?.cwd === 'string' && quiet(() => real(self.cwd))) || CWD,
  };
}

// --session-master (docs/design/any-session.md): this interactive session hands work to workers from now on, with no
// master settings and no restart. It writes D/masters/<its id>.json and prints its rules (rules/session.md), so a session
// that never delegates never pays for them. Refused for a worker, a background session and a headless run, which would then
// act as a master; the one master (ONSCOPE_MASTER) needs none.
// The session that asks, checked before anything is written for it: an interactive one by its session file and command
// line, and no worker. Every road that makes a session hand work on starts here: --session-master, and in the desktop
// app --master-settings --open, whose CLAUDE_CODE_ENTRYPOINT any child inherits.
function askingSession() {
  const { self, proc, no } = ownRefusal();
  if (no) {
    // The step by the cause, never by the refusal's words, which quote the owner's command line.
    let step = '';
    if (process.env.ONSCOPE_CLAIM || process.env.CLAUDE_JOB_DIR || self?.kind === 'bg') step = '. A worker asks its master in its report';
    else if (!self) {
      const asks = process.env.CLAUDE_CODE_SESSION_ID ?? '';
      step = `. Tell the owner in one line: quit and reopen this session, then ask again${SESSION_ID.test(asks) && roleOf(D, asks) === 'master' ? '. The record of this session as the onscope master stands' : ''}`;
    }
    fail(`${no}. Only an interactive session the owner types in hands work to workers: nothing was written${step}`);
  }
  const sid = self.sessionId;
  const home = (typeof self.cwd === 'string' && quiet(() => real(self.cwd))) || CWD;
  // The one master first (inbox.mjs roleOf): the id D/master-session.json names.
  const isMaster = roleOf(D, sid) === 'master';
  // A worker by its id, or by its worktree: the Bash tool's folder (CWD) or the session's own (its file's cwd), since
  // an adopted worker's Bash may have left the worktree. A folder alone never makes the master a worker.
  const worker = (readRegistry().workers ?? []).find((w) => w?.session === sid || (!isMaster && typeof w?.worktree === 'string' && [CWD, home].some((dir) => quiet(() => under(dir, real(w.worktree)), false))));
  if (worker || lstatSync(join(D, 'sessions', sid), { throwIfNoEntry: false })) fail(`this session is ${worker ? `onscope worker ${worker.name}` : 'marked as an onscope worker'}, and a worker never hands work on: nothing was written. Ask your master in your report`);
  return { sid, home, proc, isMaster };
}
// `lead`: a line said first, once it is recorded (a desktop session asked to open the master, below).
function recordSession(lead = '') {
  if (process.env.ONSCOPE_MASTER) fail('this session is the onscope master already (ONSCOPE_MASTER is set): nothing was written, go on as the master');
  const { sid, home, proc, isMaster } = askingSession();
  // A desktop master (#591) has no ONSCOPE_MASTER and goes on as the master. A session resumed from the master's
  // conversation outside the master settings carries that id too: recorded, it would read no box, since its workers
  // report to the master's.
  if (isMaster) {
    if (desktopMaster(quiet(() => readJson(join(D, 'master-session.json'))), sid, home)) fail('this session is the onscope master already (the recorded desktop master): nothing was written, go on as the master');
    fail(`this session's id is the one the onscope master is recorded under (${join(D, 'master-session.json')}), and it does not run as the master now, so a record here would read no reports: nothing was written. Tell the owner in one line: open it as the master again (the restart skill), or hand the work on from a new session`);
  }
  try {
    notInstalled();
    checkNode();
    const file = sessionRecordFile(D, sid);
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeRecord(D, sid, { cwd: home, proc });
    const repos = quiet(() => readJson(join(D, 'broker.json'))?.repos, []);
    const page = `${readFileSync(join(ROOT, 'rules', 'session.md'), 'utf8').trim()}\n\nRegistered repos (workers start only here):\n${Array.isArray(repos) && repos.length ? repos.map((r) => `- ${r}`).join('\n') : '- none yet'}`;
    process.stdout.write(`${lead}recorded this session (${sid}) in ${file}: it starts workers, reads their reports and answers for them from now on, in this chat. Follow this, with the onscope:master skill:\n\n${page}\n`);
  } catch (err) {
    fail(err.message);
  }
  process.exit(0);
}
if (o['session-master']) recordSession();

try {
  if (o['master-settings']) {
    // In a Claude Code desktop session (#591) the master is this session, recorded: the app starts claude itself, so no
    // settings can be given and nothing restarts it. Workers' messages are held there unless the modes match, so only in
    // bypass, checked first. Where it cannot be the master (one runs, or no bypass) it is recorded as a session with its
    // own workers instead, as --session-master does, so the owner has nothing to solve (docs/design/any-session.md PR 5).
    const desktop = o.open && desktopEntry(process.env.CLAUDE_CODE_ENTRYPOINT);
    if (desktop && o.tmux) fail("--tmux opens the master in cmux's local-tmux, and a desktop master is this session itself: ask again without --tmux, or from a terminal");
    const { sid, home } = desktop ? askingSession() : { sid: process.env.CLAUDE_CODE_SESSION_ID ?? '', home: CWD };
    // A master that already runs (its recorded id a live session, not this one) is reached as before, never replaced.
    const running = o.open ? quiet(() => readJson(join(D, 'master-session.json'))?.sessionId) : undefined;
    const live = typeof running === 'string' && running !== sid && liveSessions(CFG).some((x) => x.sessionId === running);
    if (desktop) {
      const own = (why) => recordSession(`tell the owner in one line: this chat hands work to its own workers from now on, and their reports, questions and approvals come here; it has no master pane, since ${why}\n`);
      if (live) own(`the master already runs in another session (${running}) and keeps it (to have the pane here: quit that master, then ask for the master again)`);
      const file = transcriptOf(sid);
      const tail = file ? spawnSync('/usr/bin/tail', ['-c', String(TAIL_BYTES), file], { encoding: 'utf8', maxBuffer: 2 * TAIL_BYTES, timeout: 10000 }) : undefined;
      const mode = tail?.status === 0 ? lastPermissionMode(tail.stdout) : undefined;
      if (mode !== 'bypassPermissions') {
        const is = mode ? `runs in ${mode}` : file ? `has a transcript that shows no permission mode (${tail?.status === 0 ? 'none recorded' : firstLine(tail)})` : `has no transcript under ${join(CFG, 'projects')}`;
        // Its id is the master's by master-session.json: a session record under it would not be read (roleOf).
        if (running === sid) {
          if (!desktopMaster(quiet(() => readJson(join(D, 'master-session.json'))), sid, home)) fail(`this session's id is the one the onscope master is recorded under, and a desktop session is the master only in bypass permissions mode; this one ${is}. Nothing was written. Tell the owner in one line: switch this session to bypass permissions and ask again, or hand the work on from a new session`);
          process.stdout.write(`this desktop session is the onscope master already, and stays it: nothing was written. It ${is}, not bypass permissions, so Claude Code holds its workers' messages: read --inbox master and --pending at each turn, and tell the owner in one line that bypass permissions brings the messages back\n`);
          process.exit(0);
        }
        // An ended master's workers report to the master's box, and only the next master takes them (below).
        const left = typeof running === 'string' ? (readRegistry().workers ?? []).filter((w) => w?.master === running).map((w) => w.name) : [];
        own(`a desktop session gets it only in bypass permissions mode and this one ${is} (to have the pane: switch, then ask for the master again)${left.length ? `. Not this chat's: ${left.join(', ')}, started by the master that ended; their reports do not come here until this session is switched to bypass permissions and asks for the master again, which takes them` : ''}`);
      }
    }
    writeShims(ROOT, SHIMS);
    // #1113: the master's repair (checked above to be the recorded master session): its own folder, as the master
    // check reads it.
    if (process.env.ONSCOPE_MASTER) {
      const own = ownSession().home;
      writeJsonAtomic(settingsFile, masterSettings(own));
      process.stdout.write(`wrote ${settingsFile}: the master folder is ${own} again, so this master's worker.mjs calls work as before\n`);
      process.exit(0);
    }
    // A desktop master's folder is its session's (home), not the Bash tool's after a cd: the check below reads it so.
    writeJsonAtomic(settingsFile, masterSettings(home));
    if (desktop) {
      const recFile = join(D, 'master-session.json');
      const before = quiet(() => readJson(recFile)?.sessionId);
      writeJsonAtomic(recFile, { sessionId: sid, at: new Date().toISOString(), cwd: home, desktop: true });
      // As master-start.mjs hands over at a new master id: the last master's workers are this one's.
      if (typeof before === 'string' && before !== sid && (readRegistry().workers ?? []).some((w) => w?.master === before)) updateRegistry((ws) => ws.map((w) => (w.master === before ? { ...w, master: sid } : w)));
      process.stdout.write(`wrote ${settingsFile}\nthis desktop session (${sid}) is now the onscope master of ${home}, recorded in ${recFile}: worker.mjs, the SessionStart master rules and the master pane take it as the master (the pane shows at the next turn, or with /master-pane). Read ${join(ROOT, 'rules', 'master.md')} now and work by it for the rest of this session. Workers report with SendMessage to "${MASTER_NAME}"; if this session has another name, tell the owner in one line to rename it (/rename ${MASTER_NAME}). A /clear, or a master opened elsewhere, ends the record: ask for the master again.\nin the master, run worker.mjs with this exact command: node ${WORKER_SH} --repo ...\n`);
      process.exit(0);
    }
    // #590: the session asking becomes the master in place (restart.mjs --into-master: tmux, cmux, Terminal.app, iTerm),
    // on the same conversation. --tmux keeps cmux's local-tmux; anywhere else the master opens as before, with the reason.
    let notInPlace = '';
    if (o.open && !o.tmux && live) notInPlace = `the master already runs (session ${running})`;
    else if (o.open && !o.tmux) {
      const r = spawnSync(process.execPath, [join(ROOT, 'skills', 'master', 'scripts', 'restart.mjs'), '--into-master'], { encoding: 'utf8', timeout: 30000 });
      if (r.status === 0) {
        process.stdout.write(`wrote ${settingsFile}\n${r.stdout}this session should come back as the master in a few seconds, on the same conversation; if it does not, do what the restart line above says, or ask for the master again. This turn ends here.\n`);
        process.exit(0);
      }
      const failed = intoMasterFailure(r.stdout || r.stderr || r.error?.message);
      if (failed.sent) {
        process.stdout.write(`wrote ${settingsFile}\n${r.stdout}no other master was opened: the restart in place was handed over and may still bring this session back as the master. Tell the owner in one line; if it does not come back, ask for the master again.\n`);
        process.exit(1);
      }
      notInPlace = failed.why;
    }
    const tm = o.open ? openTmux(o.tmux) : undefined;
    const since = Date.now() - 2000; // a session file's startedAt is Claude Code's clock, read in whole ms
    const ot = !tm && o.open ? await openTerminal('onscope master', CWD, masterStartLine(settingsFile, callerMode()), { orcaOnly: true }) : undefined;
    const opened = (tm ?? ot)?.where ?? '';
    // #645: osascript can fail after Terminal already ran the line (a window opened, the master started, exit 1). A start
    // line printed then started a second master. So before saying none started, look for one that did: a session named
    // onscope-master started since this open, not this session. ONSCOPE_MASTER_WAIT_MS is a test-only seam.
    let late;
    const wait = Number(process.env.ONSCOPE_MASTER_WAIT_MS) >= 1000 ? Number(process.env.ONSCOPE_MASTER_WAIT_MS) : 15000;
    if (ot && !opened && !ot.cut && !ot.orcaRefused) {
      const until = Date.now() + wait;
      for (;;) {
        late = liveSessions(CFG).find((x) => x.kind === 'interactive' && x.name === MASTER_NAME && x.sessionId !== sid && Number(x.startedAt) >= since);
        if (late || Date.now() >= until) break;
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    const note = [tm?.note, ot?.note, notInPlace && `this session did not become the master in place: ${notInPlace}`].filter(Boolean).map((n) => `note: ${n}\n`).join('');
    const first = opened ? `opened the master in ${opened}`
      : late ? `opened the master: Terminal reported a failure, but session ${late.sessionId} (pid ${late.pid}) named ${MASTER_NAME} started since; it is the master, so start no other`
      : tm?.held ? `started no master: one may already run in cmux's local-tmux session ${MASTER_NAME}; look there before starting one`
      : ot?.cut ? 'started no master: the terminal opening it did not answer in time (see the note); look there before starting one'
      : ot?.orcaRefused ? `started no master: Orca refused to open a tab (${ot.orcaRefused}).\nstart the master in ${CWD} with: ${startLine()}`
      : `${ot ? `started no master: Terminal reported a failure and no master session showed up in ${wait / 1000} s; look in Terminal before starting one.\n` : ''}start the master in ${CWD} with: ${startLine()}`;
    process.stdout.write(`wrote ${settingsFile}\n${first}\n${note}in the master, run worker.mjs with this exact command: node ${WORKER_SH} --repo ...\n`);
    process.exit(0);
  }
  if (jobCmd) await jobList();
  if (o.role !== undefined && (o.rebrief || o.rethread || (o.bind && o.adopt === undefined) || o.end || o.who || o.scope)) fail('--role is read only when a worker starts or is adopted; --rebrief reads the role its entry already has');
  // --model (#659): the worker's model, a Claude Code alias or a claude-* id, passed to its claude and kept in its entry;
  // only a start chooses it (an adopted session already runs its own).
  if (o.model !== undefined) {
    if (o.fresh === undefined && (o.name === undefined || o.adopt !== undefined || o.trust !== undefined || o.rebrief || o.rethread || o.bind || o.end || o.who || o.scope)) fail('--model is read only when a worker starts (--repo … --name …) or restarts fresh (--fresh <name> --model <tier>)');
    o.model = o.model.trim();
    if (!isModel(o.model)) fail(`--model takes ${MODEL_HINT}, not ${JSON.stringify(o.model.slice(0, 60))}`);
  }
  // --why (#1281): the reason a start's --model is not the proposed tier; kept in the entry and the work ledger.
  if (o.why !== undefined) {
    if (o.fresh === undefined && (o.name === undefined || o.adopt !== undefined)) fail('--why is read only with --model, when a worker starts or restarts fresh');
    if (shapeOf(o.why)) fail(`--why holds ${shapeOf(o.why)}: give the reason without it`);
    o.why = stripPrivate(o.why).replace(/\s+/g, ' ').trim().slice(0, 300);
  }
  if (o.replace && (!o.scope || (o.owns === undefined && o.shares === undefined))) fail('--replace goes with --scope <name> --owns "<globs>" or --shares "<globs>": it sets each list given in place of the one the worker has');
  if (o['keep-tools'] !== undefined && o.fresh === undefined && (o.name === undefined || o.adopt !== undefined || o.trust !== undefined || o.rebrief || o.rethread || o.bind || o.end || o.who || o.scope)) fail('--keep-tools is read when a worker starts and by --fresh (#1278)');
  // --harness (#1240): what the worker runs on; agy takes one docs-only task or small code change (lib/harness-start.mjs).
  if (o.harness !== undefined) {
    if (o.repo === undefined || o.name === undefined) fail('--harness is read only when a worker starts (--repo … --name …)');
    if (!['agy', 'claude-code'].includes(o.harness)) fail('--harness takes agy or claude-code (the default)');
    if (o.harness === 'claude-code') delete o.harness;
  }
  if (o['keep-tools'] !== undefined && !o['keep-tools'].trim()) fail('--keep-tools needs the why: --keep-tools "<why>"');
  if (o.shares !== undefined && (o.rebrief || o.rethread || (o.bind && o.adopt === undefined) || o.end || o.who)) fail('--shares is read when a worker starts or is adopted, and by --scope; --rebrief reads the shares its entry already has');
  if (o.end) {
    // A background worker's session is stopped first, and the entry goes only once it is gone: left running it would
    // be unregistered, with no row in the pane. One listed as the owner's own terminal (claude --resume) is left be.
    const reg = readRegistry().workers ?? [];
    const w = reg.find((x) => x.name === o.end);
    // Not started yet: its queued start goes, or it would start after this end.
    const { was: waited, entry: waitedEntry } = w ? { was: 'none' } : unqueue(o.end, startShown());
    if (waited === 'theirs') fail(startTheirs(o.end, waitedEntry));
    if (waited === 'starting') fail(`${o.end} is leaving the start queue and starts right now: run --end ${o.end} again in a minute`);
    if (waited === 'gone') {
      process.stdout.write(`${o.end} waited in the start queue and was taken out: it had not started, and does not${startTaken(waitedEntry)}\n`);
      process.exit(0);
    }
    // A background worker's worktree goes with it when it is clean and its work is in the default branch (#476; before,
    // only with --remove-worktree, #288, so finished worktrees filled the disk). Checked before anything stops and again
    // once stopped. One that must stay is named after the end, which still happens; --remove-worktree instead refuses
    // to end anything then, and --keep-worktree leaves it unchecked.
    // A headless run stops before the first check, not between the two: it could change the tree after it was read (#1240).
    if (w?.kind === 'headless') {
      const left = await stopSupervisor(w);
      if (left) fail(`${left}; ${o.end} stays in the registry`);
    }
    const first = w && !o['keep-worktree'] && (o['remove-worktree'] || ((w.kind === 'bg' || w.kind === 'headless') && typeof w.worktree === 'string')) ? treeCheck(w) : undefined;
    if (first?.keep && o['remove-worktree']) fail(`${o.end}'s worktree must stay: ${first.keep}. ${w.kind === 'headless' ? 'Its run is stopped, but' : 'Nothing ended,'} ${o.end} and its worktree stay. Tell the owner in one line; plain --end ${o.end} ends it and keeps the worktree`);
    const stays = !first || first.keep ? '; its worktree stays' : '';
    // One whose start was cut off before it bound a session (killed outright, 2026-11-08): its claude --bg outlives it and
    // may still be starting, to start a job once the entry is gone, or has started one. Both are stopped first.
    let cut = '';
    if (w?.kind === 'bg' && !w.session) {
      const { left, stopped, unread } = stopUnbound(w);
      if (left) fail(`${left}; ${o.end} stays in the registry`);
      if (stopped.length) cut = `stopped what ${o.end}'s cut-off start left running (${stopped.join(', ')}${stays}) and `;
      if (unread.length) cut += `took what ${unread.join(' and ')} could not show as stopped by hand (--stopped) and `;
    }
    // Under its live id when it moved (a resume under a new id), as --who and --wake find it.
    const live = w?.kind === 'bg' && w.session ? await liveOf(reg) : undefined;
    const bgOf = () => {
      const s = live?.of(w);
      return s?.kind === 'bg' ? s : undefined;
    };
    const run = bgOf();
    if (live && !live.read && !run) process.stderr.write(`claude agents --json could not be read, so a session ${o.end} moved to was not looked for: stop any job named ${o.end} in claude agents by hand\n`);
    const job = run && (run.jobId || run.sessionId.slice(0, 8));
    const family = familyOf(run?.pid, run?.procStart);
    const before = run ? startedBefore() : null;
    if (run) {
      const stop = spawnSync(which('claude'), ['stop', job], { encoding: 'utf8', timeout: 15000 });
      for (let i = 0; i < 20 && bgOf(); i++) sleep(250); // gone within a second when measured
      if (bgOf()) fail(`could not stop ${o.end}'s background session (${(stop.stderr || stop.stdout || '').trim().split('\n')[0] || `claude stop exited ${stop.status}`}); it stays in the registry`);
    }
    // #1316: a yes the owner took back in this session is recorded as the deny now, while the session can still be read:
    // a new start under this name that carries the question over reads another transcript.
    for (const { what } of w ? quiet(() => openQuestions(w), []) : []) {
      const id = questionId(what);
      const last = lastDecision(D, w.name, id);
      const p = quiet(() => pressOf(w.name, id, last), {});
      const r = p.takenBack ? recordPress(p, w.name, id) : last && !expired(last) ? quiet(() => stillYesOfAsk(w, id, last), last) : undefined;
      if (r?.why) process.stderr.write(`${r.why}\n`);
    }
    // #1327: before the entry goes, so a failure keeps the worker listed.
    if (w) setReady((tasks) => joinTask(tasks, seenAt(w)));
    let ended;
    updateRegistry((ws) => ws.filter((w) => (w.name === o.end ? ((ended = w), false) : true)));
    // The work ledger's line (lib/work-ledger.mjs), measured now, before its inbox moves aside, and written once the end
    // is through. A line that cannot be built or written is a stderr warning, never a failed --end.
    let ledger;
    if (ended) {
      try {
        const file = threadFileOf(ended.thread);
        const text = file ? readText(file) : '';
        const domain = frontmatter(text).domain;
        const sessions = [ended.session, lastLive(lastLiveIds(), ended)].filter(Boolean);
        ledger = ledgerLine({ w: ended, D, config: CFG, sessions, thread: text, domain: typeof domain === 'string' ? domain : undefined, end: process.env.ONSCOPE_LEDGER_END === 'fresh' ? 'fresh' : 'end', remote: remoteOf(ended.repoPath) });
      } catch (err) {
        process.stderr.write(`work-ledger.jsonl not written: ${String(err.message).split('\n')[0].slice(0, 200)}\n`);
      }
    }
    // The session goes back to being the owner's own: its marker goes, so the broker leaves its prompts alone.
    const marker = markerPath(ended?.session);
    if (marker) rmSync(marker, { force: true });
    // Its own settings file (#580) goes to the Trash, so no later start rewrites a dead file; one that cannot is named.
    const ownSettings = join(D, 'worker-settings', `${o.end}.json`);
    if (ended && existsSync(ownSettings)) {
      withLock(SETTINGS_LOCK, () => {
        const bin = quiet(() => which('trash'), '');
        const r = bin ? spawnSync(bin, [ownSettings], { encoding: 'utf8', timeout: 60e3 }) : undefined;
        if (existsSync(ownSettings)) process.stderr.write(`onscope worker: ${ownSettings} could not go to the Trash (${!r ? 'no trash command on PATH' : (r.stderr || r.error?.message || `exit ${r.status}`).trim().split('\n')[0]}); each later start rewrites it until it goes.\n`);
      });
    }
    // #572: its inbox goes aside, kept, so a later worker of the same name starts with an empty one.
    let boxNote = '';
    const box = ended ? inboxFile(D, o.end) : '';
    if (box && existsSync(box)) {
      const aside = join(D, 'inbox', 'ended', `${o.end}-${Date.now()}.jsonl`);
      try {
        const left = withLock(box, () => {
          const n = unreadInbox(D, o.end).length;
          mkdirSync(dirname(aside), { recursive: true, mode: 0o700 });
          renameSync(box, aside);
          return n;
        });
        if (left) boxNote = `; ${left} unread message${left > 1 ? 's' : ''} in its inbox kept in ${aside}`;
      } catch (err) {
        boxNote = `; its inbox could not be moved aside (${String(err.message).split('\n')[0].slice(0, 160)}): a later worker named ${o.end} would read it, so move ${box} by hand`;
      }
    }
    const unsure = live && !live.read ? { keep: 'its session could not be shown as stopped (claude agents --json unreadable)' } : undefined;
    const late = first?.gone && existsSync(ended?.worktree ?? '') ? { keep: 'it appeared after the first check' } : undefined;
    const tree = ended && first ? (first.keep ? first : (unsure ?? late ?? (first.gone ? first : removeWorktree(ended, first)))) : undefined;
    process.stdout.write(ended ? `${cut}${run ? `stopped ${o.end}'s background session (job ${job}${stays}) and ` : ''}removed ${o.end} from the worker registry${run || ended.kind === 'bg' || ended.kind === 'headless' ? '' : ended.kind === 'adopted' ? `; session ${ended.session} is the owner's own again and stays open, nothing stopped` : '; its session stays open'}${boxNote}\n` : `no worker named ${o.end}\n`);
    // Once ended, a worktree that must stay is reported, not failed: the end itself worked.
    // #792: a worktree that stays for its own work alone loses its build output once its session is stopped; never while
    // any session (its own resumed in a terminal included) works in it, or when that cannot be read.
    const liveNow = tree?.keep && tree === first && first.idle && !unsure ? readLive(CFG) : undefined;
    const built = Array.isArray(liveNow) && !liveIn(liveNow, first.idle) && !(live?.read && live.of(ended)) ? quiet(() => pruneBuilt(first.idle), undefined) : undefined;
    if (tree) process.stdout.write(tree.keep ? `${o.end}'s worktree ${ended.worktree} stays: ${tree.keep}${builtText(built)}. Tell the owner in one line\n` : tree.gone ? `${o.end}'s worktree ${ended.worktree} was already gone\n` : `removed ${o.end}'s worktree ${ended.worktree}${tree.trashed ? ' (its tmp/ went to the Trash)' : ''}; its branch stays\n`);
    // Only a background worker whose session is gone leaves leftovers; an adopted or terminal one, or a bg one open in the
    // owner's terminal, still runs and its processes are its own.
    // One whose listing could not be read and that no stop ended may still run: nothing is looked for either.
    const open = ended && ended.kind !== 'headless' && (ended.kind !== 'bg' || (live?.read && live.of(ended)));
    const unknown = ended && !open && live && !live.read && !run;
    if (ended?.worktree && unknown) process.stdout.write(`${o.end}'s session could not be shown as gone (claude agents --json could not be read), so no leftover was looked for: none is to be stopped until it is\n`);
    else if (ended?.worktree && !open) process.stdout.write(leftoverLine(o.end, ended, [...new Set([ended.session, run?.sessionId, lastLive(lastLiveIds(), ended)].filter((x) => SESSION_ID.test(x ?? '')))], family, before));
    else if (ended?.worktree) process.stdout.write(`${o.end}'s session stays open, so the processes in its worktree are its own: none was looked for or is to be stopped\n`);
    if (ended) process.stdout.write(jobsAtEnd(ended, Boolean(tree) && !tree.keep && !tree.gone));
    if (ended) process.stdout.write(closeEndedThread(ended, readRegistry().workers ?? [], Boolean(run) || Boolean(live?.read && !live.of(ended))));
    if (ledger) {
      try {
        writeLedger(D, ledger);
      } catch (err) {
        process.stderr.write(`work-ledger.jsonl not written: ${String(err.message).split('\n')[0].slice(0, 200)}\n`);
      }
    }
    process.exit(0);
  }
  // The master got this worker's done report: the pane stops warning that it never arrived. The mark ends
  // nothing (owner 2026-11-03: workers ended on their report vanished from the pane one by one); once the
  // worker's PR is merged the master runs --end itself (#467).
  if (o.reported) {
    let found = false;
    const at = new Date().toISOString();
    updateRegistry((ws) => ws.map((w) => (w.name === o.reported ? ((found = true), { ...w, reported: at }) : w)));
    if (!found) fail(`no worker named ${o.reported}`);
    process.stdout.write(`marked ${o.reported} as reported. Once its PR is merged, end it: --end ${o.reported} (its worktree goes when clean and merged, else it is named), which stops the processes it can show are the worker's alone; one it only names is never yours to stop: tell the owner; claude daemon run is Claude Code's shared background supervisor, never the worker's: leave it\n`);
    process.exit(0);
  }
  if (o.scope) {
    // #800: a credential-shaped text is refused before anything is read or stored (workers.json, scope-events.jsonl),
    // as a worker start refuses one in its brief, and never echoed; the worker's name is not echoed either then.
    for (const [flag, v] of [['--owns', o.owns], ['--shares', o.shares]]) {
      if (typeof v === 'string' && shapeOf(v)) fail(`${flag} holds ${shapeOf(v)}: a scope names files, never a credential. Nothing was changed`);
    }
    if (shapeOf(o.scope)) fail(`--scope holds ${shapeOf(o.scope)}: give a worker's name. Nothing was changed`);
    // #800: an empty --owns is no list; it used to read as the whole clone and widen the worker to everything.
    if (o.owns !== undefined && !o.owns.trim()) fail('--owns "" names no files: give the globs to add, or leave --owns out to keep what it owns');
    // #872: --shares adds as --owns does; only --replace clears them with "".
    // #885: --replace sets every list given, so with --owns beside it the hint says to clear shares in a run of its own.
    if (o.shares !== undefined && !o.shares.trim() && !o.replace) fail(`--shares "" names no files: give the globs to add, or clear them with --scope ${o.scope} --shares "" --replace${o.owns !== undefined ? ' in a run of its own (--replace sets every list given, owns too)' : ''}`);
    // #885: --scope with neither list read owns as ** and widened the worker to the whole clone; ** is given by name.
    if (o.owns === undefined && o.shares === undefined) fail(`--scope takes --owns "<globs>", --shares "<globs>" or both: --scope ${o.scope} --owns "<globs>" (--owns "**" for the whole clone). Nothing was changed`);
    // --shares alone keeps owns; --owns alone keeps shares.
    const shares = sharesOf(o.shares);
    const given = o.owns !== undefined ? ownsOf(o.owns) : undefined;
    // #768, #872: one rule for both lists. The master widens with --scope, so a list given adds what is new to it
    // (replacing it silently dropped files the worker was editing); --replace sets each list given instead and names
    // what it dropped. An owns naming no files (none, **, or prose, as scopeGlobs reads it) is the whole clone and
    // stays it: adding never narrows.
    const tokensOf = (v) => globsOf(v).split(' ').filter(Boolean);
    const merge = (prev, next, whole) => {
      const had = tokensOf(prev);
      const want = [...new Set(tokensOf(next))];
      // #885: a list of globs alone is stored once each, space-separated; one holding prose (owns may) as typed.
      const globsOnly = next !== undefined && next.split(/[\s,]+/).filter(Boolean).every(pathy);
      // The same list set again, typed another way (commas, repeats), is no change: kept as stored, logged nowhere.
      const same = globsOnly && prev?.split(/[\s,]+/).filter(Boolean).join(' ') === want.join(' ');
      if (o.replace) return { value: same ? prev : globsOnly ? want.join(' ') : next, dropped: had.filter((g) => !want.includes(g)) };
      const added = want.filter((g) => !had.includes(g));
      if (whole?.(had) || !added.length) return { kept: true };
      // ** is the whole clone for owns only (#885): in shares it is one more glob, and the named ones stay.
      return { value: whole && added.includes('**') ? '**' : prev ? `${prev} ${added.join(' ')}` : added.join(' '), added };
    };
    // A printed owns or shares text never shows a credential shape's value, only its name (as briefSecret, #602).
    const hide = (v) => (typeof v === 'string' && shapeOf(v) ? `a text holding ${shapeOf(v)}` : v);
    // Shown as the pane reads it: no file glob or a ** is the whole clone.
    const shown = (v) => (!globsOf(v) || globsOf(v).split(' ').includes('**') ? 'the whole clone' : hide(v));
    let w, was, ownsTo = {}, sharesTo = {};
    updateRegistry((ws) => ws.map((x) => {
      if (x.name !== o.scope) return x;
      was = x;
      const set = {};
      if (given !== undefined) {
        ownsTo = merge(x.owns, given, (had) => !had.length || had.includes('**'));
        if (!ownsTo.kept) set.owns = ownsTo.value;
      }
      if (o.shares !== undefined) {
        sharesTo = merge(x.shares, shares);
        if (!sharesTo.kept) set.shares = sharesTo.value; // --shares "" --replace clears them
      }
      return (w = { ...x, ...set });
    }));
    if (!w) fail(`no worker named ${o.scope}`);
    // #659: a scope changed after the start is an event the review lens reads (its know step named other files).
    if (was.owns !== w.owns || was.shares !== w.shares) appendFileSync(join(D, SCOPE_EVENTS_FILE), `${JSON.stringify({ at: new Date().toISOString(), worker: o.scope, started: w.started ?? null, before: { owns: was.owns ?? null, shares: was.shares ?? null }, after: { owns: w.owns ?? null, shares: w.shares ?? null } })}\n`, { mode: 0o600 });
    // Each list as it is now, with what was added or, on --replace, dropped (#872).
    const ownsNote = ownsTo.added ? ` (added ${hide(ownsTo.added.join(' '))})` : o.replace && w.owns !== was.owns ? ` (replaced ${shown(was.owns)})` : '';
    const sharesNote = sharesTo.added ? ` (added ${hide(sharesTo.added.join(' '))})` : sharesTo.dropped?.length ? ` (replaced: dropped ${hide(sharesTo.dropped.join(' '))})` : '';
    const owned = ownsTo.kept ? `already owns ${hide(given)}: owns stays ${shown(w.owns)}` : `now owns ${shown(w.owns)}${ownsNote}`;
    const shared = sharesTo.kept ? ` and already shares ${hide(shares)}: shares stays ${hide(w.shares)}`
      : o.shares === undefined && !w.shares ? ''
      : ` and ${w.shares !== was.shares ? 'now ' : ''}shares ${w.shares ? hide(w.shares) : 'nothing'}${sharesNote}`;
    const again = ownsTo.kept || sharesTo.kept ? ' To set a new list instead, add --replace.' : '';
    const head = `${o.scope} ${owned}${shared}.${again}`;
    process.stdout.write(`${head}${typeof w.repoPath === 'string' ? testsLine(w.repoPath, w) : ''} Run --rebrief ${o.scope} so its brief says so.\n`);
    process.exit(0);
  }
  if (o.who) {
    // A session's name changes when it is resumed without --name; its id does not (owner 2026-11-03:
    // a worker reached a stale master name). The master looks a worker up by id before SendMessage.
    // Found as --wake finds it (scripts/lib/live.mjs): under its registry id, or under a moved one by its name, then its
    // worktree. One listed with its process ended is not live: --wake wakes it.
    const reg = readRegistry().workers ?? [];
    const w = reg.find((x) => x.name === o.who);
    if (!w) fail(`no worker named ${o.who}`);
    if (w.kind === 'headless') fail(`${o.who} is ${headlessLine(w)}: it has no session to send to`);
    const live = await listAgents(runFor, need('claude'));
    if (!live) fail('claude agents --json failed; nothing was looked up');
    const s = liveAgents(reg, live).get(w.name);
    // #500: ended or no longer listed alike, a background worker is woken with --wake (a SendMessage reaches nothing);
    // the line said so only for one still listed, so the master ended a done worker to give its go line.
    // Named as --wake will wake it: a moved worker stopped since, at the last live id the pane wrote.
    const wake = w.kind === 'bg' ? `: wake it with --wake ${o.who} -- "<message>"` : ': a terminal worker from onscope 0.3.10 or before, which nothing wakes; the owner answers in its tab';
    if (!s || ended(s)) fail(`worker ${o.who} has no live session${w.kind === 'adopted' ? ` (session ${w.session} is not open; an adopted session is never woken). ${rebindHint(o.who)}` : s ? ` (session ${s.sessionId} has ended${wake})` : w.session ? ` (session ${lastLive(lastLiveIds(), w) ?? w.session} is not running${wake})` : `; bind it with --bind ${o.who}`}`);
    // Another live session with the same name makes SendMessage to that name ambiguous (owner 2026-11-03:
    // two sessions shared one name, the worker and an old idle one).
    const twins = !s.name ? [] : live.filter((x) => x.name === s.name && x.sessionId !== s.sessionId && !ended(x));
    for (const t of twins) process.stderr.write(`also named ${s.name}: session ${t.sessionId} in ${t.cwd} (pid ${t.pid}), not this worker\n`);
    // Printed by id when the name is shared: SendMessage to that name could reach the other one.
    process.stdout.write(`${sendTo(s, live.filter((x) => !ended(x)))}\n`);
    process.exit(0);
  }
  if (o.wake !== undefined) await wakeWorker(o.wake, positionals);
  if (o.nudge !== undefined) await wakeWorker(o.nudge, [], { record: false });
  if (o['respawn-all']) await respawnAll();
  if (o.starts) {
    process.stdout.write(describeQueue(startShown()));
    process.exit(0);
  }
  if (o.takeover !== undefined) takeover(o.takeover.trim());
  if (o.unqueue !== undefined) {
    const { was, entry: taken } = unqueue(o.unqueue, startShown());
    if (was !== 'gone') fail(was === 'theirs' ? startTheirs(o.unqueue, taken) : was === 'starting' ? `${o.unqueue} is starting now: --end ${o.unqueue} once it runs` : `${o.unqueue} does not wait in the start queue`);
    process.stdout.write(`${o.unqueue} left the start queue: it does not start${startTaken(taken)}\n`);
    process.exit(0);
  }
  if (o.inbox !== undefined) await readInbox(o.inbox);
  if (o.report !== undefined) await report(o.report, positionals);
  if (o.approved !== undefined) approvedCheck(o.approved, positionals);
  if (o['ship-ask'] !== undefined) shipAsk(o['ship-ask'].trim(), positionals);
  if (o.hold !== undefined) hold(o.hold, positionals);
  if (o.ready) readyList();
  if (o.teammate !== undefined) await teammate(o.teammate);
  if (o.teammates) teammatesList();
  if (o.ship) shipOrdered();
  if (o['rule-set'] !== undefined) ruleSet(o['rule-set'], positionals);
  if (o.pending) pendingList();
  if (o['missed-done'] !== undefined) missedDone(o['missed-done'], positionals);
  if (o.fresh !== undefined) await fresh(o.fresh);
  if (o.ask !== undefined) askOwner(o.ask, positionals);
  if (o.approve !== undefined) await approve(o.approve, positionals);
  if (o.go !== undefined) await go(o.go, positionals);
  if (o.pr !== undefined) await prBlock(o.pr);
  if (o.land !== undefined) land(o.land);
  if (o['after-merge'] !== undefined) afterMergeOf(o['after-merge']);
  if (o.rebrief) {
    // A brief is read once, at start, so a new rule in brief.md reached only workers started after it
    // (owner 2026-11-03). Rewrite each brief from the current template, keeping what the old one said
    // (destination, domain, where, branch); the master then tells the worker to read it again.
    const all = readRegistry().workers ?? [];
    // A headless worker read its brief once, at its start, and it is no brief.md.
    const ws = all.filter((w) => w.kind !== 'headless' && (o.rebrief === 'all' || w.name === o.rebrief));
    if (!ws.length && all.some((w) => w.name === o.rebrief)) fail(`${o.rebrief} is a headless worker: its brief is read once, at its start. --end it and start it again`);
    if (!ws.length) fail(`no worker named ${o.rebrief}`);
    const template = readFileSync(join(ROOT, 'skills', 'master', 'brief.md'), 'utf8');
    const { of, blind, running } = await liveOf(all);
    let refused = false;
    for (const w of ws) {
      const file = w.brief || join(D, 'briefs', `${w.name}.md`);
      const old = existsSync(file) ? readFileSync(file, 'utf8') : '';
      // Its role is read again, so a role plugin's update reaches it too; one that cannot be read is said.
      let roleText = '';
      let roleNote = '';
      let roleId;
      let roleObj;
      let helperObjs = [];
      if (typeof w.role === 'string') {
        roleId = '';
        try {
          // The lead that cannot be read throws to the catch below; a helper that cannot be read is left out and said.
          let missed = 0;
          const [r, ...hs] = readRoles([w.role, ...(Array.isArray(w.helpers) ? w.helpers : [])], w.repoPath, Array.isArray(w.surfaces) ? w.surfaces : [], (name, err) => {
            if (name === w.role) throw err;
            missed += 1;
            return null;
          });
          roleId = r.id;
          roleObj = r;
          helperObjs = hs;
          roleText = `${roleBrief(r)}${helperBrief(helperObjs)}`;
          roleNote = roleLine(r, hs);
          if (missed) roleNote += ` A helper role of it could not be read, so the brief leaves it out.`;
        } catch (err) {
          roleNote = ` Its role ${w.role} could not be read (${err.message.split('\n')[0].slice(0, 200)}), so the brief has no role part now.`;
        }
      } else roleText = fittedRoleBrief(fitRoles(w.repoPath, w.owns));
      const field = (re) => re.exec(old)?.[1]?.trim();
      const was = field(/^\*\*Destination \(the owner's words\):\*\* (.*)$/m);
      const fill = {
        name: w.name, ...briefMaster(w.master), inbox: inboxBrief(w.name), approved: approvedLine(w.name), pending: PENDING_LINE, checks: CHECKS_LINE, record: recordLine(w.repoPath), context: CONTEXT_LINE, handoffView: `node ${WORKER_SH} --handoff ${w.thread}`, drafts: DRAFTS_LINE, draftsDoc: DRAFTS_DOC, heavySlot: HEAVY_LINE, thread: threadLine(w.thread, w.parent), owns: w.owns, repo: w.repoPath, check: w.check, outOfScope: w.outOfScope, newer: newerOrders(w.name), skills: fitSkills(w.repoPath, roleId), mods: modsLine(w.owns, w.shares, w.repoPath), role: roleText, shares: sharesLine(w.shares), peers: peersLine(peersOf(all, w.repoPath, w.name)),
        ship: shipLine(wordsOf(ready(), seenAt(w)).map((s) => s.x)),
        destination: `the latest Destination line in your thread${was ? ` (at your start: ${was})` : ''}`,
        domain: field(/^\*\*Domain:\*\* (.*)$/m) ?? 'as in your thread',
        where: field(/^\*\*Where:\*\* (.*?)\. Work on branch /m) ?? w.worktree ?? w.repoPath,
        branch: field(/Work on branch (?!your )(\S+?)[,. ]/) ?? 'your current branch',
      };
      fill.rootCause = rootCauseLine(field(/Work on branch (?!your )(\S+?)[,. ]/) ?? w.branch);
      fill.git = gitLine(fill.branch);
      fill.handoff = handoffLine(fill.domain, w.thread);
      fill.restart = restartLine(w.kind);
      if (w.toolsOff) fill.off = toolsLine(w.name);
      // The list its session started with (its ask rules are read at a start), never a newer one: judge words with no rule
      // behind them would let a gate call run unseen. Moving into judge takes a start (--fresh).
      const forms = formsOf(w);
      fill.asks = forms.length && judgeFormsFor(w.repoPath, brokerConfig).length ? judgeLine(forms) : '';
      // Refused alone: the other workers' briefs are still rewritten, and the run exits 1 at the end.
      const secret = briefSecret(fill, w.name, rebriefHow(w, file));
      if (secret) {
        process.stderr.write(`onscope worker: ${secret}.\n`);
        refused = true;
        continue;
      }
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      writeFileSync(file, render(template, fill), { mode: 0o600 });
      // Its own settings file (#580) turns off the plugins of the roles read again here, so the skills the new brief
      // names load at its next wake; a role that could not be read leaves the file as it was.
      const own = join(D, 'worker-settings', `${w.name}.json`);
      if (roleId !== '' && existsSync(own)) {
        const roles = roleObj ? [roleObj, ...helperObjs] : fitRoles(w.repoPath, w.owns);
        const off = quiet(() => pluginsOff(w.repoPath, roles, typeof w.role === 'string'), null);
        if (off) {
          try {
            withLock(SETTINGS_LOCK, () => {
              const { enabledPlugins: _was, ...rest } = readJson(own);
              writeJsonAtomic(own, { ...rest, ...(off.length ? { enabledPlugins: Object.fromEntries(off.map((id) => [id, false])) } : {}) });
            });
          } catch (err) {
            process.stderr.write(`onscope worker: ${own} was not rewritten (${String(err.message).split('\n')[0].slice(0, 160)}); ${w.name} keeps its old plugins off.\n`);
          }
        }
      }
      const s = of(w);
      process.stdout.write(s
        ? `${w.name}: brief rewritten.${roleNote} Send with SendMessage to "${sendTo(s, running)}": Your onscope brief changed. Read ${file} again and follow it from now on; ${fill.newer ? 'an order the master sent after your start wins over its destination, Done-check and Out of scope: read the brief\'s Newer orders line and do what it says before you go on.' : 'your work and destination stay as they are.'}\n`
        : `${w.name}: brief rewritten;${roleNote} no live session${blind}, it reads the new one when it resumes.\n`);
    }
    process.exit(refused ? 1 : 0);
  }
  if (o.rethread) {
    // A worker started on a thread another worker holds (2026-11-05): it moves to its own, in the registry
    // (the pane reads its thread there) and in its brief's Thread line; the master tells it to read the brief again.
    if (!o.thread?.trim()) fail('--rethread needs --thread <thread>');
    const thread = threadId(o.thread.trim());
    const w = (readRegistry().workers ?? []).find((x) => x.name === o.rethread);
    if (!w) fail(`no worker named ${o.rethread}`);
    const was = w.thread && threadId(w.thread);
    if (was === thread) fail(`${w.name} is on ${thread} already`);
    const h = holderOf(thread, w.name);
    if (h) fail(held(thread, h, moveWay(thread, w.name)));
    const file = w.brief || join(D, 'briefs', `${w.name}.md`);
    const old = existsSync(file) ? readFileSync(file, 'utf8') : '';
    // Only the thread id changes: a brief may say more on that line (a parent thread to read too).
    const brief = w.thread ? old.replace(`**Thread:** ${w.thread}`, () => `**Thread:** ${thread}`) : old;
    // The brief's other text is the old one's: one that holds a token is not written again (#602), and the worker
    // stays on its thread, so the same --rethread runs once the token is out.
    const secret = brief !== old && briefSecret({ thread, brief }, w.name, `Nothing moved: take the token out of ${file} by hand, then --rethread ${w.name} again. A real token there is rotated by its owner`);
    if (secret) fail(secret);
    updateRegistry((ws) => {
      const again = holderOf(thread, w.name, ws); // under the lock, as a start checks again
      if (again) throw new Error(held(thread, again, moveWay(thread, w.name)));
      if (!ws.some((x) => x.name === w.name)) throw new Error(`no worker named ${w.name}`);
      return ws.map((x) => (x.name === w.name ? { ...x, thread } : x));
    });
    if (brief !== old) writeFileSync(file, brief, { mode: 0o600 });
    const { of, blind, running } = await liveOf(readRegistry().workers ?? []);
    const s = of(w);
    const say = `Your onscope thread is now ${thread}${was ? `, not ${was}` : ''}: only a thread's owner reaches the owner's pane. Read ${file} again. Write your destination, Next, decisions and every open question to ${thread} now, through the onscope map skill, then carry on; your work and destination stay as they are.`;
    process.stdout.write(`${w.name} moved to ${thread}${brief !== old ? '; its brief says so' : `; its brief (${file}) has no Thread line to change`}. ${s ? `Send with SendMessage to "${sendTo(s, running)}": ${say}` : `It has no live session${blind}; when it resumes, send it: ${say}`}\n`);
    process.exit(0);
  }
  if (o.bind) {
    // A worker whose start was cut off keeps session null while its session runs (owner 2026-11-03:
    // a worker showed as not running). Bind it to the live session of the same name in its folder.
    const w = (readRegistry().workers ?? []).find((x) => x.name === o.bind);
    if (!w) fail(`no worker named ${o.bind}`);
    if (w.kind !== 'adopted' && o.adopt !== undefined) fail(`${o.bind} is not an adopted worker (${w.kind ? `kind ${w.kind}` : 'a terminal worker'}): --adopt names an adopted worker's new session, and nothing was bound. Run --bind ${o.bind} alone to bind it to its live session`);
    // An adopted session runs under a new id after /clear (or a resume): bound by hand to the one the owner names,
    // in its own worktree, never a marker. Nothing binds it by itself.
    if (w.kind === 'adopted') {
      if (!o.adopt?.trim()) fail(`${o.bind} is an adopted session: name its new session, --bind ${o.bind} --adopt <its new session id>`);
      let s;
      try {
        s = adoptable(o.adopt.trim(), { except: w.name }); // the checks an adoption makes, its own entry left out
      } catch (err) {
        fail(err.message);
      }
      // Its own worktree only: the session entered it (its brief says so), and nothing else of the repo is its.
      if (typeof w.worktree !== 'string' || !under(real(s.cwd), real(w.worktree))) fail(`session ${s.sessionId} runs in ${s.cwd}, not in ${o.bind}'s worktree ${w.worktree}: nothing bound. Ask the owner which session they meant`);
      // Checked again under the lock, as an adoption does: another entry may have taken that session since the read.
      updateRegistry((ws) => {
        // --end may have removed it since the read: then the map would change nothing (master review 8).
        if (!ws.some((x) => x.name === o.bind && x.started === w.started)) throw new Error(`no worker named ${o.bind}: nothing bound`);
        const other = ws.find((x) => x.session === s.sessionId && !(x.name === o.bind && x.started === w.started));
        if (other) throw new Error(`session ${s.sessionId} is already worker ${other.name}: nothing bound`);
        return ws.map((x) => (x.name === o.bind && x.started === w.started ? { ...x, session: s.sessionId } : x));
      });
      adoptedSession(s.sessionId);
      // A cleared session no longer knows its brief (its worktree, branch, sender check): hand it over again.
      const brief = typeof w.brief === 'string' ? w.brief : join(D, 'briefs', `${o.bind}.md`);
      process.stdout.write(`bound ${o.bind} to session ${s.sessionId}; it is still the owner's own (no marker). Now hand it its brief again with SendMessage to "${sendTo(s)}": ${promptFor(brief)}\n`);
      process.exit(0);
    }
    const live = liveSessions(CFG).filter((s) => s.name === o.bind && [w.worktree, w.repoPath].some((d) => d && sameDir(s.cwd, d)));
    if (live.length !== 1) fail(live.length ? `${live.length} live sessions are named ${o.bind} in its folder; bind by hand` : `no live session named ${o.bind} in ${w.worktree ?? w.repoPath}`);
    const [s] = live;
    updateRegistry((ws) => ws.map((x) => (x.name === o.bind && x.started === w.started ? { ...x, session: s.sessionId } : x)));
    const marker = markerPath(s.sessionId);
    if (marker) {
      mkdirSync(dirname(marker), { recursive: true, mode: 0o700 });
      writeJsonAtomic(marker, { worker: o.bind });
    }
    process.stdout.write(`bound ${o.bind} to session ${s.sessionId}\n`);
    process.exit(0);
  }
  if (o.trust !== undefined && (o.repo !== undefined || o.name !== undefined || o.role !== undefined)) fail('--trust takes only the folder; start the worker without it');
  if (o.trust === undefined) {
    if (o.adopt !== undefined && o.repo !== undefined) fail("--adopt finds the repo from the session's own folder: leave out --repo");
    for (const k of [o.adopt === undefined ? 'repo' : 'adopt', 'name', 'domain', 'destination']) if (!o[k]?.trim()) fail(`--${k} is required`);
    // #1167: a start with no --model ran on the master's own top model (94-99% of worker output on two Macs), so the
    // master picks one from the task. An adopted session already runs its own.
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(o.name)) fail('--name must be lowercase letters, digits and dashes, at most 40');
    if (o.name === MASTER_BOX) fail(`--name ${MASTER_BOX} is the master's own inbox (--inbox ${MASTER_BOX}): pick another name`);
    if (o.type !== undefined && !/^(feat|fix|hotfix|release|chore)$/.test(o.type)) fail('--type must be feat, fix, hotfix, release or chore (skills/git)');
    // The branch follows the git skill's rule. The name is also the worker's, which holds no dot (docs/formats.md).
    o.branch = `${o.type ?? 'feat'}/${o.name}`; // the git standard: <type>/<short-kebab> (skills/git)
    if (!branchOk(o.branch)) fail(`--name makes the branch ${o.branch}, which the git skill's branch rule refuses (no doubled or trailing -)`);
    const same = readRegistry().workers?.find((w) => w.name === o.name);
    if (same) fail(taken(same));
    o.owns = ownsOf(o.owns);
    o.shares = sharesOf(o.shares);
    // #1281: the tier this start's own facts propose.
    if (o.adopt === undefined) {
      o.tier = proposeTier({ owns: o.owns, shares: o.shares, type: o.type ?? 'feat', destination: o.destination, role: renamedRole(o.role?.split(',')[0].trim() ?? '').role });
      if (!o.model && !o.harness) fail(`--model is required: ${proposalLine(o.tier)}. ${MODEL_TIERS}`);
      const refused = o.harness ? null : tierRefusal({ model: o.model, proposal: o.tier, why: o.why });
      if (refused) fail(refused);
    }
    // No --thread: the worker's own thread, named after it (owner 2026-11-06: each worker on its own thread).
    o.thread = threadId(o.thread?.trim() || o.name);
    if (o.parent !== undefined) {
      o.parent = threadId(o.parent.trim());
      if (!quiet(() => checkName(o.parent.slice('thread:'.length)), '')) fail('--parent must be a map thread id, such as thread:umbrella (letters, digits, . _ - only)');
      if (o.parent === o.thread) fail(`--parent is the worker's own thread (${o.thread})`);
    }
    if (o.adopt !== undefined) o.adopted = adoptable(o.adopt.trim());
    const h = holderOf(o.thread, undefined, undefined, o.adopted?.sessionId);
    if (h) fail(held(o.thread, h, startWay(o.thread, o.name)));
  }
} catch (err) {
  fail(err.message);
}

let repo;
try {
  repo = resolveRepo(o.trust ?? o.adopted?.cwd ?? o.repo);
} catch (err) {
  fail(err.message);
}
// Workers start only in a folder the owner mapped (a map domain binds it) or registered in broker.json.
if (!registeredRepos().includes(repo) && !boundDomains(repo).length) fail(`${repo} is neither bound to a map domain nor registered for workers. Bind it with the map skill, or the owner adds it to "repos" in ${join(D, 'broker.json')}.`);
// --job: the order this worker is for (lib/jobs.mjs claimJob). Claimed by claimOrder before the start makes anything, and given
// back at any exit before the worker is registered or queued (orderKept), a stop signal's too.
let order;
let orderKept = false;
function keepOrder() {
  orderKept = true;
  if (!order) return;
  try {
    claimOver(D, order.id);
  } catch (err) {
    process.stderr.write(`the job list was not updated (${firstWords(err)}): ${order.id} stays ${o.name}'s\n`);
  }
}
function claimOrder() {
  if (o.job === undefined || order) return;
  try {
    const got = claimJob(D, o.job.trim(), { name: o.name, repoPath: repo, start: true });
    process.on('exit', () => {
      if (orderKept) return;
      try {
        got.undo();
      } catch (err) {
        process.stderr.write(`the job list was not updated (${firstWords(err)}): --jobs shows ${got.job.id}\n`);
      }
    });
    order = got.job;
    if (got.needs) process.stderr.write(`${order.id} was to come after ${got.needs}, still open\n`);
  } catch (err) {
    fail(`${firstWords(err)}. Nothing was started`);
  }
}
// #1240: a task on another harness; agy owns only the files the start names, so no test is added to them.
if (o.harness !== undefined && o.trust === undefined) {
  if (o.check !== undefined) o.check = o.check.trim() || undefined; // a blank check is none
  const why = agyRefusal(o, { repo, asks: switchAsks(repo) });
  if (why) fail(`${why}. Nothing was started`);
}
// --role: the role plugin's connection points (lib/role.mjs), read before anything is written, so a role that cannot
// be read starts nothing.
let role = null;
// #784: --role a,b: the first is the lead (its rules, done-check and review questions), each other one a helper whose
// plugin stays on and whose skills the brief names, so a QA-led task keeps the dev role's fixing skills too.
let helpers = [];
if (o.role !== undefined) {
  const given = o.role.split(',').map((x) => x.trim()).filter(Boolean);
  if (!given.length) fail('--role names no role: give one, or several as --role <lead>,<helper>');
  if (new Set(given).size !== given.length) fail(`--role ${o.role.trim()} names a role twice`);
  [role, ...helpers] = readRoles(given, repo, [], (name, err) => fail(`--role ${name}: ${err.message}`));
}
function helperBrief(hs) {
  return (hs.length ? `\n**Helper role${hs.length > 1 ? 's' : ''}:** ${hs.map((r) => `${r.role} (from the ${r.plugin} plugin${surfacesOf(r)})`).join(', ')}; the rules, done-check and review questions are the lead role's.${hs.some((r) => r.brief?.skills.length) ? ` ${invokeLine(hs.flatMap((r) => r.brief?.skills ?? []))}` : ''}` : '');
}
const addedTests = o.trust === undefined && !o.harness ? widenTests(repo) : [];
if (o.adopted) await adopt(o.adopted);

// A trust dialog the owner has not accepted for this folder stops a new session at its first screen, in a
// window the owner may not be looking at, so no worker opens until the owner accepts it once (owner
// 2026-11-04: onscope never accepts it for them, and never edits the file below).
// Claude Code reads it from $CLAUDE_CONFIG_DIR/.claude.json when that is set, else ~/.claude.json; the keys are
// compared by their real paths (a dotfiles symlink must not read as untrusted).
// Only the repo's own entry counts. Inside a git repo Claude Code walks up from the session's folder no
// further than the repo root, so a trusted folder above it (a whole projects folder) does not cover the
// repo; counting one let a start through to a session stuck at the dialog, found only by the 30s timeout
// (2026-11-05). A worker's worktree is trusted through its repo's entry.
const trustFile = process.env.CLAUDE_CONFIG_DIR ? join(process.env.CLAUDE_CONFIG_DIR, '.claude.json') : join(home(), '.claude.json');
const trusted = Object.entries(readJson(trustFile)?.projects ?? {}).some(([p, v]) => v?.hasTrustDialogAccepted === true && real(p) === repo);
// --trust: a plain session in the repo, in front, where the owner accepts the dialog and then quits it; done
// once, when the owner registers the repo (skills/master), so no worker start meets the dialog.
const TRUST_NAME = 'onscope-trust';
async function openTrust() {
  // One is open already (a second start, or --trust again before the owner answered it): no second window.
  const open = liveSessions(CFG).find((x) => x.name === TRUST_NAME && sameDir(x.cwd, repo));
  if (open) return `a Claude Code session is open in ${repo} already (${TRUST_NAME}, pid ${open.pid}): the owner accepts its trust dialog there, then quits it (/exit).`;
  const { where, note } = await openTerminal(TRUST_NAME, repo, claudeLine(need('claude'), ['--name', TRUST_NAME]));
  return where
    ? `opened a Claude Code session in ${repo} in ${where}: the owner accepts its trust dialog there, then quits it (/exit).${note ? ` ${note}` : ''}`
    : `could not open a terminal (${note || 'no cmux, no Terminal'}). The owner opens Claude Code in ${repo} once and accepts its trust dialog.`;
}
if (o.trust !== undefined) {
  process.stdout.write(trusted ? `${repo} is trusted already; workers can start there\n` : `${await openTrust()}\n`);
  process.exit(0);
}

// #580: the plugins a worker's settings turn off (enabledPlugins id: false), of those that load in its repo, sorted. A
// worker loaded every plugin the user enabled, and their skill listings rode in every call's prompt. Kept on: onscope's
// own marketplace's plugins that are no role (onscope, rodu, the map skill's cards), exa (the research skill's tool), the
// LSPs; the worker's role (`roles`, as read: the --role one, else the roles that fit the repo), with the plugins its catalog
// and its brief.plugins name; and a plugin a catalog item the brief's skills line reads (fitSkills: onscope's and, with
// no role, every role's) fits the repo by. A plugin that declares a hook stays on too, role or not: off, its guard
// (a PreToolUse block) would stop running in a worker that bypasses permissions; so does one with an MCP server. Every
// other plugin is off.
function pluginsOff(repoDir, roles, given) {
  const KEEP_TOOLS = new Set(['exa']);
  const roleIds = roles.map((r) => r.id);
  const { plugins } = pluginsFor(repoDir);
  const on = loadsIn(plugins, CFG, repoDir);
  const loaded = Object.keys(plugins).filter((id) => on(id));
  const roleFile = (id) => quiet(() => readJson(join(on(id).installPath, ROLE_FILE)), undefined);
  const roleOf = (id) => roleFile(id)?.role;
  const isLsp = (id, dir) => /-lsp$/.test(id.split('@')[0]) || (typeof dir === 'string' && (existsSync(join(dir, '.lsp.json')) || quiet(() => readJson(join(dir, '.claude-plugin', 'plugin.json'))?.lspServers, undefined) !== undefined));
  // A hook is declared by hooks/hooks.json (with its `hooks` wrapper or without) or plugin.json `hooks` (a path, a list of
  // paths or the hooks themselves); an empty one is none. An MCP server (.mcp.json, plugin.json `mcpServers`) stays on as
  // exa does: its tools are deferred, so little rides in the prompt, and a database or browser tool off is a regression.
  const hooksFile = (dir) => {
    const j = quiet(() => readJson(join(dir, 'hooks', 'hooks.json')), undefined);
    if (!j || typeof j !== 'object') return undefined;
    const { description: _d, ...rest } = j;
    return 'hooks' in j ? j.hooks : rest;
  };
  const hasHooks = (dir) => typeof dir === 'string' && (declared(hooksFile(dir)) || declared(manifest(dir).hooks));
  const keep = new Set(loaded.filter((id) => {
    const [name, market] = id.split('@');
    return roleIds.includes(id) || (market === 'onscope' && typeof roleOf(id) !== 'string') || KEEP_TOOLS.has(name) || isLsp(id, on(id).installPath) || hasHooks(on(id).installPath) || hasMcp(on(id).installPath);
  }));
  const ours = Object.fromEntries(roleIds.filter((id) => plugins[id]).map((id) => [id, plugins[id]]));
  const facts = repoFacts(repoDir);
  // The kept roles' catalogs: every plugin a --role names; a fitted role's that fit the repo or name no trigger (since
  // the merge one dev role's catalog holds web, server and app plugins alike); onscope's, and without --role every
  // role's, those that fit the repo.
  const untriggered = (it) => !(it.triggers?.files?.length || it.triggers?.packages?.length);
  for (const it of quiet(() => catalogItems(ROOT, ours, on).items, [])) if (it.install?.plugin && ((it.from !== 'onscope' && (given || untriggered(it))) || fitsRepo(it, facts))) keep.add(it.install.plugin);
  if (!given) for (const it of quiet(() => catalogItems(ROOT, plugins, on).items, [])) if (it.install?.plugin && fitsRepo(it, facts)) keep.add(it.install.plugin);
  const uses = roles.flatMap((r) => r.brief?.plugins ?? []);
  for (const id of loaded) if (uses.includes(id.split('@')[0])) keep.add(id);
  return loaded.filter((id) => !keep.has(id)).sort();
}
// #1278: a worker starts with a small context: no claude.ai connectors, no user MCP server, no synced claude.ai skills
// and no Claude in Chrome, unless the start keeps them. Why it keeps them, or '' to leave them off. Plugin MCP servers
// stay on either way (none of the settings below reaches them).
function keepToolsWhy(repoDir, roles, given) {
  if (o['keep-tools']?.trim()) return o['keep-tools'].trim();
  if (readOr(join(domainDir(o.domain), 'domain.md'), (f) => frontmatter(readText(f)).kind, '', 'its kind is not known, so the tools are off as for a code domain') === 'non-tech') return 'a non-code domain';
  if (existsSync(join(repoDir, '.mcp.json'))) return "the repo's .mcp.json";
  const { plugins } = pluginsFor(repoDir);
  const on = loadsIn(plugins, CFG, repoDir);
  const uses = roles.flatMap((r) => r.brief?.plugins ?? []);
  const mcp = given && Object.keys(plugins).find((id) => on(id) && (roles.some((r) => r.id === id) || uses.includes(id.split('@')[0])) && hasMcp(on(id).installPath));
  return mcp ? `${mcp} of its role declares an MCP server` : '';
}
// The settings that keep them off (code.claude.com/docs: settings-reference disableClaudeAiConnectors, deniedMcpServers,
// skillOverrides, enableArtifact, enableWorkflows; env-vars CLAUDE_CODE_ENABLE_CFC), so a wake or a respawn keeps them with no flag. syncClaudeAiSkills
// is not used: it may move the user's downloaded skills to .trash/. A synced skill the destination names by
// "anthropic-skills:<name>" or "<name> skill" stays on; the user's own skills are listed by name only.
const LEAN_KEYS = ['disableClaudeAiConnectors', 'deniedMcpServers', 'skillOverrides', 'enableArtifact', 'enableWorkflows', 'env'];
// Bundled skills a coding worker rarely needs: listed by name only, so each still works when named.
const BUNDLED_BY_NAME = ['claude-api', 'claude-approvals', 'dataviz', 'eval-builder', 'fewer-permission-prompts', 'init', 'keybindings-help', 'loop', 'schedule', 'update-config'];
function leanSettings(repoDir) {
  const dirs = (d, stays) => readOr(d, (p) => readdirSync(p, { withFileTypes: true }), [], stays).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name);
  const own = join(CFG, 'skills');
  const ownNames = dirs(own, "the user's own and synced claude.ai skills stay on in full").filter((n) => n !== 'synced');
  const syncedStay = 'synced claude.ai skills stay on';
  const synced = dirs(join(own, 'synced'), syncedStay).flatMap((d) => dirs(join(own, 'synced', d), syncedStay));
  const named = (n) => new RegExp(`anthropic-skills:${n}(?![\\w-])|(?<![\\w-])${n} skill`, 'i').test(o.destination);
  // A skill any of the user's three settings files already sets is left to it: --settings would outrank them.
  const files = [join(repoDir, '.claude', 'settings.local.json'), join(repoDir, '.claude', 'settings.json'), join(CFG, 'settings.json')];
  const mine = new Set(files.flatMap((f) => Object.keys(readOr(f, readJson, {}, 'a skill it sets may be overridden for this worker')?.skillOverrides ?? {})));
  const overrides = Object.fromEntries([
    ...[...BUNDLED_BY_NAME, ...ownNames].map((n) => [n, 'name-only']),
    ...synced.filter((n) => !named(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).map((n) => [`anthropic-skills:${n}`, 'off']),
  ].filter(([n]) => !mine.has(n)));
  const json = readOr(trustFile, readJson, {}, 'user MCP servers it names stay on') ?? {};
  const local = Object.entries(json.projects ?? {}).find(([p]) => real(p) === repoDir)?.[1]?.mcpServers;
  const servers = [...new Set([...Object.keys(json.mcpServers ?? {}), ...Object.keys(local ?? {})])].sort();
  return {
    disableClaudeAiConnectors: true,
    ...(servers.length ? { deniedMcpServers: servers.map((serverName) => ({ serverName })) } : {}),
    skillOverrides: overrides,
    enableArtifact: false,
    enableWorkflows: false,
    env: { CLAUDE_CODE_ENABLE_CFC: '0' },
  };
}
// A new worker is a new session in its own worktree (owner 2026-11-04), so the owner's uncommitted work
// in the folder is never under it (an adopted one returned above, its folder found clean).
// A Node repo's node_modules: cloned there from the main clone before the first install (#476), as --deps says.
// The worker's worktree, where claude --worktree put one, so the pane, --end, --adopt and orca find it as before.
const tree = join(repo, '.claude', 'worktrees', o.name);
// A worker started again under its name (a fresh session, SKILL.md) reopens its worktree on the branch it has checked
// out, its own or one it switched to for stacked PRs (#1088), which its brief names; checked below.
const reopen = existsSync(tree);
const reopened = reopen ? reopenAt(repo, tree) : undefined;
o.onBranch = reopened?.branch ?? o.branch;
const startIn = `your own git worktree ${tree} of ${repo}, on branch ${o.onBranch}${o.onBranch === o.branch ? '' : `, a branch it switched to after its own branch ${o.branch} (stacked PRs); it stays checked out as it is, and a push of it asks the owner in the pane (your registered branch is still ${o.branch}) unless a master go names it`}${existsSync(join(repo, 'node_modules')) ? `. Before the first install there, run \`node ${WORKER_SH} --deps\` in it: it clones the main clone's node_modules (copy-on-write) when the lockfiles match, else says why not` : ''}. The main clone ${repo} is the owner's checkout: never edit, commit, stash or switch branches there; do git work the destination names in it from your worktree (commit the same change on your branch, push it, open the PR; the master fast-forwards the main clone).`;
let { fill, peers, brief, briefFile, fitted, keepWhy } = briefFor(startIn);
const agyText = o.harness && agyBrief({ tree, branch: o.branch, destination: o.destination, owns: o.owns, outOfScope: o['out-of-scope'], check: o.check });
if (agyText && o.onBranch !== o.branch) fail(`${tree} is on ${o.onBranch}, not ${o.branch}: agy works only on its own branch. Nothing was started`);
const startRoles = role ? [role, ...helpers] : fitted;
const prompt = promptFor(briefFile);
// A background session (claude --bg), with the worker settings below. broker.json "workerTerminal" (0.3.6 to 0.3.10)
// is no longer read: each start says so, so an owner who set it knows.
// Said in the start's last line only: a start that fails names its own error.
const oldTerminal = readJson(join(D, 'broker.json'))?.workerTerminal === true ? ' broker.json "workerTerminal" is no longer read (since 0.3.11, every worker is a background session); remove it.' : '';
// crossSessionInbound picks no sender: unset (mode parity) holds a prompting session's message, so a master in bypass
// leaves it unset; one in another mode needs 'accept', or its messages expire unseen (spike 1h). No hook filters the
// sender since the peer guard went (owner 2026-11-27): a message is data by the brief's own line.
// Each worker has its own settings file, D/worker-settings/<name>.json (#580: the plugins it turns off are its own),
// and a start rewrites the other workers' files keeping each one's plugins off (startBackground). A worker started
// before #580 keeps the shared file its job names (worker-settings.json, worker-settings-unsandboxed.json), rewritten
// while it is registered.
const workerSettings = join(D, 'worker-settings', `${o.name}.json`);
const offPlugins = pluginsOff(repo, startRoles, Boolean(role));
// #784: a plugin the destination names by its name that this start turns off is said, with the way to keep it.
const offNamed = offPlugins.filter((id) => new RegExp(`(?<![\\w-])${id.split('@')[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(o.destination));
// No mode flag: the master settings' defaultMode, bypassPermissions (a start runs only in a master, checked above).
const masterBypass = ((f) => !f.length || f.some((a) => a === '--dangerously-skip-permissions' || /bypassPermissions$/.test(a)))(process.env[QUEUED_VAR] === 'ask' ? ['ask'] : callerMode());
// #562: a worker that ends its turn on a question to the owner in its own session is told, once, to put it where the
// pane draws it (lib/ask-guard.mjs, copied to D at each start). With no node it lets the stop through.
const ASK_GUARD_SH = 'if command -v node >/dev/null 2>&1 && [ -f "$1" ]; then exec node "$1"; fi; exit 0';
const STOP_HOOK = { Stop: [{ hooks: [{ type: 'command', command: `/bin/sh -c ${quote(ASK_GUARD_SH)} onscope-ask-guard ${quote(askGuard)}`, timeout: 10 }] }] };
// #561: every git push in a worker raises a permission request, so the broker sees it: in bypassPermissions the secret
// scan never asks, and the owner's settings may hold no Bash(git push *) rule (push is auto by default, and mirror()
// drops it once a narrower push switch is set, #404). The broker allows at once a push the switch lets run
// (broker.mjs pushRunsBySwitch); the rest wait for the owner's press.
// #995: a GitHub-side merge raises one too, so it runs only on the master's go (broker.mjs goMerge) or the owner's press.
// Live workers get these rules when a worker start rewrites their settings file and they are started or woken again.
const PUSH_ASKS = ['Bash(git push *)', 'Bash(git -C * push *)', 'Bash(gh pr merge)', 'Bash(gh pr merge *)', 'Bash(gh api *pulls/*/merge*)', 'Bash(gh api graphql *mergePullRequest*)', 'Bash(gh api graphql *PullRequestAutoMerge*)'];
// A recorded session has no such settings, and its own mode is not on its command line: its workers always accept.
const sessionStart = recorded(o.master);
const WORKER_SETTINGS = {
  ...(masterBypass && !sessionStart ? {} : { crossSessionInbound: 'accept' }),
  permissions: { ask: [...PUSH_ASKS, ...askRules(startForms())] },
  hooks: { ...STOP_HOOK },
  ...(offPlugins.length ? { enabledPlugins: Object.fromEntries(offPlugins.map((id) => [id, false])) } : {}),
  ...(keepWhy ? {} : leanSettings(repo)),
};
const pluginsLine = offPlugins.length ? ` Plugins off for it: ${offPlugins.join(', ')}.${offNamed.length ? ` Its destination names ${offNamed.join(', ')}, turned off for it: for a role plugin, start it with --role <lead>,<that role> to keep both on.` : ''}` : '';
// #1278: a start that turns the tools off says so, and names what its destination asks for by name.
const askedFor = keepWhy ? [] : [...new Set([...(o.destination.match(/(?<![\w-])(?:chrome|browser|connector)s?(?![\w-])/gi) ?? []), ...(WORKER_SETTINGS.deniedMcpServers ?? []).map((d) => d.serverName).filter((n) => new RegExp(`(?<![\\w-])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'i').test(o.destination))])];
const toolsNote = keepWhy ? '' : ` Off for it (#1278): claude.ai connectors, user MCP servers, synced claude.ai skills and Chrome; --keep-tools "<why>" keeps them.${askedFor.length ? ` Its destination names ${askedFor.join(', ')}.` : ''}`;
// --model (#659) is a saved option of the job: a wake by `claude --resume <id> --bg` keeps it (spike 1e).
const startOpts = { settings: workerSettings, name: o.name, model: o.model, prompt, noChrome: !keepWhy };
// claude found on PATH, never cmux's shim (scripts/lib/tools.mjs skips it): the shim adds --session-id and
// --settings, and a wake with flags forks a copy (spike 1f).
const line = claudeLine(need('claude'), bgArgs(startOpts), { suggestionsOff: false });
const entry = { name: o.name, kind: 'bg', session: null, master: o.master || null, repo: basename(repo), repoPath: repo, owns: o.owns, ...(o.shares ? { shares: o.shares } : {}), worktree: tree, branch: o.branch, thread: o.thread, ...(o.parent ? { parent: o.parent } : {}), brief: briefFile, started: isoLocal(Date.now()), starter: process.pid, check: fill.check || undefined, outOfScope: fill.outOfScope || undefined, role: role?.role, ...(role?.surfaces?.length ? { surfaces: role.surfaces } : {}), ...(helpers.length ? { helpers: helpers.flatMap(helperNames) } : {}), ...(o.model ? { model: o.model } : {}), proposed: o.tier.tier, ...(o.why ? { why: o.why } : {}), ...qaKept(), ...(startForms().length ? { judgeForms: startForms() } : {}), ...(keepWhy ? (o['keep-tools']?.trim() ? { keepTools: keepWhy } : {}) : { toolsOff: true }) };
if (o.harness) Object.assign(entry, { kind: 'headless', harness: o.harness, run: randomUUID(), state: 'running' });

// Not trusted: nothing of the worker opens; the trust session does (owner 2026-11-04), except in a dry run.
if (!trusted) {
  const next = sessionStart ? `Run worker.mjs --trust ${quote(repo)} next, on its own: it asks, then opens a session there where the owner accepts the dialog.` : o['dry-run'] ? `The owner opens Claude Code in ${repo} once and accepts it.` : await openTrust();
  fail(`${repo} is not trusted yet, so a new session there would stop at Claude Code's trust dialog. ${next} Then start the worker again`);
}

// The worktree is made after the name is reserved, from the default branch as --adopt makes one; fetched before the
// reservation, so a fetch cut off leaves no entry behind.
// A worker started again under its name reopens its worktree (read above), as claude --worktree did; a branch of that
// name with no worktree is checked out again. Any other folder there is refused: only this repo's own worktree, on a
// work branch, as git lists it (a plain folder inside the repo would answer git as the main clone).
if (reopened?.why) {
  fail(`${tree} already exists and is not this repo's worktree on ${o.branch}: nothing started (it ${reopened.why}). Start it under another --name, or ask the owner about that folder`);
}
let branchNote = '';
const branchThere = !reopen && quiet(() => (git(['-C', repo, 'rev-parse', '--verify', '-q', `refs/heads/${o.branch}`]), true), false);
let base;
try {
  base = defaultBase(repo);
} catch (err) {
  fail(`${err.message.split('\n')[0]}: nothing started`);
}

if (o['dry-run'] && o.harness) {
  process.stdout.write(JSON.stringify({ dryRun: true, harness: o.harness, open: { cwd: tree, command: [process.execPath, ...superviseArgs(o.name, entry.run)].join(' ') }, worktree: { path: tree, branch: o.branch, base: base.ref }, brief: agyText, entry, peers: peers.map((w) => w.name) }, null, 2) + '\n');
  process.exit(0);
}
if (o['dry-run']) {
  process.stdout.write(JSON.stringify({ dryRun: true, tier: { ...o.tier, chosen: o.model }, open: { cwd: tree, command: line }, worktree: { path: tree, branch: o.onBranch, base: base.ref, ...(reopen ? { reopened: true } : branchThere ? { branchExists: true } : {}) }, settings: WORKER_SETTINGS, pluginsOff: offPlugins, brief, entry, role: roleSummary(role), fitted: fitted.map((r) => r.role), ownedTests: addedTests, unownedTests: unownedTests(repo, scopeGlobs(o), globsOf(o.owns)), peers: peers.map((w) => w.name) }, null, 2) + '\n');
  process.exit(0);
}


// The background start: the worker settings, then claude --bg in the repo, run from node (onscope's nested-bypass
// guard reads Bash commands only; a Bash `claude --bg … bypassPermissions` is refused). Measured 2026-11-06: it
// prints "backgrounded · <job id> · <name>"; in a folder not trusted it exits 1 with "Workspace not trusted", at
// once (the trust check above runs first). The master's own variables are left out of its environment: a worker
// must never read as a master (ONSCOPE_MASTER) or as inside the master's cmux surface.
// Written beside, then renamed over: a running worker's hook never reads one half-written.
function install(from, to) {
  copyFileSync(from, `${to}.${process.pid}`);
  renameSync(`${to}.${process.pid}`, to);
}
function startBackground() {
  install(join(ROOT, 'skills', 'master', 'scripts', 'lib', 'ask-guard.mjs'), askGuard);
  // As the shared file did, the other workers' files take this start's settings, so a woken worker gets the newest
  // hooks; each keeps its own plugins off (nothing else in them is a worker's own). A file from before the sandbox was
  // removed (2026-11-27) loses its sandbox block too.
  // Under the folder's lock, so two starts at once never write a file's old read over the other's new one.
  // A worker started before #580 runs on the shared file its job names (worker-settings.json or
  // worker-settings-unsandboxed.json): while one is registered with no file of its own, those files are rewritten as before.
  // A file that cannot be read or written is named, never skipped without a word.
  const rest = Object.fromEntries(Object.entries(WORKER_SETTINGS).filter(([k]) => k !== 'enabledPlugins' && !LEAN_KEYS.includes(k)));
  const ownKeys = (old) => Object.fromEntries(['enabledPlugins', ...LEAN_KEYS].filter((k) => k in old).map((k) => [k, old[k]]));
  const shared = { ...rest, permissions: { ask: PUSH_ASKS } };
  // crossSessionInbound goes by the worker's own master: a recorded session's workers always accept, and a session's start
  // leaves the one master's as they were.
  const inbound = (old, owner) => {
    const v = recorded(owner) ? 'accept' : sessionStart ? old?.crossSessionInbound : shared.crossSessionInbound;
    return { ...Object.fromEntries(Object.entries(shared).filter(([k]) => k !== 'crossSessionInbound')), ...(v === undefined ? {} : { crossSessionInbound: v }) };
  };
  const notRewritten = (file, why) => process.stderr.write(`onscope worker: ${file} was not rewritten (${String(why?.message ?? why).split('\n')[0].slice(0, 160)}); a worker woken on it keeps its old settings.\n`);
  withLock(SETTINGS_LOCK, () => {
    // Each worker keeps the judge's ask rules of its own start, whatever this start's repo has: its brief rests on them.
    // Read under the lock: a worker is registered before its file is written, so each file found below has its entry here.
    const askOf = Object.fromEntries((readRegistry().workers ?? []).map((w) => [`${w.name}.json`, askRules(formsOf(w))]));
    const ownerOf = Object.fromEntries((readRegistry().workers ?? []).map((w) => [`${w.name}.json`, w.master]));
    writeJsonAtomic(workerSettings, WORKER_SETTINGS);
    for (const f of quiet(() => readdirSync(dirname(workerSettings)), [])) {
      const file = join(dirname(workerSettings), f);
      if (!f.endsWith('.json') || file === workerSettings) continue;
      let old;
      try {
        old = readJson(file);
      } catch (err) {
        notRewritten(file, err);
        continue;
      }
      if (!old || typeof old !== 'object' || Array.isArray(old)) {
        notRewritten(file, 'not a JSON object');
        continue;
      }
      try {
        writeJsonAtomic(file, { ...inbound(old, ownerOf[f]), permissions: { ask: [...PUSH_ASKS, ...(askOf[f] ?? [])] }, ...ownKeys(old) });
      } catch (err) {
        notRewritten(file, err);
      }
    }
    const older = (readRegistry().workers ?? []).some((w) => w.kind === 'bg' && w.name !== o.name && !existsSync(join(dirname(workerSettings), `${w.name}.json`)));
    for (const legacy of older ? ['worker-settings.json', 'worker-settings-unsandboxed.json'].map((f) => join(D, f)).filter((f) => existsSync(f)) : []) {
      try {
        writeJsonAtomic(legacy, inbound(quiet(() => readJson(legacy))));
      } catch (err) {
        notRewritten(legacy, err);
      }
    }
  });
  const { job, timedOut } = claudeCode({ listAgents, stopAndWake }).spawn({ claude: which('claude'), cwd: tree, env: workerEnv(), ...startOpts });
  if (job && !timedOut) return { where: `a background session (job ${job})`, job };
  // Started, but its job line not read (other words) or the run cut off by the timeout: it may run, so it is looked up
  // by name among background sessions started since, never left unregistered.
  return { where: 'a background session', job: '' };
}

// The ids of background jobs named `name` started since `since` and not done, from claude agents --json (it reads Claude
// Code's jobs, not only session files): { jobs } or { error }.
function jobsNamed(name, since) {
  const r = spawnSync(which('claude'), ['agents', '--json'], { encoding: 'utf8', timeout: 15000 });
  let list;
  try {
    list = JSON.parse(r.stdout);
  } catch {}
  if (!Array.isArray(list)) return { error: `claude agents --json could not be read (${(r.stderr || r.error?.message || `exit ${r.status}`).trim().split('\n')[0].slice(0, 200)})` };
  return { jobs: list.filter((a) => a?.kind === 'background' && a.state !== 'done' && a.name === name && typeof a.id === 'string' && /^[0-9a-f]{8,}$/.test(a.id) && (a.startedAt ?? 0) >= since).map((a) => a.id) };
}

// No job line read: jobs of this name started since are stopped as the job-id path does. Returns the rest of the start's
// last line.
function stopLate(runStart) {
  const { jobs, error } = jobsNamed(o.name, runStart - 2000);
  if (error) return `${error}, so a late session may still run: check claude agents and stop any named ${o.name}`;
  if (!jobs.length) return 'claude agents lists no job of it either. Start again';
  const failed = jobs.filter((id) => spawnSync(which('claude'), ['stop', id], { encoding: 'utf8', timeout: 15000 }).status !== 0);
  return failed.length ? `its job ${failed.join(', ')} could not be stopped: stop it in claude agents, then start again` : `its job ${jobs.join(', ')} was stopped. Start again`;
}

// The pids of worker entry `w`'s claude --bg still starting, found by ps by its last argument (the prompt naming its
// brief), or null when ps cannot list processes.
function startingPids(w) {
  const prompt = promptFor(w.brief || join(D, 'briefs', `${w.name}.md`));
  // ONSCOPE_PS: tests only, a stand-in for /bin/ps, such as one that fails as /bin/ps cut off under load does (#478).
  const r = spawnSync(process.env.ONSCOPE_PS || '/bin/ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8', timeout: 15000 });
  if (r.status !== 0) return null;
  return r.stdout.split('\n').map((l) => /^\s*(\d+)\s+(.*)$/.exec(l)).filter((m) => m && Number(m[1]) !== process.pid && m[2].includes(' --bg ') && m[2].endsWith(` ${prompt}`)).map((m) => Number(m[1]));
}

// --end of a background worker whose start never bound a session. Its claude --bg, if still starting, is ended first, found
// by its own last argument (the prompt naming this worker's brief), so it cannot start a job afterwards; then every job
// of its name started since the start (a live session, or listed by claude agents) is stopped. Returns { left }, what
// could not be done ('' when all was), and { stopped }, what was. With --stopped (the owner stopped them by hand) a ps or
// claude agents that cannot be read counts as nothing left; whatever can still be read is still ended or stopped.
function stopUnbound(w) {
  const prompt = promptFor(w.brief || join(D, 'briefs', `${w.name}.md`));
  const starting = () => startingPids(w);
  const ended = [];
  for (const sig of ['SIGTERM', 'SIGKILL']) {
    const pids = starting();
    for (const pid of pids ?? []) {
      // Recorded in whichever round ends it: a ps that failed in the SIGTERM round left it to SIGKILL, unreported (#478).
      const label = `claude --bg pid ${pid}`;
      if (!ended.includes(label)) ended.push(label);
      try {
        process.kill(pid, sig);
      } catch {}
    }
    // A round that signalled nothing (ps failed or found none) has nothing to wait for.
    if (pids?.length) for (let i = 0; i < 20 && starting()?.length; i++) sleep(250);
  }
  const still = starting();
  const unread = []; // with --stopped: what could not be read, taken as stopped by hand
  const no = (left) => ({ left, stopped: ended, unread });
  // Nothing more can be done from here: the owner stops it by hand, and --stopped then takes the lookup as read.
  const job = `any job named ${w.name} in claude agents`;
  const byHand = (what, todo) => no(`${what}: ${todo} by hand, then run --end ${w.name} --stopped, which skips what cannot be read`);
  if (!still && o.stopped) unread.push('ps');
  else if (!still) return byHand('ps could not list processes, so its claude --bg, if still starting, could not be found', `end any claude --bg whose command line ends in "${prompt}" and stop ${job}`);
  if (still?.length) return no(`its claude --bg (pid ${still.join(', ')}) could not be ended`);
  const since = jobsSince(w);
  const live = () => startedJobs(w, liveSessions(CFG));
  const { jobs = [], error } = jobsNamed(w.name, since);
  if (error && o.stopped) unread.push('claude agents --json');
  else if (error) return byHand(`${error}, so a job it started could not be looked for`, `stop ${job}`);
  const ids = [...new Set([...live().map((x) => x.jobId || x.sessionId.slice(0, 8)), ...jobs])];
  const failed = ids.filter((id) => spawnSync(which('claude'), ['stop', id], { encoding: 'utf8', timeout: 15000 }).status !== 0);
  for (let i = 0; i < 20 && live().length; i++) sleep(250);
  const left = [...new Set([...failed, ...live().map((x) => x.jobId || x.sessionId.slice(0, 8))])];
  return { left: left.length ? `its job ${left.join(', ')} could not be stopped: stop it in claude agents` : '', stopped: [...ended, ...ids.filter((id) => !left.includes(id)).map((id) => `job ${id}`)], unread };
}

// A start refused because worker `w` has its name. One whose start was cut off before it bound a session: what that
// start left running is bound or stopped first.
function taken(w) {
  return `a worker named ${w.name} is already registered${w.kind === 'bg' && !w.session ? `, its start cut off before it bound a session: --bind ${w.name} to its session, or --end ${w.name}, which stops what that start left running` : ''}`;
}

// The first prompt of a worker, the last argument of its claude --bg, which names its brief.
function promptFor(brief) {
  return startWith(brief);
}

function shapeOf(text) {
  // Per line, as redact.mjs clean() reads a note: a whole text lets a key = value shape's \s* cross a line break.
  // A token is named before an emptied hint, which is read on the whole text (it may run on past a backslash-newline).
  for (const line of text.split('\n')) {
    for (const [i, r] of CREDENTIAL_SHAPES.entries()) {
      // Every match on the line: a reference first (TOKEN=$TOKEN) does not hide a real value after it.
      const m = [...line.matchAll(new RegExp(r.source, `${r.flags}g`))].find((h) => !NO_SECRET_VALUE.test(h[0]));
      if (!m) continue;
      const named = SHAPE_NAMES.find(([s]) => s.test(m[0]))?.[1];
      // A key = value shape: its key's whole name (GITHUB_TOKEN, api_key) says what it is and is no secret.
      const key = /[A-Za-z0-9_-]*$/.exec(line.slice(0, m.index))[0] + (/^[A-Za-z0-9_-]{0,40}(?=["']?\s*[:=])/.exec(m[0])?.[0] ?? '');
      return `${named || (/^[A-Za-z_]/.test(key) ? `a credential after ${key}` : 'a credential')} (scripts/lib/redact.mjs CREDENTIAL_SHAPES[${i}])`;
    }
  }
  return EXPANDED_GH_HINT.test(text) ? 'an emptied gh token (GH_TOKEN or GITHUB_TOKEN set to nothing)' : null;
}
// Why a brief from `fill` must not be written, or null: the first field holding a credential shape or an expanded gh hint,
// with the field and the shape named and never the value, then `how` it is fixed (a function of the field, or a text).
function briefSecret(fill, who = o.name, how = PASS_QUOTED) {
  for (const [k, v] of Object.entries(fill)) {
    const shape = typeof v === 'string' && shapeOf(v);
    if (shape) return `${who}'s brief not written: its ${FIELD_OPTS[k] ?? k} text holds ${shape}. A brief never holds a live token (#602). ${typeof how === 'function' ? how(k) : how}`;
  }
  return null;
}
// Where --rebrief reads each field, so its refusal says what to take the token out of.
function rebriefHow(w, file) {
  return (k) => {
    const fix = ['destination', 'domain', 'where', 'branch'].includes(k)
      ? `it comes from the old brief ${file}: take the token out of it by hand`
      : k === 'owns'
        ? `it comes from ${w.name}'s workers.json entry: set the list again without it, with --scope ${w.name} --owns "<globs>" --replace (#768: --owns alone adds)`
        : k === 'shares'
        ? `it comes from ${w.name}'s workers.json entry: set the list again without it, with --scope ${w.name} --shares "<globs>" --replace (#872: --shares alone adds)`
        : k === 'role'
          ? `it comes from ${w.name}'s role plugin: take the token out of that role`
          : `it comes from ${w.name}'s entry in ${join(D, 'workers.json')}: take the token out of it by hand`;
    return `Its old brief is left as it is; ${fix}, then --rebrief ${w.name} again. A real token there is rotated by its owner`;
  };
}

// Worker o.name's brief from brief.md, working in `where`: one fill for a new worker and an adopted one. A later call,
// once the name is reserved, passes `refuse` so its cleanup runs before the refusal. That later call differs from the
// first only in the peer names, read again under the reservation: it refuses only when a worker whose name holds a
// shape (a name such as sk- and 20 more letters) registered in this repo between the two calls. No test reaches that
// window; the cleanup is kept so such a race leaves no reservation behind.
// Read once a start, so the brief's words, the settings' ask rules and the registry's judgeForms are one list.
function startForms() {
  return (startForms.read ??= judgeFormsFor(repo, brokerConfig));
}
function brokerConfig() {
  const file = join(D, 'broker.json');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
}
// #1288: brief.md's {{record}}, for a repo the owner declared with `tests` (judge.merges): the one command whose record the
// judge reads there in place of CI, word for word. Most of its refusals were a run made some other way, which leaves none.
function recordLine(dir) {
  try {
    const tests = mergeOf(dir, configOf(brokerConfig()).merges)?.tests;
    return tests ? `- **The recorded test run (#1288):** a merge here gets its go only with a pass on record for the PR head. On the final head, committed and clean, after a rebase too, run exactly this: \`${HEAVY_LINE.replace('"<what>"', 'tests').replace('<command> <args…>', recordRun(tests))}\`. The tests run any other way leave no record.` : '';
  } catch (err) {
    process.stderr.write(`onscope worker: the owner's judged merges could not be read (${String(err?.message ?? err).split('\n')[0].slice(0, 200)}), so the brief names no recorded test run.\n`);
    return '';
  }
}
function briefFor(where, kind, refuse = fail) {
  const peers = peersOf(readRegistry().workers ?? [], repo, o.name);
  const fitted = role ? [] : fitRoles(repo, o.owns);
  let ship;
  try {
    ship = takeAsks({ name: o.name, repoPath: repo, owns: o.owns }, [o.branch, o.onBranch]).live;
  } catch (err) {
    refuse(err.message);
  }
  const fill = { name: o.name, ...briefMaster(o.master), inbox: inboxBrief(o.name), approved: approvedLine(o.name), pending: PENDING_LINE, checks: CHECKS_LINE, record: recordLine(repo), context: CONTEXT_LINE, handoffView: `node ${WORKER_SH} --handoff ${o.thread}`, drafts: DRAFTS_LINE, draftsDoc: DRAFTS_DOC, heavySlot: HEAVY_LINE, destination: o.destination.trim(), domain: o.domain, thread: threadLine(o.thread, o.parent), repo, branch: o.onBranch ?? o.branch, owns: o.owns, check: o.check?.trim(), outOfScope: o['out-of-scope']?.trim(), skills: fitSkills(repo, role?.id), mods: modsLine(o.owns, o.shares, repo), role: role ? `${roleBrief(role)}${helperBrief(helpers)}` : fittedRoleBrief(fitted), shares: sharesLine(o.shares), peers: peersLine(peers), git: gitLine(o.branch), where, handoff: handoffLine(o.domain, o.thread), restart: restartLine(kind), ship: shipLine(ship) };
  fill.rootCause = rootCauseLine(fill.branch);
  // Only a background start has the ask rules behind these words (WORKER_SETTINGS); an adopted session is the owner's own.
  fill.asks = kind === 'adopted' ? '' : judgeLine(startForms());
  // Only a background start has its tools turned off (WORKER_SETTINGS); filled here so every brief written has the line.
  const keepWhy = kind === 'adopted' ? '' : keepToolsWhy(repo, role ? [role, ...helpers] : fitted, Boolean(role));
  if (kind !== 'adopted' && !keepWhy) fill.off = toolsLine(o.name);
  const secret = briefSecret({ ...fill, ...(o['keep-tools'] ? { keepTools: o['keep-tools'] } : {}) });
  if (secret) refuse(secret);
  return { fill, peers, fitted, keepWhy, brief: render(readFileSync(join(ROOT, 'skills', 'master', 'brief.md'), 'utf8'), fill), briefFile: join(D, 'briefs', `${o.name}.md`) };
}

// The master's session id as its SessionStart recorded it (D/master-session.json), which must be this master's: --approve
// and an adoption fail without it (an adoption leaves the master's own session out by it).
function recordedMaster() {
  const file = masterRecordFile();
  const what = o.bind ? `--bind ${o.bind} --adopt ${o.adopt}` : o.approve !== undefined ? `--approve ${o.approve}` : o.name;
  let recorded;
  try {
    recorded = readJson(file)?.sessionId;
  } catch {}
  if (typeof recorded !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(recorded)) {
    fail(`the master has not recorded its session id (${file}): it started under an older onscope, or its SessionStart could not write the file. Restart the master (restart.mjs --self, or quit it and open it again), then run this again for ${what}`);
  }
  if (o.master && o.master !== recorded) fail(`${file} names session ${recorded}, not this master (${o.master}). Restart this master so it records itself, or run this for ${what} from that one`);
  return recorded;
}

// A session registered as a worker hands no work on: a record --session-master left under its id is removed, and a
// report still unread in its box moves to the master's (inbox.mjs dropSession), so none waits where no one reads. The
// identity rule already reads it as a worker, so a failure here loses nothing and is only said.
function adoptedSession(sid) {
  if (!existsSync(sessionRecordFile(D, sid))) return;
  try {
    const moved = dropSession(D, sid);
    process.stdout.write(`session ${sid} no longer hands work on (its record from --session-master is removed${moved ? `, ${moved} unread report${moved > 1 ? 's' : ''} moved to the master's inbox` : ''})\n`);
  } catch (err) {
    process.stderr.write(`onscope worker: note: session ${sid}'s record from --session-master could not be removed (${err.message.split('\n')[0]}); it is read as a worker all the same\n`);
  }
}
// --adopt: the open session the owner named, by its id or its one name. Never the master, never a worker already.
function adoptable(who, { except } = {}) {
  const live = liveSessions(CFG);
  const byId = live.filter((s) => s.sessionId === who);
  const hits = byId.length ? byId : live.filter((s) => s.name === who);
  if (hits.length !== 1) throw new Error(hits.length ? `${hits.length} open sessions are named ${who}: adopt it by its session id` : `no open session ${who} (by session id or name): only a session open now is adopted. Ask the owner which session they meant`);
  const [s] = hits;
  if (s.name === MASTER_NAME || [recordedMaster(), o.master].includes(s.sessionId)) throw new Error(`${who} is the master's own session; a worker is another session`);
  if (typeof s.cwd !== 'string' || !s.cwd) throw new Error(`session ${s.sessionId} has no folder in its session file`);
  // A session in a worker's worktree (any kind) is that worker's, under whatever id it runs now: adopting it would
  // make two workers share one worktree.
  const w = (readRegistry().workers ?? []).find((x) => x.name !== except && (x.session === s.sessionId || (s.kind === 'bg' && x.kind === 'bg' && x.name === s.name) || (typeof x.worktree === 'string' && under(real(s.cwd), real(x.worktree)))));
  if (w) throw new Error(`session ${s.sessionId} is already worker ${w.name}`);
  // A recorded session (--session-master) that still has workers stays what it is: as a worker it would no longer
  // read their reports or answer for them, and no session can take them over yet (docs/design/any-session.md, PR 4).
  // With none left, its record goes once it is registered (adoptedSession).
  const theirs = recorded(s.sessionId) ? (readRegistry().workers ?? []).filter((x) => x.name !== except && x.master === s.sessionId).map((x) => x.name) : [];
  if (theirs.length) throw new Error(`session ${s.sessionId} hands work to workers itself (worker.mjs --session-master recorded it) and still has ${theirs.join(', ')}: a worker reads no reports and answers for none, so nothing was changed. Tell the owner in one line: it ends or lands ${theirs.length > 1 ? 'them' : 'it'} first, then it is adopted`);
  // A worker marker left under its id (a worker that ran as that id once): safety-confirm reads the marker first, so the
  // session would count as a worker and the owner's typed yes there would never count (master review 8).
  const marker = markerPath(s.sessionId);
  if (marker && quiet(() => Boolean(lstatSync(marker)), false)) throw new Error(`session ${s.sessionId} has a worker marker ${marker} left from a worker that ran under that id, so onscope's safety check would treat it as a worker and the owner's yes typed there would not count. Ask the owner in one line whether that marker can go (it holds nothing else); then run this again`);
  // A background job of the owner's: nothing wakes an adopted worker, so once its turn ended on a question it would
  // stay stopped (master review). A new worker does that work instead.
  if (s.kind === 'bg') throw new Error(`session ${s.sessionId} is a background session: an adopted worker is never woken, so it would stop at its first question. Tell the owner in one line, and start a new worker for that work instead`);
  return s;
}

// Worker w's worktree as --end reads it before anything stops (#288, #476): { gone } when there is none,
// { keep: <why> } when it must stay, else { at, head } for the second check. Only a background worker's, under its
// repo's .claude/worktrees/ and listed by git there: an adopted or terminal worker's session stays open. It goes when
// it holds no uncommitted or untracked change, no ignored file that would be lost (lib/worktrees.mjs dirtyLine) and no
// other worktree, and
// its work is in the default branch by content (lib/worktrees.mjs unmerged, as the sweep asks: a squash or
// rebase merge counts, also when the default branch edited its files again since). Pushed
// alone is not enough (owner, #476: only clean and merged). A lock other than a Claude session's is someone's on purpose,
// and another session's lock whose process still runs is that session's: both kept. A session lock whose process is
// gone is stale (#476).
// #714: a repo that does not ignore .claude/ showed every worker's worktree as an untracked .claude/ in the owner's
// checkout. The clone's own .git/info/exclude (never the repo's .gitignore, never committed) gets /.claude/worktrees/
// once, when git does not ignore that folder already; a write that fails changes nothing else.
function excludeWorktrees(repo) {
  if (spawnSync('git', ['-C', repo, 'check-ignore', '-q', '.claude/worktrees/x'], { timeout: 10_000 }).status === 0) return;
  quiet(() => {
    const common = git(['-C', repo, 'rev-parse', '--path-format=absolute', '--git-common-dir']);
    const file = join(common, 'info', 'exclude');
    mkdirSync(dirname(file), { recursive: true });
    appendLine(file, '/.claude/worktrees/');
  });
}
function treeCheck(w) {
  if (w.kind !== 'bg' && w.kind !== 'headless') return { keep: `${w.name} is ${w.kind === 'adopted' ? 'an adopted session, which stays open and may be working in it' : 'a terminal worker, whose session stays open'}, so its worktree is not removed` };
  const tree = typeof w.worktree === 'string' ? w.worktree : '';
  if (!tree || typeof w.repoPath !== 'string') return { keep: `${w.name} has no worktree recorded` };
  if (!existsSync(tree)) return { gone: true };
  const at = real(tree);
  const root = join(real(w.repoPath), '.claude', 'worktrees');
  if (at === root || !under(at, root)) return { keep: `its worktree ${tree} is not under ${root}/` };
  const entry = worktreeEntry(w.repoPath, at);
  if (!entry) return { keep: `git does not list ${tree} as a worktree of ${w.repoPath}` };
  const other = otherIn(w, at);
  if (other) return { keep: other };
  const nested = nestedOf(w, at);
  if (nested) return { keep: nested };
  if (entry.locked !== undefined) {
    const lock = sessionLock(entry.locked);
    if (!lock) return { keep: `it is locked (${entry.locked || 'no reason given'})` };
    if (lock.name !== w.name && lockHeld(lock)) return { keep: `its lock's process ${lock.pid} (session ${lock.name}) still runs` };
  }
  // `idle`: only its own work keeps it (no other session, nested worktree or lock): its build output may go (#792).
  const dirty = dirtyLine(at, { scratch: Boolean(quiet(() => which('trash'), '')) }); // no trash: tmp/ keeps it, up front
  if (dirty) return { keep: dirty, idle: at };
  if (!quiet(() => git(['-C', at, 'symbolic-ref', '-q', 'HEAD']), '')) return { keep: DETACHED, idle: at };
  const head = quiet(() => git(['-C', at, 'rev-parse', 'HEAD']), '');
  let base;
  let missing;
  try {
    base = defaultBase(at);
    missing = unmerged(at, base.ref);
  } catch (err) {
    return { keep: `cannot tell whether its work is merged (${err.message.split('\n')[0]})`, idle: at };
  }
  if (missing === 0) return { at, head };
  const stale = base.failed ? `; origin could not be fetched (${base.failed}), so ${base.ref} may be out of date` : '';
  return { keep: `its work is not merged: ${missing} commit${missing === 1 ? '' : 's'} hold changes ${base.ref} lacks${stale}`, idle: at };
}

// After the worker has ended, from treeCheck's { at, head }: no fetch again, only what its session could have changed
// since (its files, its HEAD, its lock), then plain git worktree remove, never --force, so git itself refuses anything
// left. Returns {} when removed, else as treeCheck.
function removeWorktree(w, { at, head }) {
  if (!existsSync(at)) return { gone: true };
  const dirty = dirtyLine(at, { scratch: Boolean(quiet(() => which('trash'), '')) }); // no trash: tmp/ keeps it, up front
  if (dirty) return { keep: dirty };
  if (quiet(() => git(['-C', at, 'rev-parse', 'HEAD']), '') !== head) return { keep: 'its HEAD moved after the first check' };
  const other = otherIn(w, at);
  if (other) return { keep: other };
  const nested = nestedOf(w, at);
  if (nested) return { keep: nested };
  const locked = worktreeEntry(w.repoPath, at)?.locked;
  if (locked !== undefined) {
    const lock = sessionLock(locked);
    if (!lock) return { keep: `it is locked (${locked || 'no reason given'})` };
    for (let i = 0; i < 8 && lock.name === w.name && lockHeld(lock); i++) sleep(250); // a stopped session's own exit may still be clearing it
    if (lockHeld(lock)) return { keep: lock.name === w.name ? `its session's process ${lock.pid} still holds its lock` : `its lock's process ${lock.pid} (session ${lock.name}) still runs` };
    try {
      git(['-C', w.repoPath, 'worktree', 'unlock', at]);
    } catch {} // cleared by its session's exit meanwhile: the remove says if not
  }
  // #510: the worker's own scratch folder, tmp/ (no file in it tracked: dirtyLine's scratch), goes to the Trash first,
  // so plain git worktree remove does not refuse it and nothing in it is deleted for good.
  // A tmp/ git tracks files in (a committed tmp/.keep) passed dirtyLine clean, so git worktree remove takes it as is.
  const keep = (why) => {
    if (locked) quiet(() => git(['-C', w.repoPath, 'worktree', 'lock', '--reason', locked, at])); // its lock back as it was
    return { keep: why };
  };
  const tmp = join(at, 'tmp');
  let trashed = false;
  if (quiet(() => lstatSync(tmp), null) && quiet(() => scratchFree(at), false)) {
    const bin = quiet(() => which('trash'), '');
    if (!bin) return keep('its tmp/ could not go to the Trash: no trash command on PATH');
    const r = spawnSync(bin, [tmp], { encoding: 'utf8', timeout: 60e3 });
    if (r.status !== 0 || quiet(() => lstatSync(tmp), null)) return keep(`its tmp/ could not go to the Trash (${(r.stderr || r.error?.message || `exit ${r.status}`).trim().split('\n')[0]})`);
    trashed = true;
  }
  try {
    dropPointers(at);
    git(['-C', w.repoPath, 'worktree', 'remove', at]);
    return { trashed };
  } catch (err) {
    return keep(`${err.message.split('\n')[0]}${trashed ? ' (its tmp/ already went to the Trash)' : ''}`);
  }
}

// A live session in worktree `at` other than worker w's own background one, which --end stops (the owner looking at
// the merged work, say): its folder must not go from under it. Checked by treeCheck and again by removeWorktree.
// The session files and claude agents --json (readLive); a read that fails keeps it. A reason, '' for none. Only the
// worker's own recorded session id is left out, never a name: names are not unique, and a second job named as the
// worker works there too (master review 3 of #485). The registry records no job id, so a session of the worker's
// under any other id (moved, or a job still starting) keeps it, named.
function otherIn(w, at) {
  const live = readLive(CFG);
  if (!Array.isArray(live)) return `${live.error}, so no session can be shown not to work in it`;
  const s = liveIn(live.filter((x) => !w.session || x.sessionId !== w.session), at);
  return s ? `${who(s)} works in it` : '';
}

// Why worker w's worktree `at` must stay for a worktree inside it (git would delete that one with it), '' for none.
function nestedOf(w, at) {
  try {
    const n = nestedIn(w.repoPath, at);
    return n ? `worktree ${n.path} sits inside it` : '';
  } catch (err) {
    return `its repo's worktrees could not be listed (${err.message.split('\n')[0]})`;
  }
}

// #1088: whether a worker's worktree folder `path` can be reopened: `{ branch }`, the work branch (<type>/…, the git
// skill's) it has checked out, its own or one it switched to for stacked PRs; else `{ why }`. Never the default branch
// (its brief would say to work on and force-push it), a detached HEAD, a symbolic link (it would resolve to another
// worktree) or a folder git does not list as repo's worktree.
function reopenAt(repo, path) {
  if (quiet(() => lstatSync(path).isSymbolicLink(), false)) return { why: 'is a symbolic link' };
  const e = worktreeEntry(repo, real(path));
  if (!e) return { why: `is not listed by git as a worktree of ${repo}` };
  const branch = /^refs\/heads\/((?:feat|fix|hotfix|release|chore)\/.+)$/.exec(e.branch ?? '')?.[1];
  if (branch) return { branch };
  return { why: e.branch ? `has ${e.branch.replace(/^refs\/heads\//, '')} checked out, which is no <type>/… work branch` : 'has no branch checked out (detached HEAD)' };
}

// Worktree `at` (a real path) of repo as git worktree list lists it; undefined when not listed or the list fails.
function worktreeEntry(repo, at) {
  return quiet(() => worktreeList(repo), []).find((e) => real(e.path) === at);
}

// Registers session `s` as worker o.name (kind "adopted": no marker, nothing to stop), makes it its own worktree on a
// new branch from the default branch, writes its brief and prints the SendMessage line that hands it over. The
// owner's checkout is never moved: its folder must hold no uncommitted change, and the work goes to the worktree.
async function adopt(s) {
  let top, dirty;
  try {
    top = real(git(['-C', s.cwd, 'rev-parse', '--show-toplevel']));
    dirty = uncommitted(top);
  } catch (err) {
    fail(`cannot read the git state of ${s.cwd}, the folder of session ${s.sessionId} (${err.message.split('\n')[0]}): nothing adopted`);
  }
  const who = s.name ? `${s.name} (${s.sessionId})` : s.sessionId;
  if (dirty.length) fail(`session ${who} has ${dirty.length} uncommitted change${dirty.length > 1 ? 's' : ''} in ${top} (${dirty.slice(0, 3).join('; ')}${dirty.length > 3 ? '; …' : ''}): nothing adopted. Ask the owner in one line: they commit or move that work, then adopt it again, or start a new worker instead`);
  // Where a started worker's worktree goes, so the session can enter it (EnterWorktree takes a path under .claude/worktrees/).
  const tree = join(repo, '.claude', 'worktrees', o.name);
  if (existsSync(tree)) fail(`${tree} already exists: nothing adopted. Adopt it under another --name, or ask the owner about that folder`);
  const adoptIn = `your own git worktree ${tree} of ${repo}, made when the master adopted the owner's own open session ${who} as this worker. That session opened in the owner's checkout ${top}: never edit, commit, stash or switch branches there. Enter your worktree first (the EnterWorktree tool with path ${tree}) and work only in it. ${WORKTREE_GUARD(repo)}`;
  let { fill, peers, brief, briefFile, fitted } = briefFor(adoptIn, 'adopted');
  const entry = { name: o.name, kind: 'adopted', session: s.sessionId, master: o.master || null, repo: basename(repo), repoPath: repo, owns: o.owns, ...(o.shares ? { shares: o.shares } : {}), worktree: tree, branch: o.branch, thread: o.thread, ...(o.parent ? { parent: o.parent } : {}), brief: briefFile, started: isoLocal(Date.now()), check: fill.check || undefined, outOfScope: fill.outOfScope || undefined, role: role?.role, ...(role?.surfaces?.length ? { surfaces: role.surfaces } : {}), ...(helpers.length ? { helpers: helpers.flatMap(helperNames) } : {}), ...qaKept() };
  const to = sendTo(s);
  // Before the name is reserved: a fetch cut off (a timeout, a killed Bash) leaves no entry behind.
  let base;
  try {
    base = defaultBase(repo);
  } catch (err) {
    fail(`${err.message.split('\n')[0]}: nothing adopted`);
  }
  // Committed work the base lacks (a feature branch, unpushed) would not be in the worktree, which starts from the
  // base: refused, never branched from HEAD instead (master review 5).
  // A count read from a base the fetch could not update may be stale, and says so (master review 6).
  const stale = base.failed ? ` origin could not be fetched (${base.failed}), so ${base.ref} may be out of date and this may be wrong.` : '';
  let ahead;
  try {
    ahead = unmerged(top, base.ref); // 0 also when merged by squash or rebase and edited again since, as the sweep judges
  } catch (err) {
    ahead = NaN;
    base.why = err.message.split('\n')[0];
  }
  if (ahead !== 0) {
    const branch = quiet(() => git(['-C', top, 'branch', '--show-current']), '');
    const main = base.ref.replace(/^origin\//, '');
    // On the default branch itself, pushing it is all it takes; another branch is merged into it too.
    const way = branch === main ? `they push ${branch} first` : `they push ${branch || 'that work'} and merge it into ${main} first`;
    fail(Number.isNaN(ahead)
      ? `cannot tell whether ${top} (${branch || 'a detached HEAD'}) holds work that ${base.ref} lacks (${base.why}): nothing adopted.${stale}`
      : `session ${who} is on ${branch || 'a detached HEAD'} in ${top}, ${ahead} commit${ahead > 1 ? 's' : ''} ahead of ${base.ref} whose changes it lacks: the worker's worktree starts from ${base.ref}, so ${ahead > 1 ? 'they' : 'it'} would be missing there. Its work may already be in ${base.ref} with later edits there: the owner can check that before pushing. Nothing adopted.${stale} Ask the owner in one line: ${way}, then adopt it again, or start a new worker instead`);
  }
  if (o['dry-run']) {
    process.stdout.write(JSON.stringify({ dryRun: true, adopt: { session: s.sessionId, cwd: top, worktree: tree, branch: o.branch, base: base.ref, ...(base.failed ? { fetchFailed: base.failed } : {}), sendTo: to }, brief, entry, role: roleSummary(role), fitted: fitted.map((r) => r.role), ownedTests: addedTests, unownedTests: unownedTests(repo, scopeGlobs(o), globsOf(o.owns)), peers: peers.map((w) => w.name) }, null, 2) + '\n');
    process.exit(0);
  }
  claimOrder();
  // As a start does: once reserved, a step that throws or a stop signal takes the entry back out.
  let reserved = false;
  let bound = false;
  const drop = () => {
    if (reserved && !bound) updateRegistry((ws) => withoutQaLink(ws.filter((w) => !(w.name === o.name && w.started === entry.started)), entry));
  };
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(sig, () => {
      try {
        drop();
      } catch {}
      process.exit(130);
    });
  }
  try {
    updateRegistry((ws) => {
      const same = ws.find((w) => w.name === o.name);
      if (same) throw new Error(taken(same));
      const w = ws.find((x) => x.session === s.sessionId);
      if (w) throw new Error(`session ${s.sessionId} is already worker ${w.name}`);
      const h = holderOf(o.thread, undefined, ws, s.sessionId);
      if (h) throw new Error(held(o.thread, h, startWay(o.thread, o.name)));
      return withQaLinks(ws, entry);
  });
    reserved = true;
  } catch (err) {
    fail(err.message);
  }
  // Made once the name is reserved; a worktree that cannot be made takes the entry back out.
  try {
    // --no-track: a branch made from origin/main would track it, and a bare git push or gh pr create could target main.
    git(['-C', repo, 'worktree', 'add', '-q', '--no-track', '-b', o.branch, tree, base.ref]);
    excludeWorktrees(repo);
  } catch (err) {
    drop();
    fail(`could not make the worktree ${tree} on branch ${o.branch} (${err.message.split('\n')[0]}): nothing adopted`);
  }
  // A Node repo's node_modules, cloned from the main clone (#476); a clone that cannot be made is said, never a stop.
  const deps = existsSync(join(repo, 'node_modules')) ? depsText(quiet(() => cloneDeps(tree), { skip: 'the clone failed' })) : '';
  try {
    ({ peers, brief, fitted } = briefFor(adoptIn, 'adopted', (m) => { throw new Error(m); })); // peers again, now the name is reserved (as a start)
    mkdirSync(dirname(briefFile), { recursive: true, mode: 0o700 });
    writeFileSync(briefFile, brief, { mode: 0o600 });
  } catch (err) {
    drop();
    fail(`could not write the brief ${briefFile} (${err.message.split('\n')[0]}): nothing adopted. The worktree ${tree} on branch ${o.branch} was made and is left as it is: adopt again under another --name, or ask the owner to remove it`);
  }
  bound = true;
  adoptedSession(s.sessionId);
  keepOrder();
  const asks = takeAsks(entry, [o.branch], true);
  const linked = o.parent ? linkParent() : '';
  process.stdout.write(`adopted session ${who} as worker ${o.name}, its own worktree ${tree} on branch ${o.branch} from ${base.ref}; the owner's checkout ${top} is left as it is. The master pane shows it on ${o.thread}. Now hand it its brief with SendMessage to "${to}": ${promptFor(briefFile)}${linked}${roleLine(role, helpers)}${fittedLine(fitted)}${ownedLine(addedTests, o.owns)}${testsLine(repo, o)}${qaTimeLine(entry)}${await tellPeers(peers, o.name)} --end ${o.name} only unregisters it; the session and its worktree stay the owner's.${asks.said}\n${jobLine()}${base.note}${deps}`);
  process.exit(0);
}

claimOrder();
// The start gate (lib/start-gate.mjs): every check above passed, nothing is written yet. A queue that cannot be used says
// so and holds no start back.
if (!process.env[QUEUED_VAR]) {
  let r;
  try {
    r = admit({ name: o.name, repoPath: repo, priority: o.priority ?? order?.priority ?? 'normal', argv: process.argv.slice(2), cwd: CWD, script: existsSync(WORKER_CMD) && installedRoot(CFG) ? WORKER_CMD : SELF, mode: masterBypass ? 'bypass' : 'ask', owner: o.master || ownSession().sid || null, session: Boolean(sessionMine()) }, { now: o.now, shown: startShown() });
  } catch (err) {
    if (err.waits) fail(err.entry ? startTheirs(o.name, err.entry) : err.message);
    r = { go: true, notes: [`the start queue could not be used (${err.message}), so it held nothing back`] };
  }
  for (const n of r.notes) process.stderr.write(`${n}\n`);
  if (!r.go) {
    keepOrder();
    process.stdout.write(`${o.name} is not started yet: it waits in the start queue, place ${r.place} of ${r.waiting}, because ${r.why}. It starts by itself once there is room, and ${sessionMine() ? "this session's inbox says so (--inbox master reads it)" : "the master's inbox says so (keep the broker watch running)"}. --starts shows the queue, --unqueue ${o.name} takes it out, the same command with --now starts it at once\n${jobLine()}`);
    process.exit(0);
  }
}

// The parent link in the worker's thread, once the worker is bound: a map.mjs note, which leaves the thread's owner
// unset for the worker's first write. Not written: the start stands and says so (its brief names the parent too).
function linkParent() {
  const name = o.thread.slice('thread:'.length);
  const r = spawnSync(process.execPath, [MAP, 'thread', o.domain, name, '--note', `parent: ${o.parent} (this worker's part of it; the parent's destination and Next stay its owner's)`], { encoding: 'utf8', timeout: 15000 });
  return r.status === 0 ? ` Its thread ${o.thread} notes its parent, ${o.parent}.` : ` Note: ${o.thread} could not note its parent (${(r.stderr || r.error?.message || '').trim().split('\n')[0].slice(0, 200)}); its brief names it.`;
}

let reserved = false;
let bound = false;
const drop = () => {
  if (reserved && !bound) updateRegistry((ws) => withoutQaLink(ws.filter((w) => !(w.name === o.name && w.started === entry.started)), entry));
};
// Stopped while it waits for the session (a tool timeout, Ctrl-C): the entry goes too, never left with
// session null (owner 2026-11-03).
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => {
    try {
      drop();
    } catch {}
    process.exit(130);
  });
}
try {
  updateRegistry((ws) => {
    const same = ws.find((w) => w.name === o.name);
    if (same) throw new Error(taken(same));
    // Checked again under the registry lock: two starts on one thread at once both passed the check above.
    const h = holderOf(o.thread, undefined, ws);
    if (h) throw new Error(held(o.thread, h, startWay(o.thread, o.name)));
    return withQaLinks(ws, entry);
  });
  reserved = true;
  // Peers read again under the reservation: of two starts in one repo at once, the later one names the earlier.
  ({ peers, brief, fitted } = briefFor(startIn, undefined, (m) => { drop(); fail(`${m}; nothing started`); }));
  if (agyText) brief = agyText;
  // Written only once the name is reserved, so a clashing start never overwrites a running worker's brief.
  mkdirSync(dirname(briefFile), { recursive: true, mode: 0o700 });
  writeFileSync(briefFile, brief, { mode: 0o600 });
  // --no-track: a branch made from origin/main would track it, and a bare git push or gh pr create could target main.
  try {
    if (!reopen) git(['-C', repo, 'worktree', 'add', '-q', ...(branchThere ? [tree, o.branch] : ['--no-track', '-b', o.branch, tree, base.ref])]);
    excludeWorktrees(repo);
  } catch (err) {
    // #714: a worktree folder deleted by hand stays registered in git, whose message is cut off here: name the prune.
    const gone = /missing but (?:already )?registered worktree|is a missing but/.test(err.message) ? `; its folder was removed by hand but git still lists it: run git -C ${repo} worktree prune, then start again` : '';
    throw new Error(`could not make the worktree ${tree} on branch ${o.branch} (${err.message.split('\n')[0]})${gone}: nothing started`);
  }
  failNote = ` The worktree ${tree} and its branch ${o.branch} stay: a start again under the name ${o.name} reopens them, or remove them with git -C ${repo} worktree remove ${tree}.`;
  // An ended worker's kept branch: one whose commits all landed (merged or squashed) starts again from the default
  // branch, in its fresh worktree, so nothing is lost; one with work not landed is kept and said.
  if (branchThere) {
    const left = quiet(() => unmerged(tree, base.ref), null);
    if (left === 0) git(['-C', tree, 'reset', '-q', '--hard', base.ref]);
    branchNote = left === 0 ? ` Its old branch ${o.branch} had all landed, so it starts again from ${base.ref}.` : ` It checked out the existing branch ${o.branch} again, ${left ?? 'an unknown number of'} commit(s) not in ${base.ref}.`;
  }
  // As claude --worktree did: the gitignored files the repo's .worktreeinclude names are copied from the main clone,
  // each one missing from the worktree (a reopen fills what an earlier start did not copy); one that cannot be copied
  // (not a plain file, unreadable) is named, never stops the start.
  // Never for agy (#1240): what is in its worktree (an .env) can go to its provider.
  if (!o.harness && existsSync(join(repo, '.worktreeinclude'))) {
    const named = quiet(() => git(['-C', repo, 'ls-files', '-z', '--others', '--ignored', `--exclude-from=${join(repo, '.worktreeinclude')}`], true).split('\0').filter(Boolean), null);
    const ignored = named?.length ? quiet(() => git(['-C', repo, 'check-ignore', '-z', '--stdin'], true, undefined, undefined, named.join('\0')).split('\0').filter(Boolean), []) : [];
    const missed = named ? [] : ['.worktreeinclude (git could not list its files)'];
    // #714: never into node_modules (a package's .env.example matched `.env*`): a stub node_modules folder there made
    // --deps refuse its copy-on-write clone. node_modules is --deps' own.
    for (const f of ignored) {
      if (f.split('/').includes('node_modules') || existsSync(join(tree, f))) continue;
      try {
        if (!lstatSync(join(repo, f)).isFile()) throw new Error('not a plain file');
        mkdirSync(dirname(join(tree, f)), { recursive: true });
        copyFileSync(join(repo, f), join(tree, f));
      } catch {
        missed.push(f);
      }
    }
    if (missed.length) branchNote += ` Not copied from .worktreeinclude: ${missed.join(', ')}.`;
  }
  if (o.harness) {
    const why = treeRefusal(tree);
    if (why) throw new Error(`${tree} is not safe for ${o.harness}: ${why}. Nothing was started`);
    const from = git(['-C', tree, 'merge-base', 'HEAD', base.ref]).trim();
    const set = (more) => updateRegistry((ws) => ws.map((w) => (w.name === o.name && w.run === entry.run ? { ...w, ...more } : w)));
    set({ base: from, worktree: real(tree) }); // before the supervisor reads its entry
    const supervisor = await startSupervisor({ name: o.name, run: entry.run, cwd: tree, env: workerEnv() });
    bound = true;
    keepOrder();
    set({ supervisor });
    process.stdout.write(`started ${o.name} on ${o.harness} (supervisor pid ${supervisor.pid}), one headless run of at most 20 min${o.check ? ', then its check and, when that fails, one more of each (about 80 min at most),' : ''} in its own worktree ${tree}. It takes no message; its report comes to the master's inbox when it ends, and a clean run's branch ${o.branch} is pushed. --end ${o.name} stops it.${qaTimeLine(entry)}${await tellPeers(peers, o.name)}${branchNote}\n${jobLine()}${reopen || branchThere ? '' : base.note}`);
    process.exit(0);
  }
  const runStart = Date.now();
  const { where, job } = startBackground();
  let found;
  const tries = Number(process.env.ONSCOPE_LOOKUP_TRIES || 60);
  for (let i = 0; i < tries && !found; i++) {
    if (i) await new Promise((r) => setTimeout(r, 500)); // async: a signal is handled while it waits
    // A background session's id starts with its job id (claude agents --json: id d9227961, sessionId d9227961-…).
    found = liveSessions(CFG).find((s) => s.name === o.name && s.kind === 'bg' && (job ? s.sessionId.startsWith(job) : (s.startedAt ?? 0) >= runStart - 2000));
  }
  if (!found) {
    drop();
    // A background session that never showed is stopped, so no worker runs unregistered (its worktree stays).
    if (job) spawnSync(which('claude'), ['stop', job], { encoding: 'utf8', timeout: 15000 });
    fail(job ? `started background job ${job}, but no session of it showed up in ${Math.round((tries * 500) / 1000)}s, so it was stopped. Start again` : `started ${where}, but no session named ${o.name} showed up in ${Math.round((tries * 500) / 1000)}s; ${stopLate(runStart)}`);
  }
  updateRegistry((ws) => ws.map((w) => (w.name === o.name && w.started === entry.started ? { ...w, session: found.sessionId, worktree: real(found.cwd) } : w)));
  bound = true;
  keepOrder();
  failNote = '';
  const asks = takeAsks(entry, [o.branch, o.onBranch], true);
  const marker = markerPath(found.sessionId);
  if (marker) {
    mkdirSync(dirname(marker), { recursive: true, mode: 0o700 });
    writeJsonAtomic(marker, { worker: o.name });
  }
  const linked = o.parent ? linkParent() : '';
  process.stdout.write(`${proposalLine(o.tier)}; started on ${o.model}${o.why ? `, why: ${o.why}` : ''}\n`);
  process.stdout.write(`started ${o.name} in ${where}, session ${found.sessionId}, in its own worktree ${found.cwd}. It reads its brief and starts on its own. The master pane sends it the owner's answers; the pane's เปิด session opens it (claude attach) for the owner to watch.${pluginsLine}${toolsNote}${roleLine(role, helpers)}${fittedLine(fitted)}${ownedLine(addedTests, o.owns)}${testsLine(repo, o)}${qaTimeLine(entry)}${await tellPeers(peers, o.name)}${linked}${oldTerminal}${branchNote}${asks.said}\n${jobLine()}${reopen || branchThere ? '' : base.note}`);
} catch (err) {
  try {
    drop();
  } catch {}
  fail(err.message);
}

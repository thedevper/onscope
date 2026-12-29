// #1327: where a merge deploys, the owner says before the work whether the finished PR ships by itself or is held for
// their word. The words of it, with no file or process of its own: the question, what an owner's message says about a
// ship yes given earlier, and what in a finished diff that yes did not name. worker.mjs
// reads and writes the files (docs/formats.md, "Ship or hold").
import { NT, foldQuotes } from '../../../../scripts/lib/not-words.mjs';
import { choiceLabel, GO, isFreeze, SHIP, sameRepo, sameTask, STOP_EN, STOP_TH } from './approve.mjs';
import { RELAY_MS } from './approvals.mjs';
import { globsOf, ownsMatcher } from './globs.mjs';

export const SHIP_YES = 'ship when done';
export const SHIP_HOLD = 'hold for my word';
export const SHIP_DAYS = 7;
export const SHIP_MS = SHIP_DAYS * 24 * 3_600_000;
export const READY_FILE = 'ready.json';
export const shipQuestion = (name, repo, line) => `[อนุมัติ] ${name} (${repo}): ${line} Live once reviewed and green? [${SHIP_YES} | ${SHIP_HOLD}]`;

// The rows of ready.json (docs/formats.md, "ready.json"), one per ship question, and each thing that happens to them, as a list in
// and a list out. `on`: where the task is seen, { repoPath, github, names, branches, prs, sessions }; `github` is origin's owner/name,
// so a second clone of the repo is the same repo (sameRepo).
const add = (a = [], b = []) => [...new Set([...a, ...b])].filter((v) => v !== undefined && v !== '');
const owns = (x, on) => (x.own ?? []).some((b) => (on.branches ?? []).includes(b));
// Every row of the task keeps every name, branch and PR it is seen under, so a later look finds it by any of them.
export const joinTask = (tasks, on) => tasks.map((x) => (sameTask(x, on) ? { ...x, github: x.github ?? on.github, names: add(x.names, on.names), branches: add(x.branches, on.branches), prs: add(x.prs, on.prs), sessions: add(x.sessions, on.sessions), own: owns(x, on) ? add(x.own, on.branches) : x.own } : x));
// Asked, or asked again in the same words (a new answer is needed, and a hold stays). `runs`: its worker runs, on on.branches.
export function askTask(tasks, on, { id, at, line, scope, runs }) {
  const { sent, lapsed, waits, ...was } = tasks.find((x) => x.id === id) ?? {};
  const row = { ...was, id, at, line, scope, repoPath: on.repoPath, github: on.github, ...(!runs && { waits: on.names[0] }), names: add(was.names, on.names), branches: add(was.branches, on.branches), prs: was.prs ?? [], own: add(was.own, on.branches) };
  return [...tasks.filter((x) => x.id !== id), row];
}
// A start or --adopt: the rows asked for this name are its own from here. One never answered and over an hour old lapses.
export function startTask(tasks, on, { at, scope, answered }) {
  return joinTask(tasks, on).map((x) => {
    if (!x.waits || !sameRepo(x, on) || !on.names.includes(x.waits)) return x;
    const old = !x.own.length && !x.heldAt && Date.parse(at) - Date.parse(x.at) >= RELAY_MS && !answered(x);
    return { ...x, waits: undefined, own: add(x.own, on.branches), scope: x.scope ?? scope, ...(old && { lapsed: at }) };
  });
}
// The owner said wait: every row of the task is held, and a task with no row of its own gets one (`id`). `ready`: its finished PR.
export function holdTask(tasks, on, { id, at, scope, ready }) {
  let all = joinTask(tasks, on).map((x) => (sameTask(x, on) ? { ...x, heldAt: at } : x));
  if (on.branches.length && !all.some((x) => sameTask(x, on) && owns(x, on))) all.push({ id, at, line: '', repoPath: on.repoPath, github: on.github, scope, names: on.names, branches: on.branches, prs: on.prs ?? [], own: on.branches, heldAt: at });
  if (!ready) return all;
  const mine = all.filter((x) => sameTask(x, on) && owns(x, on));
  const to = mine.find((x) => x.ready?.pr === ready.pr) ?? mine.at(-1);
  all = all.map((x) => (x === to ? { ...x, ready: { ...ready, line: x.line || ready.line } } : x));
  return all.map((x) => (x.id !== to.id && sameRepo(x, on) && x.ready?.pr === ready.pr ? { ...x, ready: undefined } : x));
}
// #1201: the rows of a ready.json last written at `written`, with every hold or ask line of approvals.jsonl from after that (`lines`, voidRow)
// put back as a hold: the file is written before the line, so one that is older came from a backup. { tasks, back: the lines put back }.
// An ask line whose row is there makes it asked at that line's time, so a yes from before it is none. A ship go's line (`lines` holds
// those too) marks each yes it used (`uses`) as used, for that PR, when it was marked after `written` (`usedAt`: its `at` is the go's start).
// An older onscope's line has neither: each yes it was read with counts as used, but one another PR used.
export function putBack(tasks, lines, written) {
  const back = [];
  const all = [...tasks];
  for (const r of lines.filter((l) => Date.parse(l.usedAt ?? l.at) > Date.parse(written))) {
    if (r.kind === GO) {
      all.forEach((x, k) => {
        if (r.uses ? r.uses.includes(x.id) : x.id === r.ship || (r.asks?.includes(x.id) && !x.sent)) all[k] = { ...x, sent: { pr: r.pr, at: r.at } };
      });
      continue;
    }
    const i = all.findIndex((x) => x.id === r.id);
    if (i >= 0 && r.asked) {
      const { sent, lapsed, ...row } = all[i];
      if (Date.parse(row.at) >= Date.parse(r.at)) continue;
      if (!(Date.parse(r.at) - Date.parse(row.at) < 5000)) back.push(r); // as below: else the row was written with this line
      all[i] = { ...row, at: r.at };
      continue;
    }
    if (i >= 0 && Date.parse(all[i].heldAt) >= Date.parse(r.at)) continue;
    // Written with this very line, a moment before it: the hold is there, and nothing was lost.
    if (!(i >= 0 && Date.parse(r.at) - Date.parse(all[i].heldAt) < 5000)) back.push(r);
    const row = i >= 0 ? all[i] : { id: r.id, at: r.at, line: '', repoPath: r.repoPath, github: r.github, names: r.names ?? [r.worker], branches: r.branches ?? [], prs: r.prs ?? [], own: r.branches ?? [] };
    all.splice(i >= 0 ? i : all.length, 1, { ...row, heldAt: r.at });
  }
  return { tasks: all, back };
}
// Merged, on the go of `at`: the questions about that branch are over; any other stays, whatever its name. So does one asked since that
// go, or held since the merge (`merged`, where it is known: the owner may merge a held PR by hand): it is about what came after it, the
// branch's next PR. An `s-` row was never asked: its `at` is its first hold's.
export const landTask = (tasks, { branch, pr, at, merged = at, ...on }) => tasks.flatMap((x) => {
  if (!sameRepo(x, on)) return [x];
  const since = (!x.id.startsWith('s-') && Date.parse(x.at) >= Date.parse(at)) || Date.parse(x.heldAt) >= Date.parse(merged);
  const own = since ? x.own : x.own.filter((b) => b !== branch);
  if (!since && ((own.length < x.own.length && !own.length && !x.waits) || (pr !== undefined && x.sent?.pr === pr && !(Date.parse(x.heldAt) >= Date.parse(x.sent.at))))) return [];
  return [{ ...x, own, ...(pr !== undefined && x.ready?.pr === pr && { ready: undefined }) }];
});
// The line in approvals.jsonl that voids every go and yes of a row's task from before it (goVoid): a hold's, or (`asked`) a new ask's.
export const voidRow = (x, { at, worker, asked }) => ({ at, worker, id: x.id, kind: SHIP, decision: 'deny', ...(asked && { asked }), by: 'master', via: 'master', repoPath: x.repoPath, github: x.github, names: x.names, branches: x.branches, prs: x.prs });
// Whether line `r` of approvals.jsonl answers row `x` for PR `pr`: an answer to its question, or the owner's order to ship that very PR
// (--ship), which speaks for every row that rules the PR and for no other PR.
export const isAnswer = (r, x, pr) => Date.parse(r?.at) >= Date.parse(x.at) && ((r.kind === 'question' && r.id === x.id) || (r.kind === SHIP && r.decision === 'allow' && pr !== undefined && r.pr === pr && sameRepo(r, x)));
// The later of two answers to a row, `b` the one recorded later, by when the owner gave a yes and by when a no was recorded: a yes
// recorded after a no, from words typed before it, is not the later one. A no recorded later always is, whatever the clock says
// (#1201), and then counts from the later of the two times. A no wins a tie.
const saidAt = (r) => Date.parse((r.decision === 'allow' && r.promptAt) || r.at);
export const laterAnswer = (a, b) => {
  if (a && b.decision !== 'allow') return saidAt(a) > saidAt(b) ? { ...b, at: new Date(saidAt(a)).toISOString() } : b;
  return !a || saidAt(b) > saidAt(a) ? b : a;
};
// A no or a hold on row `x` recorded after its yes `rec` but dated before it: the clock was set back, so isAnswer or heldAt would miss it.
export const datedBack = (r, x, rec) => rec?.decision === 'allow' && r?.decision === 'deny' && r.id === x.id && (r.kind === 'question' || (r.kind === SHIP && !r.asked)) && Date.parse(r.at) <= saidAt(rec);
// What the owner last said on a row, `rec` the newest answer to it since it was asked (isAnswer, laterAnswer): { yes: rec }, { why, since } while it is held
// or unanswered (`since`: only a word of theirs after it counts), or {} once it lapsed.
export function wordOn(x, rec) {
  const at = Date.parse(x.at);
  const held = Date.parse(x.heldAt ?? '') || -Infinity;
  const allow = rec && rec.decision === 'allow' && rec.by === 'owner' && (rec.choice === undefined || choiceLabel(rec.choice) === SHIP_YES);
  const said = Date.parse(rec?.promptAt ?? '');
  if (allow && said >= at && !(held >= said)) return { yes: rec };
  const what = `${x.id}${x.line ? ` ("${x.line}")` : ''}`;
  if (rec && !allow) return { why: `the last word on ${what} is a hold (${rec.at})`, since: Math.max(at, held, Date.parse(rec.at)) };
  if (held > -Infinity) return { why: allow && said >= at ? `${what} was put on hold after the owner's yes (${rec.promptAt})` : `the last word on ${what} is a hold (${x.heldAt})`, since: Math.max(at, held) };
  if (x.lapsed) return {};
  return { why: `the owner has not answered ${what}`, since: at };
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const names = (text, name) => new RegExp(`(?<![\\w-])${escape(String(name))}(?![\\w-])`, 'i').test(text);
export const prsIn = (text) => [...text.matchAll(/(?:\bPR\s*#?|#)(\d{1,6})(?![\w-])/gi)].map((m) => Number(m[1]));

// A yes given days ago must outlive ordinary messages and still fall to a stop, so a stop is told clause by clause. When
// in doubt it is one: the PR is then held, and the owner ships it with one word.
const TH_STOP = `${STOP_TH}|ระงับ|ชะลอ|เดี๋ยวก่อน|อย่า(?:เพิ่ง|พึ่ง)|ยังไม่ต้อง|ไว้ก่อน|ไม่เอาแล้ว|รอ(?![บงดย])`;
const EN_STOP = `${STOP_EN}|halt|abort|pause|block|revoke|undo|never ?mind|not yet|not now`;
const STOPS = new RegExp(String.raw`(?<![\w-])(?:${EN_STOP})(?![\w-])|${TH_STOP}|ทีหลัง`, 'i');
// A stop wherever it stands in the clause: Thai puts no space before these, and none of them is about the work itself.
const ANYWHERE = new RegExp(String.raw`(?<![\w-])(?:not ready|tak(?:e|ing) (?:it|that|this|my yes) back|nothing goes out|(?:do not|don't|dont)(?![\w-]).*\byet)(?![\w-])|อย่า(?:เพิ่ง|พึ่ง)|(?<!ไม่)ค่อย(?!\s*ๆ|ยังชั่ว)|(?:ดู|เช็[คก]|ตรวจ|คิด).{0,12}ก่อน`, 'i');
// One that is about every worker, whichever it names.
const EVERY = /(?<![\w-])(?:everything|everyone|anything|all)(?![\w-])|ทั้งหมด|ทุกตัว|ทุกอัน|ทุกอย่าง/i;
// The clause is itself a stop: it starts with the word, politeness and lead-ins aside, or a Thai phrase in it does.
const LEAD = String.raw`(?:(?:ok|okay|please|no|actually|hmm|so|and|then|but|well|sorry|just|let'?s|now|hey|master|can you|could you|you should|i said|everything|everyone|all|all workers)[\s:]+)*`;
const STARTS = new RegExp(String.raw`^[^\p{L}\p{N}_]*${LEAD}(?:${EN_STOP})(?![\w-])|(?:^|[\s:])(?:โอเค|งั้น|ช่วย|ขอ|ให้|แต่)*(?:${TH_STOP})`, 'iu');
const SHIPS = /(?<![\w-])(?:ship(?:s|ped|ping)?|deploy(?:s|ed|ing|ment)?|releas(?:e|es|ed|ing)|merg(?:e|es|ed|ing)|production|prod|live|push(?:ed|ing)?|go(?:es|ing)? out|auto-?ship)(?![\w-])|ปล่อย|ดีพลอย|เมิร์จ|เมิร์ส|โปรดักชัน|(?:เอา|ส่ง|ให้|ต้อง|เพิ่ง|อย่า)ขึ้น|ขึ้น(?:จริง|ระบบ|เว็บ|เลย)/i;
// The go-ahead itself, which is no stop: "ship it when done", ไม่ต้องถามแล้ว ขึ้นเลย. Only when the whole message is one, politeness and
// the worker's name aside: anything longer ("ship when done, but ask me first") is read like every other message.
const goAhead = (text, name) => new RegExp(String.raw`^[^\p{L}\p{N}]*(?:(?:ok|okay|yes|please|master)[\s,:]+)*(?:ship|merge|deploy|release) (?:(?:it|${escape(name)}|PR ?#?\d+|#\d+) )?when (?:it(?:'s| is) )?(?:done|ready|green)[\s.!]*$|^[^\p{L}\p{N}]*ไม่ต้องถาม(?:แล้ว)?\s*ขึ้น(?:ได้)?เลย(?:ครับ|ค่ะ|คะ|นะ)*[\s.!]*$`, 'iu').test(text);
const HOLDS = new RegExp(String.raw`(?<![\w-])(?:no|not|${NT}|never|nothing|later|after|until|before|first|unless|if|when|only|ask|check with|let me|tomorrow|except|without)(?![\w-])|อย่า|ไม่|ยัง(?!ไง)|ก่อน|ถ้า|หลัง|ถาม|พรุ่งนี้|ยกเว้น|เว้น|ห้าม`, 'i');
export const isAbout = (text, { name, pr }) => names(text, name) || (pr !== undefined && prsIn(text).includes(pr));

// The owner's order to ship held PRs: a ship verb, which ones, politeness, and nothing more, so a condition, a delay or an unknown
// name is no order. `rows`: the ready list ([{ id, ready }]); `shown`: what the last --ready before the message printed ({ at, rows: [{ id,
// pr, head }] }); `reply`: the master's text just before it. { picks: [{ x, head }], left } or { why }. "all" takes what was printed, at
// the head printed then (`head`), "these" what `reply` names of that by name and number; `left` says what they leave out.
const ORDER_END = String.raw`(?:[ ,]+(?:now|please|(?:to )?(?:production|prod))|[ ,]*(?:ขึ้น *(?:production|prod)|ได้เลย|เลย|ครับ|ค่ะ|คะ|นะ))`;
const ORDER = new RegExp(String.raw`^(?:(?:ok|okay|yes|please|go ahead and|โอเค|ช่วย),? *)?(?:(?:ship|deploy) |(?:เอา|ส่ง)?ขึ้น|ปล่อย) *(?:(?:ได้)?เลย *)?(?:(?:production|prod) +)?(?<what>\S.*?)${ORDER_END}*[.!]*$`, 'i');
const ORDER_ALL = /^(?:all|all of them|them all|everything|ทั้งหมด|ทุกตัว|ทุกอัน)$/i;
const ORDER_THESE = /^(?:these|them|those|พวกนี้|เหล่านี้)$/i;
export function shipOrder(said, { rows, shown, reply = '' }) {
  const text = foldQuotes(String(said)).replace(/\s+/g, ' ').trim();
  const quoted = `the owner's latest message ("${text.slice(0, 80)}")`;
  const what = ORDER.exec(text)?.groups.what;
  if (!what) return { why: `${quoted} is no plain order to ship` };
  const tag = ({ ready: r }) => `${r.worker} PR #${r.pr}`;
  if (ORDER_ALL.test(what) || ORDER_THESE.test(what)) {
    if (!shown) return { why: `no --ready list was printed before ${quoted}: print it, show it, and let the owner order again` };
    const seen = (x) => (Date.parse(x.ready.at) < Date.parse(shown.at) ? shown.rows.find((y) => y.id === x.id && y.pr === x.ready.pr) : undefined);
    const named = (x) => ORDER_ALL.test(what) || (names(reply, x.ready.worker) && prsIn(reply).includes(x.ready.pr));
    const picks = rows.filter((x) => seen(x) && named(x)).map((x) => ({ x, head: seen(x).head }));
    const left = rows.filter((x) => !picks.some((p) => p.x === x)).map((x) => `${tag(x)}: ${seen(x) ? 'your message before the order does not name it with its PR number' : `not in the list printed before the order, at ${shown.at}`}`);
    return picks.length ? { picks, left } : { why: `${quoted} covers none of the ready list${left.length ? ` (${left.join('; ')})` : ''}` };
  }
  const picks = [];
  let named; // the PR of the name just before, whose own number may follow it ("refund #12")
  for (const word of what.replace(/\bPR *#?(?=\d)/gi, '#').split(/ +|(,)/).filter(Boolean)) {
    if (/^(?:,|and|&|และ|กับ)$/i.test(word)) { named = undefined; continue; }
    const hit = rows.filter(({ ready: r }) => word.toLowerCase() === r.worker || word === `#${r.pr}`);
    if (hit.length !== 1) return { why: `${quoted} says "${word.slice(0, 40)}", which is ${hit.length ? 'more than one' : 'no'} PR of the ready list (${rows.map(tag).join(', ') || 'it is empty'})` };
    if (named && word[0] === '#' && named !== hit[0]) return { why: `${quoted} gives ${tag(named)} the number of ${tag(hit[0])}` };
    named = word[0] === '#' ? undefined : hit[0];
    if (!picks.some((p) => p.x === hit[0])) picks.push({ x: hit[0] });
  }
  return picks.length ? { picks, left: [] } : { why: `${quoted} names nothing to ship` };
}
// Whether the owner's message takes back an earlier ship yes for worker `name` (its PR `pr`, when known). `workers`: the
// other workers' names, so a stop that names only them is theirs. `own`: typed in this worker's own session, where every
// word is about it. `beside`: a note typed with the yes itself, so any condition in it counts.
export function takesShipBack(said, { name, pr, workers = [], own = false, beside = false }) {
  const text = foldQuotes(String(said));
  if (goAhead(text, name)) return false;
  // #1201: a freeze is for every worker, whichever it names, and is read in the whole text: another clause may bound its end.
  if (isFreeze(text)) return true;
  const mine = (t) => isAbout(t, { name, pr });
  const theirs = (t) => !mine(t) && !EVERY.test(t) && (workers.some((w) => w !== name && names(t, w)) || (pr !== undefined && prsIn(t).length > 0));
  const about = own || mine(text);
  // A question about when, or whether it is live yet, holds nothing. A dot inside a name or a number ends no clause.
  return text.replace(/(?:หรือ|รึ|แล้ว)ยัง|(?<![\w-])when (?:will|does|do|did|is|can)(?![\w-])/gi, ' ').split(/[,;!?\n]+|\.(?=\s|$)|\s+-+\s+/).map((c) => c.trim()).filter(Boolean)
    .some((c) => (own || !theirs(c)) && (STARTS.test(c) || ANYWHERE.test(c) || (EVERY.test(c) && STOPS.test(c)) || (SHIPS.test(c) && (HOLDS.test(c) || STOPS.test(c))) || (about && mine(c) && STOPS.test(c)) || (beside && (HOLDS.test(c) || STOPS.test(c)))));
}

// What a finished change holds that the owner's early yes did not name, as { hard, soft }. Hard is refused and asked: a file outside
// `scope` (the globs the worker had when the owner was asked), a migration, deploy or hosting config, added code that deletes in bulk
// or changes tables. Soft is shown, one `file:line: why` each, and passes on the master's word (--seen): words that may spend or
// send, and single-row deletes. A net, not a proof: the review looks for the same things. `added`: addedLines().
const CODE_EXT = String.raw`\.(?:[cm]?[jt]sx?|py|rb|go|java|kt|php|rs|exs?|cs|swift|dart|vue|svelte)$`;
const SERVED = /(?:^|\/)(?:app|pages|routes|api|public|static|server|functions)\//i; // a folder below one may be a route, whatever its name
const TEST_NAMED = new RegExp(String.raw`(?:\.test|_test)${CODE_EXT}|(?:^|\/)test_[^/]+\.py$|(?:^|\/)__tests__\/`, 'i');
const ROUTED = /(?:^|\/)(?:api|pages|routes|functions)\//i; // every file there is a route, a test's name or not
const TEST_DIR = /^((?:.*?\/)?)(?:tests?|specs?|e2e)\//i;
const DOC_DIR = /^((?:.*?\/)?)docs?\//i;
const DOC_EXT = /\.(?:md|rst|adoc)$/i; // no .txt: requirements.txt is code
const DOC_FILE = /\.(?:txt|mdx|png|jpe?g|gif|svg|webp)$/i;
const inDir = (re, f) => { const m = re.exec(f); return Boolean(m) && !SERVED.test(m[1]); };
// 'quiet': only a test runner or a doc tool reads it. 'maybe': its name says so, and it may be served all the same. Else 'code'.
function kindOf(f) {
  if (MIGRATION.some((re) => re.test(f)) && !inDir(TEST_DIR, f)) return 'code'; // a migration tool may run any file of its folder
  if ((TEST_NAMED.test(f) && !ROUTED.test(f)) || inDir(TEST_DIR, f) || DOC_EXT.test(f) || (inDir(DOC_DIR, f) && DOC_FILE.test(f))) return 'quiet';
  return new RegExp(`\\.spec${CODE_EXT}`, 'i').test(f) || TEST_NAMED.test(f) || TEST_DIR.test(f) || DOC_DIR.test(f) ? 'maybe' : 'code';
}
// Narrow, by path: a form's schema.ts, a DeployBadge.tsx or a database client is ordinary code.
const MIGRATION = [
  /(?:^|\/)(?:migrations?|migrate|alembic|flyway|liquibase)\/.*\.(?!md$)[^./]+$/i,
  /(?:^|\/)(?:db|database|drizzle|prisma|supabase)\/(?:.*\/)?[^/]+\.sql$/i,
  /(?:^|\/)(?:V?\d+[._-][^/]*|[^/]*migration[^/]*)\.sql$/i,
  /\.(?:prisma|dbml)$/i,
  /(?:^|\/)db\/(?:schema\.rb|structure\.sql)$/i,
];
const HOSTING = [
  /\.(?:tf|tfvars|hcl|bicep)$/i,
  /(?:^|\/)(?:\.github\/(?:workflows|actions)|\.gitlab|\.circleci|\.buildkite|\.vercel|\.platform|\.ebextensions)\//i,
  /(?:^|\/)(?:infra|infrastructure|terraform|pulumi|ansible|k8s|kubernetes|kustomize|helm|argocd|deploy|deployments?)\/.*\.(?:ya?ml|json|toml|sh|tpl|conf)$/i,
  /^(?:infra|infrastructure|terraform|pulumi|cdk)\/.*\.(?!md$)[^./]+$/i,
  /(?:^|\/)(?:(?:Dockerfile|Containerfile)(?:\.[\w-]+)?|[\w-]+\.dockerfile|Jenkinsfile|Procfile|crontab|Caddyfile|nginx\.conf|\.firebaserc)$/i,
  /(?:^|\/)(?:docker-)?compose(?:\.[\w-]+)*\.ya?ml$/i,
  /(?:^|\/)(?:amplify|apphosting|heroku|cloudbuild|kustomization|skaffold|pulumi|render|serverless|buildspec|appspec|azure-pipelines|bitbucket-pipelines|\.gitlab-ci|\.travis|\.drone|captain-definition)(?:\.[\w-]+)*\.(?:ya?ml|json)$/i,
  /(?:^|\/)app\.ya?ml$|^app\.json$/i,
  /(?:^|\/)(?:(?:vercel|railway|firebase|cdk|now|eas)\.json|(?:netlify|fly|railway|wrangler|nixpacks)\.(?:toml|jsonc?)|vercel\.[cm]?[jt]s|sst\.config\.[cm]?[jt]s|(?:firestore|storage)\.rules|database\.rules\.json|firestore\.indexes\.json)$/i,
  /(?:^|\/)(?:deploy|release|rollback)[^/]*\.(?:sh|bash)$|(?:^|\/)(?:scripts?|bin)\/(?:deploy|release|rollback)[^/]*\.[cm]?[jt]s$/i,
  /(?:^|\/)\.env(?!\.(?:example|sample|template)$)[^/]*$/i,
];
// SQL in capitals or small letters: a "Delete from favourites" on a button is neither. A delete on a call's result
// (.from("orders").delete(), .filter(…).delete()) is a query's; on a new line of its own it may be.
const BULK = [
  /\b(?:DROP\s+(?:TABLE|COLUMN|DATABASE|SCHEMA|INDEX|VIEW|TYPE|POLICY|FUNCTION|TRIGGER|CONSTRAINT|ROLE)|DELETE\s+FROM|ALTER\s+TABLE)\b/g,
  /\bTRUNCATE\s+["'`\w]/g,
  /\b(?:drop\s+(?:table|column|database|schema)|truncate\s+table|delete\s+from|alter\s+table)\b/g,
  /\.(?:deleteMany|destroyAll|destroy_all|delete_all|dropTable|dropColumn|dropCollection|dropDatabase|deleteObjects|deleteBucket)\b|\bDeleteObjectsCommand\b/gi,
  /(?:\)|^)\s*\.(?:delete|del|truncate)\(\s*(?:\)|\{\s*count\b)/gm,
];
const SOFT = [
  ['may spend money', /\b(?:stripe|omise|paypal|braintree|adyen)\b|\b(?:payment_?intents?|create_?charge|charges?\.create|subscriptions?\.create|payouts?|refunds?\.create|top_?up)\b/gi],
  ['may send to people', /\b(?:nodemailer|sendgrid|mailgun|postmark|mailchimp|twilio|resend|onesignal|web-?push)\b|\b(?:send_?(?:e?mail|sms|push|message|notification)s?|SendEmailCommand|notify_?users?|pushMessage|multicast)\b|hooks\.slack\.com|discord(?:app)?\.com\/api\/webhooks|api\.line\.me|notify-api\.line/gi],
  ['deletes a row or a file', /\.(?:delete|destroy|remove)\(\s*\{|\.(?:deleteOne|findByIdAndDelete|findOneAndDelete|deleteObject|deleteById)\b|\bDeleteObjectCommand\b|\b(?:db|tx|session|repo(?:sitory)?|\w+Repo(?:sitory)?)\.delete\(|\.delete\(\s*\)|\brm\s+-[a-z]*r|\brmtree\b/gi],
];
// The folders the scope's globs name, from the repo's root: what stands above, in or below one is beside its files.
const roots = (globs, repo) => globs.split(' ').filter(Boolean).map((g) => (g.startsWith(`${repo}/`) ? g.slice(repo.length + 1) : g).split(/[*?]/)[0].replace(/[^/]*$/, ''));
export function beyondYes({ files, added, scope, repo }) {
  const [hard, soft] = [[], []];
  const list = (fs) => `${fs.slice(0, 3).join(', ')}${fs.length > 3 ? ` and ${fs.length - 3} more` : ''}`;
  const globs = globsOf(scope);
  const owned = globs ? ownsMatcher(globs) : () => false;
  const dirs = roots(globs, repo);
  const beside = (f) => {
    const up = f.replace(/[^/]*$/, '').replace(/(^|\/)(?:tests?|__tests__|specs?|e2e|docs?)\/.*$/i, '$1');
    return dirs.some((d) => d.startsWith(up) || up.startsWith(d));
  };
  const outside = [];
  for (const f of files.filter((x) => !owned(x) && !owned(`${repo}/${x}`))) {
    const kind = kindOf(f);
    if (kind === 'code') outside.push(f);
    else if (kind === 'maybe' || !beside(f)) soft.push(`${f}: outside its scope`);
  }
  if (outside.length) hard.push(`touches files outside its scope (${list(outside)})`);
  // Read in every file: a platform or a migration tool may take it from a test's or a doc's folder too, so there it is shown.
  for (const [what, res] of [['has a migration or schema file', MIGRATION], ['changes deploy or hosting config', HOSTING]]) {
    const hit = files.filter((f) => res.some((re) => re.test(f)));
    const run = hit.filter((f) => kindOf(f) === 'code');
    if (run.length) hard.push(`${what} (${list(run)})`);
    soft.push(...hit.filter((f) => !run.includes(f)).map((f) => `${f}: ${what}, in what may be a test or a doc`));
  }
  // Read as whole blocks of added lines, so a statement over two lines is one; a hit is named by the line it ends on.
  const bulk = [];
  for (const { file, at, text } of blocks(added)) {
    const kind = kindOf(file);
    if (kind === 'quiet') continue;
    const hits = (res) => [...new Set(res.flatMap((re) => [...text.matchAll(re)]).map((m) => at + text.slice(0, m.index + m[0].length).split('\n').length - 1))];
    const big = hits(BULK);
    if (kind === 'code') bulk.push(...big.map((n) => `${file}:${n}`));
    else soft.push(...big.map((n) => `${file}:${n}: deletes in bulk or changes tables, in what may be a test or a doc`));
    for (const [why, re] of SOFT) soft.push(...hits([re]).filter((n) => !big.includes(n)).map((n) => `${file}:${n}: ${why}`));
  }
  if (bulk.length) hard.push(`deletes in bulk or changes tables (${list(bulk)})`);
  return { hard, soft };
}
function blocks(added) {
  const out = [];
  for (const { file, at, line } of added) {
    const last = out.at(-1);
    if (last?.file === file && last.at + last.n === at) (last.text += `\n${line}`), last.n++;
    else out.push({ file, at, n: 1, text: line });
  }
  return out;
}
// The added lines of a `git diff -U0` text, each with its file and its number there.
export function addedLines(diff) {
  const out = [];
  let file = '';
  let at = 0; // 0 outside a hunk
  for (const l of diff.split('\n')) {
    if (l.startsWith('diff --git ')) at = 0;
    else if (!at && l.startsWith('+++ ')) file = l.slice(4).replace(/^"?b\//, '').replace(/"?\t?$/, '');
    else if (l.startsWith('@@ ')) at = Math.max(1, Number(/ \+(\d+)/.exec(l)?.[1]));
    else if (at && l.startsWith('+')) out.push({ file, at: at++, line: l.slice(1) });
  }
  return out;
}

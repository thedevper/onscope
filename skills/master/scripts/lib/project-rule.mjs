// #1364 (docs/design/project-rule.md): one merge and deploy rule per repo, in D/project-rules.json: how the repo merges, whether a
// merge into its default branch deploys, with the trigger files that read rested on, and what a finished PR does by default.
// It is no approval: `done` names one of the ways --go already has, and that way makes all its own checks.
import { join } from 'node:path';
import { readJsonStrict, writeJsonAtomic } from '../../../../scripts/lib/io.mjs';
import { gitOut } from '../../../../scripts/lib/judge-deploys.mjs';
import { JUDGED, matches, ownerFiles } from '../../../../scripts/lib/judge-merges.mjs';
import { withLock } from '../../../../scripts/lib/lock.mjs';
import { hasCredential } from '../../../../scripts/lib/redact.mjs';
import { sameRepo, SHIP } from './approve.mjs';
import { githubRemote } from './remote-host.mjs';
import { defaultBase, git, mainTree } from './worktrees.mjs';

export const RULES_FILE = 'project-rules.json';
const FORM = '{"merge":"<the merge rule>","by":"worker|teammate","deploys":"yes|no|unknown","read":"<what each trigger file does, and where a host with no file was looked up>","files":[],"done":"merge|ask|hold|judged"}';
// What a finished PR may do by default, by whether a merge deploys, and the --deploys each stands for (none: no go by itself).
const DONE = { no: ['merge', 'hold'], yes: ['ask', 'judged', 'hold'], unknown: ['hold'] };
const DEPLOYS = { merge: 'no', ask: SHIP, judged: JUDGED };
const oneLine = (v, max) => typeof v === 'string' && v.trim() !== '' && v.length <= max && !/[\p{C}\p{Zl}\p{Zp}]/u.test(v);
const names = (list) => `${list.slice(0, 10).join(', ')}${list.length > 10 ? ` and ${list.length - 10} more` : ''}`;
const first = (err) => String(err.message).split('\n')[0];

function originOf(dir) {
  try {
    return githubRemote(git(['-C', dir, 'remote', 'get-url', 'origin'])).repo?.toLowerCase() || undefined;
  } catch {
    return undefined; // no origin
  }
}
const repoOf = (path) => {
  const repoPath = mainTree(path);
  return { repoPath, github: originOf(repoPath) };
};

const lsTree = (dir, ref) => gitOut(dir, ['ls-tree', '-r', '-z', '--full-tree', ref]).split('\0').filter(Boolean).map((l) => /^(\d+) \w+ ([0-9a-f]+)\t([\s\S]+)$/.exec(l));
// The paths an entry is looked up by: its own, and for a link or a submodule one inside the folder it may stand for.
const pathsOf = ([, mode, , path]) => (['120000', '160000'].includes(mode) ? [path, `${path}/x`] : [path]);
// The trigger files of a commit, [{ path, id }]: the built-in deploy and hosting list of judged merges, and `files`. `unread`: a
// link or a submodule, whose content is not in this tree. One that stands for a folder (infra, deploy) is on the list as a file in it is.
export function triggersOf(dir, ref, files = []) {
  const rows = lsTree(dir, ref);
  const paths = rows.flatMap(pathsOf);
  // The third argument leaves out what is on the list only as data (a migration): it deploys nothing.
  const hit = new Set(ownerFiles(paths, { owner: files, files: [] }, paths));
  return rows.filter((m) => pathsOf(m).some((p) => hit.has(p))).map(([, mode, id, path]) => ({ path, id, ...(mode === '120000' && { unread: 'a link' }), ...(mode === '160000' && { unread: 'a submodule' }) }));
}
function changes(was, now) {
  const [a, b] = [was, now].map((l) => new Map(l.map((t) => [t.path, t.id])));
  return [...new Set([...a.keys(), ...b.keys()])].filter((p) => a.get(p) !== b.get(p)).map((p) => `${JSON.stringify(p)} ${!a.has(p) ? 'added' : !b.has(p) ? 'removed' : 'changed'}`);
}

// The fields the master gives, checked; a throw says what is wrong. Run on a stored row too, so one edited by hand holds to the same.
function check(r) {
  const bad = (why) => {
    throw new Error(`the rule ${why}`);
  };
  if (!r || typeof r !== 'object' || Array.isArray(r)) bad(`must be an object: ${FORM}`);
  const { merge, by, deploys, read, files = [], done, ...rest } = r;
  if (Object.keys(rest).length) bad(`has a key it does not know (${Object.keys(rest)[0]}): ${FORM}`);
  if (!oneLine(merge, 300) || /[<>]/.test(merge)) bad('needs merge: the merge rule in one line of up to 300 characters, with no < or >');
  if (!['worker', 'teammate'].includes(by)) bad('needs by: worker or teammate, who merges');
  if (!Object.hasOwn(DONE, deploys)) bad('needs deploys: yes, no or unknown, whether a merge into the default branch deploys');
  if (!oneLine(read, 2000)) bad('needs read: in one line of up to 2000 characters, what was read to say whether a merge deploys');
  if (!Array.isArray(files) || files.length > 50 || !files.every((g) => typeof g === 'string' && /^[^\s,/][^\s,]*$/.test(g))) bad('files must be a list of globs from the root of the repo, with no space or comma');
  const may = by === 'teammate' ? ['hold'] : DONE[deploys];
  if (!may.includes(done)) bad(`needs done: ${may.join(' or ')}, where ${by === 'teammate' ? 'a teammate merges' : `deploys is ${deploys}`}`);
  if (hasCredential(`${merge}\n${read}`)) bad('holds a text shaped like a credential: take it out');
  return { merge: merge.trim(), by, deploys, read: read.trim(), files, done };
}

function rows(D) {
  const file = join(D, RULES_FILE);
  const got = readJsonStrict(file);
  if (got === undefined) return [];
  const rules = got?.rules;
  if (!Array.isArray(rules)) throw new Error(`${file} holds no list of rules`);
  return rules;
}
// The row of a repo, or undefined; a throw for one that is there and does not hold.
function ruleOf(D, here) {
  const row = rows(D).find((r) => typeof r?.repoPath === 'string' && sameRepo(r, here));
  if (!row) return undefined;
  const { repoPath, github, into, triggers, at, master, ...given } = row;
  if (!oneLine(into, 200) || !Array.isArray(triggers) || !triggers.every((t) => typeof t?.path === 'string' && typeof t.id === 'string')) throw new Error('the rule names no branch or no list of trigger files');
  const rule = { ...check(given), repoPath, github, into, triggers, at };
  if (rule.deploys === 'no' && triggers.some((t) => t.unread)) throw new Error('the rule says no deploy over a trigger file that could not be read');
  return rule;
}
// Why a row does not hold for these commits of `dir` ('' when it does), the default branch just fetched among them.
function stale(dir, rule, refs = []) {
  try {
    const base = defaultBase(dir);
    if (base.failed) return `origin could not be fetched (${base.failed})`;
    if (base.note) return 'the default branch is not known';
    if (base.ref.replace(/^origin\//, '') !== rule.into) return `it is for merges into ${rule.into}, and the default branch is ${base.ref}`;
    for (const ref of [base.ref, ...refs]) {
      const diff = changes(rule.triggers, triggersOf(dir, ref, rule.files));
      if (diff.length) return `trigger files differ ${ref === base.ref ? `on ${ref}` : 'in this PR'}: ${names(diff)}`;
    }
    return '';
  } catch (err) {
    return `its trigger files could not be read (${first(err)})`;
  }
}

// What the repo's rule says of a go. `said`: the --deploys given, `target`: () => goTarget(). { deploys, send, at } to go by, { why }
// for no go, or { note } where the go is as it was before there were rules, with what to record.
export function ruleForGo({ D, w, github, said, target, command }) {
  if (said !== undefined && said !== 'no') return {}; // the owner's yes, the judge or FULL CONTROL: a rule adds nothing to it
  const set = `${command} --rule-set ${JSON.stringify(w.repoPath)}`;
  let rule;
  try {
    rule = ruleOf(D, { repoPath: w.repoPath, github });
  } catch (err) {
    return { note: `the project's rule does not hold (${first(err)}), so it is not used: set it again with ${set}` };
  }
  if (!rule) return { note: `no merge and deploy rule is recorded for this project: once its deploy triggers are read, record it with ${set}` };
  const { into, head } = target();
  if (into !== rule.into) return { note: `the project's rule is for merges into ${rule.into}, not ${into}, so it is not used` };
  const why = stale(w.worktree, rule, [head]);
  if (why) return { note: `the project's rule of ${rule.at} is stale and not used: ${why}. Read the deploy triggers again, then record it with ${set}` };
  if (said === 'no') return rule.deploys === 'yes' ? { why: `the project's rule of ${rule.at} says a merge into ${into} deploys ("${rule.read}"), and its trigger files are unchanged: go by the owner's yes, or, where that read is wrong, read them again and set the rule with ${set}` } : {};
  if (rule.by === 'teammate') return { why: `by the project's rule a teammate merges here: ${command} --teammate ${w.name}` };
  if (rule.done === 'hold') return { why: `by the project's rule a finished PR here is held: ${command} --hold ${w.name} ${head.slice(0, 12)}. For this one PR a go still takes --deploys` };
  return { deploys: DEPLOYS[rule.done], send: rule.merge, at: rule.at };
}

const text = (r, why) => [
  `rule of ${r.repoPath}${r.github ? ` (${r.github})` : ''}, for merges into ${r.into}, set ${r.at}: ${why ? `STALE, so --go does not use it: ${why}` : 'fresh'}`,
  `  merge: ${r.merge}, by the ${r.by}`,
  `  a merge deploys: ${r.deploys}. Read: ${r.read}`,
  `  trigger files: ${names(r.triggers.map((t) => `${t.path}${t.unread ? ` (${t.unread}, not read)` : ''}`)) || 'none found'}`,
  `  a finished PR: ${r.done}`,
  '',
].join('\n');
export function showRule(D, path) {
  const here = repoOf(path);
  const rule = ruleOf(D, here);
  return rule ? text(rule, stale(here.repoPath, rule)) : `no merge and deploy rule is recorded for ${here.repoPath}: the master sets one with --rule-set\n`;
}

// --rule-set: with no JSON, the trigger files to read and the form. `declared`: (repo) => whether the owner declared it for judged merges.
export function setRule({ D, path, json, declared, master }) {
  const here = repoOf(path);
  const base = defaultBase(here.repoPath);
  if (base.failed) throw new Error(`origin could not be fetched (${base.failed}), so its trigger files are not known: nothing was changed`);
  if (base.note) throw new Error(`the default branch is not known, so nothing was changed. ${base.note.trim()}`);
  if (json === undefined) {
    const found = triggersOf(here.repoPath, base.ref);
    return `trigger files on ${base.ref} of ${here.repoPath}: ${found.map((t) => `${t.path}${t.unread ? ` (${t.unread})` : ''}`).join(', ') || 'none found'}\nRead each one there (git show ${base.ref}:<file>), and look up a host connected with no file. Then give the rule, whose read names every file of a "no": ${FORM}\nNothing was changed\n`;
  }
  let given;
  try {
    given = JSON.parse(json);
  } catch {
    throw new Error(`the rule is no JSON: ${FORM}`);
  }
  const rule = check(given);
  const triggers = triggersOf(here.repoPath, base.ref, rule.files);
  const paths = lsTree(here.repoPath, base.ref).flatMap(pathsOf);
  const idle = rule.files.filter((g) => !paths.some(matches([g])));
  if (idle.length) throw new Error(`files names what matches no file on ${base.ref}, so it would watch nothing: ${names(idle)}. A folder is given as folder/**, with no ./ before it`);
  if (rule.deploys === 'no') {
    const unread = triggers.filter((t) => t.unread);
    if (unread.length) throw new Error(`deploys: no cannot rest on what is not in the repo: ${names(unread.map((t) => `${t.path} is ${t.unread}`))}. Give yes or unknown`);
    // Each by its whole path: "deploy.yml" says nothing of "old/deploy.yml".
    const unnamed = triggers.filter((t) => !new RegExp(`(?<![\\w./-])${t.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w/-]|\\.\\w)`).test(rule.read));
    if (unnamed.length) throw new Error(`deploys: no needs the read of every trigger file, and read does not name ${names(unnamed.map((t) => t.path))}`);
  }
  if (rule.done === 'judged' && !declared(here.repoPath)) throw new Error('done: judged needs the owner\'s declaration of this repo in broker.json judge.merges (docs/judge.md)');
  return withLock(join(D, RULES_FILE), () => {
    const row = { ...here, into: base.ref.replace(/^origin\//, ''), ...rule, triggers, at: new Date().toISOString(), master };
    writeJsonAtomic(join(D, RULES_FILE), { version: 1, rules: [...rows(D).filter((r) => !(typeof r?.repoPath === 'string' && sameRepo(r, here))), row] });
    return text(row, '');
  });
}

// docs/judge.md, the send row: what the code reads of a send before the approvals judge may allow it: the whole text of
// each file it publishes, and who gets it. sendFacts() throws when a part cannot be read or would not be shown whole:
// the request waits. The broker reads the same facts again right before an allow is recorded.
import { createHash } from 'node:crypto';
import { closeSync, constants, existsSync, fstatSync, openSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative } from 'node:path';
import { BOT_MERGE, realPath } from '../gate.mjs';
import { gitOut } from './judge-deploys.mjs';
import { under } from './paths.mjs';
import { clean, hasCredential } from './redact.mjs';

export const MAX_TEXT = 8000; // characters, all files of one send together

// One file's text as it is sent (`flat`: curl -d takes its line breaks out) and the file's hash. The file is opened by
// its real path, with no link followed at its end, and read once.
function bodyOf(path, root, flat) {
  const from = realPath(path);
  const name = relative(root, from);
  if (!name || !under(from, root)) throw new Error('a file it sends is not inside the worktree');
  let fd;
  try {
    fd = openSync(from, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (err) {
    throw new Error(`${name} cannot be read (${err.code})`);
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new Error(`${name} is no file`);
    if (st.size > MAX_TEXT * 4) throw new Error(`${name} is longer than ${MAX_TEXT} characters`);
    const data = readFileSync(fd);
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
    } catch {
      throw new Error(`${name} is not text`);
    }
    if (/[^\P{C}\n\t]/u.test(text)) throw new Error(`${name} is not printable text`);
    return { name, text: flat ? text.replaceAll('\n', '') : text, sha256: createHash('sha256').update(data).digest('hex') };
  } finally {
    closeSync(fd);
  }
}

// The one GitHub repo a gh call in `cwd` writes to. gh takes GH_REPO, then a remote's gh-resolved entry, then the first
// remote (or asks): all of them name the same repo only when every remote does, so any other state is a throw.
function repoOf(cwd, deadline, env) {
  for (const k of ['GH_REPO', 'GH_HOST']) if (env[k]) throw new Error(`${k} is set, so gh may write to another repo`);
  const read = (args) => {
    try {
      return gitOut(cwd, args, { deadline }).split('\n').filter(Boolean);
    } catch (err) {
      if (/exited 1$/.test(err.message)) return []; // git config: no such key
      throw err;
    }
  };
  if (read(['config', '--get-regexp', '^remote\\..*\\.gh-resolved$']).some((l) => !/ base$/.test(l))) throw new Error('gh is set to write to another repo than the remotes name');
  const repos = new Set(read(['remote', '-v']).map((l) => {
    const url = l.split('\t')[1]?.replace(/ \((fetch|push)\).*$/, '') ?? '';
    const m = /^(?:https:\/\/(?:[^@/]*@)?|ssh:\/\/git@|git@)github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(url);
    if (!m) throw new Error('a git remote is not a github.com repo');
    return m[1].toLowerCase();
  }));
  if (repos.size !== 1) throw new Error(repos.size ? 'the git remotes name more than one repo' : 'the repo has no git remote');
  return [...repos][0];
}

// curl and wget read these by themselves: another recipient, body or header than the line shows.
const settingsOf = (prog, env) => {
  const home = env.HOME || homedir();
  // Which of the two names a curl reads in which folder differs by its build: any of them stops.
  const at = prog === 'curl'
    ? [env.CURL_HOME, env.XDG_CONFIG_HOME, join(home, '.config'), home].filter(Boolean).flatMap((d) => [join(d, '.curlrc'), join(d, 'curlrc')])
    : [env.WGETRC, join(home, '.wgetrc')];
  return at.filter(Boolean).find((p) => existsSync(p));
};

// `sends`: judgeGate's reading ({ prog, files, flat, urls, cwd }). `refuse`: a text's reason not to be judged, or '' (the
// never and money rows' text rules). { text } for both models as checked facts, { body } the files' text as worker data.
export function sendFacts(sends, worktree, deadline, { refuse = () => '', env = process.env } = {}) {
  const root = realPath(worktree);
  const own = /^(curl|wget)$/.test(sends.prog) && settingsOf(sends.prog, env);
  if (own) throw new Error(`${sends.prog} reads its own settings file, which the line does not show`);
  if (sends.prog !== 'gh' && !sends.urls.length) throw new Error(`${sends.prog} with no URL names no recipient`);
  const to = sends.prog === 'gh' ? `the GitHub repo ${repoOf(sends.cwd, deadline, env)}` : [...new Set(sends.urls.map((u) => new URL(u).host))].join(', ');
  const files = sends.files.map((p) => bodyOf(p, root, sends.flat));
  const body = files.map((f) => `file ${JSON.stringify(f.name)}:\n${f.text}`).join('\n\n');
  if (files.reduce((n, f) => n + f.text.length, 0) > MAX_TEXT) throw new Error(`the files it sends are longer than ${MAX_TEXT} characters`);
  const why = refuse(body);
  if (why) throw new Error(why);
  if (hasCredential(body) || clean(body) !== body) throw new Error('a file it sends holds a credential shape');
  if (sends.prog === 'gh' && BOT_MERGE.test(body)) throw new Error('a file it sends tells a bot to merge');
  const text = [
    `recipient: ${to}`,
    files.length ? `text sent from files, shown whole in the part "published"${sends.flat ? ', with no line breaks, as curl sends it' : ''}: ${files.map((f) => `${JSON.stringify(f.name)} (${f.text.length} characters, sha256 ${f.sha256})`).join(', ')}` : 'no file is sent: all the text it sends is in the request',
  ].join('\n');
  // Many files or long names would pass evidence()'s cut of either part (4000, MAX_TEXT + 2000): never shown cut.
  if (text.length > 4000 || body.length > MAX_TEXT + 2000) throw new Error('it sends too many files to show whole');
  return { text, body };
}

// Why a repo's git config is not safe beside an agy worker (#1240), read once before the start. agy may read every config
// file git reads and may write any file of its worktree but .git*; the adapter pushes, and onscope reads the worktree,
// outside the sandbox with the owner's logins.
// Threat model: stops a credential in the config from reaching agy's provider, and a program or an included file that the
// worker could write from running outside the sandbox; does not judge what an installed program itself does, and does not
// see a secret under a key whose name does not say so.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { home, real, under } from '../lib/paths.mjs';

const BOOL = /^(true|yes|on|1|false|no|off|0|)$/i;
const LFS = /^git-lfs [\w% -]+$/;
// Run by a status, diff, add, checkout or merge-tree (worktrees.mjs unmerged): only git-lfs, whose words name no file.
const ON_READ = /^(filter\..*\.(clean|smudge|process)|hook\..*\.command|diff\..*\.(textconv|command)|diff\.external|merge\..*\.driver)$/;
// Run by a push, and never needed for a plain one.
const ON_PUSH = /^(core\.(gitproxy|alternaterefscommand)|remote\..*\.(receivepack|vcs)|protocol\.ext\.allow)$/;
const HELPER = /^credential\.(.*\.)?helper$/;
const SECRET = /(^http\.(.*\.)?extraheader|token|passw(or)?d|[.-]pass|\.smtppass|secret)$/;
// http.proxy, http.<url>.proxy, remote.<name>.proxy: git takes one with no scheme, so any @ is a login.
const PROXY = /\.proxy$/;
// A name git looks up on PATH, with plain options.
const NAMED = /^[\w-]+( --[\w-]+(=[\w-]+| \d+)?)*$/;
const ABS = /^\/[\w./@+-]+$/;
const FILE = '~?/[\\w./@%+-]+';
// A helper line: gh's, or one full path (a quoted ~ is no home folder), alone or as gh. Other words could name a file here.
const SHELL = new RegExp(`^!(gh auth git-credential|((ba|z)?sh )?(${FILE}|'/[\\w./@%+-]+')( auth git-credential)?)$`);
const SSH_OPTS = 'IdentitiesOnly|BatchMode|StrictHostKeyChecking|UserKnownHostsFile|ConnectTimeout|ServerAliveInterval|ServerAliveCountMax|IdentityFile|IdentityAgent|ControlMaster|ControlPath|ControlPersist|AddKeysToAgent|HostKeyAlias|User|Port';
const SSH = new RegExp(`^(ssh|/[\\w./@+-]+)( (-[46aATxqCN]+|-[iF] ${FILE}|-p \\d+|-l [\\w-]+|-o (${SSH_OPTS})=(${FILE}|[\\w.:-]+)))*$`, 'i');

// A URL's userinfo (the scheme read with no dot: a key is url.https://….insteadOf) that is, or may be, a login: any on http(s), where a token often stands alone, else user:password.
const login = (s) => [...s.matchAll(/([a-z0-9+-]+):\/\/([^/\s@]*)@/gi)].some(([, scheme, user]) => /^https?$/i.test(scheme) || user.includes(':'));
const shown = (key) => key.replace(/:\/\/[^/\s]*@/g, '://…@').slice(0, 120);

// `roots` are the folders the worker can write or fill: its worktree and the main clone.
function program(key, value, outside) {
  const paths = [...value.matchAll(/(?:^!?|[ =])'?(~?\/[^ ']*)/g)].map((m) => m[1]);
  if (!paths.every(outside)) return false;
  if (HELPER.test(key)) return value === '' || NAMED.test(value) || ABS.test(value) || SHELL.test(value);
  if (key === 'core.askpass') return value === '' || /^[\w-]+$/.test(value) || ABS.test(value);
  return value === '' || SSH.test(value); // core.sshCommand
}

// Why, or ''. A value is never in the answer: it may be the login.
export function configRefusal(tree) {
  const run = (...a) => spawnSync('git', ['-C', tree, ...a], { encoding: 'utf8', timeout: 10_000 });
  const [cfg, common, top] = [run('config', '--list', '--show-origin', '-z'), run('rev-parse', '--path-format=absolute', '--git-common-dir'), run('rev-parse', '--show-toplevel')];
  if ([cfg, common, top].some((r) => r.status !== 0)) return 'git could not read its config';
  const gitDir = real(common.stdout.trim());
  const roots = [real(top.stdout.trim()), dirname(gitDir)];
  const at = (p, from = '/') => real(resolve(from, p.replace(/^~(?=\/)/, home())));
  const outside = (p) => !roots.some((r) => under(at(p), r));
  const list = cfg.stdout.split('\0');
  const seen = new Set();
  for (let i = 0; i + 1 < list.length; i += 2) {
    const cut = list[i + 1].indexOf('\n');
    const key = cut < 0 ? list[i + 1] : list[i + 1].slice(0, cut);
    const value = cut < 0 ? '' : list[i + 1].slice(cut + 1);
    const name = key.toLowerCase();
    if (login(key) || login(value) || (value && SECRET.test(name)) || (PROXY.test(name) && value.includes('@'))) return `its git config ${shown(key)} holds a login, which agy could read and send to its provider`;
    if (/^include(if\..*)?\.path$/.test(name)) {
      const file = at(value, dirname(resolve(tree, list[i].replace(/^file:/, ''))));
      if (!under(file, gitDir) && roots.some((r) => under(file, r))) return `its git config ${shown(key)} includes a file the worker may write`;
      // An includeIf whose condition does not hold is not in the list above, but agy may read its file all the same
      // (agy-sandbox.mjs configFiles), so every included file goes through these checks too.
      if (seen.has(file) || !existsSync(file)) continue;
      seen.add(file);
      const more = run('config', '--file', file, '--no-includes', '--list', '--show-origin', '-z');
      if (more.status !== 0) return `its git config ${shown(key)} includes a file git could not read`;
      list.splice(-1, 0, ...more.stdout.split('\0').slice(0, -1)); // before the empty last piece
      continue;
    }
    const bad = ON_READ.test(name) ? value !== '' && !LFS.test(value) : name === 'core.fsmonitor' ? !BOOL.test(value) : ON_PUSH.test(name) ? value !== '' : HELPER.test(name) || name === 'core.askpass' || name === 'core.sshcommand' ? !program(name, value, outside) : false;
    if (bad) return `its git config ${shown(key)} runs a program, which may run a file the worker writes`;
  }
  return '';
}

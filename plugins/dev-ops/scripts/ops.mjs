#!/usr/bin/env node
// dev-ops's mechanical steps. Run from the repo root (or pass --root):
//   ops.mjs check [--changed [--base B]] [--trusted]  run each installed validator on the repo's ops files;
//                                       --trusted: also the checks that run the repo's own code (docker build, terraform init and validate, cfn-lint)
//                                       --changed: only the files changed since the branch left B (default: origin's default branch)
//   ops.mjs budget --slo 99.9 [--days 30] the error budget and the multi-window burn-rate alert thresholds
// Both print JSON. check exits 1 when a validator that ran failed, else 0; a tool that is not installed is skipped and
// named, never a failure; a format found with no validator here (GitLab CI, Pulumi, CDK, Kustomize) is named too.
// Nothing here deploys, applies, pushes or calls a cloud API (kubeconform fetches public schemas): terraform runs init with
// -backend=false and validate only, docker builds without a tag or a push. Those two run code the repo names (RUN steps,
// provider binaries), and cfn-lint loads Python rules a repo's .cfnlintrc names, so they run only with --trusted: never
// on a PR or a repo from someone the owner does not trust.
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, lstatSync, mkdtempSync, openSync, readdirSync, readSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { pickBase } from './lib/base.mjs';
import { takeSlot } from './lib/slot.mjs';

const print = (v) => process.stdout.write(JSON.stringify(v, null, 2) + '\n');

// Every file in the repo that git does not ignore; outside git, a walk that skips the usual build and vendor folders.
const SKIP = new Set(['.git', 'node_modules', '.terraform', 'vendor', 'dist', 'build', '.next', 'target', '.venv']);
const kept = (f) => !f.split('/').some((p) => SKIP.has(p));
const git = (root, args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
function listFiles(root) {
  const g = git(root, ['ls-files', '-co', '--exclude-standard', '-z']);
  // A tracked file deleted in the tree is still listed, so it is dropped; a symlink stays, for check to name and skip.
  if (g.status === 0) return g.stdout.split('\0').filter((f) => f && kept(f) && (existsSync(join(root, f)) || isLink(root, f)));
  const out = [];
  const walk = (dir) => {
    for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
      if (SKIP.has(e.name)) continue;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) walk(rel);
      else if (e.isFile() || e.isSymbolicLink()) out.push(rel);
    }
  };
  walk('');
  return out.sort();
}

function isLink(root, f) {
  try { return lstatSync(join(root, f)).isSymbolicLink(); } catch { return false; }
}

// The branch a change is measured against: the candidate nearest HEAD (lib/base.mjs, a copy of dev's, which a test keeps equal).
function defaultBase(root) {
  const pick = pickBase(root);
  if (pick) return pick.ref;
  throw new Error('--changed: no origin/HEAD, main or master to compare with; pass --base BRANCH');
}

// The files this branch changed since it left `base`, plus uncommitted and untracked ones. Deleted files stay in: a
// deleted .tf, chart template or COPY source still changes its module, chart or build context. A linter only ever gets
// files that exist, since its targets come from listFiles.
function changedFiles(root, base) {
  if (base.startsWith('-')) throw new Error(`--base ${base}: a branch or commit, not an option`);
  const mb = git(root, ['merge-base', 'HEAD', base]);
  if (mb.status !== 0) throw new Error(`--changed: cannot find where HEAD left ${base}: ${mb.stderr.trim() || 'no common commit'}`);
  const diff = git(root, ['diff', '--relative', '--name-only', '--no-renames', '-z', mb.stdout.trim()]);
  const extra = git(root, ['ls-files', '-o', '--exclude-standard', '-z']);
  if (diff.status !== 0 || extra.status !== 0) throw new Error(`--changed: git diff failed: ${(diff.stderr || extra.stderr).trim()}`);
  const all = new Set([...diff.stdout.split('\0'), ...extra.stdout.split('\0')].filter(Boolean));
  return [...all].filter(kept).sort();
}

// A name that starts with "-" would reach a tool as an option, so it goes as ./name.
const safe = (f) => (f.startsWith('-') ? `./${f}` : f);

const isWorkflow = (f) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f);
// Not Dockerfile.dockerignore (BuildKit's ignore file for that Dockerfile) and not notes about it (Dockerfile.md).
const isDockerfile = (f) => /^(Dockerfile|Containerfile)(\.[\w.-]+)?$|\.(Dockerfile|dockerfile)$/.test(basename(f)) && !/\.(dockerignore|md|txt|rst|adoc)$/i.test(f);
const isCompose = (f) => /^(docker-)?compose(\.[\w-]+)?\.ya?ml$/.test(basename(f));
const dirsOf = (files) => [...new Set(files.map((f) => dirname(f)))].sort();
const LOCK = '.github/workflows/actions.lock';

// Ops files found by name that no validator here reads, so the skip is said, not silent.
const UNVALIDATED = [
  [(f) => basename(f) === '.gitlab-ci.yml', 'GitLab CI: no local validator (glab ci lint checks it against GitLab with your login)'],
  [(f) => /^Pulumi\.ya?ml$/.test(basename(f)), 'Pulumi: no local validator (pulumi preview runs the program and needs credentials)'],
  [(f) => basename(f) === 'cdk.json', 'AWS CDK: no local validator (cdk synth runs the app\'s code; cfn-lint can read its output)'],
  [(f) => /^kustomization\.ya?ml$/i.test(basename(f)), 'Kustomize: no local validator here, and the YAML beside it (patches, partial resources) is not checked either (kubectl kustomize <dir> | kubeconform -strict - checks the output)'],
];
const noValidator = (f) => UNVALIDATED.find(([is]) => is(f))?.[1];

// A LogQL line filter or parser after a stream selector: a Loki ruler file, which promtool (PromQL only) cannot read.
const LOGQL = /\}\s*(\|[=~]|![=~]\s*["`]|\|\s*(json|logfmt|pattern|regexp|line_format|label_format|unpack)\b)/;

// What a YAML or JSON file `f` is, from its start `t`: a Kubernetes manifest, CloudFormation, Prometheus rules, or none.
function kindOf(t, f) {
  const manifest = /^apiVersion:\s*\S/m.test(t) && /^kind:\s*\S/m.test(t);
  // A key, not a mention: a manifest that embeds a template as a string stays a manifest. JSON may be one line
  // (minified), so there the key counts anywhere, quoted (an escaped mention inside a string does not match).
  const json = /^\s*\{/.test(t);
  const key = (k) => (json ? new RegExp(`"${k}"\\s*:`) : new RegExp(`^\\s*["']?${k}["']?\\s*:`, 'm')).test(t);
  if (!manifest && (key('AWSTemplateFormatVersion') || (key('Resources') && /Type["']?\s*:\s*['"]?AWS::/.test(t)))) return 'cloudformation';
  // A .template file is CloudFormation or one filled in before use (envsubst, sed): only CloudFormation is checked.
  if (f.endsWith('.template')) return null;
  if (manifest) return 'manifests';
  if (/^groups:/m.test(t) && /^\s*(- )?(alert|record):\s*\S/m.test(t) && !LOGQL.test(t)) return 'rules';
  return null;
}

// The ops files in a repo, grouped by the validator that reads them. `read(f)` gives the start of a file, for the
// formats known only by what they hold: Prometheus rule files, Kubernetes manifests, CloudFormation templates.
export function detect(files, read = () => '') {
  files = files.map(safe);
  const helm = dirsOf(files.filter((f) => basename(f) === 'Chart.yaml'));
  const kustomize = new Set(dirsOf(files.filter((f) => /^kustomization\.ya?ml$/i.test(basename(f)))));
  // YAML or JSON that is not under .github/ (workflows), a compose file, a Helm chart file (a chart at the root
  // too), a file beside a kustomization, or a name-known format above.
  const data = files.filter((f) => /\.(ya?ml|json|template)$/.test(f) && !isCompose(f) && !f.startsWith('.github/')
    && !helm.some((d) => d === '.' || f.startsWith(`${d}/`)) && !kustomize.has(dirname(f)) && !noValidator(f));
  const kind = new Map(data.map((f) => [f, kindOf(read(f), f)]));
  const ofKind = (k) => data.filter((f) => kind.get(f) === k);
  return {
    workflows: files.filter(isWorkflow),
    actionsLock: files.filter((f) => f === LOCK),
    dockerfiles: files.filter(isDockerfile),
    compose: files.filter(isCompose),
    terraform: dirsOf(files.filter((f) => f.endsWith('.tf'))),
    shell: files.filter((f) => /\.(sh|bash)$/.test(f)),
    helm,
    rules: ofKind('rules'),
    manifests: ofKind('manifests'),
    cloudformation: ofKind('cloudformation'),
    unvalidated: files.filter(noValidator),
  };
}

// The first bytes of a file (64 KiB: enough to tell what a YAML or JSON file is), or '' when it cannot be read.
function head(root, f, bytes = 64 * 1024) {
  let fd;
  try {
    fd = openSync(join(root, f), 'r');
    const buf = Buffer.allocUnsafe(bytes);
    return buf.toString('utf8', 0, readSync(fd, buf, 0, bytes, 0));
  } catch { return ''; } finally { if (fd !== undefined) closeSync(fd); }
}

// The shell a script's #! line names (through env too), or '' with none. shellcheck reads sh, bash, dash and ksh only.
const SHELLCHECKED = new Set(['sh', 'bash', 'dash', 'ksh']);
function shebang(root, f) {
  const line = head(root, f, 256).split('\n')[0];
  if (!line.startsWith('#!')) return '';
  const words = line.slice(2).trim().split(/\s+/);
  const prog = basename(words[0] ?? '');
  return prog === 'env' ? basename(words.slice(1).find((w) => !w.startsWith('-')) ?? '') : prog;
}

const has = (tool, env) => spawnSync(tool, ['--version'], { env, stdio: 'ignore' }).error === undefined;
const tail = (s, n = 40) => s.trim().split('\n').slice(-n).join('\n');

// OPS_TIMEOUT_SECONDS caps every tool's run: a hung tool fails its check instead of hanging the worker.
function exec(cmd, args, cwd, env, timeout = 5 * 60_000) {
  const cap = Number(env.OPS_TIMEOUT_SECONDS) * 1000;
  if (cap > 0) timeout = Math.min(timeout, cap);
  const r = spawnSync(cmd, args, { cwd, env, encoding: 'utf8', timeout, maxBuffer: 32 * 1024 * 1024 });
  const output = tail(`${r.stdout ?? ''}\n${r.stderr ?? ''}`);
  if (r.error) return { ok: false, stop: true, output: `${cmd}: ${r.error.code === 'ETIMEDOUT' ? `timed out after ${timeout / 1000}s` : r.error.message}` };
  return { ok: r.status === 0, output };
}

// A Dockerfile's folder, then each folder above it up to the root ('.'), nearest first: where its context may be.
const upFrom = (dir) => (dir === '.' ? ['.'] : [dir, ...upFrom(posix.dirname(dir))]);

// The local sources of a Dockerfile's COPY and ADD lines. One from a stage, a URL, a heredoc or a variable is left out.
export function copySources(text) {
  const out = [];
  for (const [, rest] of text.replace(/^[ \t]*#.*(?:\r?\n|$)/gm, '').replace(/\\[ \t]*\r?\n/g, ' ').matchAll(/^[ \t]*(?:COPY|ADD)[ \t]+(.+?)[ \t\r]*$/gim)) {
    const flags = /^(?:--\S+\s+)*/.exec(rest)[0];
    if (/--from=/.test(flags)) continue;
    let words = rest.slice(flags.length).split(/\s+/);
    if (rest.slice(flags.length).startsWith('[')) {
      try { words = JSON.parse(rest.slice(flags.length)); } catch { continue; }
    }
    out.push(...words.slice(0, -1).filter((w) => typeof w === 'string' && !/\$|^<<|:\/\/|^git@/.test(w)));
  }
  return out;
}

// A test for "path is this COPY source (or inside it) when ctx is the context"; null when the source leaves the context.
function sourceIn(ctx, source) {
  const rel = posix.normalize(source.replace(/^\/+/, '') || '.').replace(/\/$/, '');
  if (rel === '..' || rel.startsWith('../')) return null;
  const target = posix.join(ctx, rel);
  if (target === '.') return () => true;
  // **/ is any depth, none included; a ** left over is anything. Both are set aside first: what stands for them holds ? and *.
  const regex = (s) => new RegExp(`^${s.replace(/\*\*\//g, '\0').replace(/\*\*/g, '\x01').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\0/g, '(?:.*/)?').replace(/\x01/g, '.*')}(?:/|$)`);
  // [ ] may be part of a folder's name (app/[id]/) or a character class (v[0-9].ts): either reading selects the build.
  const literal = regex(target.replace(/[.+^${}()|[\]\\]/g, '\\$&'));
  let ranged = null;
  try { ranged = regex(target.replace(/[.+^${}()|\\]/g, '\\$&')); } catch { /* [user-id] is no valid range: a name only */ }
  return (path) => literal.test(path) || Boolean(ranged?.test(path));
}

// Whether a changed file reaches what a Dockerfile builds. Any file in its own folder does. For a context above it,
// taken as the nearest folder holding the most of its COPY and ADD sources: a file one of those copies, or the
// context's .dockerignore. paths: every file of the repo, and the changed ones (a deleted source still counts).
function builtFrom(root, dockerfile, paths, changed) {
  // A path from a "-" folder arrives as ./-x (safe); git and the changed list name it -x.
  const file = posix.normalize(dockerfile);
  const own = posix.dirname(file);
  if (changed.some((f) => own === '.' || f.startsWith(`${own}/`))) return true;
  const sources = copySources(head(root, file));
  let best = { ctx: own, hits: [] };
  for (const ctx of upFrom(own)) {
    const hits = sources.map((s) => sourceIn(ctx, s)).filter((is) => is && paths.some(is));
    if (hits.length > best.hits.length) best = { ctx, hits };
  }
  return best.ctx !== own && changed.some((f) => f === posix.join(best.ctx, '.dockerignore') || best.hits.some((is) => is(f)));
}

// The targets a branch's changed files reach: a file to lint when it changed, a folder (a Terraform module, a Helm
// chart) when any file inside it changed, a Dockerfile to build as builtFrom says.
function reached(root, found, changedList, listed) {
  const files = new Set(changedList.map(safe));
  const inside = (dir) => [...files].some((f) => dir === '.' || f.startsWith(`${dir}/`));
  // Each key keeps the files that changed, except the folders and the lock below.
  const out = Object.fromEntries(Object.entries(found).map(([k, v]) => [k, v.filter((f) => files.has(f))]));
  return {
    ...out,
    // The lock is checked when it changed or a workflow or local action it covers did.
    actionsLock: files.has(LOCK) || out.workflows.length || [...files].some((f) => f.startsWith('.github/actions/')) ? found.actionsLock : [],
    builds: found.dockerfiles.filter((f) => builtFrom(root, f, [...listed, ...changedList], changedList)),
    terraform: found.terraform.filter(inside),
    helm: found.helm.filter(inside),
  };
}

const UNTRUSTED = 'runs the repo\'s own code (Dockerfile RUN steps, Terraform provider binaries): pass --trusted for a repo you trust';
const CFN_UNTRUSTED = 'cfn-lint loads Python rules a repo\'s .cfnlintrc names: pass --trusted for a repo you trust';

// The checks for what was found: { check, tool, target, status: pass|fail|skipped, note?, output? }.
// With `changed` (a base branch), only what the files changed since the branch left it reach.
function check(root, { trusted = false, env: given = process.env, changed } = {}) {
  // Terraform otherwise asks HashiCorp's server for a newer version on every run.
  const env = { CHECKPOINT_DISABLE: '1', ...given };
  const listed = listFiles(root);
  const links = new Set(listed.filter((f) => isLink(root, f)));
  const changedList = changed && changedFiles(root, changed);
  // With --changed only a changed file is read: reached() drops the rest anyway.
  const toRead = changedList && new Set(changedList.map(safe));
  const all = detect(listed.filter((f) => !links.has(f)), (f) => (!toRead || toRead.has(f) ? head(root, f) : ''));
  const found = changed ? reached(root, all, changedList, listed) : all;
  const results = [];
  const add = (check, tool, target, r, note) => results.push({ check, tool, target, status: r.ok ? 'pass' : 'fail', note, output: r.ok ? undefined : r.output });
  const skip = (check, tool, target, note) => results.push({ check, tool, target, status: 'skipped', note });
  const name = (targets) => (targets.length === 1 ? targets[0] : `${targets.length} files`);
  // A linter takes all its files in one run; its output names the file of each finding.
  const lint = (check, tool, targets, missing, flags = []) => {
    if (!targets.length) return;
    if (!has(tool, env)) return skip(check, tool, name(targets), missing);
    add(check, tool, name(targets), exec(tool, [...flags, ...targets], root, env));
  };

  // A symlink can point outside the repo, so no tool gets one and none is read; each link to an ops file known by its name
  // is named (a linked manifest, rule file or template is known only by what it holds, so it is not).
  const linked = Object.values(detect([...links].filter((f) => !changedList || changedList.includes(f)))).flat();
  for (const f of linked) skip('symlink', null, f, 'a symlink is not followed: it can point outside the repo');

  lint('workflows', 'actionlint', found.workflows, 'actionlint is not installed (brew install actionlint)');
  // Security audits that need no network (zizmor goes online when GH_TOKEN is set, so --offline is explicit); low and
  // informational findings are advice, not a failed check.
  lint('workflow security', 'zizmor', found.workflows, 'zizmor is not installed (brew install zizmor)', ['--offline', '--no-progress', '--min-severity=medium']);
  // --verify-local: every action a workflow uses has a lock entry. Offline, no login, writes nothing; whether the
  // entries are trustworthy is `gh actions-lock --verify`, which calls GitHub and belongs in CI.
  if (found.actionsLock.length) {
    const lockTool = has('gh', env) && exec('gh', ['actions-lock', '--help'], root, env, 30_000).ok;
    if (!lockTool) skip('actions lock', 'gh actions-lock', LOCK, 'the gh actions-lock extension is not installed (gh extension install github/gh-actions-lock)');
    else add('actions lock', 'gh actions-lock', LOCK, exec('gh', ['actions-lock', '--verify-local'], root, env), 'coverage only; gh actions-lock --verify in CI checks the pins');
  }
  lint('alert rules', 'promtool', found.rules, 'promtool is not installed (brew install prometheus)', ['check', 'rules', '--lint=all', '--lint-fatal']);
  // Schemas come from the public kubeconform schema repo over the network; nothing is sent to a cluster.
  lint('kubernetes manifests', 'kubeconform', found.manifests, 'kubeconform is not installed (brew install kubeconform)', ['-strict', '-ignore-missing-schemas', '-summary']);
  // cfn-lint reads the repo's .cfnlintrc, whose append_rules loads Python rule files from the repo: trusted repos only.
  if (found.cloudformation.length && !trusted && has('cfn-lint', env)) skip('cloudformation', 'cfn-lint', name(found.cloudformation), CFN_UNTRUSTED);
  else lint('cloudformation', 'cfn-lint', found.cloudformation, 'cfn-lint is not installed (pipx install cfn-lint)');
  for (const f of found.unvalidated) skip('no validator', null, f, noValidator(f));
  lint('dockerfile lint', 'hadolint', found.dockerfiles, 'hadolint is not installed (brew install hadolint)');
  // Warnings and errors; info and style notes are advice, not a failed check.
  const shells = new Map(found.shell.map((f) => [f, shebang(root, f)]));
  const otherShell = found.shell.filter((f) => shells.get(f) && !SHELLCHECKED.has(shells.get(f)));
  for (const f of otherShell) skip('shell', 'shellcheck', f, `a ${shells.get(f)} script: shellcheck reads only sh, bash, dash and ksh`);
  lint('shell', 'shellcheck', found.shell.filter((f) => !otherShell.includes(f)), 'shellcheck is not installed (brew install shellcheck)', ['--severity=warning']);
  if (found.helm.length && !has('helm', env)) skip('helm', 'helm', name(found.helm), 'helm is not installed');
  else for (const d of found.helm) add('helm', 'helm', d, exec('helm', ['lint', d], root, env));

  // A Dockerfile to lint is one that changed; one to build is one whose context changed (all of them without --changed).
  const builds = found.builds ?? found.dockerfiles;
  const docker = (found.compose.length || builds.length) && has('docker', env);
  if (found.compose.length && !docker) skip('compose', 'docker', name(found.compose), 'docker is not installed');
  if (docker) for (const f of found.compose) add('compose', 'docker', f, exec('docker', ['compose', '-f', f, 'config', '--quiet'], root, env));

  if (builds.length) {
    const why = !trusted ? UNTRUSTED : !docker ? 'docker is not installed' : exec('docker', ['info'], root, env, 30_000).ok ? '' : 'the docker daemon is not running';
    if (why) skip('docker build', 'docker', name(builds), why);
    // No tag and no push: a check that it builds, nothing more. No file says which folder is the context, so each is
    // tried from the Dockerfile's own up to the root, nearest first (docker/Dockerfile built from the top, a service
    // built from the folder that also holds its shared code).
    else for (const f of builds) {
      const tried = [];
      for (const ctx of upFrom(posix.dirname(f))) {
        const r = exec('docker', ['build', '--quiet', '-f', f, ctx], root, env, 15 * 60_000);
        tried.push({ ctx, ...r });
        // A build that did not run or timed out says nothing about the context.
        if (r.ok || r.stop) break;
      }
      const last = tried.at(-1);
      // A pass in a folder above still says what failed first: the nearer context may be the one the repo builds with.
      const why = (t) => `failed with context ${t.ctx} (${tail(t.output, 1)})`;
      if (tried.length === 1) add('docker build', 'docker', f, last, `context ${last.ctx}`);
      else if (last.ok) add('docker build', 'docker', f, last, `${tried.slice(0, -1).map(why).join(', ')}, passed with context ${last.ctx}`);
      else add('docker build', 'docker', f, { ok: false, output: tried.map((t) => `--- context ${t.ctx}:\n${tail(t.output, 15)}`).join('\n') }, `contexts tried: ${tried.map((t) => t.ctx).join(', ')}`);
    }
  }

  if (found.terraform.length) {
    const tf = ['terraform', 'tofu'].find((t) => has(t, env));
    if (!tf) skip('terraform', 'terraform', name(found.terraform),'neither terraform nor tofu is installed');
    else for (const d of found.terraform) {
      const cwd = join(root, d);
      const fmt = exec(tf, ['fmt', '-check', '-diff'], cwd, env);
      if (!fmt.ok) { add('terraform fmt', tf, d, fmt); continue; }
      if (!trusted) { add('terraform fmt', tf, d, fmt); skip('terraform validate', tf, d, UNTRUSTED); continue; }
      // -backend=false: no state is read or locked, no cloud is called. Providers go to a temp TF_DATA_DIR, not the
      // module's .terraform, and a lock file init had to create is removed: a check leaves the module as it was.
      const lock = join(cwd, '.terraform.lock.hcl');
      const hadLock = existsSync(lock);
      const data = mkdtempSync(join(tmpdir(), 'ops-tf-'));
      const tfEnv = { ...env, TF_DATA_DIR: data };
      try {
        const init = exec(tf, ['init', '-backend=false', '-input=false', '-no-color', ...(hadLock ? ['-lockfile=readonly'] : [])], cwd, tfEnv, 10 * 60_000);
        add('terraform validate', tf, d, init.ok ? exec(tf, ['validate', '-no-color'], cwd, tfEnv) : { ok: false, output: `init failed:\n${init.output}` });
      } finally {
        rmSync(data, { recursive: true, force: true });
        if (!hadLock) rmSync(lock, { force: true });
      }
    }
  }

  const count = (s) => results.filter((r) => r.status === s).length;
  const summary = { changedSince: changed, found: Object.fromEntries(Object.entries(found).map(([k, v]) => [k, v.length])), passed: count('pass'), failed: count('fail'), skipped: count('skipped'), checks: results };
  if (!results.length) summary.note = `no ops files ${changed ? `changed since ${changed}` : 'found'} (workflows, Dockerfiles, compose, Terraform, shell scripts, Helm charts, Kubernetes manifests, alert rules, CloudFormation): nothing to check`;
  return summary;
}

// The error budget for an SLO target over a window, and the multi-window, multi-burn-rate alerts (Google SRE Workbook,
// "Alerting on SLOs"): each tier fires when both windows burn faster than the rate that spends its share of the budget.
const TIERS = [
  { severity: 'page', longHours: 1, shortMinutes: 5, spend: 0.02 },
  { severity: 'page', longHours: 6, shortMinutes: 30, spend: 0.05 },
  { severity: 'ticket', longHours: 72, shortMinutes: 360, spend: 0.1 },
];
const round = (n, d = 4) => Number(n.toPrecision(d));
const span = (min) => (min % 1440 === 0 ? `${min / 1440}d` : min % 60 === 0 ? `${min / 60}h` : `${min}m`);
export function budget(slo, days = 30) {
  if (!Number.isFinite(slo) || slo <= 0 || slo >= 100) throw new Error('--slo must be a percentage above 0 and below 100, such as 99.9');
  if (!Number.isFinite(days) || days < 1 || days > 366) throw new Error('--days must be from 1 to 366');
  const bad = 1 - slo / 100;
  const hours = days * 24;
  // A burn rate below 1 fires while the budget lasts the window, with the SLO on track. A page tier below 1 is dropped.
  // The ticket tier is raised to 1 instead (it fires at the pace that empties the budget by the window's end), unless its
  // long window is longer than the SLO window itself, where it is dropped.
  const notes = [];
  const all = TIERS.flatMap((t) => {
    const rate = round((t.spend * hours) / t.longHours);
    const name = `${span(t.longHours * 60)} (burn rate ${rate})`;
    if (rate >= 1) return [{ t, burnRate: rate }];
    if (t.severity === 'ticket' && t.longHours <= hours) { notes.push(`raised ${name} to 1`); return [{ t, burnRate: 1 }]; }
    notes.push(`dropped ${name}`);
    return [];
  });
  return {
    slo,
    days,
    errorBudget: round(bad),
    allowedBadMinutes: round(bad * hours * 60),
    allowedBadPerMillion: round(bad * 1e6),
    alerts: all.map(({ t, burnRate }) => {
      return { severity: t.severity, longWindow: span(t.longHours * 60), shortWindow: span(t.shortMinutes), burnRate, budgetSpent: `${round((burnRate * t.longHours * 100) / hours)}%`,
        // With a low target the rate needed can pass 100%: that tier can never fire, so it says so.
        errorRateAbove: burnRate * bad >= 1 ? 'never (it would need over 100%)' : `${round(burnRate * bad * 100)}%` };
    }),
    ...(notes.length ? { note: `${notes.join('; ')}: a burn rate below 1 fires while the SLO is on track` } : {}),
  };
}

const isMain = process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  try {
    const { positionals: [cmd], values: opt } = parseArgs({ allowPositionals: true, options: { root: { type: 'string' }, trusted: { type: 'boolean' }, changed: { type: 'boolean' }, base: { type: 'string' }, slo: { type: 'string' }, days: { type: 'string' } } });
    if (cmd === 'check') {
      const root = resolve(opt.root ?? process.cwd());
      if (!statSync(root).isDirectory()) throw new Error(`${root} is not a folder`);
      if (opt.base && !opt.changed) throw new Error('--base goes with --changed');
      // Only --trusted builds images and inits Terraform providers: the heavy run. The linters alone are light.
      if (opt.trusted) await takeSlot('dev-ops check', root);
      const s = { root: relative(process.cwd(), root) || '.', ...check(root, { trusted: opt.trusted, changed: opt.changed ? opt.base ?? defaultBase(root) : undefined }) };
      print(s);
      process.exit(s.failed ? 1 : 0);
    } else if (cmd === 'budget') {
      if (opt.slo === undefined) throw new Error('budget needs --slo, such as --slo 99.9');
      print(budget(Number(opt.slo), opt.days === undefined ? 30 : Number(opt.days)));
    } else {
      throw new Error('usage: ops.mjs check [--root DIR] [--changed [--base BRANCH]] [--trusted] | ops.mjs budget --slo 99.9 [--days 30]');
    }
  } catch (e) {
    print({ ok: false, message: e.message });
    process.exit(2);
  }
}

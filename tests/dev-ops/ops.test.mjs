// dev-ops: ops.mjs check runs only the validators that are installed (fake ones on PATH here), on the files it finds or
// the ones a branch changed, and never a command that deploys; budget's numbers; the role file onscope reads; the skill.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { readRole } from '../../skills/master/scripts/lib/role.mjs';
import { budget, detect } from '../../plugins/dev-ops/scripts/ops.mjs';
import { frontmatter, ROOT, tempDir } from '../helpers.mjs';
import { git } from '../secret-scan-helpers.mjs';

const PLUGIN = join(ROOT, 'plugins', 'dev-ops');
const OPS = join(PLUGIN, 'scripts', 'ops.mjs');
const GIT = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();

// A folder of fake tools: each logs its arguments and fails when one of them holds "bad" (or for `docker info`, when
// DOCKER_DOWN is set). PATH holds only it, with a link to git, so the machine's real tools never run.
function fakes(tools) {
  const bin = tempDir('onscope-dev-ops-bin-');
  const log = join(bin, 'calls.log');
  for (const t of tools) {
    writeFileSync(join(bin, t), `#!/bin/sh
echo "${t} $*" >> "${log}"
[ "$1" = "--version" ] && exit 0
[ "${t}" = docker ] && [ "$1" = info ] && [ -n "$DOCKER_DOWN" ] && { echo "Cannot connect to the Docker daemon"; exit 1; }
case " $* " in *bad*) echo "${t}: problem in a bad file"; exit 1;; esac
[ "${t}" = terraform ] || [ "${t}" = tofu ] && case "$PWD" in *bad*) echo "${t}: invalid"; exit 1;; esac
[ "$1" = init ] && { case "$*" in *readonly*) ;; *) echo lock >> .terraform.lock.hcl;; esac; [ -n "$TF_DATA_DIR" ] || echo providers > .terraform; }
case "$*" in *" needs-root") echo "COPY failed: file not found in build context"; exit 1;; esac
exit 0
`);
    chmodSync(join(bin, t), 0o755);
  }
  symlinkSync(GIT, join(bin, 'git'));
  return { bin, calls: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter((l) => !l.endsWith(' --version')) : []) };
}

function repo(files) {
  const root = tempDir('onscope-dev-ops-repo-');
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), body);
  }
  return root;
}

const g = git;

function ops(root, args, { bin, env = {} } = {}) {
  const PATH = bin ?? fakes([]).bin;
  const r = spawnSync(process.execPath, [OPS, ...args], { cwd: root, env: { PATH, HOME: tempDir(), ...env }, encoding: 'utf8' });
  return { code: r.status, out: r.stdout ? JSON.parse(r.stdout) : null, stderr: r.stderr };
}

const SAMPLE = {
  '.github/workflows/ci.yml': 'on: push\n',
  '.github/workflows/notes.txt': 'not a workflow\n',
  'Dockerfile': 'FROM scratch\n',
  'api/Containerfile.prod': 'FROM scratch\n',
  'compose.yaml': 'services: {}\n',
  'infra/main.tf': '',
  'infra/vars.tf': '',
  'scripts/deploy.sh': 'echo hi\n',
  'charts/app/Chart.yaml': 'name: app\n',
  'node_modules/x/Dockerfile': 'FROM scratch\n',
  'Dockerfile.dockerignore': 'node_modules\n',
  'api/Dockerfile.md': '# notes\n',
  'docs/Containerfile.txt': 'notes\n',
  'ops/alerts.yml': 'groups:\n- name: api\n  rules:\n  - alert: ApiDown\n    expr: up == 0\n',
  'deploy/api.yaml': 'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: api\n',
  'k8s/patch.yaml': 'apiVersion: apps/v1\nkind: Deployment\nspec:\n  replicas: 3\n',
  'deploy/svc.yaml.template': 'apiVersion: v1\nkind: Service\nspec:\n  ports:\n  - port: ${PORT}\n',
  'loki/rules.yaml': 'groups:\n- name: logs\n  rules:\n  - alert: Errors\n    expr: sum(rate({app="x"} |= "error" [5m])) > 0\n',
  'charts/app/templates/svc.yaml': 'apiVersion: v1\nkind: Service\n',
  'cfn/stack.yaml': 'AWSTemplateFormatVersion: "2010-09-09"\nResources:\n  B:\n    Type: AWS::S3::Bucket\n',
  'k8s/kustomization.yaml': 'apiVersion: kustomize.config.k8s.io/v1beta1\nkind: Kustomization\n',
  '.gitlab-ci.yml': 'test:\n  script: echo\n',
  'config/app.json': '{"port": 8080}\n',
};

test('detect: a chart at the repo root keeps its templates out, and a manifest that only mentions CloudFormation stays a manifest', () => {
  const chart = { 'Chart.yaml': 'name: app\n', 'templates/dep.yaml': 'apiVersion: apps/v1\nkind: Deployment\nspec:\n  replicas: {{ .Values.n }}\n' };
  const atRoot = detect(Object.keys(chart), (f) => chart[f]);
  assert.deepEqual([atRoot.helm, atRoot.manifests], [['.'], []]);
  const min = { 'stack.json': '{"AWSTemplateFormatVersion":"2010-09-09","Resources":{"B":{"Type":"AWS::S3::Bucket"}}}', 'note.json': '{"text":"{\\"AWSTemplateFormatVersion\\":\\"x\\"}"}' };
  assert.deepEqual(detect(Object.keys(min), (f) => min[f]).cloudformation, ['stack.json'], 'a minified template is found; an escaped mention is not');
  const cm = { 'cm.yaml': 'apiVersion: v1\nkind: ConfigMap\ndata:\n  t: |\n    AWSTemplateFormatVersion: "2010-09-09"\n' };
  const mention = detect(Object.keys(cm), (f) => cm[f]);
  assert.deepEqual([mention.manifests, mention.cloudformation], [['cm.yaml'], []]);
});

test('detect sorts a repo\'s files by the validator that reads them', () => {
  const found = detect(Object.keys(SAMPLE).filter((f) => !f.startsWith('node_modules')), (f) => SAMPLE[f]);
  assert.deepEqual(found, {
    workflows: ['.github/workflows/ci.yml'],
    actionsLock: [],
    dockerfiles: ['Dockerfile', 'api/Containerfile.prod'],
    compose: ['compose.yaml'],
    terraform: ['infra'],
    shell: ['scripts/deploy.sh'],
    helm: ['charts/app'],
    // Known by what they hold; a Helm template, a Kustomization and plain JSON config are not manifests.
    rules: ['ops/alerts.yml'],
    manifests: ['deploy/api.yaml'],
    cloudformation: ['cfn/stack.yaml'],
    unvalidated: ['k8s/kustomization.yaml', '.gitlab-ci.yml'],
  });
});

test('no tools installed: every check is skipped and named with how to get it, and the run passes', () => {
  const { bin } = fakes([]);
  const { code, out } = ops(repo(SAMPLE), ['check'], { bin });
  assert.equal(code, 0);
  assert.equal(out.failed, 0);
  assert.equal(out.passed, 0);
  assert.deepEqual(out.checks.map((c) => [c.check, c.status]), [
    ['workflows', 'skipped'], ['workflow security', 'skipped'], ['alert rules', 'skipped'], ['kubernetes manifests', 'skipped'], ['cloudformation', 'skipped'],
    ['no validator', 'skipped'], ['no validator', 'skipped'],
    ['dockerfile lint', 'skipped'], ['shell', 'skipped'], ['helm', 'skipped'], ['compose', 'skipped'], ['docker build', 'skipped'], ['terraform', 'skipped'],
  ]);
  assert.match(out.checks[0].note, /actionlint is not installed \(brew install actionlint\)/);
  assert.match(out.checks.at(-1).note, /neither terraform nor tofu/);
});

test('with --trusted every installed validator runs on what it reads, outside git too, and nothing deploys, applies or pushes', () => {
  const { bin, calls } = fakes(['actionlint', 'zizmor', 'promtool', 'kubeconform', 'cfn-lint', 'hadolint', 'shellcheck', 'helm', 'docker', 'terraform']);
  const { code, out } = ops(repo(SAMPLE), ['check', '--trusted'], { bin });
  assert.equal(code, 0, JSON.stringify(out));
  assert.equal(out.failed, 0);
  // Only the two formats with no validator here are skipped, each named.
  assert.deepEqual(out.checks.filter((c) => c.status === 'skipped').map((c) => c.target).sort(), ['.gitlab-ci.yml', 'k8s/kustomization.yaml']);
  const log = calls();
  for (const want of [
    'actionlint .github/workflows/ci.yml',
    'zizmor --offline --no-progress --min-severity=medium .github/workflows/ci.yml',
    'promtool check rules --lint=all --lint-fatal ops/alerts.yml',
    'kubeconform -strict -ignore-missing-schemas -summary deploy/api.yaml',
    'cfn-lint cfn/stack.yaml',
    'hadolint Dockerfile api/Containerfile.prod',
    'shellcheck --severity=warning scripts/deploy.sh',
    'helm lint charts/app',
    'docker compose -f compose.yaml config --quiet',
    'docker build --quiet -f Dockerfile .',
    'docker build --quiet -f api/Containerfile.prod api',
    'terraform fmt -check -diff',
    'terraform init -backend=false -input=false -no-color',
    'terraform validate -no-color',
  ]) assert.ok(log.includes(want), `${want} not in:\n${log.join('\n')}`);
  assert.ok(!log.some((l) => /node_modules|notes\.txt|templates\/svc|kustomization|gitlab-ci|app\.json|patch|\.template|loki/.test(l)), 'a vendored, template or unvalidated file was checked');
  assert.ok(!log.some((l) => /(^| )(apply|destroy|plan|push|deploy|-t|--tag)( |$)/.test(l.replace('scripts/deploy.sh', ''))), log.join('\n'));
});

test('a failing check fails the run with its output; tofu stands in for terraform; without --trusted no repo code runs; a stopped daemon skips the build', () => {
  const { bin } = fakes(['hadolint', 'docker', 'tofu', 'cfn-lint']);
  const root = repo({ 'bad.Dockerfile': 'FROM scratch\n', 'bad/main.tf': '', 'ok/main.tf': '', 'stack.yaml': 'AWSTemplateFormatVersion: "2010-09-09"\n' });
  const { code, out } = ops(root, ['check', '--trusted'], { bin });
  assert.equal(code, 1);
  const by = Object.fromEntries(out.checks.map((c) => [`${c.check} ${c.target}`, c]));
  assert.equal(by['dockerfile lint bad.Dockerfile'].status, 'fail');
  assert.match(by['dockerfile lint bad.Dockerfile'].output, /problem in a bad file/);
  assert.equal(by['terraform fmt bad'].status, 'fail');
  assert.equal(by['terraform fmt bad'].tool, 'tofu');
  assert.equal(by['terraform validate ok'].status, 'pass');
  assert.equal(by['cloudformation stack.yaml'].status, 'pass');

  // Untrusted (the default): the Dockerfile's RUN steps, Terraform's provider binaries and cfn-lint (which loads Python
  // rules a repo's .cfnlintrc names) never run; lint and fmt still do.
  const fresh = fakes(['hadolint', 'docker', 'tofu', 'cfn-lint']);
  const plain = ops(root, ['check'], { bin: fresh.bin });
  const plainBy = Object.fromEntries(plain.out.checks.map((c) => [`${c.check} ${c.target}`, c]));
  assert.equal(plainBy['docker build bad.Dockerfile'].status, 'skipped');
  assert.match(plainBy['docker build bad.Dockerfile'].note, /--trusted/);
  assert.equal(plainBy['terraform fmt ok'].status, 'pass');
  assert.equal(plainBy['terraform validate ok'].status, 'skipped');
  assert.equal(plainBy['cloudformation stack.yaml'].status, 'skipped');
  assert.match(plainBy['cloudformation stack.yaml'].note, /\.cfnlintrc.*--trusted/);
  assert.ok(!fresh.calls().some((l) => /^(docker build|tofu init|tofu validate|cfn-lint)/.test(l)), fresh.calls().join('\n'));
  assert.equal(ops(root, ['check', '--trusted'], { bin, env: { DOCKER_DOWN: '1' } }).out.checks.find((c) => c.check === 'docker build').note, 'the docker daemon is not running');
});

test('--changed checks only what the branch changed since main: committed, uncommitted and untracked, not deleted', () => {
  const { bin, calls } = fakes(['actionlint', 'shellcheck']);
  const root = repo({ '.github/workflows/a.yml': 'on: push\n', '.github/workflows/b.yml': 'on: push\n', 'old.sh': 'echo\n', 'keep.sh': 'echo\n' });
  g(root, 'init', '-q', '-b', 'main');
  g(root, 'add', '.');
  g(root, 'commit', '-qm', 'base');
  g(root, 'switch', '-qc', 'feat/x');
  writeFileSync(join(root, '.github/workflows/a.yml'), 'on: [push]\n');
  g(root, 'commit', '-qam', 'change a');
  g(root, 'rm', '-q', 'old.sh');
  writeFileSync(join(root, 'new.sh'), 'echo\n');

  const { code, out } = ops(root, ['check', '--changed'], { bin });
  assert.equal(code, 0, JSON.stringify(out));
  assert.equal(out.changedSince, 'main');
  assert.deepEqual(calls(), ['actionlint .github/workflows/a.yml', 'shellcheck --severity=warning new.sh']);

  g(root, 'add', '-A');
  g(root, 'commit', '-qm', 'rest');
  assert.match(ops(root, ['check', '--changed', '--base', 'HEAD'], { bin }).out.note, /no ops files changed since HEAD/);
  const bare = ops(repo({ 'x.sh': '' }), ['check', '--changed'], { bin });
  assert.equal(bare.code, 2);
  assert.match(bare.out.message, /--changed/);
  assert.match(ops(root, ['check', '--base', 'main'], { bin }).out.message, /--base goes with --changed/);
  assert.match(ops(root, ['check', '--changed', '--base=--output=x'], { bin }).out.message, /not an option/);
});

test('--changed picks its base like dev does (#1122): a branch cut from develop is measured against develop; lib/base.mjs is dev\'s byte for byte', () => {
  assert.equal(readFileSync(join(PLUGIN, 'scripts', 'lib', 'base.mjs'), 'utf8'), readFileSync(join(ROOT, 'plugins', 'dev', 'scripts', 'lib', 'base.mjs'), 'utf8'));
  const { bin, calls } = fakes(['shellcheck']);
  const root = repo({ 'keep.sh': 'echo\n' });
  g(root, 'init', '-q', '-b', 'main');
  g(root, 'add', '.');
  g(root, 'commit', '-qm', 'base');
  g(root, 'switch', '-qc', 'develop');
  writeFileSync(join(root, 'dev-work.sh'), 'echo\n');
  g(root, 'add', '.');
  g(root, 'commit', '-qm', 'develop work');
  g(root, 'switch', '-qc', 'feat/y');
  writeFileSync(join(root, 'mine.sh'), 'echo\n');
  g(root, 'add', '.');
  g(root, 'commit', '-qm', 'mine');
  const { code, out } = ops(root, ['check', '--changed'], { bin });
  assert.equal(code, 0, JSON.stringify(out));
  assert.equal(out.changedSince, 'develop');
  assert.deepEqual(calls(), ['shellcheck --severity=warning mine.sh']);
});

test('--changed reaches a folder target through any file inside it; a name starting with "-" goes as ./name', () => {
  const { bin, calls } = fakes(['helm', 'terraform', 'docker', 'hadolint', 'shellcheck']);
  const root = repo({
    'charts/app/Chart.yaml': 'name: app\n', 'charts/app/templates/deploy.yaml': 'a\n', 'charts/other/Chart.yaml': 'name: o\n',
    'infra/main.tf': '', 'infra/prod.tfvars': 'a = 1\n', 'net/main.tf': '',
    'api/Dockerfile': 'FROM scratch\n', 'api/src/app.js': '1\n', 'web/Dockerfile': 'FROM scratch\n',
    '-rf.sh': 'echo\n',
  });
  g(root, 'init', '-q');
  g(root, 'add', '.');
  g(root, 'commit', '-qm', 'base');
  g(root, 'switch', '-qc', 'feat/x');
  for (const f of ['charts/app/templates/deploy.yaml', 'infra/prod.tfvars', 'api/src/app.js', '-rf.sh']) writeFileSync(join(root, f), 'changed\n');

  const { code, out } = ops(root, ['check', '--changed', '--trusted'], { bin });
  assert.equal(code, 0, JSON.stringify(out));
  assert.deepEqual(out.checks.map((c) => `${c.check} ${c.target}`), ['shell ./-rf.sh', 'helm charts/app', 'docker build api/Dockerfile', 'terraform validate infra']);
  assert.equal(out.found.builds, 1, 'the build context changed, so it builds; its unchanged Dockerfile is not linted');
  const log = calls();
  assert.ok(log.includes('shellcheck --severity=warning ./-rf.sh'), log.join('\n'));
  assert.ok(!log.some((l) => /charts\/other|net|web/.test(l)), log.join('\n'));

  // --root a subfolder: git diff names files from the repo top, so they are read relative to that folder.
  const sub = ops(root, ['check', '--changed', '--trusted', '--root', 'infra'], { bin });
  assert.deepEqual(sub.out.checks.map((c) => `${c.check} ${c.target}`), ['terraform validate .'], JSON.stringify(sub.out));
  // A tracked file deleted in the tree (not git rm) is not handed to a tool.
  rmSync(join(root, 'web/Dockerfile'));
  const full = ops(root, ['check'], { bin });
  assert.equal(full.code, 0, JSON.stringify(full.out));
  assert.ok(!calls().some((l) => l.includes("web/Dockerfile")), calls().join("\n"));
});

test('--changed: a branch that only deletes a .tf, a chart template or a COPY source still checks its module, chart and build', () => {
  const { bin, calls } = fakes(['helm', 'terraform', 'docker', 'shellcheck']);
  const root = repo({
    'mod/a.tf': '', 'mod/b.tf': '', 'charts/app/Chart.yaml': 'name: app\n', 'charts/app/templates/old.yaml': 'a\n',
    'api/Dockerfile': 'FROM scratch\n', 'api/src/gone.js': '1\n', 'gone.sh': 'echo\n',
  });
  g(root, 'init', '-q', '-b', 'main');
  g(root, 'add', '.');
  g(root, 'commit', '-qm', 'base');
  g(root, 'switch', '-qc', 'feat/x');
  g(root, 'rm', '-q', 'mod/b.tf', 'charts/app/templates/old.yaml', 'api/src/gone.js', 'gone.sh');
  g(root, 'commit', '-qm', 'delete');
  const { code, out } = ops(root, ['check', '--changed', '--trusted'], { bin });
  assert.equal(code, 0, JSON.stringify(out));
  assert.deepEqual(out.checks.map((c) => `${c.check} ${c.target}`), ['helm charts/app', 'docker build api/Dockerfile', 'terraform validate mod']);
  assert.ok(!calls().some((l) => /gone|b\.tf|old\.yaml/.test(l)), 'a deleted file reached a tool:\n' + calls().join('\n'));
});

test('gh actions-lock --verify-local runs when the lockfile exists and a workflow or the lock changed; missing extension is named', () => {
  const { bin, calls } = fakes(['gh']);
  const root = repo({ '.github/workflows/ci.yml': 'on: push\n', '.github/workflows/actions.lock': '{}\n', 'a.sh': 'echo\n' });
  const { code, out } = ops(root, ['check'], { bin });
  assert.equal(code, 0, JSON.stringify(out));
  const lock = out.checks.find((c) => c.check === 'actions lock');
  assert.deepEqual([lock.status, lock.target], ['pass', '.github/workflows/actions.lock']);
  assert.match(lock.note, /coverage only; gh actions-lock --verify in CI/);
  assert.ok(calls().includes('gh actions-lock --verify-local'), calls().join('\n'));
  // Never a mode that writes, re-resolves or calls GitHub.
  assert.ok(!calls().some((l) => /--verify( |$)|--relock|--accept-moved|--no-fix/.test(l)), calls().join('\n'));

  // gh present, extension missing: named with how to get it.
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\n[ "$1" = "--version" ] && exit 0\necho "unknown command for gh"; exit 1\n');
  const none = ops(root, ['check'], { bin });
  assert.equal(none.code, 0);
  assert.match(none.out.checks.find((c) => c.check === 'actions lock').note, /gh extension install github\/gh-actions-lock/);
});

test('--changed checks the actions lock only when the lock or a workflow changed', () => {
  const { bin } = fakes(['gh']);
  const root = repo({ '.github/workflows/ci.yml': 'on: push\n', '.github/workflows/actions.lock': '{}\n', 'a.sh': 'echo\n' });
  g(root, 'init', '-q', '-b', 'main');
  g(root, 'add', '.');
  g(root, 'commit', '-qm', 'base');
  writeFileSync(join(root, 'a.sh'), 'echo 2\n');
  assert.equal(ops(root, ['check', '--changed'], { bin }).out.checks.some((c) => c.check === 'actions lock'), false);
  writeFileSync(join(root, '.github/workflows/ci.yml'), 'on: [push]\n');
  assert.equal(ops(root, ['check', '--changed'], { bin }).out.checks.some((c) => c.check === 'actions lock'), true);
});

test('--changed checks the actions lock when only a local action under .github/actions changed', () => {
  const { bin } = fakes(['gh']);
  const root = repo({ '.github/workflows/ci.yml': 'on: push\n', '.github/workflows/actions.lock': '{}\n', '.github/actions/setup/action.yml': 'runs: {}\n' });
  g(root, 'init', '-q', '-b', 'main');
  g(root, 'add', '.');
  g(root, 'commit', '-qm', 'base');
  writeFileSync(join(root, '.github/actions/setup/action.yml'), 'runs: { using: composite }\n');
  assert.equal(ops(root, ['check', '--changed'], { bin }).out.checks.some((c) => c.check === 'actions lock'), true);
});

test('a failing alert rule file, manifest or workflow audit fails the run with its output', () => {
  const { bin } = fakes(['promtool', 'kubeconform', 'zizmor']);
  const root = repo({
    'bad-alerts.yml': 'groups:\n- name: x\n  rules:\n  - record: job:up:sum\n    expr: sum(up)\n',
    'bad-deploy.yaml': 'apiVersion: apps/v1\nkind: Deployment\n',
    '.github/workflows/bad.yml': 'on: pull_request_target\n',
  });
  const { code, out } = ops(root, ['check'], { bin });
  assert.equal(code, 1, JSON.stringify(out));
  assert.deepEqual(out.checks.map((c) => [c.check, c.status]), [['workflows', 'skipped'], ['workflow security', 'fail'], ['alert rules', 'fail'], ['kubernetes manifests', 'fail']]);
  for (const c of out.checks.filter((x) => x.status === 'fail')) assert.match(c.output, /problem in a bad file/);
});

test('a script whose #! names another shell (zsh, fish) is named and skipped; sh, bash (through env too) and no #! go to shellcheck', () => {
  const { bin, calls } = fakes(['shellcheck']);
  const root = repo({ 'a.sh': '#!/usr/bin/env bash\necho\n', 'b.sh': 'echo\n', 'c.sh': '#!/bin/sh\n', 'z.sh': '#!/bin/zsh\nsetopt x\n', 'f.sh': '#!/usr/bin/env -S fish -l\n' });
  const { code, out } = ops(root, ['check'], { bin });
  assert.equal(code, 0, JSON.stringify(out));
  assert.deepEqual(calls(), ['shellcheck --severity=warning a.sh b.sh c.sh']);
  const skipped = out.checks.filter((c) => c.status === 'skipped').map((c) => [c.target, c.note]);
  assert.deepEqual(skipped, [['f.sh', 'a fish script: shellcheck reads only sh, bash, dash and ksh'], ['z.sh', 'a zsh script: shellcheck reads only sh, bash, dash and ksh']]);
});

test('a hung tool fails its check at the timeout instead of hanging the run', () => {
  const { bin } = fakes(['shellcheck']);
  // exec, so the timeout's kill reaches the sleep itself.
  writeFileSync(join(bin, 'shellcheck'), '#!/bin/sh\n[ "$1" = "--version" ] && exit 0\nexec /bin/sleep 20\n');
  const started = Date.now();
  const { code, out } = ops(repo({ 'a.sh': 'echo\n' }), ['check'], { bin, env: { OPS_TIMEOUT_SECONDS: '1' } });
  assert.equal(code, 1, JSON.stringify(out));
  assert.equal(out.checks[0].status, 'fail');
  assert.match(out.checks[0].output, /timed out after 1s/);
  assert.ok(Date.now() - started < 15_000, 'the run waited for the tool');
});

test('a symlinked ops file is named and skipped, never handed to a tool or built: it can point outside the repo', () => {
  const { bin, calls } = fakes(['shellcheck', 'hadolint', 'docker']);
  const outside = repo({ 'secret.sh': 'echo\n', 'Dockerfile': 'FROM scratch\n' });
  const root = repo({ 'ok.sh': 'echo\n' });
  symlinkSync(join(outside, 'secret.sh'), join(root, 'linked.sh'));
  symlinkSync(join(outside, 'Dockerfile'), join(root, 'Dockerfile'));
  g(root, 'init', '-q');
  g(root, 'add', '.');
  for (const r of [ops(root, ['check', '--trusted'], { bin }), ops(root, ['check', '--trusted', '--root', '.'], { bin, env: { GIT_DIR: '/nonexistent' } })]) {
    assert.equal(r.code, 0, JSON.stringify(r.out));
    assert.deepEqual(r.out.checks.filter((c) => c.check === 'symlink').map((c) => c.target).sort(), ['Dockerfile', 'linked.sh']);
    assert.match(r.out.checks.find((c) => c.check === 'symlink').note, /can point outside the repo/);
  }
  assert.ok(!calls().some((l) => /linked|Dockerfile|docker build/.test(l)), calls().join('\n'));
  assert.ok(calls().includes('shellcheck --severity=warning ok.sh'), calls().join('\n'));
});

test('budget: 99.9% over 30 days is 43.2 bad minutes, and the 14.4/6/1 burn-rate tiers with their error rates', () => {
  const b = budget(99.9);
  assert.equal(b.allowedBadMinutes, 43.2);
  assert.equal(b.allowedBadPerMillion, 1000);
  assert.deepEqual(b.alerts.map((a) => [a.severity, a.longWindow, a.shortWindow, a.burnRate, a.budgetSpent, a.errorRateAbove]), [
    ['page', '1h', '5m', 14.4, '2%', '1.44%'],
    ['page', '6h', '30m', 6, '5%', '0.6%'],
    ['ticket', '3d', '6h', 1, '10%', '0.1%'],
  ]);
  // A 28-day window scales the page rates so each still spends its share; the 3-day ticket's 0.93 would fire with the
  // SLO on track, so it is raised to 1 (the pace that empties the budget at the window's end) and named.
  const b28 = budget(99.95, 28);
  assert.deepEqual(b28.alerts.map((a) => [a.longWindow, a.burnRate, a.budgetSpent]), [['1h', 13.44, '2%'], ['6h', 5.6, '5%'], ['3d', 1, '10.71%']]);
  assert.equal(b28.note, 'raised 3d (burn rate 0.9333) to 1: a burn rate below 1 fires while the SLO is on track');
  assert.equal(b.note, undefined);
  // Short windows: a page tier below 1 goes (days 1: 0.48 and 0.2); the ticket stays at 1 once its 3 days fit in the
  // window (3 and 4 days), and goes when they do not; the 1h page comes in at 3 days (1.44), the 6h at 5 (1).
  assert.deepEqual([1, 2, 3, 4, 5].map((d) => budget(99, d).alerts.map((a) => `${a.longWindow} ${a.burnRate}`)),
    [[], [], ['1h 1.44', '3d 1'], ['1h 1.92', '3d 1'], ['1h 2.4', '6h 1', '3d 1']]);
  assert.match(budget(99, 1).note, /^dropped 1h \(burn rate 0\.48\); dropped 6h \(burn rate 0\.2\); dropped 3d/);
  assert.match(budget(99, 4).note, /dropped 6h \(burn rate 0\.8\); raised 3d \(burn rate 0\.1333\) to 1/);
  // At 95% the 1h tier would need a 72% error rate; at 90% it would need over 100%, so it can never fire.
  assert.deepEqual(budget(90).alerts.map((a) => a.errorRateAbove), ['never (it would need over 100%)', '60%', '10%']);
  for (const bad of [0, 100, -1, Number.NaN]) assert.throws(() => budget(bad), /--slo must be/);
  assert.throws(() => budget(99.9, 0), /--days/);
  const cli = ops(tempDir(), ['budget', '--slo', 'x'], {});
  assert.equal(cli.code, 2);
  assert.match(cli.out.message, /--slo must be/);
});

test('a check leaves the module as it was: providers go to a temp dir, a lock file it made is removed, one already there is read-only', () => {
  const { bin, calls } = fakes(['terraform', 'docker']);
  const root = repo({ 'new/main.tf': '', 'kept/main.tf': '', 'kept/.terraform.lock.hcl': 'orig\n', 'needs-root/Dockerfile': 'FROM scratch\n' });
  const { code, out } = ops(root, ['check', '--trusted'], { bin });
  assert.equal(code, 0, JSON.stringify(out));
  assert.equal(existsSync(join(root, 'new/.terraform.lock.hcl')), false, 'the lock file init made is removed');
  assert.equal(readFileSync(join(root, 'kept/.terraform.lock.hcl'), 'utf8'), 'orig\n');
  assert.ok(!existsSync(join(root, 'new/.terraform')) && !existsSync(join(root, 'kept/.terraform')), 'providers stay out of the module');
  assert.ok(calls().includes('terraform init -backend=false -input=false -no-color -lockfile=readonly'), calls().join('\n'));
  assert.ok(calls().includes('terraform init -backend=false -input=false -no-color'), calls().join('\n'));
  // docker/Dockerfile built from the repo top: its own folder fails as the context, the root passes.
  const build = out.checks.find((c) => c.check === 'docker build');
  assert.equal(build.status, 'pass');
  assert.match(build.note, /^failed with context needs-root \(COPY failed: file not found in build context\), passed with context \.$/);
});

test('onscope reads the role file: the skill, the rules, a blocking done-check on changed files, seven review questions', () => {
  const file = JSON.parse(readFileSync(join(PLUGIN, 'onscope-role.json'), 'utf8'));
  const r = readRole({ id: 'dev-ops@onscope', dir: PLUGIN, version: '0.1.0', file });
  assert.deepEqual(r.notes, []);
  assert.equal(r.role, 'dev-ops');
  assert.deepEqual(r.brief.skills, ['dev-ops:dev-ops']);
  assert.match(r.brief.rules, /\[อนุมัติ\]/);
  assert.equal(r.doneCheck.blocks, true);
  assert.match(r.doneCheck.run, /scripts\/ops\.mjs['"]? check --changed --trusted$/);
  assert.equal(r.review.questions.length, 7);
  assert.ok(r.review.questions.some((q) => /^Data scripts:/.test(q)), 'the one-off data-script question (#922)');
});

test('the skill: short, names the production and money gate, and every reference it routes to exists and points to the dated research', () => {
  const skill = readFileSync(join(PLUGIN, 'skills', 'dev-ops', 'SKILL.md'), 'utf8');
  const { fm } = frontmatter(skill);
  assert.equal(fm.name, 'dev-ops');
  const { description } = fm;
  assert.ok(description.length <= 1024, `description is ${description.length} chars`);
  assert.ok(skill.split('\n').length <= 80, 'SKILL.md stays short; depth goes in references/');
  assert.match(skill, /## The gate: production and money wait for the owner/);
  assert.match(skill, /FULL CONTROL <project>/);
  const refs = [...skill.matchAll(/\]\((references\/[\w-]+\.md)\)/g)].map((m) => m[1]);
  assert.equal(new Set(refs).size, 7);
  // research.test.mjs checks each practice's tag and date; here each reference points to research.md.
  for (const ref of refs.filter((r) => r !== 'references/research.md')) {
    const body = readFileSync(join(PLUGIN, 'skills', 'dev-ops', ref), 'utf8');
    assert.match(body, /\]\(research\.md\)/, `${ref} does not point to research.md`);
  }
  for (const f of ['LICENSE', 'CREDITS.md', 'README.md']) assert.ok(existsSync(join(PLUGIN, f)), f);
  assert.equal(JSON.parse(readFileSync(join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8')).name, 'dev-ops');
});

// A docker stand-in that builds only from a context listed in GOOD, and logs each build's arguments.
function pickyDocker() {
  const { bin, calls } = fakes([]);
  writeFileSync(join(bin, 'docker'), `#!/bin/sh
echo "docker $*" >> "${join(bin, 'calls.log')}"
[ "$1" = build ] || exit 0
for last; do :; done
for c in $GOOD; do [ "$c" = "$last" ] && exit 0; done
echo "COPY failed from $last: /lib: not found"
exit 1
`);
  chmodSync(join(bin, 'docker'), 0o755);
  return { bin, builds: () => calls().filter((l) => l.startsWith('docker build')).map((l) => l.split(' ').at(-1)) };
}

const NESTED = {
  'services/api/server/Dockerfile': 'FROM scratch\nCOPY --from=build /out /out\nCOPY server/ server/\nCOPY ["lib/a*.ts", "lib/"]\n',
  'services/api/server/main.ts': '1\n', 'services/api/lib/a.ts': '1\n', 'services/api/notes.ts': '1\n', 'other.sh': 'echo\n',
};

test('docker build tries each folder from the Dockerfile up to the root, nearest first, and a failure lists them (#1442)', () => {
  const { bin, builds } = pickyDocker();
  const root = repo(NESTED);
  let r = ops(root, ['check', '--trusted'], { bin, env: { GOOD: 'services/api' } });
  let build = r.out.checks.find((c) => c.check === 'docker build');
  assert.equal(build.status, 'pass');
  assert.equal(build.note, 'failed with context services/api/server (COPY failed from services/api/server: /lib: not found), passed with context services/api');
  assert.deepEqual(builds(), ['services/api/server', 'services/api']);

  const none = pickyDocker();
  r = ops(root, ['check', '--trusted'], { bin: none.bin });
  build = r.out.checks.find((c) => c.check === 'docker build');
  assert.equal(r.code, 1);
  assert.equal(build.status, 'fail');
  assert.equal(build.note, 'contexts tried: services/api/server, services/api, services, .');
  for (const c of ['services/api/server', 'services/api', 'services', '.']) assert.ok(build.output.includes(`from ${c}:`), build.output);

  // --root inside the repo: nothing above it is ever a context.
  const inner = pickyDocker();
  ops(root, ['check', '--trusted', '--root', 'services/api'], { bin: inner.bin });
  assert.deepEqual(inner.builds(), ['server', '.']);
});

test('--changed selects a build when a file the context above the Dockerfile copies changed (#1442)', () => {
  const run = (change) => {
    const { bin, builds } = pickyDocker();
    const root = repo(NESTED);
    g(root, 'init', '-q', '-b', 'main');
    g(root, 'add', '.');
    g(root, 'commit', '-qm', 'base');
    g(root, 'switch', '-qc', 'feat/x');
    change(root);
    const r = ops(root, ['check', '--changed', '--trusted'], { bin, env: { GOOD: 'services/api' } });
    return { built: builds().length > 0, r };
  };
  assert.ok(run((d) => writeFileSync(join(d, 'services/api/lib/a.ts'), '2\n')).built, 'a copied file outside the Dockerfile folder');
  assert.ok(run((d) => rmSync(join(d, 'services/api/lib/a.ts'))).built, 'a deleted copy source');
  assert.ok(run((d) => { g(d, 'rm', '-q', 'services/api/lib/a.ts'); g(d, 'commit', '-qm', 'gone'); }).built, 'a committed delete of a copy source');
  assert.ok(run((d) => writeFileSync(join(d, 'services/api/.dockerignore'), 'lib\n')).built, 'the context\'s .dockerignore');
  assert.ok(!run((d) => writeFileSync(join(d, 'services/api/notes.ts'), '2\n')).built, 'a file the image does not copy');
  assert.ok(!run((d) => writeFileSync(join(d, 'other.sh'), 'echo 2\n')).built, 'a file outside the context');
});

test('--changed still builds a Dockerfile in a folder whose name starts with "-"', () => {
  const { bin, builds } = pickyDocker();
  const root = repo({ '-x/Dockerfile': 'FROM scratch\n', '-x/a': '1\n' });
  g(root, 'init', '-q', '-b', 'main');
  g(root, 'add', '.');
  g(root, 'commit', '-qm', 'base');
  g(root, 'switch', '-qc', 'feat/x');
  writeFileSync(join(root, '-x/a'), '2\n');
  ops(root, ['check', '--changed', '--trusted'], { bin, env: { GOOD: './-x' } });
  assert.deepEqual(builds(), ['./-x']);
});

test('--changed: a COPY source moved away, or one with [ ] in its name, selects the build', () => {
  const run = (files, change) => {
    const { bin, builds } = pickyDocker();
    const root = repo(files);
    g(root, 'init', '-q', '-b', 'main');
    g(root, 'add', '.');
    g(root, 'commit', '-qm', 'base');
    g(root, 'switch', '-qc', 'feat/x');
    change(root);
    const r = ops(root, ['check', '--changed', '--trusted'], { bin, env: { GOOD: 'api' } });
    assert.equal(r.code, 0, r.stderr || JSON.stringify(r.out));
    return builds().length > 0;
  };
  const moved = { 'api/server/Dockerfile': 'FROM scratch\nCOPY server/ s/\nCOPY lib/a.ts lib/\n', 'api/lib/a.ts': 'export const a = 1;\n' };
  assert.ok(run(moved, (d) => g(d, 'mv', 'api/lib/a.ts', 'api/b.ts')), 'moved away');
  for (const name of ['[id]', '[user-id]']) {
    const files = { 'api/server/Dockerfile': `FROM scratch\nCOPY server/ s/\nCOPY ["app/${name}/", "./x/"]\n`, [`api/app/${name}/p.ts`]: '1\n' };
    assert.ok(run(files, (d) => writeFileSync(join(d, `api/app/${name}/p.ts`), '2\n')), name);
  }
  const range = { 'api/server/Dockerfile': 'FROM scratch\nCOPY server/ s/\nCOPY lib/v[0-9].ts lib/\n', 'api/lib/v1.ts': '1\n' };
  assert.ok(run(range, (d) => writeFileSync(join(d, 'api/lib/v1.ts'), '2\n')), 'a character class still matches');
});

test('a build that times out is not tried again in the folders above', () => {
  const { bin, calls } = fakes([]);
  writeFileSync(join(bin, 'docker'), `#!/bin/sh\necho "docker $*" >> "${join(bin, 'calls.log')}"\n[ "$1" = build ] && exec /bin/sleep 20\nexit 0\n`);
  chmodSync(join(bin, 'docker'), 0o755);
  const r = ops(repo({ 'a/b/Dockerfile': 'FROM scratch\n' }), ['check', '--trusted'], { bin, env: { OPS_TIMEOUT_SECONDS: '1' } });
  assert.equal(r.code, 1, r.stderr);
  assert.equal(calls().filter((l) => l.startsWith('docker build')).length, 1, calls().join('\n'));
});

test('--changed: ** in a COPY source matches any depth, none included', () => {
  const files = {
    'api/server/Dockerfile': 'FROM scratch\nCOPY server/ s/\nCOPY --parents lib/**/*.ts ./\n',
    'api/lib/a.ts': '1\n', 'api/lib/x/a.ts': '1\n', 'api/lib/x/y/a.ts': '1\n', 'api/other/a.ts': '1\n',
  };
  for (const [file, selected] of [['api/lib/a.ts', true], ['api/lib/x/a.ts', true], ['api/lib/x/y/a.ts', true], ['api/other/a.ts', false]]) {
    const { bin, builds } = pickyDocker();
    const root = repo(files);
    g(root, 'init', '-q', '-b', 'main');
    g(root, 'add', '.');
    g(root, 'commit', '-qm', 'base');
    g(root, 'switch', '-qc', 'feat/x');
    writeFileSync(join(root, file), '2\n');
    ops(root, ['check', '--changed', '--trusted'], { bin, env: { GOOD: 'api' } });
    assert.equal(builds().length > 0, selected, file);
  }
});

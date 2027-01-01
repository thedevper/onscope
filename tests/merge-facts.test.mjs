// What a merge's go reads as facts (scripts/lib/merge-facts.mjs): the files whose change is the owner's, and a commit's checks.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ownerFiles, readChecks, requiredChecks } from '../scripts/lib/merge-facts.mjs';

// A check run as GitHub gives it.
const run = (name, conclusion, o = {}) => ({ id: 1, name, status: 'completed', conclusion, app: { id: 15368, slug: 'github-actions' }, check_suite: { id: 5 }, ...o });

test('data, infrastructure, deploy config, the pinned files and the owner\'s globs are the owner\'s', () => {
  const d = { owner: ['src/billing/**', '*.lock', '**/keys?.(a)', 'lib/*.ts'], files: ['scripts/back.mjs', 'ops'] };
  const own = ['db/migrations/001.js', 'prisma/schema.prisma', 'src/db/schema.ts', 'a/b.SQL', 'src/20240101-user-migration.ts', '.github/workflows/ci.yml', 'infra/main.tf', 'Dockerfile', 'api/Dockerfile.prod', 'docker-compose.dev.yml', 'vercel.json', 'amplify.yml', 'heroku.yml', 'apphosting.yaml', 'vercel.ts', 'web/sst.config.ts', 'fly.toml', 'app.yaml', 'k8s/x.yaml', '.env.production', 'scripts/deploy.sh', 'firestore.rules', '.gitattributes', 'src/billing/a/b.ts', 'src/billing/.hidden/x', 'SRC/Billing/c.ts', 'x.lock', 'keys1.(a)', 'deep/er/keys2.(a)', 'lib/a.ts', 'scripts/back.mjs', 'ops/a.txt', '.npmrc', '.NPMRC', 'Pnpm-Workspace.yaml', 'Scripts/back.mjs', 'OPS/a.txt', 'Package.json', '.env', '.env.example.local'];
  assert.deepEqual(ownerFiles(own, d), own);
  assert.deepEqual(ownerFiles(['src/app.ts', 'src/components/charts/bar.tsx', 'README.md', 'src/apple.json', 'package.json', '.env.example', 'api/.env.sample', '.env.template', 'tests/a.test.ts', 'src/billing.ts', 'sub/x.lock', 'lib/a/b.ts', 'keys12.(a)'], d), []);
});

test('edge function code and tests are no data files by their path alone; any doubt stays the owner\'s', () => {
  const none = { owner: [], files: [] };
  const code = ['supabase/functions/pay/index.ts', 'apps/x/supabase/functions/_shared/db.js', 'tests/user-migration.test.ts', 'src/migration-banner.spec.tsx', 'tests/migrations/runs.test.ts', 'tests/db/schema.ts', '__tests__/migration.js'];
  assert.deepEqual(ownerFiles(code, none), []);
  const data = ['supabase/config.toml', 'supabase/functions/deno.json', 'supabase/functions/import_map.json', 'supabase/functions/pay/.env', 'supabase/functions/pay/seed.sql', 'supabase/functions/migrations/1.ts', 'supabase/functions/pay/user-migration.ts', 'supabase/seed.ts', 'prisma/supabase/functions/x.ts',
    'tests/fixtures/a.sql', 'tests/migration.sql', 'a.test.sql', 'db/migrations/1.test.js', 'db/migrations/tests/1.js', 'db/migrations/tests/1.test.js', 'tests/migrations/1.js', 'src/user-migration.ts', 'latest/user-migration.ts', 'tests/migration.json', 'tests/deploy.test.ts'];
  assert.deepEqual(ownerFiles(data, none), data);
});
test('the required checks are read from protection and rulesets; a failed read is a throw, a plan with no rulesets is none', () => {
  const b = { protected: true, protection: { required_status_checks: { contexts: ['old', 'build'], checks: [{ context: 'build', app_id: 3 }] } } };
  const rules = [[{ type: 'deletion' }], [{ type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'e2e', integration_id: 4 }] } }]];
  const read = (r) => (path) => (path.includes('/rules/') ? r : b);
  assert.deepEqual(requiredChecks('a/b', 'main', 0, read(rules)), [{ name: 'old', app: null }, { name: 'build', app: 3 }, { name: 'e2e', app: 4 }]);
  assert.equal(requiredChecks('a/b', 'main', 0, read(undefined)).length, 2);
  assert.throws(() => requiredChecks('a/b', 'main', 0, () => ({})), /does not say/);
  assert.throws(() => requiredChecks('a/b', 'main', 0, read({ message: 'x' })), /no rules/);
});

test('every expected check is green on its newest run, no other is red or running, a user\'s own status proves nothing', () => {
  const H = 'h';
  const check = (runs, { expected = [{ name: 'build', app: 15368 }], statuses = [], flows = [{ check_suite_id: 5, workflow_id: 9, event: 'pull_request' }, { check_suite_id: 6, workflow_id: 9, event: 'pull_request' }, { check_suite_id: 7, workflow_id: 10, event: 'push' }] } = {}) => readChecks('a/b', H, expected, 0, (p) => (p.includes('actions/runs') ? [{ workflow_runs: flows }] : p.includes('check-runs') ? [{ check_runs: runs }] : [statuses])).problems.join(' | ');
  assert.equal(check([run('build', 'success')]), '');
  assert.match(check([]), /build is missing/);
  assert.match(check([run('build', 'success', { app: { id: 2, slug: 'other' } })]), /missing on this head from the app/);
  for (const c of ['failure', 'cancelled', 'skipped', 'neutral', 'timed_out', 'action_required']) assert.match(check([run('build', c)]), new RegExp(`build is ${c}`));
  assert.match(check([run('build', null, { status: 'in_progress' })]), /build is in_progress/);
  // A draft's skipped run, then the real one, of one workflow; and the other way round.
  assert.equal(check([run('build', 'success', { id: 2, check_suite: { id: 6 } }), run('build', 'skipped')]), '');
  assert.match(check([run('build', 'success'), run('build', 'failure', { id: 2, check_suite: { id: 6 } })]), /build is failure/);
  // A red run of another workflow is not hidden by a newer green one.
  assert.match(check([run('build', 'failure'), run('build', 'success', { id: 2, check_suite: { id: 7 } })]), /build is failure/);
  assert.match(check([run('build', 'success'), run('lint', 'failure', { id: 3 })]), /lint is failure/);
  assert.equal(check([run('build', 'success'), run('docs', 'skipped', { id: 3 })]), '');
  const st = (state, type, id = 1) => ({ id, context: 'host', state, creator: { type } });
  const host = { expected: [{ name: 'host', app: null }] };
  assert.equal(check([], { ...host, statuses: [st('success', 'Bot', 2), st('pending', 'Bot')] }), '');
  assert.match(check([], { ...host, statuses: [st('success', 'User')] }), /user account/);
  assert.match(check([run('build', 'success')], { statuses: [st('pending', 'Bot')] }), /host is pending/);
  // A user's status is no fact in the text, whatever its name says; a red one still counts.
  const named = (state) => readChecks('a/b', H, [], 0, (p) => (p.includes('actions/runs') ? [{ workflow_runs: [] }] : p.includes('check-runs') ? [{ check_runs: [run('build', 'success')] }] : [[{ ...st(state, 'User'), context: 'owner-approved-this-merge' }]]));
  assert.equal(named('success').text, 'build: success');
  assert.match(named('failure').problems.join(), /owner-approved-this-merge is failure/);
});

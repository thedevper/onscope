// dev-backend's scripts/backend.mjs: the repo's own checks in each ecosystem (check) and the migrations check
// (migrations), against throwaway repos. Go, Python, PHP and Rust tools are fakes on PATH that log their arguments.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { findEcosystems, goFailures, isMigration, migrationProblem, nodeManager } from '../../plugins/dev/scripts/backend.mjs';
import { outside, pmEnv } from '../../plugins/dev/scripts/lib/linked.mjs';
import { run, tempDir } from '../helpers.mjs';

const write = (dir, files) => {
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), body);
  }
  return dir;
};
const repo = (files = {}) => write(tempDir('onscope-dev-backend-'), files);
const node = (code) => `node -e ${JSON.stringify(code)}`;
const gitIn = (cwd) => (...a) => spawnSync('git', ['-c', 'user.email=test@example.test', '-c', 'user.name=test', ...a], { cwd, encoding: 'utf8' });

// Fake tools: each appends "<name> <args>" to log.txt, prints OUT_<name> (the tool's own report), exits 1 when its
// arguments match FAIL_<name>, else exits EXIT_<name> (0 when unset).
const fakes = (...names) => {
  const bin = tempDir('onscope-dev-backend-bin-');
  for (const n of names) {
    const v = n.replace(/\W/g, '_'); // OUT_golangci_lint: a shell variable name has no dash
    writeFileSync(join(bin, n), `#!/bin/sh\necho "${n} $*" >> "${bin}/log.txt"\n[ -n "$OUT_${v}" ] && printf '%b\\n' "$OUT_${v}"\ncase "$*" in *"$FAIL_${v}"*) [ -n "$FAIL_${v}" ] && { echo "${n} broke" >&2; exit 1; };; esac\nexit \${EXIT_${v}:-0}\n`);
    chmodSync(join(bin, n), 0o755);
  }
  return { bin, log: () => readFileSync(join(bin, 'log.txt'), 'utf8').trim().split('\n') };
};

const backend = (cwd, args, env = {}, bin) => {
  const home = tempDir('onscope-dev-backend-home-');
  const r = run('plugins/dev/scripts/backend.mjs', { args, cwd, env: { HOME: home, npm_config_cache: join(home, '.npm'), ...(bin ? { PATH: `${bin}:${process.env.PATH}` } : {}), ...env } });
  return { code: r.code, json: r.stdout ? JSON.parse(r.stdout) : null, stderr: r.stderr };
};

test('node: scripts found by name, run with CI=1 through the repo\'s package manager; a failing one fails with its tail', () => {
  const dir = repo({ 'package.json': JSON.stringify({ name: 'api', private: true, scripts: {
    lint: node("if (process.env.CI !== '1') process.exit(9)"),
    build: node("console.error('TS2322: Type string is not assignable'); process.exit(2)"),
    test: node("console.log('ok')"),
  } }) });
  const r = backend(dir, ['check']);
  assert.equal(r.code, 1, r.stderr);
  assert.equal(r.json.failed, 1);
  assert.deepEqual(r.json.missing, ['node:typecheck']);
  const by = Object.fromEntries(r.json.steps.map((s) => [`${s.ecosystem}:${s.step}`, s]));
  assert.equal(by['node:lint'].status, 'passed');
  assert.equal(by['node:build'].status, 'failed');
  assert.match(by['node:build'].tail, /TS2322/);
  assert.equal(by['node:test'].command, 'npm run test');
  assert.equal(by['migrations:reversible'].status, 'none');
  assert.equal(nodeManager(dir, { packageManager: 'pnpm@9.0.0' }), 'pnpm');
  writeFileSync(join(dir, 'bun.lock'), '');
  assert.equal(nodeManager(dir, {}), 'bun');
});

test('go: golangci-lint when configured, else go vet; then build and test; all pass exits 0', () => {
  const { bin, log } = fakes('go', 'golangci-lint');
  const dir = repo({ 'go.mod': 'module example.test/api\n\ngo 1.24\n' });
  let r = backend(dir, ['check'], { OUT_go: 'ok  \\texample.test/api\\t0.2s' }, bin);
  assert.equal(r.code, 0, JSON.stringify(r.json));
  assert.deepEqual(r.json.ecosystems, ['go']);
  assert.deepEqual(log(), ['go vet ./...', 'go build ./...', 'go test ./...']);
  writeFileSync(join(dir, '.golangci.yml'), 'version: "2"\n');
  r = backend(dir, ['check'], { FAIL_go: 'test' }, bin);
  assert.equal(r.code, 1);
  assert.equal(r.json.steps[0].command, 'golangci-lint run');
  assert.match(r.json.steps.find((s) => s.step === 'test').tail, /go broke/);
});

test('python: ruff, mypy and pytest from pyproject, through uv when uv.lock is there; Django falls back to manage.py test', () => {
  const { bin, log } = fakes('uv', 'python');
  const dir = repo({ 'pyproject.toml': '[tool.ruff]\nline-length = 100\n\n[tool.mypy]\nstrict = true\n\n[tool.pytest.ini_options]\naddopts = "-q"\n', 'uv.lock': '' });
  const r = backend(dir, ['check'], {}, bin);
  assert.equal(r.code, 0, JSON.stringify(r.json));
  assert.deepEqual(log(), ['uv run ruff check .', 'uv run mypy .', 'uv run pytest']);
  const django = repo({ 'pyproject.toml': '[project]\nname = "site"\n', 'manage.py': '' });
  assert.deepEqual(findEcosystems(django)[0].steps.map((s) => s.command?.join(' ') ?? null), [null, null, 'python manage.py test']);
});

test('python: requirements.txt plus a pytest marker (pytest.ini, conftest.py, tests folder) is a service and runs pytest; requirements.txt alone is not', () => {
  const { bin, log } = fakes('pytest', 'python');
  const jobs = repo({ 'services/jobs-py/requirements.txt': 'requests\n', 'services/jobs-py/pytest.ini': '[pytest]\n', 'services/jobs-py/unit_tests/test_x.py': 'def test_x():\n    assert True\n' });
  const r = backend(jobs, ['check', '--root', join(jobs, 'services/jobs-py')], {}, bin);
  assert.equal(r.code, 0, JSON.stringify(r.json));
  assert.deepEqual(log(), ['pytest']);
  for (const marker of ['pytest.ini', 'conftest.py', 'tests/test_x.py']) {
    const d = repo({ 'requirements.txt': 'requests\n', [marker]: '' });
    assert.deepEqual(findEcosystems(d)[0]?.steps.map((s) => s.command?.join(' ') ?? null), [null, null, 'pytest'], marker);
  }
  assert.deepEqual(findEcosystems(repo({ 'requirements.txt': 'requests\n' })), [], 'a requirements.txt alone says nothing about tests');
  const node = findEcosystems(repo({ 'package.json': '{}', 'requirements.txt': 'mkdocs\n', 'tests/e2e.spec.ts': '' }));
  assert.deepEqual(node.map((e) => e.ecosystem), ['node'], 'a tests folder with no .py file does not make a Node repo Python');
  assert.deepEqual(findEcosystems(repo({ 'requirements.txt': 'requests\n', test: '#!/bin/sh\n' })), [], 'a file named test is no folder');
});

test('php: composer scripts by name, a missing step named; rust: clippy with warnings as errors, build, test', () => {
  const { bin, log } = fakes('composer', 'cargo');
  const dir = repo({ 'composer.json': JSON.stringify({ scripts: { lint: 'pint --test', test: 'pest' } }), 'Cargo.toml': '[package]\nname = "api"\n' });
  const r = backend(dir, ['check'], { OUT_cargo: 'running 3 tests\\nrunning 0 tests' }, bin);
  assert.equal(r.code, 0, JSON.stringify(r.json));
  assert.deepEqual(r.json.ecosystems, ['php', 'rust']);
  assert.deepEqual(r.json.missing, ['php:typecheck']);
  assert.deepEqual(log(), ['composer run-script lint', 'composer run-script test', 'cargo clippy --all-targets -- -D warnings', 'cargo build', 'cargo test']);
});

test('go and rust: a test step that passes with no tests in it proves nothing and exits 3, like a missing one', () => {
  const { bin } = fakes('go', 'cargo');
  const go = repo({ 'go.mod': 'module example.test/api\n\ngo 1.24\n', 'main.go': 'package main\n\nfunc main() {}\n' });
  for (const out of ['?   \\texample.test/api\\t[no test files]', 'ok  \\texample.test/api\\t0.1s [no tests to run]']) {
    const r = backend(go, ['check'], { OUT_go: out }, bin);
    assert.equal(r.code, 3, JSON.stringify(r.json));
    assert.equal(r.json.ok, false);
    assert.match(r.json.message, /ran no tests: nothing proves the change/);
    assert.ok(r.json.missing.includes('go:test (ran no tests)'));
  }
  const rust = repo({ 'Cargo.toml': '[package]\nname = "api"\n' });
  assert.equal(backend(rust, ['check'], { OUT_cargo: 'running 0 tests\\n\\n   Doc-tests api\\nrunning 0 tests' }, bin).code, 3);
  assert.equal(backend(rust, ['check'], { OUT_cargo: 'running 0 tests\\nrunning 2 tests' }, bin).code, 0);
  // A failing step still says 1, not 3.
  assert.equal(backend(rust, ['check'], { OUT_cargo: 'running 0 tests', FAIL_cargo: 'clippy' }, bin).code, 1);
  // Output it does not recognise (a wrapper, a quiet flag) counts as tests run, never as none.
  assert.equal(backend(go, ['check'], {}, bin).code, 0);
  assert.equal(backend(rust, ['check'], {}, bin).code, 0);
});

test('python and php: pytest\'s exit 5, unittest\'s "Ran 0 tests" and PHPUnit\'s "No tests executed!" count as no tests', () => {
  const { bin } = fakes('pytest', 'python', 'composer');
  const py = repo({ 'pyproject.toml': '[tool.pytest.ini_options]\naddopts = "-q"\n' });
  const r = backend(py, ['check'], { EXIT_pytest: '5' }, bin);
  assert.equal(r.code, 3, JSON.stringify(r.json));
  assert.deepEqual(r.json.steps.find((x) => x.step === 'test'), { ...r.json.steps.find((x) => x.step === 'test'), status: 'passed', code: 5, tests: 0 });
  assert.equal(backend(py, ['check'], { EXIT_pytest: '1' }, bin).code, 1, 'any other failing exit is a failure');
  const django = repo({ 'pyproject.toml': '[project]\nname = "site"\n', 'manage.py': '' });
  assert.equal(backend(django, ['check'], { OUT_python: 'Ran 0 tests in 0.000s\n\nNO TESTS RAN' }, bin).code, 3);
  assert.equal(backend(django, ['check'], { OUT_python: 'Ran 4 tests in 0.010s\n\nOK' }, bin).code, 0);
  const php = repo({ 'composer.json': JSON.stringify({ scripts: { test: 'phpunit' } }) });
  assert.equal(backend(php, ['check'], { OUT_composer: 'No tests executed!' }, bin).code, 3);
  // node --test with no test files passes with "tests 0".
  const empty = repo({ 'package.json': JSON.stringify({ scripts: { test: 'node --test' } }) });
  assert.equal(backend(empty, ['check']).code, 3);
  write(empty, { 'a.test.mjs': "import { test } from 'node:test';\ntest('a', () => {});\n" });
  assert.equal(backend(empty, ['check']).code, 0);
});

test('a stack check does not automate exits 2 and says to run its checks by hand; its migrations are still checked', () => {
  const java = backend(repo({ 'pom.xml': '<project/>' }), ['check']);
  assert.equal(java.code, 2);
  assert.match(java.json.message, /stack not automated.*run the checks for this stack by hand, as the dev skill's references\/backend\.md lists, and report each one/);
  assert.equal(java.json.steps[0].status, 'none');
  const rails = backend(repo({ Gemfile: "source 'https://rubygems.org'\n", 'db/migrate/20261117_fill.rb': 'class Fill < ActiveRecord::Migration[8.0]\n  def up\n    execute "UPDATE t SET c = 1"\n  end\nend\n' }), ['check']);
  assert.equal(rails.code, 1, JSON.stringify(rails.json));
  assert.match(rails.json.steps[0].problems[0].problem, /def up with no def down/);
  assert.equal(rails.json.automated, false);
  assert.match(rails.json.message, /a migration has no way back.*run the checks for this stack by hand/);
});

test('a stack check does not automate beside one it does (Rails with a package.json for assets) exits 2 once the rest passes', () => {
  const pkg = JSON.stringify({ scripts: { test: 'true' } });
  const rails = backend(repo({ 'package.json': pkg, Gemfile: '', 'config/application.rb': '' }), ['check']);
  assert.equal(rails.code, 2, JSON.stringify(rails.json));
  assert.deepEqual(rails.json.manual, ['ruby']);
  assert.match(rails.json.message, /ruby not automated: run the checks for this stack by hand/);
  assert.equal(rails.json.steps.find((x) => x.step === 'test').status, 'passed', 'the automated part still ran');
  assert.equal(backend(repo({ 'package.json': pkg, 'build.gradle.kts': '' }), ['check']).code, 2);
  assert.equal(backend(repo({ 'package.json': pkg, 'Api.csproj': '' }), ['check']).code, 2);
  // A failure in the automated part still says 1.
  assert.equal(backend(repo({ 'package.json': JSON.stringify({ scripts: { test: 'exit 1' } }), 'mix.exs': '' }), ['check']).code, 1);
  // A Gemfile alone is tooling (fastlane), not a Ruby server.
  assert.equal(backend(repo({ 'package.json': pkg, Gemfile: '' }), ['check']).code, 0);
});

test('a tool that is not installed fails its step and says to install the repo\'s tools', () => {
  const dir = repo({ 'Cargo.toml': '[package]\nname = "api"\n' });
  const r = backend(dir, ['check'], { PATH: '/nonexistent' });
  assert.equal(r.code, 1);
  assert.match(r.json.steps[0].why, /cargo not found: install the repo's tools/);
});

test('check exits 2 with no project file, 1 with an unreadable one, 3 with no test step, 64 on a wrong command', () => {
  assert.equal(backend(repo(), ['check']).code, 2);
  const bad = backend(repo({ 'package.json': '{ nope' }), ['check']);
  assert.equal(bad.code, 1);
  assert.equal(bad.json.failed, 1);
  assert.match(bad.json.message, /package\.json cannot be read.*fix the file/);
  assert.equal(backend(repo({ 'composer.json': '' }), ['check']).code, 1);
  const none = backend(repo({ 'package.json': JSON.stringify({ scripts: { lint: 'true', test: 'echo "Error: no test specified" && exit 1' } }) }), ['check']);
  assert.equal(none.code, 3);
  assert.equal(none.json.failed, 0);
  assert.match(none.json.message, /no test step/);
  assert.equal(backend(repo(), ['deploy']).code, 64);
  assert.equal(backend(repo(), ['check', '--timeout', 'x']).code, 64);
});

test('migration paths: the tools\' folders count; tests, __init__ and vendored files do not', () => {
  for (const p of ['db/migrate/20261117_add_status.rb', 'database/migrations/2026_11_17_000000_add_status.php', 'app/migrations/0002_status.py', 'alembic/versions/ab12_status.py', 'prisma/migrations/20261117_status/migration.sql', 'drizzle/0001_status.sql', 'migrations/0001_status.up.sql', 'src/db/migration/V2__status.sql', 'migrations/20261117_status.ts']) assert.ok(isMigration(p), p);
  for (const p of ['app/migrations/__init__.py', 'migrations/status.test.ts', 'drizzle/meta/_journal.json', 'node_modules/x/migrations/1.js', 'src/migrate.ts', 'README.md']) assert.ok(!isMigration(p), p);
});

test('migration reversibility: each tool\'s down or reverse form passes, its absence is named, forward-only passes', () => {
  const none = () => false;
  const cases = [
    // [path, text, passes]
    ['m/1.up.sql', 'ALTER TABLE t ADD c int;', false],
    ['m/1.down.sql', 'ALTER TABLE t DROP c;', true],
    ['m/1.sql', '-- +goose Up\nALTER TABLE t ADD c int;\n-- +goose Down\nALTER TABLE t DROP c;\n', true],
    ['m/1.sql', '-- +goose Up\nALTER TABLE t ADD c int;\n-- +goose Down\n', false],
    ['m/1.sql', '-- migrate:up\nALTER TABLE t ADD c int;\n-- migrate:down\nALTER TABLE t DROP c;\n', true],
    ['prisma/migrations/1/migration.sql', 'ALTER TABLE t ADD c int;', false],
    ['prisma/migrations/1/migration.sql', '-- forward-only: drops a column nobody reads since v3\nALTER TABLE t DROP c;', true],
    ['a/versions/1.py', 'def upgrade():\n    op.add_column("t", c)\n\ndef downgrade():\n    op.drop_column("t", "c")\n', true],
    ['a/versions/1.py', 'def upgrade():\n    op.add_column("t", c)\n\ndef downgrade():\n    pass\n', false],
    ['app/migrations/2.py', 'class Migration(migrations.Migration):\n    operations = [migrations.RunPython(fill, migrations.RunPython.noop)]\n', true],
    ['app/migrations/2.py', 'class Migration(migrations.Migration):\n    operations = [migrations.RunPython(fill)]\n', false],
    ['app/migrations/2.py', 'class Migration(migrations.Migration):\n    operations = [migrations.RunSQL("UPDATE t SET c = 1", reverse_sql=migrations.RunSQL.noop)]\n', true],
    ['app/migrations/2.py', 'class Migration(migrations.Migration):\n    operations = [migrations.AddField("t", "c", models.IntegerField(null=True))]\n', true],
    ['db/migrate/1.rb', 'class AddC < ActiveRecord::Migration[8.0]\n  def change\n    add_column :t, :c, :integer\n  end\nend\n', true],
    ['db/migrate/1.rb', 'class AddC < ActiveRecord::Migration[8.0]\n  def up\n    execute "UPDATE t SET c = 1"\n  end\nend\n', false],
    ['db/migrate/1.rb', 'def down\n  raise ActiveRecord::IrreversibleMigration\nend\n', false],
    ['database/migrations/1.php', 'return new class extends Migration {\n  public function up(): void { Schema::table("t", fn ($t) => $t->integer("c")); }\n  public function down(): void { Schema::table("t", fn ($t) => $t->dropColumn("c")); }\n};\n', true],
    ['database/migrations/1.php', 'return new class extends Migration {\n  public function up(): void { Schema::table("t", fn ($t) => $t->integer("c")); }\n  public function down(): void {\n    // nothing\n  }\n};\n', false],
    ['migrations/1.js', 'exports.up = (knex) => knex.schema.alterTable("t", (t) => t.integer("c"));\n', false],
    ['migrations/1.ts', 'export class AddC implements MigrationInterface {\n  async up(q) { await q.query("ALTER TABLE t ADD c int"); }\n  async down(q) { await q.query("ALTER TABLE t DROP c"); }\n}\n', true],
    ['migrations/1.go', 'func init() { goose.AddMigrationContext(upAddC, nil) }\n', false],
    ['migrations/1.go', 'func init() { goose.AddMigrationContext(upAddC, downAddC) }\n', true],
    // Alembic's own template: two blank lines between the defs, and annotations.
    ['a/versions/1.py', 'def upgrade() -> None:\n    op.add_column("t", c)\n\n\ndef downgrade() -> None:\n    op.drop_column("t", "c")\n', true],
    ['db/migration/V2__add_c.sql', 'ALTER TABLE t ADD c int;', false],
    ['db/migration/R__views.sql', 'CREATE OR REPLACE VIEW v AS SELECT 1;', true],
    ['migrations/1.mjs', 'export const up = async (knex) => {};\nexport const down = async (knex) => { await knex.schema.dropTable("t"); };\n', true],
    ['migrations/1.mjs', 'export const up = async (knex) => {};\nexport const down = async () => {};\n', false],
    ['migrations/1.js', 'exports.up = (k) => k.schema.createTable("t");\nexports.down = (k) => k.schema.dropTable("t");\nexports.config = {};\n', true],
    ['migrations/1.js', 'module.exports = {\n  up: async (q) => { await q.bulkInsert("t", [{ markdown: null }]); },\n  down: async (q) => { await q.bulkDelete("t"); },\n};\n', true],
    ['migrations/1.sql', '-- this is NOT forward-only\nALTER TABLE t ADD c int;', false],
    // forward-only counts only in a comment, never in a string literal.
    ['prisma/migrations/1/migration.sql', "INSERT INTO notes (body) VALUES ('forward-only: no');\nALTER TABLE t DROP c;", false],
    ['prisma/migrations/1/migration.sql', "INSERT INTO a SELECT * FROM b WHERE note = 'forward-only: no';\nALTER TABLE t DROP c;", false],
    ['database/migrations/1.php', '/**\n * forward-only: the old table is archived\n */\nreturn new class extends Migration {\n  public function up(): void { Schema::drop("t"); }\n};\n', true],
    ['db/migrate/1.rb', '# forward-only: the backfill cannot be undone\nclass Fill < ActiveRecord::Migration[8.0]\n  def up\n    execute "UPDATE t SET c = 1"\n  end\nend\n', true],
    // A downgrade that only raises has no way back.
    ['a/versions/1.py', 'def upgrade():\n    op.drop_column("t", "c")\n\ndef downgrade():\n    raise NotImplementedError("no way back")\n', false],
    ['a/versions/1.py', 'def upgrade():\n    op.drop_column("t", "c")\n\ndef downgrade():\n    raise NotImplementedError\n', false],
    ['a/versions/1.py', 'def upgrade():\n    op.add_column("t", c)\n\ndef downgrade():\n    if dialect() == "sqlite":\n        raise NotImplementedError\n    op.drop_column("t", "c")\n', true],
    // Django: a reverse of None, or a second argument that is only a keyword, is none.
    ['app/migrations/2.py', 'class Migration(migrations.Migration):\n    operations = [migrations.RunPython(fill, reverse_code=None)]\n', false],
    ['app/migrations/2.py', 'class Migration(migrations.Migration):\n    operations = [migrations.RunPython(fill, elidable=True)]\n', false],
    ['app/migrations/2.py', 'class Migration(migrations.Migration):\n    operations = [migrations.RunPython(fill, reverse_code=unfill, elidable=True)]\n', true],
    ['app/migrations/2.py', 'class Migration(migrations.Migration):\n    operations = [migrations.RunSQL("UPDATE t SET c = 1", None)]\n', false],
    // Rails change: what Rails itself cannot reverse.
    ['db/migrate/1.rb', 'class Fill < ActiveRecord::Migration[8.0]\n  def change\n    execute "UPDATE t SET c = 1"\n  end\nend\n', false],
    ['db/migrate/1.rb', 'class Fill < ActiveRecord::Migration[8.0]\n  def change\n    reversible do |dir|\n      dir.up { execute "UPDATE t SET c = 1" }\n      dir.down { execute "UPDATE t SET c = NULL" }\n    end\n  end\nend\n', true],
    ['db/migrate/1.rb', 'class Fill < ActiveRecord::Migration[8.0]\n  def change\n    reversible do |dir|\n      dir.up do\n        execute "UPDATE t SET c = 1"\n      end\n      dir.down do\n        execute "UPDATE t SET c = NULL"\n      end\n    end\n  end\nend\n', true],
    ['db/migrate/1.rb', 'class DropC < ActiveRecord::Migration[8.0]\n  def change\n    remove_column :t, :c\n  end\nend\n', false],
    ['db/migrate/1.rb', 'class DropC < ActiveRecord::Migration[8.0]\n  def change\n    remove_column :t, :c, :integer, null: true\n  end\nend\n', true],
    ['db/migrate/1.rb', 'class DropC < ActiveRecord::Migration[8.0]\n  def change\n    remove_column(:t, :c, type: :integer)\n  end\nend\n', true],
    ['db/migrate/1.rb', 'class WidenC < ActiveRecord::Migration[8.0]\n  def change\n    change_column :t, :c, :bigint\n  end\nend\n', false],
    // forward-only alone on a line of a block comment or docstring counts; one after code on its line does not.
    ['migrations/1.sql', '/*\n  forward-only: the old rows are gone\n*/\nALTER TABLE t DROP c;', true],
    ['a/versions/1.py', '"""Drop c.\n\nforward-only: nobody reads c since v3\n"""\ndef upgrade():\n    op.drop_column("t", "c")\n', true],
    ['prisma/migrations/1/migration.sql', "INSERT INTO notes (body) VALUES ('x -- forward-only: no');\nALTER TABLE t DROP c;", false],
    ['prisma/migrations/1/migration.sql', "INSERT INTO notes (body) VALUES ('a #forward-only: x');\nALTER TABLE t DROP c;", false],
    ['prisma/migrations/1/migration.sql', 'ALTER TABLE t DROP c; -- forward-only: x', false],
    // Rails: an option is no type; a trailing comment is no argument; remove_columns needs type:, drop_table a block.
    ['db/migrate/1.rb', 'class DropC < ActiveRecord::Migration[8.0]\n  def change\n    remove_column :t, :c, null: true\n  end\nend\n', false],
    ['db/migrate/1.rb', 'class DropC < ActiveRecord::Migration[8.0]\n  def change\n    remove_column :t, :c, default: 1\n  end\nend\n', false],
    ['db/migrate/1.rb', 'class DropC < ActiveRecord::Migration[8.0]\n  def change\n    remove_column :t, :c # unused, since v2\n  end\nend\n', false],
    ['db/migrate/1.rb', 'class DropC < ActiveRecord::Migration[8.0]\n  def change\n    remove_column :t, :c, :string # unused\n  end\nend\n', true],
    ['db/migrate/1.rb', 'class DropC < ActiveRecord::Migration[8.0]\n  def change\n    remove_columns :t, :c, :d\n  end\nend\n', false],
    ['db/migrate/1.rb', 'class DropC < ActiveRecord::Migration[8.0]\n  def change\n    remove_columns :t, :c, :d, type: :string\n  end\nend\n', true],
    ['db/migrate/1.rb', 'class DropT < ActiveRecord::Migration[8.0]\n  def change\n    drop_table :t\n  end\nend\n', false],
    ['db/migrate/1.rb', 'class DropT < ActiveRecord::Migration[8.0]\n  def change\n    drop_table :t do |t|\n      t.string :c\n    end\n  end\nend\n', true],
    // Only a real reversible or up_only block covers execute, and only the execute inside it.
    ['db/migrate/1.rb', 'class Fill < ActiveRecord::Migration[8.0]\n  # not reversible, sorry\n  def change\n    execute "UPDATE t SET c = 1"\n  end\nend\n', false],
    ['db/migrate/1.rb', 'class Fill < ActiveRecord::Migration[8.0]\n  def change\n    reversible do |dir|\n      dir.up { execute "UPDATE t SET c = 1" }\n      dir.down { execute "UPDATE t SET c = NULL" }\n    end\n    execute "DELETE FROM t"\n  end\nend\n', false],
    ['db/migrate/1.rb', 'class Fill < ActiveRecord::Migration[8.0]\n  def change\n    add_column :t, :c, :integer\n    up_only do\n      execute "UPDATE t SET c = 1"\n    end\n  end\nend\n', true],
    // A comma inside a string literal is no argument separator.
    ['app/migrations/2.py', 'class Migration(migrations.Migration):\n    operations = [migrations.RunSQL("SELECT 1, 2")]\n', false],
  ];
  for (const [path, text, passes] of cases) {
    const why = migrationProblem(path, text, none);
    assert.equal(why === null, passes, `${path}: ${text.slice(0, 60)} -> ${why}`);
    if (why) assert.match(why, /forward-only: <why>/, 'every problem says both ways out');
  }
  assert.equal(migrationProblem('m/1.up.sql', 'ALTER TABLE t ADD c int;', (p) => p === 'm/1.down.sql'), null);
  const flyway = repo({ 'db/migration/V2__add_c.sql': 'ALTER TABLE t ADD c int;', 'db/migration/U2__add_c.sql': 'ALTER TABLE t DROP c;' });
  assert.equal(migrationProblem(join(flyway, 'db/migration/V2__add_c.sql'), 'ALTER TABLE t ADD c int;'), null, 'Flyway: a U file of the same version');
});

// #419: a runner that applies every migrations/*.sql would run a .down.sql there as an up step, so the repo keeps its
// reverse scripts elsewhere.
test('migrations: a reverse script in the repo\'s own rollback folder counts; the message warns a .down.sql beside it is only safe when the runner skips it', () => {
  const up = { 'migrations/0001_a.up.sql': 'CREATE TABLE a (id int);\n', 'migrations/0002_b.sql': 'CREATE TABLE b (id int);\n' };
  // A rollback folder by its name, under the migration's full name or only its version.
  for (const rb of [{ 'docs/rollback/0001_a.rollback.sql': 'DROP TABLE a;\n', 'docs/rollback/0002.rollback.sql': 'DROP TABLE b;\n' }, { 'db/rollbacks/0001_a.sql': 'DROP TABLE a;\n', 'db/rollbacks/0002_b.down.sql': 'DROP TABLE b;\n' }]) {
    const r = backend(repo({ ...up, ...rb }), ['migrations', '--all']);
    assert.equal(r.code, 0, JSON.stringify(r.json));
    assert.deepEqual(r.json.files, ['migrations/0001_a.up.sql', 'migrations/0002_b.sql'], 'the reverse scripts are not migrations to check');
  }
  // Any other folder, named with --rollback; without it, the same repo fails.
  const other = repo({ ...up, 'ops/undo/0001_a.sql': 'DROP TABLE a;\n', 'ops/undo/0002_b.sql': 'DROP TABLE b;\n' });
  assert.equal(backend(other, ['migrations', '--all']).code, 1);
  for (const dir of ['ops/undo', './ops/undo/', join(other, 'ops/undo')]) assert.equal(backend(other, ['migrations', '--all', '--rollback', dir]).code, 0, dir);
  // Prisma names every migration migration.sql: its reverse script goes by the folder's name, never the file's.
  const prisma = { 'prisma/migrations/20261117_a/migration.sql': 'CREATE TABLE a (id int);\n' };
  assert.equal(backend(repo({ ...prisma, 'prisma/rollback/migration.sql': 'DROP TABLE a;\n' }), ['migrations', '--all']).code, 1);
  assert.equal(backend(repo({ ...prisma, 'prisma/rollback/20261117_a.sql': 'DROP TABLE a;\n' }), ['migrations', '--all']).code, 0);
  // A monorepo: a service takes the scripts of its own rollback folder, never another service's.
  const mono = { 'svc1/migrations/0001_a.up.sql': 'CREATE TABLE a (id int);\n', 'svc2/migrations/0001_a.up.sql': 'CREATE TABLE a (id int);\n', 'svc2/docs/rollback/0001_a.rollback.sql': 'DROP TABLE a;\n' };
  assert.deepEqual(backend(repo(mono), ['migrations', '--all']).json.problems.map((p) => p.file), ['svc1/migrations/0001_a.up.sql']);
  assert.equal(backend(repo({ ...mono, 'svc1/rollback/0002.sql': 'DROP TABLE b;\n', 'svc2/rollback/0001_a.sql': 'DROP TABLE a;\n' }), ['migrations', '--all']).json.problems.length, 1, 'svc1 has its own folder: svc2\'s does not count for it');
  // A rollback folder nested under docs/ serves what holds that docs folder: the root, or the service (#1210).
  const nested = { 'migrations/0001_a.up.sql': 'CREATE TABLE a (id int);\n', 'docs/team/rollback/0001_a.rollback.sql': 'DROP TABLE a;\n' };
  assert.equal(backend(repo(nested), ['migrations', '--all']).code, 0, 'docs/team/rollback serves the root');
  assert.equal(backend(repo({ ...mono, 'svc2/docs/team/rollback/0001_a.rollback.sql': 'DROP TABLE a;\n' }), ['migrations', '--all']).json.problems.map((p) => p.file).join(), 'svc1/migrations/0001_a.up.sql', 'svc2/docs/team/rollback serves svc2 only');
  assert.equal(backend(repo({ 'svc1/migrations/0001_a.up.sql': 'CREATE TABLE a (id int);\n', 'svc2/docs/team/rollback/0001_a.rollback.sql': 'DROP TABLE a;\n' }), ['migrations', '--all']).code, 1, 'another service\'s nested folder never counts');
  // Under docs/, a folder named like one that holds migrations serves that one only (#1201).
  for (const [at, want] of [['docs/svc1/rollback', 'svc2'], ['docs/svc1/db/rollback', 'svc2'], ['docs/team/rollback', '']]) {
    const two = { 'svc1/migrations/0001_a.up.sql': 'CREATE TABLE a (id int);\n', 'svc2/migrations/0001_a.up.sql': 'CREATE TABLE a (id int);\n', [`${at}/0001_a.rollback.sql`]: 'DROP TABLE a;\n' };
    assert.equal(backend(repo(two), ['migrations', '--all']).json.problems.map((p) => p.file.split('/')[0]).join(), want, at);
  }
  // The same against a base that already holds svc1's migration and its reverse script.
  const added = repo({ 'svc1/migrations/0001_a.up.sql': 'CREATE TABLE a (id int);\n', 'docs/svc1/rollback/0001_a.rollback.sql': 'DROP TABLE a;\n' });
  const g = gitIn(added);
  for (const a of [['init', '-q', '-b', 'main'], ['add', '.'], ['commit', '-q', '-m', 'one'], ['switch', '-q', '-c', 'feat/svc2']]) assert.equal(g(...a).status, 0, a.join(' '));
  write(added, { 'svc2/migrations/0001_a.up.sql': 'CREATE TABLE a (id int);\n' });
  assert.deepEqual(backend(added, ['migrations']).json.problems.map((p) => p.file), ['svc2/migrations/0001_a.up.sql'], 'svc1\'s script does not serve the new svc2');
  const under = { 'services/db/migrations/0001_a.up.sql': 'CREATE TABLE a (id int);\n', 'services/web/migrations/0001_a.up.sql': 'CREATE TABLE a (id int);\n', 'services/docs/db/rollback/0001_a.rollback.sql': 'DROP TABLE a;\n' };
  assert.equal(backend(repo(under), ['migrations', '--all']).json.problems.map((p) => p.file).join(), 'services/web/migrations/0001_a.up.sql', 'services/docs/db/rollback serves services/db only');
  // --rollback names a folder inside the root: the root itself or a folder outside it is refused, not ignored.
  for (const dir of ['.', '..', '../elsewhere']) {
    const r = backend(other, ['migrations', '--all', '--rollback', dir]);
    assert.equal(r.code, 64, dir);
    assert.match(r.stderr, /name a folder inside the root/);
  }
  // check passes --rollback to its migrations step.
  const checked = repo({ 'package.json': JSON.stringify({ scripts: { test: node('console.log("# tests 1")') } }), ...up, 'ops/undo/0001_a.sql': 'DROP TABLE a;\n', 'ops/undo/0002_b.sql': 'DROP TABLE b;\n' });
  const step = (args) => backend(checked, ['check', ...args]).json.steps.find((s) => s.ecosystem === 'migrations').status;
  assert.equal(step([]), 'failed');
  assert.equal(step(['--rollback', 'ops/undo']), 'passed');
  // --rollback adds a folder: the named ones still count, and a folder holding migrations does not hide them.
  assert.equal(backend(repo({ ...up, 'docs/rollback/0001_a.rollback.sql': 'DROP TABLE a;\n', 'ops/undo/0002_b.sql': 'DROP TABLE b;\n' }), ['migrations', '--all', '--rollback', 'ops/undo']).code, 0);
  const hidden = backend(repo({ 'db/migrations/0001_a.sql': 'CREATE TABLE a (id int);\n' }), ['migrations', '--all', '--rollback', 'db']);
  assert.deepEqual([hidden.code, hidden.json.files], [1, ['db/migrations/0001_a.sql']]);
  // An empty reverse script is none; a rollback script does not stand in for an empty goose or dbmate down section.
  assert.equal(backend(repo({ ...up, 'rollback/0001_a.sql': '\n', 'rollback/0002_b.sql': 'DROP TABLE b;\n' }), ['migrations', '--all']).code, 1);
  assert.equal(backend(repo({ 'migrations/0001_a.sql': '-- +goose Up\nCREATE TABLE a (id int);\n-- +goose Down\n', 'rollback/0001_a.sql': 'DROP TABLE a;\n' }), ['migrations', '--all']).code, 1);
  // A <name>.down.sql beside a plain .sql counts, as the message says.
  assert.equal(backend(repo({ 'migrations/0001_a.sql': 'CREATE TABLE a (id int);\n', 'migrations/0001_a.down.sql': 'DROP TABLE a;\n' }), ['migrations', '--all']).code, 0);
  // A rollback folder inside installed packages is not the repo's own.
  assert.equal(backend(repo({ ...up, 'node_modules/x/rollback/0001_a.sql': 'DROP TABLE a;\n', 'node_modules/x/rollback/0002_b.sql': 'DROP TABLE b;\n' }), ['migrations', '--all']).code, 1);
  // A reverse script for another migration does not count, and the message names both ways and the runner's risk.
  const wrong = backend(repo({ ...up, 'docs/rollback/0003_c.rollback.sql': 'DROP TABLE c;\n' }), ['migrations', '--all']);
  assert.equal(wrong.code, 1);
  assert.equal(wrong.json.problems.length, 2);
  for (const p of wrong.json.problems) {
    assert.match(p.problem, /only safe when the runner skips/);
    assert.match(p.problem, /docs\/rollback\/.*\.rollback\.sql/);
    assert.match(p.problem, /forward-only: <why>/);
  }
  // forward-only: still passes with no rollback anywhere.
  assert.equal(backend(repo({ 'migrations/0001_a.up.sql': '-- forward-only: the table is new and empty\nCREATE TABLE a (id int);\n' }), ['migrations', '--all']).code, 0);
});

test('migrations during a merge conflict: a conflicted file is checked once, not once per stage', () => {
  const dir = repo({ 'README.md': 'x\n' });
  const git = gitIn(dir);
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', 'init');
  git('switch', '-qc', 'a');
  write(dir, { 'migrations/0002_c.up.sql': 'ALTER TABLE t ADD c int;\n' });
  git('add', '.');
  git('commit', '-qm', 'a');
  git('switch', '-qc', 'b', 'main');
  write(dir, { 'migrations/0002_c.up.sql': 'ALTER TABLE t ADD c bigint;\n' });
  git('add', '.');
  git('commit', '-qm', 'b');
  git('merge', '-q', 'a');
  const r = backend(dir, ['migrations', '--all']);
  assert.deepEqual(r.json.files, ['migrations/0002_c.up.sql']);
  assert.equal(r.json.problems.length, 1);
});

test('migrations with no default branch (trunk, a shallow clone): every one is checked, and the output says why', () => {
  const dir = repo({ 'migrations/0001_old.up.sql': 'CREATE TABLE t (id int);\n' });
  const git = gitIn(dir);
  git('init', '-q', '-b', 'trunk');
  git('add', '.');
  git('commit', '-qm', 'old');
  const r = backend(dir, ['migrations']);
  assert.equal(r.code, 1);
  assert.equal(r.json.against, 'all');
  assert.match(r.json.note, /no default branch found.*--base/);
});

test('migrations: only files changed since the default branch are checked; check fails on them, forward-only passes', () => {
  const dir = repo({ 'package.json': JSON.stringify({ scripts: { test: node('') } }), 'migrations/0001_old.up.sql': 'CREATE TABLE t (id int);\n' });
  const git = gitIn(dir);
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', 'old');
  git('switch', '-qc', 'feat');
  write(dir, { 'migrations/0002_status.up.sql': 'ALTER TABLE t ADD status text;\n', 'migrations/0003_drop.sql': '-- forward-only: the column held nothing since v2\nALTER TABLE t DROP legacy;\n' });
  let r = backend(dir, ['migrations']);
  assert.equal(r.code, 1);
  assert.equal(r.json.against, 'main');
  assert.deepEqual(r.json.files, ['migrations/0002_status.up.sql', 'migrations/0003_drop.sql'], 'the old one on main is not checked');
  assert.deepEqual(r.json.problems.map((p) => p.file), ['migrations/0002_status.up.sql']);
  r = backend(dir, ['check']);
  assert.equal(r.code, 1);
  assert.equal(r.json.steps.at(-1).status, 'failed');
  write(dir, { 'migrations/0002_status.down.sql': 'ALTER TABLE t DROP status;\n' });
  git('add', '.');
  git('commit', '-qm', 'status');
  r = backend(dir, ['check']);
  assert.equal(r.code, 0, JSON.stringify(r.json));
  assert.equal(r.json.steps.at(-1).files, 3);
  assert.equal(backend(dir, ['migrations', '--all']).json.problems.length, 1, '--all checks the old one too');
});

test('migrations in a monorepo: a root below the repo top checks its own changed files, by paths from itself', () => {
  const top = repo({ 'README.md': 'mono\n' });
  const git = gitIn(top);
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', 'init');
  git('switch', '-qc', 'feat');
  write(top, { 'services/api/migrations/0001_a.up.sql': 'CREATE TABLE a (id int);\n', 'services/other/migrations/0001_b.up.sql': 'CREATE TABLE b (id int);\n' });
  git('add', '.');
  git('commit', '-qm', 'two services');
  const r = backend(join(top, 'services', 'api'), ['migrations']);
  assert.equal(r.code, 1);
  assert.deepEqual(r.json.files, ['migrations/0001_a.up.sql']);
  assert.deepEqual(r.json.problems.map((p) => p.file), ['migrations/0001_a.up.sql']);
});

test('every migration (no git, or --all): installed packages, build output and .gitignored files are not the repo\'s', () => {
  const files = {
    'app/migrations/0001_a.py': 'class Migration(migrations.Migration):\n    operations = [migrations.RunPython(fill)]\n',
    '.venv/lib/python3.13/site-packages/django/contrib/auth/migrations/0001_initial.py': 'class Migration(migrations.Migration):\n    operations = [migrations.RunPython(f)]\n',
    'target/debug/migrations/0001.sql': 'DROP TABLE t;',
    'dist/migrations/0001.js': 'exports.up = () => {};',
    '.cache/migrations/0001.sql': 'DROP TABLE t;',
    'app/migrations/0002_café.py': 'class Migration(migrations.Migration):\n    operations = []\n',
  };
  const ours = ['app/migrations/0001_a.py', 'app/migrations/0002_café.py'];
  const plain = repo(files);
  assert.deepEqual(backend(plain, ['migrations']).json.files, ours, 'no git: a walk that skips them');
  // No .gitignore for .venv, target or dist here (older virtualenvs, pip --target): git lists them, the filter drops them.
  const tracked = repo({ ...files, '.gitignore': 'tmp/\n', 'tmp/migrations/0001.sql': 'DROP TABLE t;' });
  const git = gitIn(tracked);
  git('init', '-q', '-b', 'main');
  const r = backend(tracked, ['migrations', '--all']);
  assert.deepEqual(r.json.files, ours, 'git: .gitignore honoured, a non-ASCII name kept unquoted');
});

test('a Go monorepo root with no go.mod: check runs each module in its own folder, migrations stay at the root (#376)', () => {
  const bin = tempDir('onscope-dev-backend-bin-');
  // A fake go that logs the folder it ran in.
  writeFileSync(join(bin, 'go'), `#!/bin/sh\necho "go $* in \${PWD#"$ROOT"/}" >> "${bin}/log.txt"\necho "ok  \texample.test/x\t0.1s"\n`);
  chmodSync(join(bin, 'go'), 0o755);
  const dir = repo({
    'services/api/go.mod': 'module example.test/api\n', 'libs/auth/go.mod': 'module example.test/auth\n',
    'tools/node_modules/x/go.mod': 'module x\n', 'services/api/testdata/go.mod': 'module fixture\n',
    'db/pending/add_widget_table.up.sql': 'CREATE TABLE widget (id int);\n', 'db/pending/add_widget_table.down.sql': 'DROP TABLE widget;\n',
  });
  const r = backend(dir, ['check'], { ROOT: realpathSync(dir) }, bin);
  assert.equal(r.code, 0, JSON.stringify(r.json));
  assert.deepEqual(r.json.ecosystems, ['go (libs/auth)', 'go (services/api)']);
  assert.deepEqual(readFileSync(join(bin, 'log.txt'), 'utf8').trim().split('\n'), ['libs/auth', 'services/api'].flatMap((d) => ['vet ./...', 'build ./...', 'test ./...'].map((c) => `go ${c} in ${d}`)));
  assert.deepEqual(r.json.steps.filter((s) => s.dir).map((s) => `${s.dir}:${s.step}`), ['libs/auth:lint', 'libs/auth:build', 'libs/auth:test', 'services/api:lint', 'services/api:build', 'services/api:test']);
  assert.deepEqual(r.json.steps.at(-1), { ecosystem: 'migrations', step: 'reversible', status: 'passed', files: 2 });
  // A root module with a nested one, and a root package.json kept for tooling beside a Go service: the nested ones run too.
  const nested = backend(repo({ 'go.mod': 'module example.test/root\n', 'tools/go.mod': 'module example.test/tools\n' }), ['check'], { ROOT: '/none' }, bin);
  assert.deepEqual(nested.json.ecosystems, ['go', 'go (tools)'], JSON.stringify(nested.json));
  const mixed = backend(repo({ 'package.json': JSON.stringify({ scripts: { lint: 'true' } }), 'services/api/go.mod': 'module example.test/api\n' }), ['check'], { ROOT: '/none' }, bin);
  assert.equal(mixed.code, 0, JSON.stringify(mixed.json));
  assert.deepEqual(mixed.json.ecosystems, ['node', 'go (services/api)']);
  assert.deepEqual(mixed.json.missing, ['node:typecheck', 'node:build', 'node:test']);
});

test('migrations: a golang-migrate up/down pair counts in any folder, such as a monorepo root\'s db/pending (#376)', () => {
  for (const p of ['db/pending/add_widget_table.up.sql', 'db/pending/add_widget_table.down.sql', 'sql/schema/0002_b.up.sql']) assert.ok(isMigration(p), p);
  for (const p of ['db/seeds.sql', 'db/structure.sql', 'node_modules/x/db/1.up.sql']) assert.ok(!isMigration(p), p);
  const top = repo({ 'README.md': 'mono\n', 'db/migrations/0001_a.up.sql': 'CREATE TABLE a (id int);\n', 'db/migrations/0001_a.down.sql': 'DROP TABLE a;\n' });
  const git = gitIn(top);
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', 'init');
  write(top, { 'db/pending/add_widget_table.up.sql': 'CREATE TABLE widget (id int);\n', 'db/pending/add_widget_table.down.sql': 'DROP TABLE widget;\n', 'db/pending/add_gadget.up.sql': 'CREATE TABLE gadget (id int);\n' });
  const r = backend(top, ['migrations']);
  assert.equal(r.code, 1);
  assert.deepEqual(r.json.files, ['db/pending/add_gadget.up.sql', 'db/pending/add_widget_table.down.sql', 'db/pending/add_widget_table.up.sql']);
  assert.deepEqual(r.json.problems.map((p) => p.file), ['db/pending/add_gadget.up.sql']);
});

test('a failed go test keeps its failure lines from anywhere in the output and saves the whole output (#377)', () => {
  const { bin } = fakes('go');
  const out = ['=== RUN   TestBroken', '--- FAIL: TestBroken (0.00s)', '    handlers_test.go:12: want 2, got 3', 'FAIL', 'FAIL\texample.test/api/aaa\t0.1s',
    'panic: runtime error: index out of range [3] with length 3', '', 'goroutine 7 [running]:',
    ...Array.from({ length: 40 }, (_, i) => `ok  \texample.test/api/p${i}\t0.1s`), 'FAIL'].join('\n');
  const dir = repo({ 'go.mod': 'module example.test/api\n' });
  const r = backend(dir, ['check'], { OUT_go: out.replaceAll('\\', '\\\\').replaceAll('\t', '\\t'), FAIL_go: 'test' }, bin);
  assert.equal(r.code, 1, JSON.stringify(r.json));
  const t = r.json.steps.find((s) => s.step === 'test');
  assert.doesNotMatch(t.tail, /aaa|TestBroken/, 'the tail alone has lost the failure: the reason for failures');
  assert.match(t.failures, /^--- FAIL: TestBroken \(0\.00s\)\n {4}handlers_test\.go:12: want 2, got 3\nFAIL\texample\.test\/api\/aaa\t0\.1s\npanic: runtime error/);
  assert.match(t.failures, /goroutine 7 \[running\]/);
  assert.doesNotMatch(t.failures, /^ok/m);
  assert.match(readFileSync(t.log, 'utf8'), /TestBroken[\s\S]*p39/);
  assert.equal(r.json.steps.find((s) => s.step === 'lint').log, undefined, 'a passing step saves nothing');
  assert.equal(goFailures('ok  \tx\t0.1s\nFAIL'), '');
  const many = goFailures([...Array.from({ length: 70 }, (_, i) => `--- FAIL: T${i} (0.00s)`), 'FAIL\texample.test/last\t0.1s'].join('\n'));
  assert.equal(many.split('\n').length, 61, '60 lines, then every failed package past the cap');
  assert.match(many, /\nFAIL\texample\.test\/last\t0\.1s$/);
});

test('Go modules below the root: the root\'s golangci config counts, _folders and a go.mod deleted from the tree do not', () => {
  const { bin, log } = fakes('go', 'golangci-lint');
  const dir = repo({ '.golangci.yml': 'version: "2"\n', 'services/api/go.mod': 'module example.test/api\n', 'services/old/go.mod': 'module example.test/old\n', '_examples/demo/go.mod': 'module demo\n' });
  const git = gitIn(dir);
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', 'init');
  rmSync(join(dir, 'services', 'old'), { recursive: true }); // deleted, not staged: ls-files --cached still lists it
  const r = backend(dir, ['check'], { OUT_go: 'ok  \\texample.test/api\\t0.1s' }, bin);
  assert.equal(r.code, 0, JSON.stringify(r.json) + r.stderr);
  assert.deepEqual(r.json.ecosystems, ['go (services/api)']);
  assert.deepEqual(log(), ['golangci-lint run', 'go build ./...', 'go test ./...']);
});

test('migrations: an up/down file in Go testdata is a fixture, not a migration; a panic trace stops at go\'s own result lines', () => {
  assert.ok(!isMigration('internal/db/testdata/001_bad.up.sql'));
  assert.equal(goFailures('panic: boom\n\ngoroutine 1 [running]:\nmain.f()\nexit status 2\nFAIL\nFAIL\texample.test/x\t0.1s'), 'panic: boom\n\ngoroutine 1 [running]:\nmain.f()\nFAIL\texample.test/x\t0.1s');
});

test('migrations (#1160): a branch cut from develop is charged only on its own migrations, though origin/HEAD names main; --base overrides', () => {
  const dir = repo({ 'migrations/0001_old.sql': '-- forward-only: first\nCREATE TABLE t (id int);\n' });
  const git = gitIn(dir);
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', 'old');
  git('update-ref', 'refs/remotes/origin/main', 'main');
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  git('switch', '-qc', 'develop');
  write(dir, { 'migrations/0002_dev.sql': '-- forward-only: develop work\nALTER TABLE t ADD a int;\n' });
  git('add', '.');
  git('commit', '-qm', 'develop work');
  git('switch', '-qc', 'feat/x');
  write(dir, { 'migrations/0003_mine.sql': '-- forward-only: mine\nALTER TABLE t ADD b int;\n' });
  let r = backend(dir, ['migrations']);
  assert.equal(r.json.against, 'develop');
  assert.deepEqual(r.json.files, ['migrations/0003_mine.sql']);
  r = backend(dir, ['migrations', '--base', 'origin/main']);
  assert.deepEqual(r.json.files, ['migrations/0002_dev.sql', 'migrations/0003_mine.sql']);
});

// #1292: a check changes no environment outside its own worktree.
const uvProject = () => ({ 'pyproject.toml': '[tool.pytest.ini_options]\n', 'uv.lock': '' });

test('python: uv is not run when .venv or UV_PROJECT_ENVIRONMENT lands outside the worktree; inside it, uv runs', () => {
  const other = repo({ 'venv/pyvenv.cfg': '' });
  for (const [name, target] of [['a linked venv', join(other, 'venv')], ['a dangling link', join(other, 'gone')]]) {
    const { bin } = fakes('uv');
    const dir = repo(uvProject());
    gitIn(dir)('init', '-q');
    symlinkSync(target, join(dir, '.venv'));
    const r = backend(dir, ['check'], {}, bin);
    assert.equal(r.code, 1, name);
    assert.match(r.json.message, /outside this worktree.*nothing was run.*uv sync/, name);
    assert.ok(r.json.message.includes(realpathSync(other)), name);
    assert.ok(!existsSync(join(bin, 'log.txt')), `${name}: uv must not run`);
  }
  const { bin, log } = fakes('uv');
  const env = repo(uvProject());
  const r = backend(env, ['check'], { UV_PROJECT_ENVIRONMENT: join(other, 'venv') }, bin);
  assert.equal(r.code, 1);
  assert.match(r.json.message, /UV_PROJECT_ENVIRONMENT points to .*unset it/);
  assert.ok(!existsSync(join(bin, 'log.txt')));

  // Inside: a real .venv, a relative UV_PROJECT_ENVIRONMENT, and a --root below the worktree top linking to the top's.
  const real = repo({ ...uvProject(), '.venv/pyvenv.cfg': '' });
  assert.equal(backend(real, ['check'], {}, bin).code, 0);
  assert.equal(backend(real, ['check'], { UV_PROJECT_ENVIRONMENT: '.other-venv' }, bin).code, 0);
  const mono = repo({ '.venv/pyvenv.cfg': '', 'api/pyproject.toml': '[tool.pytest.ini_options]\n', 'api/uv.lock': '' });
  gitIn(mono)('init', '-q');
  symlinkSync('../.venv', join(mono, 'api', '.venv'));
  const sub = backend(mono, ['check', '--root', join(mono, 'api')], {}, bin);
  assert.equal(sub.code, 0, JSON.stringify(sub.json));
  assert.deepEqual(log(), ['uv run pytest', 'uv run pytest', 'uv run pytest']);
});

test('node: pnpm does not install before run through a node_modules linked from outside, in check, app check and build', () => {
  const bin = tempDir('onscope-dev-pnpm-bin-');
  writeFileSync(join(bin, 'pnpm'), `#!/bin/sh\necho "$pnpm_config_verify_deps_before_run/$npm_config_verify_deps_before_run" >> "${bin}/log.txt"\n`);
  chmodSync(join(bin, 'pnpm'), 0o755);
  const pkg = { 'package.json': JSON.stringify({ scripts: { test: 'x', build: 'x' }, dependencies: { expo: '1' } }), 'pnpm-lock.yaml': '' };
  const other = repo({ 'node_modules/.modules.yaml': '' });
  const linked = repo(pkg);
  symlinkSync(join(other, 'node_modules'), join(linked, 'node_modules'));
  const own = repo({ ...pkg, 'node_modules/.modules.yaml': '' });
  const env = { PATH: `${bin}:${process.env.PATH}`, pnpm_config_verify_deps_before_run: undefined, npm_config_verify_deps_before_run: undefined };
  for (const [dir, want] of [[linked, 'false/false'], [own, '/']]) {
    for (const script of ['backend', 'app', 'build']) {
      rmSync(join(bin, 'log.txt'), { force: true });
      run(`plugins/dev/scripts/${script}.mjs`, { args: ['check'], cwd: dir, env: { HOME: tempDir(), ...env } });
      const seen = readFileSync(join(bin, 'log.txt'), 'utf8').trim().split('\n');
      assert.deepEqual([...new Set(seen)], [want], script);
    }
  }
});

// A fake pnpm that logs what the check set; `seen` runs one script's check and returns the values it logged.
const fakePnpm = () => {
  const bin = tempDir('onscope-dev-pnpm-bin-');
  writeFileSync(join(bin, 'pnpm'), `#!/bin/sh\necho "$pnpm_config_verify_deps_before_run/$npm_config_verify_deps_before_run" >> "${bin}/log.txt"\n`);
  chmodSync(join(bin, 'pnpm'), 0o755);
  return (cwd, args = ['check'], script = 'backend') => {
    rmSync(join(bin, 'log.txt'), { force: true });
    run(`plugins/dev/scripts/${script}.mjs`, { args, cwd, env: { HOME: tempDir(), PATH: `${bin}:${process.env.PATH}`, pnpm_config_verify_deps_before_run: undefined, npm_config_verify_deps_before_run: undefined } });
    return [...new Set(readFileSync(join(bin, 'log.txt'), 'utf8').trim().split('\n'))];
  };
};

test('node: a workspace member\'s linked node_modules counts, below the root checked or above it', () => {
  const seen = fakePnpm();
  const pkg = JSON.stringify({ scripts: { test: 'x' } });
  const other = repo({ 'pkgs/a/node_modules/.modules.yaml': '', 'node_modules/.modules.yaml': '' });
  const workspace = () => {
    const dir = repo({ 'package.json': pkg, 'pnpm-lock.yaml': '', 'node_modules/.modules.yaml': '', 'pkgs/a/package.json': pkg, 'pkgs/a/pnpm-lock.yaml': '' });
    gitIn(dir)('init', '-q');
    return dir;
  };
  const member = workspace();
  symlinkSync(join(other, 'pkgs', 'a', 'node_modules'), join(member, 'pkgs', 'a', 'node_modules'));
  for (const script of ['backend', 'build']) assert.deepEqual(seen(member, ['check'], script), ['false/false'], script);
  const top = workspace();
  rmSync(join(top, 'node_modules'), { recursive: true });
  symlinkSync(join(other, 'node_modules'), join(top, 'node_modules'));
  assert.deepEqual(seen(top, ['check', '--root', join(top, 'pkgs', 'a')]), ['false/false'], 'a parent\'s node_modules');
  // A member folder that is itself a link to another clone's: its node_modules is that clone's.
  const linkedMember = workspace();
  symlinkSync(join(other, 'pkgs', 'a'), join(linkedMember, 'pkgs', 'b'));
  assert.deepEqual(seen(linkedMember), ['false/false'], 'a linked member folder');
  const linkedFile = workspace();
  symlinkSync(join(other, 'pkgs', 'a', 'node_modules', '.modules.yaml'), join(linkedFile, 'notes.yaml'));
  assert.deepEqual(seen(linkedFile), ['/'], 'a link to a plain file outside holds no node_modules');
  symlinkSync(join(other, 'gone'), join(linkedFile, 'gone'));
  assert.deepEqual(seen(linkedFile), ['false/false'], 'a link to nothing may become a folder there');
  assert.deepEqual(seen(workspace()), ['/']);
});

test('node: only pnpm gets the setting, whatever is linked', () => {
  const other = repo({ 'node_modules/.modules.yaml': '' });
  const dir = repo({ 'package.json': JSON.stringify({ scripts: { test: 'x' } }) });
  symlinkSync(join(other, 'node_modules'), join(dir, 'node_modules'));
  assert.deepEqual(pmEnv(dir, 'npm'), {});
  assert.notDeepEqual(pmEnv(dir, 'pnpm'), {});
  // A folder that cannot be read may hide a linked node_modules: it counts as one.
  const closed = repo({ 'sub/keep': '' });
  assert.deepEqual(pmEnv(closed, 'pnpm'), {});
  chmodSync(join(closed, 'sub'), 0);
  try {
    if (process.getuid?.() !== 0) assert.notDeepEqual(pmEnv(closed, 'pnpm'), {});
  } finally {
    chmodSync(join(closed, 'sub'), 0o755);
  }
});

test('python: a linked .venv stops nothing when no step runs uv', () => {
  const other = repo({ 'venv/pyvenv.cfg': '' });
  for (const [runner, files] of [['poetry', { 'poetry.lock': '' }], ['pytest', {}]]) {
    const { bin, log } = fakes(runner);
    const dir = repo({ 'pyproject.toml': '[tool.pytest.ini_options]\n', ...files });
    symlinkSync(join(other, 'venv'), join(dir, '.venv'));
    const r = backend(dir, ['check'], {}, bin);
    assert.equal(r.code, 0, `${runner}: ${JSON.stringify(r.json)}`);
    assert.equal(log().length, 1, runner);
  }
});

test('outside: a dangling link\'s .. counts from where its folder really is', () => {
  const dir = repo({ 'deep/in/keep': '' });
  gitIn(dir)('init', '-q');
  const elsewhere = repo({ 'a/keep': '' });
  // dir/deep/in/out -> elsewhere/a; a dangling link in there with ".." lands in elsewhere, not in dir/deep/in.
  symlinkSync(join(elsewhere, 'a'), join(dir, 'deep', 'in', 'out'));
  symlinkSync('../gone', join(elsewhere, 'a', '.venv'));
  assert.equal(outside(dir, 'deep/in/out/.venv'), join(realpathSync(elsewhere), 'gone'));
});

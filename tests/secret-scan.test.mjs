import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run, tempDir } from './helpers.mjs';
import { findInDiff, gitActions } from '../scripts/secret-scan.mjs';
import { diffOf, git, runEntry, sandbox } from './secret-scan-helpers.mjs';

// Credential shapes are built at run time, so this file itself never holds one.
const AWS = 'AKIA' + 'Q7EXAMPLEX4MPLE9'.toUpperCase();
const GH = 'ghp' + '_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
const PEM = '-----BEGIN ' + 'RSA PRIVATE KEY-----';
const LONG = 'Zx9Q' + 'w3Er5Ty7Ui9Op1As3Df5';

const asks = (res, what) => {
  assert.equal(res.code, 0, `${what}: ${res.stderr}`);
  assert.equal(res.decision, 'ask', what);
  assert.match(res.reason, /secret scan/, what);
};

test('a clean staged diff passes with no output', () => {
  const { stage, scan } = sandbox();
  stage('app.js', 'const token = process.env.API_TOKEN;\nconst key = "${API_KEY}";\nconsole.log("hello");\n');
  const res = scan('git commit -m "add app"');
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.stdout, '');
});

test('a credential shape in the staged diff of git commit is caught, named by file and line, never echoed', () => {
  for (const secret of [AWS, GH, PEM]) {
    const { stage, scan } = sandbox();
    stage('config.js', `// settings\nexport const key = "${secret}";\n`);
    const res = scan('git commit -m "config"');
    asks(res, secret.slice(0, 4));
    assert.match(res.reason, /config\.js:2/);
    assert.ok(!res.stdout.includes(secret), 'the secret must not be echoed');
  }
});

test('key=value shapes: prefixed keys, unquoted values, Bearer tokens; env references pass', () => {
  for (const line of [`GITHUB_TOKEN=${LONG}`, `export MY_API_KEY="${LONG}"`, `DB_PASSWORD='${LONG}'`, `Authorization: Bearer ${LONG}`, `API_KEY=${LONG}`, `password="${LONG}"`, `client_secret: ${LONG}`]) {
    const { stage, scan } = sandbox();
    stage('.env', `${line}\n`);
    asks(scan('git commit -m k'), line);
  }
  const clean = sandbox();
  clean.stage('app.js', 'token: process.env.TOKEN\nAPI_KEY=${API_KEY}\npassword: <your password here>\nsecret_name = "x"\n');
  assert.equal(clean.scan('git commit -m k').stdout, '');
});

test('a quoted password-like key whose value is natural-language text passes; a secret-like value is still caught', () => {
  // 2026-11-17: a locale catalog's Thai login labels stopped a commit and a push as credentials.
  // The key is built at run time, as the shapes above, so this file passes an older scanner too.
  const pw = 'pass' + 'word';
  const catalog = sandbox();
  catalog.stage('messages/th.json', `{\n  "login": {\n    "${pw}": "รหัสผ่านของคุณ",\n    "${pw}Placeholder": "กรอกรหัสผ่าน",\n    "forgot${pw}": "ลืมรหัสผ่าน?",\n    "${pw}Hint": "อย่างน้อย 8 ตัวอักษร",\n    "${pw}Label": "Enter your ${pw}"\n  }\n}\n`);
  const res = catalog.scan('git commit -m "th labels"');
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.stdout, '');
  // A blank alone, a mixed part beside words, a digit (Thai digits too) or one non-ASCII letter in ASCII does not make a value text.
  const secrets = [LONG, 'Tr0ub4dor&3', 'รหัสผ่านลับ123', 'รหัส๑๒๓๔๕๖', 'Xq7#mP2!wZ', 'Xq7#mP2 !wZ9', ' Xq7#mP2!wZ', 'Summer 2024', 'Welcome to Acme1!', 'Xq7#mP2!wZ9 ok', 'Kx9#2mPq ab.Z7!q', 'xK!qZ@mWé$pLvB', 'Contraseña_Segura!', 'pässwörtgeheim'];
  for (const line of [...secrets.map((s) => `${pw}="${s}"`), `sec${'ret'}: 'hunter2hunter'`, `"${pw}": "รหัสผ่าน", "${pw}2": "${LONG}"`]) {
    assert.deepEqual(findInDiff(diffOf([line])), ['f.txt:1'], `missed ${line}`);
  }
  // Long values are read once, not once per word: an earlier regex-lookahead draft took 9 s to over a minute on lines like these.
  for (const line of [`${pw}="${'ก ข'.repeat(66000)}`, `${pw}="${'é'.repeat(66000)}1"`, `${pw}="${'ab '.repeat(300000)}"`]) {
    const start = Date.now();
    findInDiff(diffOf([line]));
    assert.ok(Date.now() - start < 2000, `a ${line.length}-character value took ${Date.now() - start} ms`);
  }
});

// 2026-11-19, feedback from three Macs: test placeholders and config code stopped commits and PRs as credentials.
test('a placeholder in a generic shape passes: a template, an ordinary word, filler words; a vendor shape or a random value is caught', () => {
  const pw = 'pass' + 'word';
  const at = (u, p) => `postgres:\x2f/${u}:${p}@localhost:5432/app`;
  const R = 'Xq7mP2' + 'vL9rT4';
  const placeholders = [`url = f"${at('{cfg.user}', '{cfg.' + pw + '}')}"`, 'const url = `' + at('${user}', '${pass}') + '`', `DATABASE_URL \x3d "${at('u', 'secret')}"`, `DATABASE_URL \x3d "${at('postgres', 'postgres')}"`, `SECRET_KEY \x3d "test-secret"`, `${pw} \x3d "dummy-${pw}"`, `headers = {"authorization"\x3a "Bear${'er'} invalid_token123"}`, `API_KEY\x3dtest_api_key_value_1234`, `TOKEN\x3a "%(token)s"`];
  for (const line of placeholders) assert.deepEqual(findInDiff(diffOf([line])), [], `caught ${line}`);
  const secrets = [`key \x3d "${AWS}"`, `url \x3d "https:\x2f/x:${GH}@github.com/me/r.git"`, `DATABASE_URL \x3d "${at('app', R)}"`, `Authorization\x3a Bear${'er'} 8fJ2kLq9ZxV3mN7pR1tY`, `Authorization\x3a Bear${'er'} abcdefghqrstuvwxyzmn`, `${pw} \x3d "correct-horse-battery-staple"`, `${pw} \x3d "Xq7#mP2vL9"`, `API_KEY\x3d${LONG}`, `API_KEY\x3dtest_${LONG}`, `token \x3d "sk-test-${'a1'.repeat(12)}"`];
  // Review: words with no stand-in marker, a one-word password to another host, and a real URL run on after a placeholder one.
  secrets.push(`${pw} \x3d "admin-${'pass'}-2024"`, `SECRET_KEY \x3d "dev-${'secret'}-key-1234"`, `${pw} \x3d "my-correct-${'horse'}-battery"`, `API_KEY\x3dmy_secret_${'token'}_9999`, `db \x3d "mysql:\x2f/root:${'let'}me${'in'}@db.prod.example.com/app"`,
    `urls = ["${at('u', 'test')}","postgres:\x2f/app:${R}@h2/db"]`, `DB\x3d${at('u', 'secret')},postgres:\x2f/app:${R}@h2/db`, `next \x3d "https:\x2f/u:{p}@x.com/?next=https:\x2f/app:${R}@h2/db"`);
  for (const line of secrets) assert.deepEqual(findInDiff(diffOf([line])), ['f.txt:1'], `missed ${line}`);
  // A placeholder beside a real value on one line does not hide it.
  assert.deepEqual(findInDiff(diffOf([`a = "${at('u', '{p}')}" b = "${at('app', R)}"`])), ['f.txt:1']);
});

// #518: a test fixture typed by hand (an alphabet after a token prefix) stopped a commit; #513: a lower-case
// kebab-case note slug after sk- did too. Built at run time, so this file passes an older scanner.
test('a value typed in order or a kebab-case sk- slug passes; a random value, a weak real password or a real sk- key stops', () => {
  const gp = 'gh' + 'p_';
  const sk = 's' + 'k-';
  const abc = 'abcdefghijklmnop';
  const R = 'Xk9mQ2vL7pR4zT8w' + 'B3nC6yH1jF5dS0aE';
  const pass = [
    `x='GH_TOKEN=${gp}${abc}qrstuvwxyz0123'`, // the issue's line, in a file that is no test by its name
    `x='GH_TOKEN=${gp}${abc}1234'`,
    `API_KEY=${'0123456789'}abcdef`,
    `SECRET: ${'x'.repeat(24)}`,
    // The same key 8 or more times, and a run of exactly 8 that is more than half the value.
    `API_KEY=${'z'.repeat(16)}`,
    `API_KEY=${abc.slice(0, 8)}-q1`,
    `see [[${sk}example-memory-earnings-preview-2026]]`,
    `slug = "${sk}acme-corp-q3-notes-2026"`,
  ];
  for (const line of pass) assert.deepEqual(findInDiff(diffOf([line], 'tests/example.sh')), [], `caught ${line}`);
  const stop = [
    `x='GH_TOKEN=${gp}${R}abcd'`,
    `API_KEY=${R}`,
    // A short run in a real-looking value: the run is not most of it.
    `DB_PASSWORD=password${'12345678'}`,
    // Weak real passwords with a long run in them (code review): the run is not three quarters of the value.
    `MYSQL_PASSWORD=Company${'123456789'}`,
    `ADMIN_PASSWORD=Qwerty${'1234567890'}`,
    `DB_PASSWORD=password${'123456789'}`,
    `API_KEY=Xk9mQ2vL-${abc}qrstu`,
    `API_KEY=${R}${abc}`,
    // A key name in order does not count; the value is what is read.
    `ABCDEFGHIJ_TOKEN=${R}`,
    // A URL's host in order never hides its password.
    `DATABASE_URL=postgres:\x2f/app:${R}@abcdefghij.example.com/db`,
    // A vendor prefix at its full length stays a finding however its value reads.
    `x = "${gp}${abc}${abc}${abc.slice(0, 4)}"`,
    `${sk}${R}${R}`,
    `${sk}proj-${R}`,
    `${sk}ant-api03-${R}`,
    `${sk}example-${R}`,
    // A mixed letters-and-digits part, as a UUID-shaped key has, is no slug word.
    `${sk}3f9a2c1d-7b4e-4a8f-9c2d-1e5f7a9b3c4d`,
    // Slug limits: a letters-only part in mixed case, a word past 20 letters, a number past 4 digits.
    `${sk}AbCdEfGhIj-KlMnOpQrSt-UvWx`,
    `${sk}abcdefghijklmnopqrstuvwxyz-notes`,
    `${sk}123456789-notes-draft`,
  ];
  for (const line of stop) assert.deepEqual(findInDiff(diffOf([line], 'tests/example.sh')), ['tests/example.sh:1'], `missed ${line}`);
});

// #369: a made-up fixture in a Go test stopped a commit, and so did SQL setting a password column to an expression
// or a short literal. Values are built at run time, as above, so this file passes an older scanner too.
test('a marked fixture in a test file, a SQL expression and a short test literal pass; real-looking values still stop', () => {
  const pw = 'pass' + 'word';
  const ex = 'exam' + 'ple';
  const hex = '0123456789' + 'abcdef';
  const fixture = `const adminTestToken = "${ex}-admin-test-token-${hex}"`;
  const at = (file, line) => findInDiff(diffOf([line], file), { tests: true });
  // A test by its file name alone; a word inside the name (key, env, conf, cred, seed) never unmakes one.
  const tests = ['internal/auth/example_test.go', 'src/auth.test.ts', 'e2e/login.spec.ts', 'spec/auth_spec.rb', 'tests/test_auth.py', 'src/AuthTest.java', 'App/Tests/AuthTests.swift', 'src/__tests__/auth.js',
    'app/test_auth.py', 'src/test_settings.py', 'x/keyboard.test.js', 'x/monkey_test.py', 'x/environment_test.go', 'x/turnkey.spec.ts', 'x/hotkeys.test.ts', 'x/confirm.test.js',
    'x/conference.test.js', 'x/credit_card.test.js', 'x/keycloak_auth_test.go', 'x/venv_test.py', 'x/seeder_test.go'];
  for (const file of tests) {
    assert.deepEqual(at(file, fixture), [], `caught in ${file}`);
    assert.deepEqual(at(file, `DB_${pw.toUpperCase()}='prodpass991'`), [], `caught a short test literal in ${file}`);
  }
  // Outside a test file, the same fixture is still a finding, and so it is in a dotenv, key, secrets, data or config
  // file named or placed like a test (deployed or read as config), and in what leaves another way (findInDiff
  // without tests: egress-scan).
  const configs = ['tests/.env', '.env.test.local', 'e2e/.env', 'fixtures/prod.env', 'tests/secrets.test.yml', 'testdata/env.txt',
    '.github/workflows/deploy-test.yml', 'deploy/prod_test.tfvars', 'prod/manifest-test.yaml', 'config/app-spec.yml', 'k8s/e2e/deploy.yaml',
    'fixtures/prod.env.json', 'prod/x.test.json', 'tests/app.toml', '.github/tests/check.sh',
    // A deploy script, or a config, seed or settings module named or placed near tests, is no test file.
    'scripts/deploy-test.sh', 'scripts/deploy_test.sh', 'tests/deploy.sh', 'e2e/config.ts', 'fixtures/seed.py', 'testdata/env.go', 'src/abTest.js',
    'src/tests/settings.py', 'tests/auth.mjs',
    // A folder never makes a test: setup, config and helpers under tests/ or spec/ are read as any file.
    'tests/prod.py', 'tests/production.js', 'tests/db.py', 'tests/database.js', 'tests/deploy.py', 'tests/vault.py', 'tests/local.py', 'tests/defaults.js',
    'tests/__init__.py', 'spec/spec_helper.rb', 'spec/support/database.rb', 'tests/jest.setup.js',
    // A config, settings, env, credential, key, seed or fixture module is no test by its name either, in any case.
    'Tests/Config.cs', 'tests/Settings.py', 'tests/CONFIG.js', 'tests/settings_prod.py', 'tests/envs.py', 'tests/environment.js', 'tests/dotenv.js',
    'tests/app.config.js', 'tests/config/prod.js', 'tests/settings/index.js', 'tests/creds.py', 'tests/keys.py', 'tests/fixtures/users.py'];
  for (const file of ['internal/auth/example.go', ...configs]) {
    assert.deepEqual(at(file, fixture), [`${file}:1`], `missed in ${file}`);
    assert.deepEqual(at(file, `${pw} = "k8x2q9z7m1w"`), [`${file}:1`], `missed a short password in ${file}`);
    assert.deepEqual(at(file, `DB_${pw.toUpperCase()}='prodpass991'`), [`${file}:1`], `missed a short literal in ${file}`);
  }
  assert.deepEqual(findInDiff(diffOf([fixture], 'x/a_test.go')), ['x/a_test.go:1']);
  // A tail longer than 16 hex is a real key's length, whatever words come before it.
  assert.deepEqual(at('x/a_test.go', `API_KEY = "test-live-${hex}${hex}"`), ['x/a_test.go:1']);
  // In a test file, a value with no stand-in word, a random value and a vendor shape still are findings.
  for (const line of [`const adminToken = "prod-admin-token-${hex}"`, `API_KEY\x3d${LONG}`, `API_KEY\x3dtest_${LONG}`, `key \x3d "${AWS}"`, `t.Setenv("GH", "${GH}")`, `${pw} \x3d "Summer2024!"`, `${pw} \x3d "Xq7#mP2vL9"`, `${pw} \x3d "hunter2hunter2"`]) {
    assert.deepEqual(at('x/a_test.go', line), ['x/a_test.go:1'], `missed ${line}`);
  }
  // SQL: a password column set to an expression passes anywhere; a short lowercase literal passes in a test file.
  const sql = (v) => `db.Exec(\`UPDATE app_user SET ${pw} = ${v} WHERE id = $1\`, id)`;
  for (const v of [`'x' || md5(random()::text)`, `'tmp_${'pass'}_' || md5(random()::text)`, `'reset-user-' || gen_random_uuid()`, `'tmp_${'pass'}_' || $2`, `'tmp_${'pass'}_' || salt`, '$1', `'b2'`]) {
    assert.deepEqual(at('x/repo.go', sql(v)), [], `caught ${v}`);
  }
  assert.deepEqual(at('x/repo.go', sql(`'Xq7mP2vL9abc' || lower('a')`)), ['x/repo.go:1']);
  // A statement split over lines (SET at the line's start), an upsert, and an aliased table pass too.
  for (const line of [`  SET ${pw} = 'reset-pw-' || md5(random()::text)`, `ON CONFLICT (id) DO UPDATE SET ${pw} = 'reset-pw-' || $2`, `UPDATE app_user AS u SET ${pw} = 'reset-pw-' || $2`,
    `UPDATE app_user SET name = 'Bob', ${pw} = 'reset-pw-' || $2`]) {
    assert.deepEqual(at('x/m.sql', line), [], `caught ${line}`);
  }
  // A line that starts with SET is SQL only in an .sql file.
  assert.deepEqual(at('x/app.js', `  SET ${pw} = 'admin-pass-' || x`), ['x/app.js:1']);
  // A literal after the || (any SQL string form), or in a later assignment, can be the secret: the line is read.
  const sec = 'sec' + 'ret';
  for (const tail of [`E'Xk9mQ2vL7pR4zT8w'`, `('Xk9mQ2vL7pR4zT8w')`, `$$Xk9mQ2vL7pR4zT8w$$`, `$k$Xk9mQ2vL7pR4zT8w$k$`, `U&'Xk9mQ2vL7pR4zT8w'`, `CONCAT('Xk9mQ2vL7pR4zT8w')`,
    `md5(x), ${sec} = 'pfx-' || E'Zq8wN3vB6yH1kL4m'`,
    // MySQL reads "…" as a string; a hex literal or a chr() chain spells one.
    `CONCAT("Xk9mQ2vL7pR4zT8w");`, `("Xk9mQ2vL7pR4zT8w")`, `/* c */ "Xk9mQ2vL7pR4zT8w"`, '`Xk9mQ2vL7pR4zT8w`', `0x586b396d5132764c`, `CHR(88) || CHR(107)`]) {
    const line = `UPDATE users SET ${pw} = 'reset-user-' || ${tail}`;
    assert.deepEqual(at('x/m.sql', line), ['x/m.sql:1'], `missed ${line}`);
    assert.deepEqual(findInDiff(diffOf([line], 'x/m.sql')), ['x/m.sql:1'], `egress missed ${line}`);
  }
  // An expression left open at the line's end goes on to a line the scan reads on its own, which can hold the
  // literal; a long digit run or a mixed letter-and-digit token after the || is a value.
  const open = [`UPDATE users SET ${pw} = 'reset-user-' || CONCAT(`, `UPDATE users SET ${pw} = 'reset-user-' || (`, `  SET ${pw} = 'reset-pw-' || md5(random()::text),`,
    `UPDATE users SET ${pw} = 'reset-user-' || md5(x) ||`, `UPDATE users SET ${pw} = 'reset-user-' || 9182736455463728`, `UPDATE users SET ${pw} = 'reset-user-' || [Xk9mQ2vL7pR4zT8w]`,
    `UPDATE users SET ${pw} = 'reset-user-' || Xk9mQ2vL7pR4zT8w`];
  for (const line of open) assert.deepEqual(at('x/m.sql', line), ['x/m.sql:1'], `missed ${line}`);
  assert.deepEqual(at('x/m.sql', `UPDATE users SET ${pw} = 'reset-user-' || CONCAT(`).concat(at('x/m.sql', `  'Xk9mQ2vL7pR4zT8w');`)), ['x/m.sql:1']);
  for (const line of ['db.query(`UPDATE users SET ' + pw + " = 'reset-user-' || CONCAT(", `db.query("UPDATE users SET ${pw} = 'reset-user-' || CONCAT(" +`,
    `const q = "UPDATE users SET ${pw} = 'reset-user-' || md5(x) " +`, `q = ("UPDATE users SET ${pw} = 'reset-user-' || md5(x) "`,
    `$q = "UPDATE users SET ${pw} = 'reset-user-' || md5(x) " .`]) {
    assert.deepEqual(at('x/app.js', line), ['x/app.js:1'], `missed ${line}`);
  }
  // A host call that goes on after the query string closed is no open SQL.
  assert.deepEqual(at('x/app.js', `db.query("UPDATE users SET ${pw} = 'reset-user-' || $1 WHERE id = $2",`), []);
  assert.deepEqual(at('x/app.py', `q = "UPDATE users SET ${pw} = 'reset-user-' || md5(x)"`), []);
  assert.deepEqual(at('x/app.js', `db.query(\`UPDATE users SET ${pw} = 'reset-user-' || md5(random()::text) WHERE id = $1\`, [id])`), []);
  const upsert = `INSERT INTO users (id) VALUES (1) ON DUPLICATE KEY UPDATE ${pw} = 'reset-user-' || CONCAT("Xk9mQ2vL7pR4zT8w")`;
  assert.deepEqual(at('x/m.sql', upsert), ['x/m.sql:1'], 'missed the MySQL upsert');
  // In host code, a lone " after the || only closes the query string; an escaped pair is a literal.
  assert.deepEqual(at('x/app.js', `db.query("UPDATE users SET ${pw} = 'reset-user-' || $1", [id])`), []);
  assert.deepEqual(at('x/app.js', `db.query("UPDATE users SET ${pw} = 'reset-user-' || \\"Xk9mQ2vL7pR4zT8w\\"")`), ['x/app.js:1']);
  // SET in a comment or a log string before code is not SQL.
  for (const line of [`/* UPDATE t SET */ const ${pw} = 'reset-user-' || process.env.PW`, `log("UPDATE t SET x"), ${pw} = 'reset-user-' || fallback`]) {
    assert.deepEqual(at('x/app.js', line), ['x/app.js:1'], `missed ${line}`);
  }
  // Outside an SQL assignment, || is a fallback and the literal is the password: a SET, VALUES, UPDATE or INSERT
  // word in code before it, a lowercase or ended statement, or SET used as a name changes nothing. In SQL, a
  // literal that is not a short prefix is the password itself.
  for (const line of [`const ${pw} = 'zebrakitchen77' || process.env.PW`, `${pw}='zebrakitchen77' || true`,
    `const v = Object.values(cfg); const ${pw} = 'hunter2hunt' || process.env.X`, `cache.set(k, 1); const ${pw} = 'zq8x7m2kw9p' || fallback`,
    `rows.insert(0, x); db_${pw} = 'zq8x7m2kw9p' || default`, `SET = 1; ${pw} = 'zq8x7m2kw9p' || ENV['X']`, `SET = 1; ${pw} = 'reset-pw-' || ENV['X']`,
    `q("UPDATE t SET a = 1"); const ${pw} = 'reset-pw-' || x`, `update users set ${pw} = 'reset-pw-' || md5(x)`,
    `UPDATE users SET ${pw} = 'zq8x7m2kw9pa7k3' || x`, `UPDATE users SET ${pw} = 'correcthorsebatterystaple' || x`, `UPDATE users SET ${pw} = 'correct-horse-battery-' || x`]) {
    assert.deepEqual(at('x/app.js', line), ['x/app.js:1'], `missed ${line}`);
    assert.deepEqual(findInDiff(diffOf([line], 'x/app.js')), ['x/app.js:1'], `egress missed ${line}`);
  }
  assert.deepEqual(at('x/repo_test.go', sql(`'user-b2-pw'`)), []);
  assert.deepEqual(at('x/repo.go', sql(`'user-b2-pw'`)), ['x/repo.go:1']);
  for (const v of [`'Summer2024!'`, `'Xq7#mP2vL9'`, `'hunter2hunter2'`, `'Xq7#mP2vL9' || 'x'`]) {
    assert.deepEqual(at('x/repo_test.go', sql(v)), ['x/repo_test.go:1'], `missed ${v}`);
  }
});

test('a YAML key with its value on the next, indented line is caught', () => {
  const { stage, scan } = sandbox();
  stage('config.yml', `db:\n  password:\n    ${LONG}\n`);
  asks(scan('git commit -m y'), 'yaml split');
  const block = sandbox();
  block.stage('config.yml', `api_key: |\n  ${LONG}\n`);
  asks(block.scan('git commit -m y'), 'yaml block');
});

test('an added line that starts with "++" is still scanned', () => {
  const { stage, scan } = sandbox();
  stage('notes.txt', `-- old\n++ ${AWS}\n`);
  asks(scan('git commit -m x'), '++ line');
});

test('only commit and push are scanned', () => {
  const { stage, scan } = sandbox();
  stage('config.js', `const k = "${AWS}";\n`);
  for (const cmd of ['git status', 'git diff --cached', 'git log -1', 'git stash list', 'ls -la', 'echo commit']) assert.equal(scan(cmd).stdout, '', cmd);
});

test('git add before commit in one command: unstaged and untracked files are scanned too', () => {
  const { repo, scan } = sandbox();
  writeFileSync(join(repo, 'README.md'), `# demo\n${GH}\n`);
  asks(scan('git add -A && git commit -m wip'), 'add -A');
  const second = sandbox();
  writeFileSync(join(second.repo, 'new.txt'), `${AWS}\n`);
  const res = second.scan('git add . && git commit -m wip');
  asks(res, 'add .');
  assert.match(res.reason, /new\.txt:1/);
  assert.equal(second.scan('git commit -am wip').decision, undefined, 'commit -a takes tracked files only');
  const third = sandbox();
  writeFileSync(join(third.repo, 'README.md'), `${AWS}\n`);
  asks(third.scan('git commit -am wip'), 'commit -am');
});

test('git stage, git add -f of an ignored file, pathspec, -i and -o commits are scanned', () => {
  const a = sandbox();
  writeFileSync(join(a.repo, 'new.txt'), `${AWS}\n`);
  asks(a.scan('git stage new.txt && git commit -m x'), 'stage');
  const b = sandbox();
  writeFileSync(join(b.repo, '.gitignore'), 'secret.txt\n');
  writeFileSync(join(b.repo, 'secret.txt'), `${AWS}\n`);
  asks(b.scan('git add -f secret.txt && git commit -m x'), 'add -f');
  const c = sandbox();
  writeFileSync(join(c.repo, 'README.md'), `${AWS}\n`);
  asks(c.scan('git commit -m x README.md'), 'pathspec');
  asks(c.scan('git commit -i README.md -m x'), '-i');
  asks(c.scan('git commit -o -m x -- README.md'), '-o');
});

test('wrapped and redirected forms of git commit are scanned', () => {
  const { home, repo, stage, scan } = sandbox();
  stage('c.js', `${AWS}\n`);
  const abs = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  for (const cmd of ['(git commit -m x)', '{ git commit -m x; }', 'command git commit -m x', `${abs} commit -m x`, 'env git commit -m x', 'sudo git commit -m x', 'FOO=1 git commit -m x', 'git --no-pager commit -m x']) {
    asks(scan(cmd), cmd);
  }
  for (const cmd of [`git --git-dir=${repo}/.git --work-tree=${repo} commit -m x`, `git --git-dir ${repo}/.git commit -m x`, `GIT_DIR=${repo}/.git git commit -m x`, `GIT_DIR=${repo}/.git GIT_WORK_TREE=${repo} git commit -m x`, `git -C ${repo} commit -m x`, `cd ${repo} && git commit -m x`]) {
    asks(scan(cmd, home), cmd);
  }
});

test('a git alias is resolved through git config', () => {
  const { repo, stage, scan } = sandbox();
  git(repo, 'config', 'alias.ci', 'commit -v');
  git(repo, 'config', 'alias.save', '!git add -A && git commit');
  stage('c.js', `${AWS}\n`);
  asks(scan('git ci -m x'), 'alias ci');
  asks(scan('git save'), 'shell alias: scan everything');
});

test('a line that cannot be parsed with certainty scans everything; ignored files only when it forces', () => {
  const { repo, scan } = sandbox();
  writeFileSync(join(repo, 'README.md'), `${AWS}\n`);
  asks(scan('sh -c "git commit -am x"'), 'sh -c tracked');
  const b = sandbox();
  writeFileSync(join(b.repo, '.gitignore'), 'local/\n');
  mkdirSync(join(b.repo, 'local'));
  writeFileSync(join(b.repo, 'local', 'key.txt'), `${AWS}\n`);
  asks(b.scan('bash -c "git add -f local && git commit -m x"'), 'forced add');
  for (const cmd of ['eval "git commit -m x"', 'git $(echo commit) -m x', 'echo x | xargs git commit -m']) assert.equal(b.scan(cmd).stdout, '', `${cmd}: an ignored file alone is not scanned`);
  writeFileSync(join(b.repo, 'new.txt'), `${AWS}\n`);
  for (const cmd of ['eval "git commit -m x"', 'git $(echo commit) -m x', 'echo x | xargs git commit -m']) asks(b.scan(cmd), cmd);
});

// A hidden step's push may send any ref the remote lacks: the stash, another remote's branch. A forced add in a
// hidden step takes an ignored file. Each is a real secret that would leave unseen.
test('a hidden push scans the stash and other remotes\' refs; a forced hidden add scans ignored files', () => {
  const { home, repo, scan } = sandbox();
  const origin = join(home, 'origin.git');
  const fork = join(home, 'fork.git');
  git(home, 'init', '-q', '--bare', origin);
  git(home, 'init', '-q', '--bare', fork);
  git(repo, 'remote', 'add', 'origin', origin);
  git(repo, 'push', '-q', 'origin', 'main');
  // Clean so far: a hidden push of the stash gives no output when the stash holds no secret.
  writeFileSync(join(repo, 'README.md'), '# demo, edited\n');
  git(repo, 'stash', '-q');
  assert.equal(scan('eval "git push origin refs/stash:refs/heads/leak"').stdout, '', 'a clean stash');
  git(repo, 'stash', 'drop', '-q');
  writeFileSync(join(repo, 'README.md'), `${AWS}\n`);
  git(repo, 'stash', '-q');
  for (const cmd of ['git -c remote.origin.push=refs/stash:refs/heads/leak push origin', 'eval "git push origin refs/stash:refs/heads/leak"']) asks(scan(cmd), cmd);
  git(repo, 'stash', 'drop', '-q');
  // Another remote's branch holds the key; origin lacks it.
  const other = join(home, 'other');
  git(home, 'clone', '-q', repo, other);
  writeFileSync(join(other, 'keys.txt'), `${AWS}\n`);
  git(other, 'add', 'keys.txt');
  git(other, 'commit', '-q', '-m', 'k');
  git(other, 'push', '-q', fork, 'HEAD:refs/heads/main');
  git(repo, 'remote', 'add', 'fork', fork);
  git(repo, 'fetch', '-q', 'fork');
  asks(scan('git -c remote.origin.push=refs/remotes/fork/main:refs/heads/leak push origin'), 'a fork ref pushed through config');
  // An ignored .env a hidden step adds with -f.
  const b = sandbox();
  writeFileSync(join(b.repo, '.gitignore'), '.env\n');
  writeFileSync(join(b.repo, '.env'), `AWS_ACCESS_KEY_ID=${AWS}\n`);
  asks(b.scan('eval "git add -f .env" && git commit -m x && git push origin main'), 'a forced add hidden in eval');
  assert.equal(b.scan('eval "git add .env" && git commit -m x').stdout, '', 'an ignored file no add forces is not scanned');
});

// A sh -c body is read like the line around it: a git add before it counts for a commit inside
// it, and a cd inside it ends with the subshell.
test('a sh -c body shares the line state, and its cd does not outlast it', async () => {
  const { gitActions } = await import('../scripts/secret-scan.mjs');
  const cwd = tempDir();
  const acts = gitActions(`sh -c 'cd /elsewhere && git commit -m x'; git push`, cwd);
  assert.deepEqual(acts.map((a) => [a.kind, a.ctx.dir]), [['commit', '/elsewhere'], ['push', cwd]]);
  const b = sandbox();
  writeFileSync(join(b.repo, 'new.txt'), `${AWS}\n`);
  asks(b.scan(`git add new.txt && bash -c 'git commit -m x'`), 'add outside, commit inside');
  // Not read as a body, so the whole line stays a scan of everything, never no action: more options
  // after -c, a shell fed from a pipe or here-string, a GIT_DIR prefix, a -c after a script.
  for (const cmd of ["sh -c -- 'git push'", "bash -c -e 'git push'", "echo 'git commit -m x' | sh -c 'sh'", "sh -c '. /dev/stdin' <<< 'git commit -m x'", "GIT_DIR=/o/.git sh -c 'git commit -m x'", "bash deploy.sh -c 'git push'"]) {
    assert.deepEqual(gitActions(cmd, cwd).map((a) => [a.kind, a.sure]), [['any', undefined]], cmd);
  }
});

test('.gitattributes cannot hide added lines as binary or through a textconv driver', () => {
  const { repo, stage, scan } = sandbox();
  stage('.gitattributes', '*.txt -diff\n*.cfg diff=hide\n');
  git(repo, 'commit', '-q', '-m', 'attrs');
  git(repo, 'config', 'diff.hide.textconv', 'true');
  stage('a.txt', `${AWS}\n`);
  asks(scan('git commit -m x'), '-diff');
  const b = sandbox();
  b.stage('.gitattributes', '*.cfg diff=hide\n');
  git(b.repo, 'commit', '-q', '-m', 'attrs');
  git(b.repo, 'config', 'diff.hide.textconv', 'true');
  b.stage('a.cfg', `${AWS}\n`);
  asks(b.scan('git commit -m x'), 'textconv');
});

test('git -C <dir> commit scans that repo', () => {
  const { home, repo, stage, scan } = sandbox();
  stage('config.js', `const k = "${AWS}";\n`);
  asks(scan(`git -C ${repo} commit -m x`, home), '-C');
  asks(scan(`cd ${repo} && git commit -m x`, home), 'cd');
});

test('a git add in one repo does not pull untracked files of another repo into its commit', () => {
  const a = sandbox();
  const b = sandbox();
  writeFileSync(join(b.repo, 'scratch.txt'), `${AWS}\n`);
  writeFileSync(join(a.repo, 'ok.txt'), 'fine\n');
  assert.equal(a.scan(`git -C ${a.repo} add . && git -C ${b.repo} commit -m x`).stdout, '');
});

function pushed(opts) {
  const s = sandbox(opts);
  const remote = join(s.home, 'remote.git');
  git(s.home, 'init', '-q', '--bare', remote);
  git(s.repo, 'remote', 'add', 'origin', remote);
  git(s.repo, 'push', '-q', 'origin', 'main');
  git(s.repo, 'fetch', '-q', 'origin');
  return s;
}

test('git push scans the commits no remote has yet', () => {
  const { repo, scan, stage } = pushed();
  assert.doesNotMatch(scan('git push origin HEAD:main').reason, /secret scan/, 'nothing new to push');
  stage('deploy.sh', `export AWS_KEY=${AWS}\n`);
  git(repo, 'commit', '-q', '-m', 'deploy');
  const res = scan('git push origin HEAD:main');
  asks(res, 'push HEAD');
  assert.match(res.reason, /deploy\.sh:1/);
});

test('env takes a word holding = and a blank as an assignment: the git push after it is scanned (#316)', () => {
  const { repo, scan, stage } = pushed();
  stage('deploy.sh', `export AWS_KEY=${AWS}\n`);
  git(repo, 'commit', '-q', '-m', 'deploy');
  for (const cmd of ['env X=1 git push origin HEAD:main', "env 'a b=1' git push origin HEAD:main", "env 'a{b=1' git push origin HEAD:main", 'env A="$(date)" git push origin HEAD:main']) {
    const res = scan(cmd);
    asks(res, cmd);
    assert.match(res.reason, /deploy\.sh:1/, cmd);
  }
  // Read as a push, not the catch-all scan. A bare push in a folder with no repo runs no git, so the scan's
  // time budget, counted from this file's import, cannot run out in a long suite.
  const cwd = tempDir();
  for (const cmd of ['env X=1 git push', "env 'a b=1' git push", "env 'a{b=1' git push", 'env A="$(date)" git push']) {
    assert.deepEqual(gitActions(cmd, cwd).map((a) => a.kind), ['push'], cmd);
  }
  // An expansion before the = can leave none, so ${A:=git} is the program, not an assignment; an env flag holding = is no assignment.
  // A word with an expansion keeps the NAME= rule: a substitution's text is not in the word, and an unquoted $X may
  // split into the program. A GIT_* value from an expansion is unknown.
  for (const cmd of ['env ${A:=git} push', 'env --unset=X git push', 'env $(echo git push -o)=x origin', 'env "$(echo git push -o)=x" origin', 'env `echo git push -o`=x origin', "X='1 git'; env 'a b'=$X push", 'env "a b=$HOME" git push', 'env GIT_DIR=$D git push']) {
    assert.deepEqual(gitActions(cmd, cwd).map((a) => a.kind), ['any'], cmd);
  }
});

// The shell reads no assignment in a word whose text before the first = comes from a substitution: it expands
// $(echo git push -o)X=1 origin to git push -oX=1 origin, a push (#319).
test('a substitution before a word\'s = makes it the program, not an assignment: the push in it is scanned (#319)', () => {
  const { repo, scan, stage } = pushed();
  stage('deploy.sh', `export AWS_KEY=${AWS}\n`);
  git(repo, 'commit', '-q', '-m', 'deploy');
  const hidden = ['$(echo git push -o)X=1 origin HEAD:main', 'env $(echo git push -o)X=1 origin HEAD:main', '"$(echo git push -o)"X=1 origin HEAD:main', '`echo git push -o`X=1 origin HEAD:main', 'X$(echo)=1 git push origin HEAD:main'];
  for (const cmd of hidden) {
    const res = scan(cmd);
    asks(res, cmd);
    assert.match(res.reason, /deploy\.sh:1/, cmd);
  }
  const cwd = tempDir();
  for (const cmd of hidden) assert.deepEqual(gitActions(cmd, cwd).map((a) => a.kind), ['any'], cmd);
  // An export whose name a substitution starts may set GIT_DIR, so the push after it is no sure push in this folder.
  for (const cmd of ['export $(echo GIT)_DIR=/o; git push', 'export GIT_DIR=/o; git push']) {
    assert.deepEqual(gitActions(cmd, cwd).map((a) => [a.kind, a.sure]), [['any', undefined]], cmd);
  }
  // A substitution after the = keeps the assignment, so the push is read as a push (after env, a quoted one, #323).
  for (const cmd of ['X=$(date) git push', 'env X="$(date)" git push', 'X=a$(date)b git push']) {
    assert.deepEqual(gitActions(cmd, cwd).map((a) => a.kind), ['push'], cmd);
  }
});

test('push of another branch, --all, a renaming refspec, --tags and --mirror are scanned', () => {
  const { repo, scan, stage } = pushed();
  git(repo, 'checkout', '-q', '-b', 'feat');
  stage('k.txt', `${AWS}\n`);
  git(repo, 'commit', '-q', '-m', 'k');
  git(repo, 'tag', 'v1');
  git(repo, 'checkout', '-q', 'main');
  for (const cmd of ['git push origin feat', 'git push --all', 'git push origin feat:main', 'git push origin +feat', 'git push --tags', 'git push origin v1', 'git push --mirror', 'git push origin refs/heads/*:refs/heads/*']) asks(scan(cmd), cmd);
});

test('a secret added while resolving a merge is caught on push', () => {
  const { repo, scan, stage } = pushed();
  git(repo, 'checkout', '-q', '-b', 'side');
  stage('README.md', 'side\n');
  git(repo, 'commit', '-q', '-m', 'side');
  git(repo, 'checkout', '-q', 'main');
  stage('README.md', 'main\n');
  git(repo, 'commit', '-q', '-m', 'main');
  spawnSync('git', ['merge', 'side'], { cwd: repo });
  writeFileSync(join(repo, 'README.md'), `merged ${AWS}\n`);
  git(repo, 'add', 'README.md');
  git(repo, 'commit', '-q', '--no-edit');
  asks(scan('git push origin main'), 'merge');
});

test('the secret-scan switch: off skips the scan, auto lets it through with a warning', () => {
  const off = sandbox({ safety: (repo) => ({ [`repo:${repo}/.git`]: { 'secret-scan': 'off' } }) });
  off.stage('c.js', `${AWS}\n`);
  assert.equal(off.scan('git commit -m x').stdout, '');
  const auto = sandbox({ safety: () => ({ global: { 'secret-scan': 'auto' } }) });
  auto.stage('c.js', `${AWS}\n`);
  const res = auto.scan('git commit -m x');
  assert.equal(res.decision, undefined);
  assert.match(res.out.systemMessage, /c\.js:1/);
});

test('a hand-written secret-scan off with no confirmed log line is ignored', () => {
  const s = sandbox({ handWritten: true, safety: (repo) => ({ global: { 'secret-scan': 'off' }, [`repo:${repo}/.git`]: { 'secret-scan': 'off' } }) });
  s.stage('c.js', `${AWS}\n`);
  asks(s.scan('git commit -m x'), 'hand-written off');
});

test('a repo switch keyed by another folder of the same name does not apply', () => {
  const s = sandbox({ safety: () => ({ 'repo:shop-demo-api': { 'secret-scan': 'off' } }) });
  s.stage('c.js', `${AWS}\n`);
  asks(s.scan('git commit -m x'), 'name-only key');
});

test('push asks per scope; no second ask while the native ask rule matches', () => {
  // Push is auto by default for every user since 2026-11-25.
  const plain = sandbox();
  assert.equal(plain.scan('git push').stdout, '', 'push defaults to auto');
  const asks = () => ({ global: { push: 'ask' } });
  const res = sandbox({ safety: asks }).scan('git push');
  assert.equal(res.decision, 'ask');
  assert.match(res.reason, /push = ask in global/);
  const native = { permissions: { ask: ['Bash(git push *)'] } };
  assert.equal(sandbox({ safety: asks, settings: native }).scan('git push').stdout, '');
  assert.equal(sandbox({ safety: asks, settings: native }).scan('git -C . push').decision, 'ask', 'the native rule does not match -C');
  assert.equal(sandbox({ safety: (repo) => ({ global: { push: 'ask' }, [`repo:${repo}/.git`]: { push: 'auto' } }) }).scan('git push').stdout, '', 'the repo switch comes first');
  assert.equal(sandbox({ safety: () => ({ global: { push: 'off' } }) }).scan('git push').stdout, '');
  assert.equal(sandbox({ safety: () => ({ global: { commit: 'ask' } }) }).scan('git commit -m x').decision, 'ask');
  assert.equal(plain.scan('git commit -m x').stdout, '', 'commit defaults to auto');
});

test('a cut-off safety.json that held a repo push ask still asks before a push', () => {
  const s = sandbox({ safety: (repo) => ({ [`repo:${repo}/.git`]: { push: 'ask' } }) });
  const file = join(s.env.CLAUDE_CONFIG_DIR, 'onscope', 'safety.json');
  assert.equal(s.scan('git push').decision, 'ask', 'the stored ask, while the file parses');
  writeFileSync(file, readFileSync(file, 'utf8').slice(0, 40));
  const res = s.scan('git push');
  assert.equal(res.decision, 'ask', res.stderr);
  assert.match(res.reason, /push = ask in safety\.json \(it does not parse\)/);
  assert.equal(s.scan('git commit -q -m x --allow-empty').stdout, '', 'commit stays at its default');
});

// Review 2026-11-25: a stored push value that is not ask, auto or off read as no switch, so push ran at the
// default auto with no word. It reads as ask, with a one-line warning.
test('a push switch that holds no known value asks, with a one-line warning', () => {
  for (const switches of [{ global: { push: 'Ask' } }, { global: { push: 'always' } }, { global: { push: null } }, { global: { push: 'xyz' } }, { global: 'ask' }]) {
    const res = sandbox({ safety: () => switches, handWritten: true }).scan('git push');
    assert.equal(res.decision, 'ask', JSON.stringify(switches));
    assert.match(res.reason, /^onscope: .* in safety\.json holds .*, so (it|every line there) reads as ask until it is fixed\.$/m, JSON.stringify(switches));
  }
});

// Rule 2: deleting a remote branch asks. Review 2026-11-25: with push auto by default, the hook let it run.
test('a push that can delete a remote branch asks while push is auto, in every spelling', () => {
  const plain = sandbox();
  const DELETES = /^onscope: this git push can delete a branch or tag on the remote, which always asks, also while push = auto by default\.$/m;
  for (const command of ['git push origin --delete old', 'git push -d origin old', 'git push --del origin old', 'git push -fd origin old', 'git push origin :old', 'git push origin +:old', 'git push --prune origin', 'git push --mirror origin']) {
    const res = plain.scan(command);
    assert.equal(res.decision, 'ask', command);
    assert.match(res.reason, DELETES, command);
  }
  for (const command of ['git push origin main', 'git push origin :', 'git push -o d origin main', 'git push -od origin main', 'git push --dry-run origin main']) assert.doesNotMatch(plain.scan(command).stdout, /can delete a branch/, command);
  const off = sandbox({ safety: () => ({ global: { push: 'off' } }) }).scan('git push origin :old');
  assert.equal(off.decision, 'ask', 'push off too');
  assert.match(off.reason, /also while push = off in global\.$/m);
});

// Since 2026-11-25 the defaults are the same for every /setup preset, so a run reads no /setup record for them.
test('the safety defaults read no /setup record: commit and push pass under the default preset', () => {
  const { env, scan } = sandbox();
  writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'onscope', 'setup-state.json'), JSON.stringify({ version: 1, preset: 'default', original: 'none', added: {} }));
  const res = scan('git commit -q -m x --allow-empty && git push && git push', undefined, { COUNT_READS: 'setup-state.json', NODE_OPTIONS: `--import=${join(ROOT, 'tests', 'fixtures', 'count-reads.mjs')}` });
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.stdout, '', 'commit auto, push auto');
  assert.match(res.stderr, /reads=0\n/);
});

test('untracked files: symlinks and folders are skipped; big or binary files ask by name', () => {
  const { repo, scan } = sandbox();
  symlinkSync(join(repo, 'nowhere'), join(repo, 'dangling'));
  symlinkSync('/etc', join(repo, 'outside'));
  const res = scan('git add . && git commit -m x');
  assert.equal(res.code, 0, res.stderr);
  assert.equal(res.stdout, '');
  const big = sandbox();
  writeFileSync(join(big.repo, 'dump.sql'), 'x'.repeat(1100 * 1024));
  const r1 = big.scan('git add . && git commit -m x');
  assert.equal(r1.decision, 'ask');
  assert.match(r1.reason, /dump\.sql/);
  const bin = sandbox();
  writeFileSync(join(bin.repo, 'blob.bin'), `a\0b ${AWS}`);
  const r2 = bin.scan('git add . && git commit -m x');
  assert.equal(r2.decision, 'ask');
  assert.match(r2.reason, /blob\.bin/);
});

test('a git error never passes as a clean scan: the scanner exits 2', () => {
  const { home, scan } = sandbox();
  const gone = scan(`GIT_DIR=${join(home, 'none')}/.git git commit -m x`, home);
  assert.equal(gone.code, 2);
  assert.match(gone.stderr, /could not run/);
  assert.equal(scan('git commit -m x', join(home, 'no-such-dir')).code, 2);
});

test('a commit in a repo with no commits yet is scanned', () => {
  const home = tempDir();
  const repo = join(home, 'fresh');
  mkdirSync(repo);
  git(repo, 'init', '-q');
  writeFileSync(join(repo, 'k.txt'), `${AWS}\n`);
  git(repo, 'add', 'k.txt');
  const res = run('scripts/secret-scan.mjs', { env: { HOME: home, CLAUDE_CONFIG_DIR: join(home, 'c') }, input: JSON.stringify({ cwd: repo, tool_input: { command: 'git commit -am x' } }) });
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /k\.txt:1/);
  const push = run('scripts/secret-scan.mjs', { env: { HOME: home, CLAUDE_CONFIG_DIR: join(home, 'c'), }, input: JSON.stringify({ cwd: repo, tool_input: { command: 'git push origin main' } }) });
  assert.equal(push.code, 0, push.stderr);
});

// F2 of docs/spikes/security-pass.md: a background worker in bypassPermissions never sees a
// systemMessage, so a credential hit is a deny whose reason Claude reads. A switch ask stays silent
// (owner decision 2026-11-02), and so does the "could not run" line.
const bypass = (s, command, cwd = s.repo) => {
  const res = runEntry({ env: s.env, input: JSON.stringify({ hook_event_name: 'PreToolUse', cwd, tool_name: 'Bash', permission_mode: 'bypassPermissions', tool_input: { command } }) });
  const out = res.code === 0 && res.stdout.trim() ? JSON.parse(res.stdout) : {};
  return { ...res, out, decision: out.hookSpecificOutput?.permissionDecision, reason: out.hookSpecificOutput?.permissionDecisionReason ?? '' };
};

test('bypassPermissions: a credential hit on commit or push is a deny with the reason, never echoed', () => {
  const s = pushed();
  s.stage('deploy.sh', `export AWS_KEY=${AWS}\n`);
  const commit = bypass(s, 'git commit -m deploy');
  assert.equal(commit.decision, 'deny', commit.stdout);
  assert.match(commit.reason, /credential at deploy\.sh:1/);
  assert.ok(!commit.stdout.includes(AWS), 'the secret must not be echoed');
  git(s.repo, 'commit', '-q', '-m', 'deploy');
  const push = bypass(s, 'git push origin HEAD:main');
  assert.equal(push.decision, 'deny', push.stdout);
  assert.match(push.reason, /credential at deploy\.sh:1/);
  assert.doesNotMatch(push.reason, /push asks first/, 'the switch ask is not part of the deny');
});

test('bypassPermissions: a credential found before the scan runs out of time is still a deny', () => {
  const s = sandbox();
  s.stage('config.js', `const key = "${AWS}";\n`);
  const slow = join(s.home, 'slowrepo');
  mkdirSync(slow);
  git(slow, 'init', '-q');
  const bin = join(s.home, 'bin');
  mkdirSync(bin);
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  // #440: the order, not the speed. The slow repo's scan calls (the only ones passing core.attributesFile=/dev/null)
  // hold until the scan's own timer kills them, so the slow repo always runs out of time, however long the budget,
  // and only after the first repo was scanned. The safety lookups stay plain git. The budget is far above what the
  // first repo takes on a loaded machine (about 2 s with 24 of these runs at once; 0.25 s alone).
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$(pwd) $*" in *slowrepo*core.attributesFile=/dev/null*) exec sleep 120 ;; esac\nexec ${real} "$@"\n`);
  chmodSync(join(bin, 'git'), 0o755);
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', cwd: s.repo, tool_name: 'Bash', permission_mode: 'bypassPermissions', tool_input: { command: `git commit -m x && git -C ${slow} commit -m y` } });
  const res = runEntry({ env: { ...s.env, ONSCOPE_SCAN_BUDGET_MS: '8000' }, PATH: `${bin}:${process.env.PATH}`, input });
  assert.equal(res.code, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.equal(out.hookSpecificOutput?.permissionDecision, 'deny', res.stdout);
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /credential at config\.js:1[\s\S]*ran out of time/);
});

test('bypassPermissions: a switch ask or a scan that could not run stays a silent systemMessage; an auto credential stays a warning', () => {
  const s = pushed({ safety: () => ({ global: { push: 'ask' } }) });
  const push = bypass(s, 'git push origin HEAD:main');
  assert.equal(push.decision, undefined, push.stdout);
  assert.match(push.out.systemMessage, /push asks first.*bypassPermissions: not asked/);
  const auto = sandbox({ safety: () => ({ global: { 'secret-scan': 'auto' } }) });
  auto.stage('c.js', `${AWS}\n`);
  const warned = bypass(auto, 'git commit -m x');
  assert.equal(warned.decision, undefined, warned.stdout);
  assert.match(warned.out.systemMessage, /c\.js:1/);
  const gone = bypass(s, `GIT_DIR=${join(s.home, 'none')}/.git git commit -m x`, s.home);
  assert.equal(gone.code, 0, gone.stderr);
  assert.equal(gone.decision, undefined);
  assert.match(gone.out.systemMessage, /^onscope secret scan could not run \(.+\); not blocked in bypassPermissions\.$/);
});

test('git push scans the commits the pushed remote lacks, even when a mirror already has them', () => {
  const { repo, scan, stage } = pushed();
  stage('deploy.sh', `export AWS_KEY=${AWS}\n`);
  git(repo, 'commit', '-q', '-m', 'deploy');
  // The commit went to an internal mirror first: only refs/remotes/backup/* has it.
  git(repo, 'remote', 'add', 'backup', 'https://gitlab.example.invalid/me/r.git');
  git(repo, 'update-ref', 'refs/remotes/backup/main', 'HEAD');
  for (const cmd of ['git push origin HEAD:main', 'git push origin main', 'git push', 'git config user.name x && git push origin main']) {
    const res = scan(cmd);
    asks(res, cmd);
    assert.match(res.reason, /deploy\.sh:1/, cmd);
  }
  // A mirror named origin/m keeps its refs under refs/remotes/origin/m/: they are not origin's
  // (git remote add refuses that name only once origin exists; a config line or the other order makes it).
  git(repo, 'config', 'remote.origin/m.url', 'https://gitlab.example.invalid/me/m.git');
  git(repo, 'update-ref', 'refs/remotes/origin/m/fix/x', 'HEAD');
  assert.match(scan('git push origin main').reason, /deploy\.sh:1/, 'mirror named origin/m');
  // The branch's own pushRemote is the target of a plain git push.
  git(repo, 'config', 'branch.main.pushRemote', 'backup');
  assert.doesNotMatch(scan('git push').reason, /secret scan/, 'backup already has it');
  // Pushing to the mirror itself sends nothing new.
  assert.doesNotMatch(scan('git push backup main').reason, /secret scan/, 'the mirror has it');
  // Once the pushed remote has the commit, it is not scanned again.
  git(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  assert.doesNotMatch(scan('git push origin main').reason, /secret scan/, 'origin has it');
  // A remote this clone never fetched holds none of it as far as this clone can see: what origin has is read again (#395).
  git(repo, 'remote', 'add', 'fresh', 'https://example.invalid/x.git');
  assert.match(scan('git push fresh main').reason, /deploy\.sh:1/, 'never fetched: origin\'s commits go there too');
});

// #303: a tag the line makes before pushing it does not exist yet when the line is read.
test('a tag made earlier on the line is scanned for what origin lacks, not every branch and tag', () => {
  const { repo, scan, stage } = pushed();
  // A made-up fixture on an old local branch whose work reached main as another (squashed) commit.
  git(repo, 'checkout', '-q', '-b', 'old-work');
  stage('tests/fixture.test.mjs', `const key = '${AWS}';\n`);
  git(repo, 'commit', '-q', '-m', 'old');
  git(repo, 'checkout', '-q', 'main');
  stage('CHANGELOG.md', 'release\n');
  git(repo, 'commit', '-q', '-m', 'release');
  const line = 'git push origin HEAD:release && git push origin HEAD:main && git tag -s v0.0.0-example -m x HEAD && git push origin v0.0.0-example';
  for (const cmd of [line, 'git tag v0.0.0-example && git push origin refs/tags/v0.0.0-example', 'git tag -a -m "r 1" v0.0.0-example main && git push origin v0.0.0-example']) {
    assert.doesNotMatch(scan(cmd).reason, /credential/, cmd);
  }
  // A step that may move HEAD or the tag, or a tag step it cannot read, keeps the wide scan.
  for (const cmd of ['git merge old-work && git tag v0.0.0-example && git push origin v0.0.0-example', 'git tag v0.0.0-example && ./retag.sh && git push origin v0.0.0-example', 'git tag $T && git push origin v0.0.0-example', 'git fetch -q origin && git tag v0.0.0-example HEAD && git push origin v0.0.0-example', 'git tag v0.0.0-example && git tag -d v0.0.0-example && git push origin v0.0.0-example']) {
    assert.match(scan(cmd).reason, /fixture\.test\.mjs:1/, cmd);
  }
  // A tag on a commit origin lacks is still scanned.
  stage('deploy.sh', `export AWS_KEY=${AWS}\n`);
  git(repo, 'commit', '-q', '-m', 'deploy');
  const res = scan('git push origin HEAD:release && git tag v0.0.0-new && git push origin v0.0.0-new');
  assert.match(res.reason, /deploy\.sh:1/);
  assert.doesNotMatch(res.reason, /fixture\.test\.mjs/);
  assert.match(scan('git tag v0.0.0-old old-work && git push origin v0.0.0-old').reason, /fixture\.test\.mjs:1/, 'a tag on the old branch sends it');
  // The name made twice: the second may fail and leave the first. --tags and --follow-tags send it too.
  git(repo, 'reset', '-q', '--hard', 'HEAD~1');
  for (const cmd of ['git tag v1 old-work; git tag v1 HEAD; git push origin v1', 'git tag v1 old-work || git tag v1 HEAD; git push origin v1', 'git tag v1 old-work && git push origin --tags', 'git tag v1 old-work && git push --follow-tags origin main', 'git tag v1 old-work && git push --mirror origin']) {
    assert.match(scan(cmd).reason, /fixture\.test\.mjs:1/, cmd);
  }
  // A push to this repo itself moves its tags and branches: a secret only an internal mirror has
  // is still scanned when the tag goes to origin.
  git(repo, 'checkout', '-q', '-b', 'internal');
  stage('internal.sh', `export AWS_KEY=${AWS}\n`);
  git(repo, 'commit', '-q', '-m', 'internal');
  git(repo, 'remote', 'add', 'mirror', 'https://gitlab.example.invalid/me/r.git');
  git(repo, 'update-ref', 'refs/remotes/mirror/internal', 'HEAD');
  git(repo, 'checkout', '-q', 'main');
  git(repo, 'branch', 'rel');
  git(repo, 'remote', 'add', 'self', repo);
  for (const cmd of ['git tag v9 && git push -f . +internal:refs/tags/v9 && git push origin v9', 'git push . +internal:refs/heads/rel && git tag v9 rel && git push origin v9', 'git tag v9 && git push -f self +internal:refs/tags/v9 && git push origin v9']) {
    assert.match(scan(cmd).reason, /internal\.sh:1/, cmd);
  }
  assert.doesNotMatch(scan('git push mirror HEAD:main && git tag v9 && git push origin v9').reason, /credential/, 'a push to another repo moves nothing here');
  // A target that names a tag the line made or moved reads that tag's new commit when it runs.
  git(repo, 'tag', 'v1');
  for (const cmd of ['git tag -f v1 internal && git tag v9 v1 && git push origin v9', 'git tag -f v1 internal && git tag v9 tags/v1 && git push origin v9', 'git tag -f rel internal && git tag v9 rel && git push origin v9']) {
    assert.match(scan(cmd).reason, /internal\.sh:1/, cmd);
  }
  // git tag takes refs/tags/v1 as the name itself (refs/tags/refs/tags/v1): it is not tag v1.
  assert.doesNotMatch(scan('git tag refs/tags/v1 internal && git push origin v1').reason, /credential/);
});

// A release line reads a config key, pulls or fetches from the network remote and prints with sed before its
// tag step (incidents 2026-11-17 and 2026-11-19): none moves a ref to a commit only this machine has.
test('a config read, a pull or fetch from a network remote, set and sed -n keep the tag made on the line', () => {
  const { repo, scan, stage } = pushed();
  git(repo, 'checkout', '-q', '-b', 'old-work');
  stage('tests/fixture.test.mjs', `const key = '${AWS}';\n`);
  git(repo, 'commit', '-q', '-m', 'old');
  git(repo, 'checkout', '-q', 'main');
  const local = git(repo, 'remote', 'get-url', 'origin').trim();
  git(repo, 'remote', 'set-url', 'origin', 'https://git.example.invalid/me/r.git');
  git(repo, 'remote', 'add', 'near', local);
  for (const cmd of ['set -e; git config user.name; git tag -s v1 -m "r 1" HEAD; git cat-file -p v1 | sed -n 3,4p; git push origin v1', 'git config --global --get user.email && git config --bool commit.gpgsign && git tag v1 && git push origin v1', 'git pull -q --ff-only; git tag -s v1 -m x origin/main && git push origin v1', 'git fetch -q; git tag v1 HEAD && git push origin v1', 'git fetch -q origin main && git tag v1 && git push origin v1']) {
    assert.doesNotMatch(scan(cmd).reason, /credential/, cmd);
  }
  // A config write, a fetch from a repo on this machine, sed that may write, or a tag on the old branch keep it wide.
  for (const cmd of ['git config user.name x; git tag v1 && git push origin v1', 'git fetch -q near; git tag v1 && git push origin v1', 'git fetch -q --all; git tag v1 && git push origin v1', 'git tag v1 && sed -i s/a/b/ x && git push origin v1', 'git pull -q; git tag v1 old-work && git push origin v1']) {
    assert.match(scan(cmd).reason, /fixture\.test\.mjs:1/, cmd);
  }
});

// #354: a tag made on a remote-tracking ref (git tag -s v1 -m m origin/main) sends what that ref names, which the
// remote has; only a push earlier on the line can move the ref before the tag step reads it.
test('a tag made on a remote-tracking ref is scanned for what origin lacks, not every branch and tag', () => {
  const { repo, scan, stage } = pushed();
  git(repo, 'checkout', '-q', '-b', 'old-pr');
  stage('tests/fixture.test.mjs', `const key = '${AWS}';\n`);
  git(repo, 'commit', '-q', '-m', 'old');
  git(repo, 'checkout', '-q', 'main');
  for (const cmd of ['git -c user.name=X -c user.email=x@example.invalid tag -s v9.9.9 -m m origin/main && git push origin v9.9.9', 'git tag v9 refs/remotes/origin/main && git push origin v9']) {
    assert.doesNotMatch(scan(cmd).reason, /credential/, cmd);
  }
  // A push to a mirror that has old-pr moves mirror/main there before the tag step reads it.
  git(repo, 'remote', 'add', 'mirror', 'https://gitlab.example.invalid/me/r.git');
  git(repo, 'update-ref', 'refs/remotes/mirror/main', 'main');
  git(repo, 'update-ref', 'refs/remotes/mirror/old-pr', 'old-pr');
  assert.match(scan('git push mirror old-pr:main && git tag v9 mirror/main && git push origin v9').reason, /fixture\.test\.mjs:1/);
  assert.doesNotMatch(scan('git push mirror old-pr:main').reason, /credential/, 'the mirror has old-pr');});

// #688: a release line (cd, git tag at a commit id, a read of the tag, the gh token, GH_TOKEN=… git push of the tag)
// dropped the line's tag tracking at its gh step, so the push scanned every local branch and tag, and a fixture on an
// unpushed branch the tag does not contain stopped it. Only a call whose every step is on releaseLine's list is read
// so; any other reads as before.
test('a release line pushing a tag is scanned for what the tag reaches; any other line as before', () => {
  const { repo, scan, stage } = pushed();
  git(repo, 'checkout', '-q', '-b', 'fix/example');
  stage('tests/fixture.test.mjs', `const key = '${AWS}';\n`);
  git(repo, 'commit', '-q', '-m', 'old');
  git(repo, 'checkout', '-q', 'main');
  stage('CHANGELOG.md', 'release\n');
  git(repo, 'commit', '-q', '-m', 'release');
  git(repo, 'push', '-q', 'origin', 'main');
  git(repo, 'tag', 'v0');
  const sha = git(repo, 'rev-parse', 'main').trim();
  const gh = 't="$(gh auth token -u example)" && GH_TOKEN="$t" git push origin v1';
  // Each row pins one entry of the list: without it the row reads as before, and the gh step scans every branch.
  for (const cmd of [
    `cd ${repo} && git tag -s v1 ${sha} -m "example 1.2.3" && git cat-file -p v1 | head -4 && ${gh} 2>&1 | tail -3`,
    `git tag -a v1 main -m x && git show -s v1 | tail -n 2 && ${gh}`,
    `git tag -F CHANGELOG.md v1 ${sha} && git log -1 v1 | grep -q release && ${gh}`,
    `git tag v1 v0 && git status && ${gh}`,
    `git tag v1 && git rev-parse v1; git describe v1; git for-each-ref refs/tags; git ls-remote origin\n${gh}`,
    `git tag -a v1 -m x && t="$(gh auth token -u example)" && GH_TOKEN="$t" git push -q origin tag v1 main 2>&1 | head -n 5`,
    'git push origin tag v0',
  ]) assert.doesNotMatch(scan(cmd).reason, /credential/, cmd);
  // Over a secret commit, or off the list (read as before: every branch, with the unpushed one), it stops.
  for (const cmd of [
    `git tag v1 fix/example && ${gh}`,
    `git tag v1 ${sha} && git push origin tag v1 fix/example`,
    'git push origin tag fix/example',
    'git push origin fix/example',
    // The round 4 bypasses: a wrapper word, a rebase exec, a fetch through git remote, a variable, any other program.
    `time H=$(git rev-parse main) && git tag v1 $H && ${gh}`,
    `git tag v1 main && git rebase -qx "git tag -f v1 fix/example" main && ${gh}`,
    `git tag v1 main && git rebase --exec="git tag -f v1 fix/example" main && ${gh}`,
    `git tag v1 main && git remote -v update && ${gh}`,
    `git tag v1 main && gh example && git push origin v1`,
    `git tag v1 main && time ${gh}`,
    `cd ${repo} && cd ${repo} && git tag v1 main && ${gh}`,
    `git tag v1 main && git cat-file -p v1 | sh && ${gh}`,
    `git tag v1 main && ${gh} 2>&1 | sh`,
    `git tag v1 main && ${gh} 2>&1 > out.log`,
    // Steps main reads as moving no tag, still off the list: the line reads as main, with the gh step wide.
    `git tag -f v1 main && ${gh}`,
    `git tag v1 main && echo push origin v1 && ${gh}`,
    `git tag v1 main && git diff origin main && ${gh}`,
    `git tag v1 main && git log -1 "$REF" && ${gh}`,
    `git tag v1 main && git log -1 | wc -l && ${gh}`,
    `git tag v1 main | head && ${gh}`,
    'echo release && git push origin tag v0',
  ]) assert.match(scan(cmd).reason, /fixture\.test\.mjs:1/, cmd);
  assert.doesNotMatch(scan('git push origin main').reason, /credential/);
});

// #314: a push from a worktree the same line adds, often through a variable (W=…; cd $W), was read
// in the old checkout: a push word or a tag it could not resolve there scanned every branch and tag.
test('a push from a worktree the line adds sends that commit, not every unpushed local branch', () => {
  const { home, repo, scan, stage } = pushed();
  // A made-up fixture on an old local branch that no push here sends.
  git(repo, 'checkout', '-q', '-b', 'old-work');
  stage('tests/fixture.test.mjs', `const key = '${AWS}';\n`);
  git(repo, 'commit', '-q', '-m', 'old');
  git(repo, 'checkout', '-q', 'main');
  stage('CHANGELOG.md', 'release\n');
  git(repo, 'commit', '-q', '-m', 'release');
  const sha = git(repo, 'rev-parse', 'HEAD').trim();
  const wt = join(home, 'wt');
  git(repo, 'branch', 'side', 'main');
  // A worktree there is already, at the old branch.
  const old = join(home, 'old');
  git(repo, 'worktree', 'add', '-q', old, 'old-work');
  const clean = (cmd) => {
    const res = scan(cmd);
    assert.equal(res.code, 0, `${cmd}: ${res.stderr}`);
    assert.doesNotMatch(res.reason, /credential|fixture/, cmd);
  };
  clean(`git worktree add --detach ${wt} main && cd ${wt} && git commit --allow-empty -m msg && git push origin HEAD:fix/example`);
  clean(`git -C ${repo} worktree add -q -b fix/x ${wt} && git -C ${wt} push origin fix/x`);
  // The release line of the issue: a scratch folder in a variable, pushes, a tag made there.
  clean(`cd ${repo} && S=${home} && W=$S/m300 && git worktree add -q --detach $W ${sha} && cd $W && git push -q --force-with-lease=release:${sha} origin HEAD:release 2>&1 | tail -2 && git push -q origin HEAD:main 2>&1 | tail -2 && git tag -a v0.0.0-example -m "r 1" HEAD && git tag -l v0.0.0-example | grep -c v0 ; git push -q origin v0.0.0-example 2>&1 | tail -2; cd ${repo} && git worktree remove $W`);
  // The merge line: the branch name from a command, a rebase and a squash commit in the new worktree.
  clean(`H=${sha} && git fetch -q origin && B=$(echo fix/x) && git worktree add -q --detach ${home}/m310 $H && cd ${home}/m310 && git rebase -q origin/main && git reset -q --soft origin/main && git commit -q -m "fix: x" && git push --force-with-lease=$B:$H origin HEAD:$B 2>&1 | tail -4`);
  // What the new worktree does send is still scanned: its own start, a branch merged or rebased in there.
  const hits = (cmd) => assert.match(scan(cmd).reason, /fixture\.test\.mjs:1/, cmd);
  hits(`git worktree add --detach ${wt} old-work && cd ${wt} && git push origin HEAD:x`);
  hits(`W=${wt} && git worktree add --detach $W old-work && cd $W && git push origin HEAD:x`);
  hits(`git worktree add --detach ${wt} main && cd ${wt} && git merge -q old-work && git push origin HEAD:x`);
  hits(`git worktree add --detach ${wt} main && cd ${wt} && git rebase -q --onto old-work main && git push origin HEAD:x`);
  hits(`git worktree add --detach ${wt} main && cd ${wt} && git tag v9 old-work && git push origin v9`);
  // A branch the worktree checks out, or makes, holds what a step there brings in, by any of its names.
  hits(`git worktree add ${wt} side && cd ${wt} && git merge -q old-work && git push origin side:x`);
  clean(`git worktree add -b fix/y ${wt} main && cd ${wt} && git tag v9 refs/heads/fix/y && git push origin v9`);
  // An add that fails (its folder is there) or may have failed (a ; or || since) leaves the step in the folder it was in.
  hits(`git worktree add --detach ${old} main && cd ${old} && git push origin HEAD:x`);
  hits(`cd ${old} && git worktree add --detach ${wt} main ; cd ${wt} && git push origin HEAD:x`);
  hits(`cd ${old} && git worktree add --detach ${wt} main || true && cd ${wt} && git push origin HEAD:x`);
  // A step there it cannot read, or a tag that may move after it was made, keeps the wide scan.
  hits(`git worktree add --detach ${wt} main && cd ${wt} && git pull -q && git push origin HEAD:x`);
  hits(`git worktree add --detach ${wt} main && cd ${wt} && git merge $X && git push origin HEAD:x`);
  hits(`git worktree add --detach ${wt} main && cd ${wt} && git tag v9 && ./retag.sh && git push origin v9`);
  hits(`git worktree add ${wt} && cd ${wt} && git push origin HEAD:x`);
  // A variable given two values is not followed: the folder stays unknown, and that asks.
  const twice = scan(`W=${wt}; W=${repo}2; git worktree add --detach $W main && cd $W && git push origin HEAD:x`);
  assert.equal(twice.decision, 'ask');
  assert.match(twice.reason, /expansion/);
  // So is one set after an && once a ; is past: the shell may have skipped it.
  assert.match(scan(`true && W=${old}; cd $W && git push origin HEAD:x`).reason, /through an expansion/);
  hits(`true && W=${old} && cd $W && git push origin HEAD:x`);
  // A folder the line makes some other way cannot be read before it exists: it asks, it does not pass.
  for (const make of [`git clone -q ${join(home, 'remote.git')} ${home}/c`, `mkdir -p ${home}/c`]) {
    const res = scan(`${make} && cd ${home}/c && git push origin HEAD:x`);
    assert.equal(res.code, 0, res.stderr);
    assert.equal(res.decision, 'ask');
    assert.match(res.reason, /does not exist yet/);
  }
  // An older commit of the worktree's HEAD is in what the start commit holds.
  hits(`git worktree add --detach ${wt} old-work && cd ${wt} && git push origin HEAD~0:x`);
  // An empty folder takes the add as a new one.
  const empty = join(home, 'empty');
  mkdirSync(empty);
  hits(`git worktree add --detach ${empty} old-work && cd ${empty} && git push origin HEAD:x`);
  clean(`git worktree add --detach ${empty} main && cd ${empty} && git push origin HEAD:x`);
  // A cd to a folder not there fails: past a ; the push runs where the shell stayed.
  hits(`cd ${home}/nope; git push origin old-work:x`);
  // After a second cd, a failed add leaves the shell where that cd went.
  hits(`git worktree add --detach ${wt} main; cd ${old}; cd ${wt}; git push origin HEAD:x`);
  // A 2>&1 is no ; : the add ran, so the push sends only the worktree's commit.
  clean(`cd ${old} && git worktree add --detach ${wt} main 2>&1 && cd ${wt} && git push origin HEAD:x`);
  // A value set in a pipe, a background step or a function body is not followed.
  for (const set of [`W=${old} | cat;`, `W=${old} &`, `f() { W=${old}; };`]) assert.match(scan(`${set} cd $W && git push origin HEAD:x`).reason, /through an expansion/, set);
  // A value with a blank splits into more words when the shell reads it.
  hits(`R='origin old-work:x' && git push $R`);
  // A glob in the worktree's folder may name another folder.
  assert.match(scan(`git worktree add --detach ${home}/ol? main && cd ${home}/ol? && git push origin HEAD:x`).reason, /fixture\.test\.mjs:1|does not exist yet/);
  // A sh -c body there is read there too, and where the shell was if the add may have failed.
  hits(`git worktree add --detach ${wt} main && sh -c 'cd ${wt} && git merge -q old-work' && cd ${wt} && git push origin HEAD:x`);
  hits(`cd ${old} && git worktree add --detach ${wt} main; sh -c 'cd ${wt} && git push origin HEAD:x'`);
  // Another program on the line may write a file into the new worktree that a commit there takes: that asks.
  const key = `"AKIA"+"${AWS.slice(4)}"`;
  for (const write of [`node -e 'require("fs").writeFileSync("k.txt",${key})'`, `printf x > ${wt}/k.txt`, `git show main:README.md > ${wt}/k.txt`]) {
    const res = scan(`git worktree add --detach ${wt} HEAD && cd ${wt} && ${write} && git add k.txt && git commit -q -m x && git push origin HEAD:refs/heads/probe`);
    assert.equal(res.decision, 'ask', write);
    assert.match(res.reason, /may change the new worktree|writes files the scan cannot see/, write);
  }
  // So does a git step there it cannot follow: the commits it makes are not there to read yet.
  assert.match(scan(`git worktree add --detach ${wt} main && cd ${wt} && git pull -q && git push origin HEAD:x`).reason, /may change the new worktree/);
  // The master's merge flow: only git there, and a node_modules link.
  clean(`git worktree add -q --detach ${wt} ${sha} && cd ${wt} && ln -s ${repo}/node_modules node_modules && git rebase -q origin/main && git reset -q --soft origin/main && git commit -q -m "fix: x (#1)" && git log --oneline -1 && git diff --stat HEAD~1 && git push origin HEAD:main`);
  // A quoted name before the = is still an assignment, not a crash.
  assert.equal(scan(`A"B"=1; git push origin HEAD:x`).code, 0);
});

// After env a word is an argument, so an unquoted expansion after its = splits it into the program: env
// A=$(echo ' git push') runs env A= git push. A quoted or escaped = is no assignment: "X=1" git push runs the program
// X=1, so the line is no sure push (#323).
test('an env word split by an expansion after its =, and a quoted =, are no assignment: the line is unsure (#323)', () => {
  const cwd = tempDir();
  for (const cmd of [`env A=$(echo ' git push')`, `env A=$X git push`, `env X=$(date) git push`, `"X=1" git push`, `X\\=1 git push`, `'GIT_DIR=/o' git push`, `GIT_DIR+=/o git push`, `GIT_DIR[0]=/o git push`]) {
    assert.deepEqual(gitActions(cmd, cwd).map((a) => a.kind), ['any'], cmd);
  }
  // A value read earlier on the line has no blank, so it does not split.
  for (const cmd of [`X=1; env A=$X git push`, `env A="$X" git push`, `X=1 git push`]) {
    assert.deepEqual(gitActions(cmd, cwd).map((a) => a.kind).filter((k) => k !== 'other'), ['push'], cmd);
  }
});

// #395: git routes that stage an ignored file or send a secret by a way the commit and push scan did not read.
test('update-index --add, an abbreviated --force and a forcing alias take an ignored file; a look-alike that adds none passes', () => {
  const ignored = () => {
    const s = sandbox();
    writeFileSync(join(s.repo, '.gitignore'), '.env\n');
    git(s.repo, 'add', '.gitignore');
    git(s.repo, 'commit', '-q', '-m', 'ignore');
    writeFileSync(join(s.repo, '.env'), `AWS_ACCESS_KEY_ID=${AWS}\n`);
    return s;
  };
  for (const cmd of ['git update-index --add .env && git commit -m x', 'git update-index --add -- .env && git commit -m x', 'git add --forc .env && git commit -m x', 'git add --fo .env && git commit -m x',
    'git config alias.ad "add -f" && git ad .env && git commit -m x', "git config alias.ad 'add --forc' && git ad .env && git commit -m x"]) {
    const res = ignored().scan(cmd);
    asks(res, cmd);
    assert.match(res.reason, /\.env:1/, cmd);
  }
  for (const body of ['add -f', 'add --forc']) {
    const s = ignored();
    git(s.repo, 'config', 'alias.ad', body);
    asks(s.scan('git ad .env && git commit -m x'), body);
  }
  // Look-alikes: update-index of another file, an add that does not force, an alias without force.
  const s = ignored();
  writeFileSync(join(s.repo, 'notes.txt'), 'hello\n');
  git(s.repo, 'config', 'alias.ad', 'add');
  for (const cmd of ['git update-index --add notes.txt && git commit -m x', 'git add --dry-run . && git commit -m x', 'git add . && git commit -m x', 'git ad . && git commit -m x']) {
    assert.equal(s.scan(cmd).stdout, '', cmd);
  }
  // A force that goes with no add (rm -rf, push -f) beside a step it cannot read does not take the ignored file.
  for (const cmd of ['rm -rf dist && git config user.name bot && git commit -m x', 'git config user.name bot && git commit -m x && git push -f']) {
    assert.doesNotMatch(s.scan(cmd).reason, /\.env/, cmd);
  }
});

test('a pushed annotated tag\'s message is scanned; a clean or lightweight tag is not a finding', () => {
  const { repo, scan } = pushed();
  git(repo, 'tag', '-a', 'v1', '-m', `release ${AWS}`);
  for (const cmd of ['git push origin v1', 'git push origin refs/tags/v1', 'git push --tags origin', 'git push --follow-tags origin main', 'git push --mirror origin']) {
    const res = scan(cmd);
    asks(res, cmd);
    assert.match(res.reason, /the message of tag v1/, cmd);
  }
  git(repo, 'tag', '-d', 'v1');
  git(repo, 'tag', '-a', 'v2', '-m', 'release two');
  git(repo, 'tag', 'v3');
  for (const cmd of ['git push origin v2', 'git push origin v3', 'git push --tags origin']) assert.doesNotMatch(scan(cmd).reason, /secret scan/, cmd);
});

test('a pushed notes ref is scanned; a clean note passes', () => {
  const { repo, scan } = pushed();
  git(repo, 'notes', 'add', '-m', 'reviewed');
  assert.doesNotMatch(scan('git push origin refs/notes/commits').reason, /secret scan/, 'a clean note');
  git(repo, 'notes', 'add', '-f', '-m', `key ${AWS}`);
  asks(scan('git push origin refs/notes/commits'), 'a note with a key');
});

test('commits origin has are scanned again when they go to a second remote; once it has them they pass', () => {
  const { home, repo, scan, stage } = pushed();
  stage('deploy.sh', `export AWS_KEY=${AWS}\n`);
  git(repo, 'commit', '-q', '-m', 'deploy');
  git(repo, 'push', '-q', 'origin', 'main');
  assert.doesNotMatch(scan('git push origin main').reason, /secret scan/, 'origin has it');
  const fork = join(home, 'fork.git');
  git(home, 'init', '-q', '--bare', fork);
  git(repo, 'remote', 'add', 'fork', fork);
  for (const cmd of ['git push fork main', 'git push --mirror fork', `git push ${fork} main`]) {
    const res = scan(cmd);
    asks(res, cmd);
    assert.match(res.reason, /deploy\.sh:1/, cmd);
  }
  // The origin URL itself reads as origin.
  assert.doesNotMatch(scan(`git push ${join(home, 'remote.git')} main`).reason, /secret scan/, 'origin by its URL');
  // A URL no configured remote has knows nothing of what it holds: the commits are read again.
  const bare = join(home, 'bare.git');
  git(home, 'init', '-q', '--bare', bare);
  assert.match(scan(`git push ${bare} main`).reason, /deploy\.sh:1/, 'a URL no remote has');
  git(repo, 'push', '-q', 'fork', 'main');
  assert.doesNotMatch(scan('git push fork main').reason, /secret scan/, 'the fork has it now');
  // A push that names no target, where git's pick is no configured remote, still leaves out what every remote has.
  git(repo, 'remote', 'rename', 'origin', 'upstream');
  git(repo, 'remote', 'remove', 'fork');
  git(repo, 'checkout', '-q', '-b', 'topic');
  assert.doesNotMatch(scan('git push').reason, /deploy\.sh/, 'no target named, no origin');
});

// #396: a password joined by || to a later literal secret or a long number.
test('a password joined by || to a later literal secret or a long number is caught; functions, binds and short literals pass', () => {
  const pw = 'pass' + 'word';
  const at = (file, line) => findInDiff(diffOf([line], file), { tests: true });
  for (const [file, line] of [['x/m.sql', `UPDATE users SET ${pw} = 'x' || 'Xk9mQ2vL7pR4zT8w';`], ['x/m.sql', `UPDATE users SET ${pw} = 'x' || 9182736455463728;`],
    ['x/repo.go', 'db.Exec(`UPDATE u SET ' + pw + " = 'x' || 'Xk9mQ2vL7pR4zT8w'`)"], ['x/m.sql', `UPDATE users SET ${pw} = 'x' || md5(a) || 'Xk9mQ2vL7pR4zT8w';`],
    ['x/app.js', `const ${pw} = '' || 'Xk9mQ2vL7pR4zT8w'`],
    // Calls with quoted arguments, casts, brackets, E'…' and $$…$$ in the chain (#396 review).
    ['x/m.sql', `UPDATE users SET ${pw} = 'x' || md5('a') || 'Xk9mQ2vL7pR4zT8w';`], ['x/m.sql', `UPDATE users SET ${pw} = 'a'::text || 9182736455463728;`],
    ['x/m.sql', `UPDATE users SET ${pw} = 'x' || upper('Xk9mQ2vL7pR4zT8w');`], ['x/m.sql', `UPDATE users SET ${pw} = 'x' || ('Xk9mQ2vL7pR4zT8w');`],
    ['x/m.sql', `UPDATE users SET ${pw} = 'x' || E'Xk9mQ2vL7pR4zT8w';`], ['x/m.sql', `UPDATE users SET ${pw} = 'x' || $$Xk9mQ2vL7pR4zT8w$$;`],
    ['x/m.sql', `UPDATE users SET ${pw} = 'x' || $t$Xk9mQ2vL7pR4zT8w$t$::text;`]]) {
    assert.deepEqual(at(file, line), [`${file}:1`], `missed ${line}`);
    assert.deepEqual(findInDiff(diffOf([line], file)), [`${file}:1`], `egress missed ${line}`);
  }
  for (const [file, line] of [['x/m.sql', `UPDATE users SET ${pw} = 'x' || md5(random()::text);`], ['x/m.sql', `UPDATE users SET ${pw} = 'x' || 'ab';`],
    ['x/m.sql', `UPDATE users SET ${pw} = 'x' || gen_random_uuid(), name = 'Bo';`], ['x/repo.go', 'db.Exec(`UPDATE u SET ' + pw + " = 'x' || $1`, pw)"],
    ['x/app.js', `db.query("UPDATE u SET ${pw} = 'x' || $1 WHERE a = 'b'", [id])`], ['x/m.sql', `UPDATE users SET ${pw} = 'x' || md5('a'), name = 'Bob Smith';`],
    // What follows the chain is not its value: a WHERE, another column, a lookup by a quoted name.
    ['x/m.sql', `UPDATE users SET ${pw} = 'x' || md5(random()::text) WHERE email = 'alice@corp.io';`], ['x/m.sql', `UPDATE users SET ${pw} = 'x' || md5(random()::text), updated_at = '2024-01-01 00:00:00';`],
    ['x/m.sql', `UPDATE users SET ${pw} = 'x' || md5(random()::text) WHERE id = 12345678;`], ['x/app.js', `const ${pw} = '' || process.env['DATABASE_PASSWORD'];`],
    ['x/app.js', `const ${pw} = '' || cfg.dbPassword2;`], ['x/app.rb', `${pw} = '' || ENV['DB_PASSWORD_PROD']`],
    ['x/m.sql', `UPDATE users SET ${pw} = 'x'::text || md5(now()::text) WHERE note = 'Xk9mQ2vL7pR4zT8w';`], ['x/m.sql', `UPDATE users SET ${pw} = 'x' || :new_pass;`],
    ['x/m.sql', `UPDATE users SET ${pw} = 'x' || to_char(now(), 'YYYY-MM-DD');`], ['x/m.sql', `UPDATE users SET ${pw} = 'x' || 'Ab12';`]]) {
    assert.deepEqual(at(file, line), [], `caught ${line}`);
  }
});

// #437: git add <file> && git commit in one command. The scan runs before the add, so the index still holds the
// old version of the file; what the commit takes for a file the add names is its working-tree version.
test('a git add on the same line that names a fixed file judges its working-tree version, not the old staged one (#437)', () => {
  const { repo, stage, scan } = sandbox();
  stage('deploy.sh', `export AWS_KEY=${AWS}\n`);
  asks(scan('git commit -m x'), 'the staged credential');
  writeFileSync(join(repo, 'deploy.sh'), 'export AWS_KEY="$AWS_KEY"\n');
  const fixed = scan('git add deploy.sh && git commit -m x');
  assert.equal(fixed.code, 0, fixed.stderr);
  assert.equal(fixed.stdout, '', 'the fixed file passes');
  mkdirSync(join(repo, 'sub'));
  const below = scan('git add ../deploy.sh && git commit -m x', join(repo, 'sub'));
  assert.equal(below.stdout, '', 'a relative path from a subfolder');
  // A staged file the add does not name is still read as staged, and a named file whose working tree holds one is caught.
  stage('other.sh', `export GH=${GH}\n`);
  const other = scan('git add deploy.sh && git commit -m x');
  asks(other, 'staged file the add does not name');
  assert.match(other.reason, /other\.sh:1/);
  assert.doesNotMatch(other.reason, /deploy\.sh/);
  writeFileSync(join(repo, 'deploy.sh'), `export AWS_KEY=${AWS}\n`);
  assert.match(scan('git add deploy.sh && git commit -m x').reason, /deploy\.sh:1/, 'the working tree the add takes');
  // A glob the scan cannot match the way the shell does reads the staged version, as before.
  git(repo, 'add', 'deploy.sh');
  writeFileSync(join(repo, 'deploy.sh'), 'fine\n');
  assert.match(scan("git add '*.sh' && git commit -m x").reason, /deploy\.sh:1/, 'a git glob');
  // An add that may stage less than the working tree leaves the staged version in the commit (review).
  // A negated add (! git add) lets the commit run when it failed (code review).
  for (const add of ['git add -n deploy.sh', 'git add --dry-run deploy.sh', 'git add -N deploy.sh', 'git add --refresh deploy.sh', 'git add -vp deploy.sh', 'git add --patch deploy.sh', '! git add deploy.sh missing.txt', 'git add deploy.sh && git apply --cached x.patch']) {
    assert.match(scan(`${add} && git commit -m x`).reason, /deploy\.sh:1/, add);
  }
  // A commit on another index or tree than the add's takes what that one holds (security review).
  const otherIndex = { ...process.env, GIT_INDEX_FILE: join(repo, '.git', 'other') };
  writeFileSync(join(repo, 'deploy.sh'), `export AWS_KEY=${AWS}\n`);
  assert.equal(spawnSync('git', ['add', 'deploy.sh'], { cwd: repo, env: otherIndex }).status, 0);
  writeFileSync(join(repo, 'deploy.sh'), 'fine\n');
  for (const line of ['git add deploy.sh && GIT_INDEX_FILE=.git/other git commit -m x', 'git add deploy.sh && env GIT_INDEX_FILE=.git/other git commit -m x', 'GIT_INDEX_FILE=.git/other git add -A && git commit -m x']) {
    assert.match(scan(line).reason ?? '', /deploy\.sh:1/, line);
  }
  assert.equal(scan('GIT_INDEX_FILE=.git/other git add deploy.sh && GIT_INDEX_FILE=.git/other git commit -m x').stdout, '', 'the same index on both');
  // A named path git reads against another work tree (--work-tree from outside it) is not read by name (code review).
  const outside = tempDir('secret-scan-outside');
  writeFileSync(join(outside, 'deploy.sh'), 'fine\n');
  const wt = `git --git-dir=${join(repo, '.git')} --work-tree=${repo}`;
  assert.match(scan(`${wt} add deploy.sh && ${wt} commit -m x`, outside).reason ?? '', /deploy\.sh:1/, 'a work tree from outside');
});

test('a git add of the whole tree joined by && judges the working tree; an add the commit may run without reads the staged version and says so (#437)', () => {
  const { repo, stage, scan } = sandbox();
  stage('deploy.sh', `export AWS_KEY=${AWS}\n`);
  writeFileSync(join(repo, 'deploy.sh'), 'fine\n');
  mkdirSync(join(repo, 'sub'));
  for (const add of ['git add -A', 'git add --all', 'git add -u', 'git add .', 'git add :/', 'git add -A .']) {
    const res = scan(`${add} && git commit -m x`);
    assert.equal(res.stdout, '', `${add}: ${res.stdout}`);
  }
  // An add that leaves removals unstaged keeps a staged file deleted from the working tree (code review).
  rmSync(join(repo, 'deploy.sh'));
  for (const add of ['git add --no-all .', 'git add --ignore-removal .']) assert.match(scan(`${add} && git commit -m x`).reason ?? '', /deploy\.sh:1/, add);
  writeFileSync(join(repo, 'deploy.sh'), 'fine\n');
  assert.equal(scan('git add :/ && git commit -m x', join(repo, 'sub')).stdout, '', ':/ from a subfolder');
  // The whole tree's working tree is still read: a credential there is caught.
  writeFileSync(join(repo, 'sub', 'new.sh'), `export GH=${GH}\n`);
  assert.match(scan('git add -A && git commit -m x').reason, /new\.sh:1/, 'an untracked file -A takes');
  rmSync(join(repo, 'sub', 'new.sh'));
  // A . in a subfolder, an add the commit runs without (; || & a pipe, a group), one after the commit, a missing path
  // that fails the add: the staged version is what may be committed.
  const staged = [
    ['git add . && git commit -m x', join(repo, 'sub')],
    ['git add deploy.sh ; git commit -m x'],
    ['git add deploy.sh missing.txt ; git commit -m x'],
    ['git add deploy.sh || git commit -m x'],
    ['git add -A | cat && git commit -m x'],
    ['git add -A & git commit -m x'],
    ['(git add -A) && git commit -m x'],
    ['git add -A\ngit commit -m x'],
  ];
  for (const [line, dir] of staged) {
    const res = scan(line, dir);
    asks(res, line);
    assert.match(res.reason, /deploy\.sh:1/, line);
    assert.match(res.reason, /staged version.*git add on the same line has not run yet.*run the git add as its own command first/, line);
  }
  const after = scan('git commit -m x && git add deploy.sh').reason;
  assert.match(after, /deploy\.sh:1/, 'an add after the commit');
  assert.doesNotMatch(after, /has not run yet/, 'an add after the commit gets no note (code review)');
  assert.doesNotMatch(scan('git commit -m x').reason, /has not run yet/, 'no add on the line, no note');
});

// #594: a deploy line that only names secrets (Cloud Run's --set-secrets list built in a shell variable) stopped a
// commit when its entry sat right after the opening quote: the quoted-password rule read the list variable's quoted
// value as a password, and only a value starting with $ was spared. Every entry a reference passes wherever it sits; a
// literal still stops. The key names and values are built at run time, so this file itself never holds a finding.
test('a quoted list of secret references passes in any position; a literal entry in it is still a finding (#594)', () => {
  const at = (line) => findInDiff(diffOf([line], 'deploy/run.sh'));
  // V is under 16 characters, so the keyed rule cannot catch it on its own: each stop below rests on the list check.
  const [S, S1, PW, V] = ['SECRET' + 'S', 'SECRE' + 'T', 'DB_PASS' + 'WORD', 'Xk9mQ2' + 'vL7p'];
  for (const line of [S + '=",DB_TOKEN=$DB_SECRET_NAME:latest"', S + '="DB_TOKEN=$DB_SECRET_NAME:latest"', S + "=',DB_TOKEN=$DB_SECRET_NAME:latest'",
    S + '=",DB_TOKEN=${DB_SECRET_NAME}:latest"', S + '=",DB_TOKEN=$DB_SECRET_NAME:12"', S + '="$SECRETS,API_TOKEN=$API_TOKEN_SECRET:latest"',
    S + '="$SECRETS,API_TOKEN=${TOKEN_NAME}:latest"', S + '="$SECRETS,API_TOKEN=$SLACK_SECRET:3"',
    S + '="API_TOKEN=$A_SECRET:latest,DB_TOKEN=$DB_SECRET_NAME:latest,$SECRETS"', '  export ' + S + '="${SECRETS},DB_TOKEN=$DB_SECRET_NAME:latest" && gcloud run deploy x',
    PW + '=",DB_PASSWORD=$DB_PASSWORD_SECRET:latest"', 'gcloud run deploy x --set-' + S.toLowerCase() + '="DB_TOKEN=$DB_SECRET_NAME:latest" --region x',
    "sh -c '" + S + '=",DB_TOKEN=$DB_SECRET_NAME:latest"' + "'"]) {
    assert.deepEqual(at(line), [], `caught ${line}`);
  }
  for (const line of [S + '=",DB_TOKEN=' + V + ':latest"', S + '=",DB_TOKEN=$DB_SECRET_NAME:latest,API_KEY=' + V + '"',
    S + '="DB_TOKEN=$DB_SECRET_NAME:latestXk9mQ2"', S + '="A_TOKEN=$A_SECRET:1,Xk9m$Q2vL7pR4:1"', S1 + '="hunter2$Xk9mQ:latest"', PW + '="Xk9mQ2vL,$DB_SECRET:latest"', S + '=",' + V + '=$DB_SECRET_NAME:latest"',
    PW + '=",DB=$A_SECRET:latest" + "hunter2' + V + '"']) {
    assert.deepEqual(at(line), ['deploy/run.sh:1'], `missed ${line}`);
  }
});

// #594 (master review): a reference list is spared only when its closing quote ends the value. A literal right after it
// (an adjacent quote, $, + or a bare word) was stopped on main and must still be, in any file type.
test('a reference list followed by a literal after its closing quote is still a finding; a quote that ends the value passes (#594)', () => {
  const [S, PW, L] = ['SECRET' + 'S', 'DB_PASS' + 'WORD', 'Xk9mQ2vL7pR4' + 'zT8wQ3nB'];
  const R = '",DB_TOKEN=$X_NAME:latest"';
  for (const file of ['deploy/run.sh', 'deploy/.env', 'deploy/app.yaml', 'deploy/app.json']) {
    const at = (line) => findInDiff(diffOf([line], file));
    for (const tail of ["'" + L + "'", L, '"' + L + '"', '$' + L, " or '" + L + "'", ' + ' + L, ' ' + L + 'aB3x', '"" + "' + L + '"']) {
      assert.deepEqual(at(S + '=' + R + tail), [file + ':1'], `missed ${file}: ${S}=${R}${tail}`);
    }
    for (const tail of ['', ' ', ',', ' ;', ' && gcloud run deploy x', ' # the list', ' \\', ' --region x', ' OTHER=1', ')']) {
      assert.deepEqual(at(S + '=' + R + tail), [], `caught ${file}: ${S}=${R}${tail}`);
    }
  }
  // A value of only commas or blanks holds no reference, so it is read as a value as before.
  assert.deepEqual(findInDiff(diffOf([PW + '=",,,,,,,,"'], 'deploy/run.sh')), ['deploy/run.sh:1']);
});

// #606: a credential given as a CLI flag's value, a token-shaped word in a # comment, and a literal joined right after a
// $-led quoted value all passed, though each is caught as NAME="…". Values are built at run time (no finding in this file).
test('a token as a flag value, in a # comment, or joined after a $-led quoted value is a finding; ordinary flags and comments pass (#606)', () => {
  const at = (line) => findInDiff(diffOf([line], 'deploy/run.sh'));
  const [T, A, PW, S] = ['--to' + 'ken', '--api' + '-key', '--pass' + 'word', '--sec' + 'ret'];
  const L = 'Xk9mQ2vL7pR4' + 'zT8wQ3nB';
  const P = 'PASS' + 'WORD';
  for (const line of [`deploy ${T} ${L}`, `deploy ${A} "${L}"`, `deploy ${PW}=${L}`, `deploy ${S} ${L}`, `deploy ${A} '${L}'`,
    `deploy ${T}  ${L}`, `deploy --client-${S.slice(2)} ${L}`, `deploy ${S}-key ${L}`, `deploy ${S}_key=${L}`,
    `deploy ${PW} "Summer2024!x"`, `cd x && deploy ${T} ${L}`, `sh -c 'deploy ${T} ${L}'`, `  ${T} ${L} \\`, `deploy --AUTH-TO` + `KEN ${L}`,
    `echo hi # ${L}`, `echo hi # ${L}\r`, `# ${L}`,`  # old key ${L} (rotated)`, `key: value # ${L}`,
    `${P}="$A_SECRET:latest"'${L}'`, `${P}="\${A}"'${L}'`, `${P}='$A'"${L}"`, 'API_TO' + `KEN="$A"${L}`, `deploy ${PW} "$A"'${L}'`]) {
    assert.deepEqual(at(line), ['deploy/run.sh:1'], `missed ${line}`);
  }
  for (const line of [`deploy ${T}-file /run/s/Ab12Cd34Ef56Gh78`, `deploy ${T} "$GH_TOKEN"`, `deploy ${T} \${GH_TOKEN}`, 'gh auth login --with-to' + 'ken < f',
    `deploy ${PW}-stdin`, `deploy ${S}-name prod-db-pass`, `deploy ${T} --next`, `deploy ${T} example-token-placeholder`, `deploy ${A} 'abcdefghijklmnop1234'`,
    `deploy ${T}-ttl 3600`, `use ${T} to pass it`, '# getUserById2V2' + 'CacheHelper', `# see https://x.io/${L}`, `curl https://x.io/#${L}`,
    '# commit 3f2a9c1e8b7d6a5f' + '4e3d2c1b0a9f8e7d6c5b4a39', '# sha384-oqVuAfXRKap7' + 'fdgcCY5uykM6+R9GqQ8K/uxy9rx7HNQlGYl1kPzQ',
    '# abcdefghijklmn' + 'opQR12', '# Deploy the API2 service to europe-west1', `${P}="$A_SECRET:latest"`, `${P}="$A"`, `${P}="$A"'example-password-1'`,
    // review: a path joined after a $-led piece, a flag value that names a file, a resource or a key=value list, and
    // a hyphen-joined model, version or timestamp name in a comment are not credentials.
    'GOOGLE_APPLICATION_CREDENTI' + 'ALS="$PWD"/keys/sa-2024.json', 'PRIVATE_K' + 'EY_PATH="${DIR}"/keys/id_ed25519',
    'SECRET_F' + 'ILE="$HOME"/.config/app/secret2.json', `${P}_FILE="$DIR"'/secrets/db.txt'`,
    `gcloud secrets versions access latest ${S} prod-db-password-2024`, `docker build ${S} id=npm_token_2024_ci,src=$HOME/.npmrc .`,
    `deploy ${T} /run/secrets/api_token_2024`, '# model: claude-3-5-Sonnet-20241022', '# 2024-11-24T10-30-00Z-Release-Build-v2-Final',
    'image: nginx:1.25 # see ISSUE-123-NginxTLS-2024']) {
    assert.deepEqual(at(line), [], `caught ${line}`);
  }
  // A token at the end of a sentence in a comment is still one; a password flag's kebab value is still read.
  for (const line of [`# rotated ${L}.`, `deploy ${PW} correct-horse-battery-staple-9`]) assert.deepEqual(at(line), ['deploy/run.sh:1'], `missed ${line}`);
  // # is no comment in Markdown or CSS: a heading or a selector passes there.
  assert.deepEqual(findInDiff(diffOf(['## Benchmarks for Qwen2-72B-Instruct-AWQ', `# ${L}`, 'div #NavBar2Item3' + 'Ctr4Wrap5 {'], 'docs/notes.md')), []);
  // A %-led quoted piece is still read as the value, not skipped for a stand-in joined after it (security review).
  assert.deepEqual(at('TO' + `KEN="%${L}"'dummy-test-token-1234'`), ['deploy/run.sh:1']);
});

// #606 master review, round 1: each line pins one piece of the flag and comment rules.
test('#606 review: base64, a lone key=value and camelCase flags are read; ssh keys, fragments, code-file # and hyphen-joined names pass', () => {
  const at = (line, file = 'deploy/run.sh') => findInDiff(diffOf([line], file));
  const T = '--to' + 'ken';
  const L = 'Xk9mQ2vL7pR4' + 'zT8wQ3nB';
  const B64 = 'q7Zk/9mQ2vL7pR4zT8wQ' + '3nB+xY5hJ0cA==';
  for (const line of [
    `deploy ${T} ${B64}`, `deploy ${T} /${B64}`, `deploy ${T} a=${L}`, `deploy ${T} A_B=${L}`, // a value that only looks named
    `deploy --accessTo` + `ken ${L}`, `deploy --access-to` + `ken-value ${L}`, `deploy --client-sec` + `ret-value ${L}`, // flag names
    `deploy -to` + `ken ${L}`, `deploy ${T}\t${L}`, // a single dash; a tab
    'PASS' + `WORD="$A"'Summer2024!x'`, // a short quoted password after a $-led piece: only PW_QUOTED reads it
    `deploy --sec` + `rets ${L}`, // a plural flag name
    `deploy ${T} 123e4567-e89b-12d3` + '-a456-426614174000', `deploy ${T} a1b2c3d4-e5f6a7b8` + '-c9d0e1f2', // a UUID, a hex-kebab token
    '# qwrtXY12zmvn' + 'ZQ9K', // 16 characters, exactly half of them in lowercase runs
  ]) assert.deepEqual(at(line), ['deploy/run.sh:1'], `missed ${line}`);
  for (const line of [
    `deploy ${T} --next-release-2024-build`, // a flag after the flag is no value
    `deploy release-to` + `ken ${L}`, // a hyphenated word is no flag
    '# ssh-ed25519 AAAAC3NzaC1lZDI1NTE5' + 'AAAAIOq7Zk9mQ2vL7pR4zT8wQ3nBxY5hJ0cA user@host',
    '# PROJ-1234-FixAuth2' + 'Flow3Thing', `# see https://a.b/#${L}`, // a URL fragment
    '# XkqmQwvLzpRrzTbw' + 'Q3nB', // one digit
    '# ABCDEFGHIJKL' + 'mnop12', // typed in order
    `# file ${L}.json`, // a file name
  ]) assert.deepEqual(at(line), [], `caught ${line}`);
  for (const file of ['src/App.vue', 'src/a.ts', 'src/a.tsx']) {
    for (const line of ['  #RefName2Long3' + 'IdentifierX = 1', `  # ${L}`]) assert.deepEqual(at(line, file), [], `caught ${line} in ${file}`);
  }
});

test('a flag-value token stops a commit on the same ask path as an assignment (#606)', () => {
  const { stage, scan } = sandbox();
  stage('deploy/run.sh', 'deploy --to' + 'ken Xk9mQ2vL7pR4' + 'zT8wQ3nB\n');
  const res = scan('git commit -m x');
  asks(res, 'flag value');
  assert.match(res.reason, /deploy\/run\.sh:1/);
});

// docs/judge.md, "An additive migration" (#1288): what the reader takes as only adding, each entry beside a near miss, and the
// destructive or unclear shapes that stay the owner's.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readAdditive } from '../scripts/lib/additive-sql.mjs';

const yes = (sql) => {
  const r = readAdditive(sql);
  assert.equal(r.why, undefined, `${sql}\n=> ${r.what}: ${r.why}`);
  return r;
};
const no = (sql, re = /./) => {
  const r = readAdditive(sql);
  assert.ok(r.why, `read as additive: ${sql}`);
  assert.match(`${r.what}: ${r.why}`, re, sql);
  return r;
};

// [what is additive, near misses…]
const PAIRS = [
  ['BEGIN; ALTER TABLE a ADD COLUMN b text; COMMIT;', 'BEGIN; ALTER TABLE a ADD COLUMN b text;', 'ALTER TABLE a ADD COLUMN b text; COMMIT;', 'BEGIN; BEGIN; ALTER TABLE a ADD COLUMN b text; COMMIT;', 'BEGIN; ALTER TABLE a ADD COLUMN b text; ROLLBACK;', 'START TRANSACTION; ALTER TABLE a ADD COLUMN b text; COMMIT;'],
  ["SET lock_timeout = '5s'; ALTER TABLE a ADD COLUMN b text;", "SET lock_timeout = 0; ALTER TABLE a ADD COLUMN b text;", "SET lock_timeout = '1h'; ALTER TABLE a ADD COLUMN b text;", 'SET lock_timeout TO DEFAULT; ALTER TABLE a ADD COLUMN b text;', "SET search_path = 'x'; ALTER TABLE a ADD COLUMN b text;", 'SET ROLE admin; ALTER TABLE a ADD COLUMN b text;', "SET session_replication_role = 'replica'; ALTER TABLE a ADD COLUMN b text;"],
  ["SET LOCAL statement_timeout TO '15min'; ALTER TABLE a ADD COLUMN b text;", "SET LOCAL statement_timeout TO '15min', x; ALTER TABLE a ADD COLUMN b text;"],
  ['CREATE TABLE a (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, n text NOT NULL)', 'CREATE TABLE a AS SELECT * FROM b', 'CREATE TABLE a (n) AS SELECT n FROM b', 'CREATE TABLE a (LIKE b INCLUDING ALL)', 'CREATE TABLE a (n text) INHERITS (b)', 'CREATE TABLE a PARTITION OF b DEFAULT', 'CREATE TEMP TABLE a (n text)', 'CREATE UNLOGGED TABLE a (n text)', 'CREATE TABLE a (n text) AS SELECT 1', 'CREATE TABLE a (n text) PARTITION BY LIST (n)'],
  ['CREATE TABLE a (n text DEFAULT \'x\', at timestamptz NOT NULL DEFAULT now(), u timestamptz DEFAULT timezone(\'utc\'::text, now()), id uuid DEFAULT gen_random_uuid())', 'CREATE TABLE a (n text DEFAULT wipe_all())', "CREATE TABLE a (n bigint DEFAULT nextval('b_id_seq'))", 'CREATE TABLE a (n text DEFAULT evil.now())', 'CREATE TABLE a (n text DEFAULT "now"())', 'CREATE TABLE a (n text DEFAULT (lower(wipe())))'],
  ["CREATE TABLE a (n int, CONSTRAINT ok CHECK (n > 0 AND n IN (1, 2)), UNIQUE (n), PRIMARY KEY (n))", 'CREATE TABLE a (n int, CHECK (wipe(n)))', 'CREATE TABLE a (n int, EXCLUDE USING gist (n WITH =))', 'CREATE TABLE a (n int, CHECK ((SELECT count(*) FROM b) > 0))', 'CREATE TABLE a (n int, CHECK (n > 0)'],
  ['CREATE TABLE a (id int PRIMARY KEY, up int REFERENCES a (id)); CREATE TABLE b (a int REFERENCES a (id) ON DELETE CASCADE, FOREIGN KEY (a) REFERENCES a (id) ON UPDATE SET NULL)', 'CREATE TABLE b (a int REFERENCES users (id))', 'CREATE TABLE b (a int, FOREIGN KEY (a) REFERENCES users (id))', 'CREATE TABLE IF NOT EXISTS a (id int); CREATE TABLE b (a int REFERENCES a (id))', 'CREATE TABLE "A" (id int); CREATE TABLE b (a int REFERENCES a (id))', 'CREATE TABLE s.a (id int); CREATE TABLE b (a int REFERENCES a (id))'],
  ['CREATE INDEX CONCURRENTLY IF NOT EXISTS i ON a USING gin (lower(n) gin_trgm_ops, m DESC NULLS LAST) INCLUDE (k) WHERE m IS NOT NULL', 'CREATE INDEX i ON a (n)', 'CREATE INDEX IF NOT EXISTS i ON a (n)', 'BEGIN; CREATE INDEX CONCURRENTLY i ON a (n); COMMIT;', 'CREATE UNIQUE INDEX CONCURRENTLY i ON a (n)', 'CREATE INDEX CONCURRENTLY i ON a (wipe(n))', 'CREATE INDEX CONCURRENTLY i ON a (n) WITH (fillfactor = 70)', 'CREATE INDEX CONCURRENTLY i ON a (n) TABLESPACE slow'],
  ['CREATE TABLE a (n int); CREATE UNIQUE INDEX i ON a (n); CREATE INDEX ON a (n)', 'CREATE TABLE IF NOT EXISTS a (n int); CREATE INDEX i ON a (n)', 'CREATE INDEX i ON a (n); CREATE TABLE a (n int)', 'CREATE TABLE a (n int); CREATE INDEX i ON public.a (n)'],
  ["ALTER TABLE a ADD COLUMN b jsonb NOT NULL DEFAULT '{}'::jsonb, ADD COLUMN IF NOT EXISTS c numeric(10, 2) DEFAULT -1.5, ADD COLUMN d timestamp(3) with time zone NULL", 'ALTER TABLE a ADD COLUMN b text, DROP COLUMN c', 'ALTER TABLE a ADD COLUMN b text NOT NULL', 'ALTER TABLE a ADD COLUMN b text NOT NULL DEFAULT NULL', 'ALTER TABLE a ADD COLUMN b timestamptz DEFAULT now()', 'ALTER TABLE a ADD COLUMN b uuid DEFAULT gen_random_uuid()', 'ALTER TABLE a ADD COLUMN b int CHECK (b > 0)', 'ALTER TABLE a ADD COLUMN b int REFERENCES c (id)', 'ALTER TABLE a ADD COLUMN b int GENERATED ALWAYS AS (c * 2) STORED', 'ALTER TABLE a ADD COLUMN b int GENERATED ALWAYS AS IDENTITY', 'ALTER TABLE a ADD COLUMN b bigserial', 'ALTER TABLE a ADD COLUMN b int UNIQUE', 'ALTER TABLE a ADD COLUMN b my_domain', 'ALTER TABLE a ADD CONSTRAINT c CHECK (b > 0)', 'ALTER TABLE a ADD PRIMARY KEY (b)', 'ALTER TABLE a ADD COLUMN b text; ALTER TABLE a RENAME TO c'],
  ["CREATE TABLE public.a (b int); COMMENT ON COLUMN public.a.b IS 'it''s a note'; COMMENT ON TABLE public.a IS NULL", "CREATE TABLE a (b int); COMMENT ON TABLE a IS 'x'; DELETE FROM a", "CREATE TABLE a (b int); COMMENT ON DATABASE a IS 'x'", "CREATE TABLE a (b int); COMMENT ON TABLE a IS E'x'"],
];
test('additive: each whitelist entry is read as adding, and its near misses stay with the owner', () => {
  for (const [good, ...bad] of PAIRS) {
    yes(good);
    yes(good.replace(/'[^']*'|"[^"]*"|[^'"]+/g, (m) => (/^['"]/.test(m) ? m : m.toLowerCase())));
    for (const b of bad) no(b);
  }
});

// At least 20 shapes that change or remove data, lock a table or hide what they do, as the common tools write them.
const OWNERS = [
  'DROP TABLE users;', 'drop table if exists users cascade;', 'TRUNCATE users;', 'DELETE FROM users WHERE id = 1;', "UPDATE users SET plan = 'free';", "INSERT INTO plans VALUES (1, 'x');",
  'ALTER TABLE "User" DROP COLUMN "email";', 'ALTER TABLE users ALTER COLUMN id TYPE bigint;', 'ALTER TABLE users ALTER COLUMN name SET NOT NULL;', "ALTER TABLE users ALTER COLUMN plan SET DEFAULT 'x';", 'ALTER TABLE users RENAME COLUMN a TO b;',
  'ALTER TABLE "Post" ADD CONSTRAINT "Post_fkey" FOREIGN KEY ("a") REFERENCES "User"("id") ON DELETE RESTRICT;', 'ALTER TABLE users ENABLE ROW LEVEL SECURITY;', 'ALTER TABLE users SET SCHEMA old;', 'ALTER TABLE IF EXISTS users ADD COLUMN a text;', 'ALTER TABLE a ATTACH PARTITION b DEFAULT;',
  'DO $$ BEGIN DROP TABLE users; END $$;', "DO $$ BEGIN EXECUTE 'DROP' || ' TABLE users'; END $$;", 'CREATE FUNCTION f() RETURNS void LANGUAGE sql AS $$ DELETE FROM users $$;', 'CREATE OR REPLACE FUNCTION f() RETURNS int LANGUAGE sql AS $f$ SELECT 1 $f$;', 'CREATE TRIGGER t BEFORE INSERT ON users EXECUTE FUNCTION f();', 'CREATE POLICY p ON users USING (true);',
  'CREATE VIEW v AS SELECT * FROM users;', 'CREATE OR REPLACE VIEW v AS SELECT 1;', 'CREATE MATERIALIZED VIEW v AS SELECT 1;', "CREATE TYPE mood AS ENUM ('a');", "ALTER TYPE mood ADD VALUE 'b';", 'CREATE EXTENSION pgcrypto;', 'CREATE RULE r AS ON INSERT TO a DO ALSO (DELETE FROM b; DELETE FROM c);', 'GRANT ALL ON users TO anon;', 'REVOKE ALL ON users FROM app;', 'DROP INDEX CONCURRENTLY i;', 'REINDEX TABLE users;', 'VACUUM FULL users;', 'LOCK TABLE users;', 'CLUSTER users;', 'CALL wipe();', 'SELECT wipe();', "COPY users FROM stdin;\n1\tx\n\\.\n", '\\i other.sql', 'WITH x AS (DELETE FROM users RETURNING *) SELECT 1;', 'SELECT * INTO b FROM users;', 'ALTER SEQUENCE s RESTART;', 'DROP SCHEMA public CASCADE;', 'REFRESH MATERIALIZED VIEW v;', 'EXPLAIN ANALYZE DELETE FROM users;',
  // One file with both sections (goose, dbmate, sql-migrate), and other tools' marks and other databases' SQL.
  '-- +goose Up\nCREATE TABLE a (n int);\n-- +goose Down\nDROP TABLE a;\n', '-- migrate:up\nCREATE TABLE a (n int);\n-- migrate:down\nDROP TABLE a;\n', '-- +goose Down\nCREATE TABLE a (n int);\n-- +goose Up\nCREATE INDEX i ON a (n);\n', '--liquibase formatted sql\nCREATE TABLE a (n int);', '--!include x.sql\nCREATE TABLE a (n int);', '/*!50001 DROP TABLE b */; CREATE TABLE a (n int);', 'CREATE TABLE a (n int) ENGINE=InnoDB;', 'CREATE TABLE `a` (n int);', 'CREATE TABLE ${name} (n int);', "CREATE TABLE a (n text DEFAULT '${x}');", 'CREATE TABLE {{ t }} (n int);', 'CREATE TABLE :t (n int);',
  '', '-- nothing here\n', 'garbage', "SET lock_timeout = '5s';",
];
test('additive: every destructive or unclear shape stays with the owner', () => {
  assert.ok(OWNERS.length >= 20);
  for (const sql of OWNERS) {
    no(sql);
    // After something additive too, on one line and with none of the blanks a reader by eye would want.
    if (/^[A-Za-z]/.test(sql) && !/^SET lock/.test(sql)) no(`CREATE TABLE zz (n int);${sql}`);
  }
});

const ADD = 'ALTER TABLE a ADD COLUMN b text;';
test('additive: comments, strings and quotes hide no statement', () => {
  for (const ok of ['-- DROP TABLE a\n', '-- undo:\n-- DROP INDEX i\n', '/* DROP TABLE a */', '/* a - b\n * c */', '/**\n * a (b), "c": d/e = 50%?\n **/', '/**/', '-- ---\n-----------\n-- =====\n', '--> statement-breakpoint\n', "-- don't, it is `fine`!\n", '-- ภาษาไทย ก่อน – หลัง\r\n', '-- +goose Up\n-- +goose StatementBegin\n', '-- +migrate Up notransaction\n', '-- migrate:up transaction:false\n', '-- count down the days\n', '--\n']) yes(`${ok}${ADD}`);
  yes(`${ADD}--> statement-breakpoint\n${ADD}\n-- +goose StatementEnd\n`);
  yes(`${ADD} COMMENT ON COLUMN a.b IS 'DROP TABLE a'; COMMENT ON COLUMN a.b IS $n$DROP TABLE a$n$;`);
  yes('ALTER TABLE "drop table" ADD COLUMN "DROP" text');
  yes(`${ADD}\r\n${ADD}`);
  for (const bad of [
    `/* a /* b */ */ DROP TABLE a; ${ADD}`, `/* a */ DROP TABLE a; -- */\n${ADD}`, `/* a /* b */ ${ADD}`, `-- x\nDROP TABLE a; ${ADD}`, `-- x\rDROP TABLE a;\n${ADD}`, `-- x; DROP TABLE a;\n${ADD}`, `/* x;\n drop table a; */ ${ADD}`,
    `${ADD} COMMENT ON COLUMN a.b IS 'x'; DROP TABLE a; --';`, `${ADD} COMMENT ON COLUMN a.b IS 'x; DROP TABLE a; --';`, `${ADD} COMMENT ON COLUMN a.b IS 'x\\'; DROP TABLE a; --';`, `${ADD} COMMENT ON COLUMN a.b IS E'\\'; DROP TABLE a; --';`, `${ADD} COMMENT ON COLUMN a.b IS 'x''; DROP TABLE a;`,
    `${ADD} COMMENT ON COLUMN a.b IS $$x$$; DROP TABLE a; --$$;`, `${ADD} COMMENT ON COLUMN a.b IS $a$x$b$; DROP TABLE a; $a$;`, `${ADD} COMMENT ON COLUMN a.b IS $$x;`, `ALTER TABLE a$$ ADD COLUMN b text; DROP TABLE c; --$$`,
    'ALTER TABLE U&"\\0061" ADD COLUMN b text', "ALTER TABLE a ADD COLUMN b text DEFAULT U&'\\0061'", "ALTER TABLE a ADD COLUMN b text DEFAULT X'41'", "ALTER TABLE a ADD COLUMN b text DEFAULT 'x' 'y'", 'ALTER TABLE "a ADD COLUMN b text', 'ALTER TABLE "" ADD COLUMN b text',
    `\uFEFF${ADD}`, `ALTER TABLE a\u200B ADD COLUMN b text`, `ALTER TABLE a\u00A0ADD COLUMN b text`, `${ADD}\0`, `-- \u202E\n${ADD}`, `ALTER TABLE é ADD COLUMN b text`, `-- \uFFFD\n${ADD}`, `ALTER TABLE ${'x'.repeat(64)} ADD COLUMN b text`, `ALTER TABLE "${'é'.repeat(32)}" ADD COLUMN b text`,
  ]) no(bad);
});

// A runner may drop the lines that start with --, end a block comment at the first */, split on a ; or on a mark of its own, or act on a
// directive, before the database reads the file: what it then sends may be a statement PostgreSQL's own rules read as a comment. So a
// comment is a whole-line mark of a known runner or plain words.
test('additive: a comment that is neither a known runner mark nor plain words stays with the owner, and its line is named', () => {
  for (const bad of [
    // ends elsewhere
    `/* a\n-- /*\n*/ DROP TABLE users;\n-- */\n${ADD}`, `/* a /* b */ DROP TABLE users; */ ${ADD}`, `/* a /* nested */ b */ ${ADD}`, `/* a\n  -- b\n*/ ${ADD}`, `-- /* a\n${ADD}\n-- */\n`, `-- a */\n${ADD}`,
    // split on a ;
    `-- a; /* x */ DROP TABLE users;\n${ADD}`, `-- a; (WITH d AS (DELETE FROM users RETURNING *) SELECT * FROM d);\n${ADD}`, `/* a; ( (\nselect wipe()) */ ${ADD}`, `-- a; b\n${ADD}`,
    // split on a runner's mark, which stands in a line or inside a statement
    'create table t (id int);\n-- note --> statement-breakpoint drop table users\n', `/* a --> statement-breakpoint drop table users */ ${ADD}`, 'CREATE TABLE a (n int,\n--> statement-breakpoint\ntruncate users\n--> statement-breakpoint\n)', 'CREATE TABLE a (n int,\n-- +goose StatementEnd\ntruncate users\n)',
    // a directive, an include, a value put in, a batch end
    `-- +goose ENVSUB ON\n${ADD}`, `-- atlas:delimiter x\n${ADD}`, `--bun:split\n${ADD}`, `--!include x.sql\n${ADD}`, `/*!50001 a */ ${ADD}`, `/*+ a */ ${ADD}`, `/* a\ngo\ndrop table users */ ${ADD}`, `-- $x\n${ADD}`, `-- \\i x\n${ADD}`, `-- --- Down Migration\n${ADD}`,
  ]) no(bad, /the text: a comment/);
  assert.equal(no(`${ADD}\n/* a\n * b\n * c; d\n */`).line, 4);
});

test('additive: a comment is added only to a table or a column this file surely made, as an old one may hold an access rule', () => {
  yes(`${ADD} COMMENT ON COLUMN a.b IS 'x'`);
  yes(`ALTER TABLE public.a ADD COLUMN b text, ADD COLUMN "C" text; COMMENT ON COLUMN public.a."C" IS 'x'`);
  for (const bad of [
    "COMMENT ON TABLE a IS 'x'", 'COMMENT ON TABLE a IS NULL', "COMMENT ON COLUMN a.b IS 'x'", `${ADD} COMMENT ON TABLE a IS 'x'`, `${ADD} COMMENT ON COLUMN a.c IS 'x'`, `${ADD} COMMENT ON COLUMN public.a.b IS 'x'`, `COMMENT ON COLUMN a.b IS 'x'; ${ADD}`,
    "ALTER TABLE a ADD COLUMN IF NOT EXISTS b text; COMMENT ON COLUMN a.b IS 'x'", "CREATE TABLE IF NOT EXISTS a (b int); COMMENT ON TABLE a IS 'x'", "CREATE TABLE a (n int); CREATE INDEX i ON a (n); COMMENT ON INDEX i IS 'x'", "CREATE TABLE a (n int); COMMENT ON COLUMN a IS 'x'",
  ]) no(bad, /COMMENT/);
});

test('additive: a refusal names the line and the SQL words, never a name or a value of the file', () => {
  const at = no("CREATE TABLE a (n int);\n\nUPDATE secret_customers SET token = 'hunter2';");
  assert.deepEqual([at.line, at.what], [3, 'UPDATE']);
  assert.equal(no('CREATE TABLE a (n int);\nDROP TABLE secret_customers;').what, 'DROP TABLE');
  for (const sql of [...OWNERS, ...PAIRS.flat(), 'secret_customers;', "ALTER TABLE secret_customers DROP COLUMN hunter2;", "CREATE TABLE secret_customers (hunter2 text DEFAULT hunter2());"]) assert.doesNotMatch(JSON.stringify(readAdditive(sql)), /secret|hunter|users/);
});

test('additive: the evidence is told of IF NOT EXISTS, new tables and a lock with no time limit', () => {
  const none = { maybe: false, tables: false, waits: false, stops: false, apart: false, skips: false };
  assert.deepEqual(yes('CREATE TABLE IF NOT EXISTS a (n int)'), { ...none, adds: ['new tables'], maybe: true, tables: true });
  assert.deepEqual(yes(ADD), { ...none, adds: ['new columns'], waits: true });
  assert.equal(yes(`SET lock_timeout = '3s'; ${ADD}`).waits, false);
  assert.equal(yes(`${ADD} SET lock_timeout = '3s';`).waits, true);
  assert.equal(yes(`CREATE TABLE a (n int); ${ADD}`).waits, false);
  // SET LOCAL does nothing outside a transaction and ends with it; PostgreSQL rounds 1us to 0, which is no limit.
  assert.equal(yes(`SET LOCAL lock_timeout = '3s'; ${ADD}`).waits, true);
  assert.equal(yes(`SET LOCAL lock_timeout = '3s'; BEGIN; ${ADD} COMMIT;`).waits, true);
  assert.equal(yes(`BEGIN; SET LOCAL lock_timeout = '3s'; ${ADD} COMMIT;`).waits, false);
  assert.equal(yes(`BEGIN; SET LOCAL lock_timeout = '3s'; COMMIT; ${ADD}`).waits, true);
  assert.equal(yes(`SET lock_timeout = '3s'; BEGIN; SET LOCAL lock_timeout = '1s'; COMMIT; ${ADD}`).waits, false);
  yes(`SET lock_timeout = 59999; ${ADD}`);
  for (const v of ["'1us'", "'60s'", '60000', "'99999999s'", "'1min'"]) no(`SET lock_timeout = ${v}; ${ADD}`, /SET: a time limit/);
});

test('additive: the evidence is told what holds only under a runner that stops at the first error', () => {
  const T = 'CREATE TABLE a (n int); ';
  for (const sql of [`${T}CREATE UNIQUE INDEX i ON a (n)`, `${T}CREATE INDEX i ON a (n)`, `${T}CREATE TABLE b (a int REFERENCES a (n))`, `${T}CREATE TABLE b (a int, FOREIGN KEY (a) REFERENCES a (n))`, `${T}${ADD}`, `${T}COMMENT ON TABLE a IS 'x'`, `${ADD} COMMENT ON COLUMN a.b IS 'x'`]) assert.equal(yes(sql).stops, true, sql);
  for (const sql of [T, ADD, `${T}CREATE TABLE b (n int REFERENCES b (n))`, `${T}CREATE INDEX CONCURRENTLY i ON a (n)`, `${T}ALTER TABLE b ADD COLUMN c int`]) assert.equal(yes(sql).stops, false, sql);
});

test('additive: the evidence is told of CONCURRENTLY beside another statement, and of IF NOT EXISTS on it', () => {
  const I = 'CREATE INDEX CONCURRENTLY i ON users (x);';
  const facts = (sql) => { const { apart, skips } = yes(sql); return [apart, skips]; };
  assert.deepEqual(facts(`-- one\n${I}`), [false, false]);
  assert.deepEqual(facts(`CREATE TABLE a (id int); ${I} CREATE TABLE b (id int);`), [true, false]);
  assert.deepEqual(facts(`SET lock_timeout = '3s'; ${I}`), [true, false]);
  assert.deepEqual(facts('CREATE INDEX CONCURRENTLY IF NOT EXISTS i ON users (x)'), [false, true]);
  assert.deepEqual(facts('CREATE TABLE a (n int); CREATE INDEX IF NOT EXISTS i ON a (n)'), [false, false]);
});

// Each beside its look-alike that passes, so the refusal is the rule's own.
test('additive: an expression holds no unknown type, no other function, no statement and no prefixed string', () => {
  const t = (x) => `CREATE TABLE a (id int, n text ${x})`;
  for (const [good, bad, re] of [
    ["DEFAULT 'x'::text", "DEFAULT 'x'::evil_domain", /cast to a type/], ["DEFAULT (lower('x'))", `DEFAULT ("wipe"())`, /a function/], ["DEFAULT (lower('x'))", `DEFAULT ("lower"('x'))`, /a function/],
    ['CHECK (id IN (1, 2))', 'CHECK (id IN (SELECT id FROM users))', /a statement inside/], ["CHECK (n = 'x')", "CHECK (n = E'x')", /a string with a prefix/], ["CHECK (lower(n) = 'x')", "CHECK (evil.lower(n) = 'x')", /a function/],
  ]) {
    yes(t(good));
    no(t(bad), re);
  }
});

test('additive: a long file is read in time', () => {
  const from = Date.now();
  yes(`CREATE TABLE a (n int);${'\n-- a note with \'quotes\' and "names"'.repeat(3000)}`);
  yes(`CREATE TABLE a (n int); /*${'\n * a note'.repeat(3000)} */ -- ${'a - '.repeat(10_000)}`);
  no(`COMMENT ON TABLE a IS '${"''".repeat(50_000)}`);
  no('/*'.repeat(50_000));
  assert.ok(Date.now() - from < 2000);
});

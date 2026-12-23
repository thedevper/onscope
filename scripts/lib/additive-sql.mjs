// docs/judge.md, "An additive migration" (#1288): whether one new PostgreSQL migration only adds, read from its whole text.
// A whitelist over PostgreSQL's own lexical rules: a statement, a word or a byte this file does not know is the owner's.
// A refusal names the line and the statement's SQL words, never a name or a value of the file.

// The words a PostgreSQL statement may start with: what a refusal may name, and what no expression holds.
const VERBS = 'abort alter analyse analyze begin call checkpoint close cluster comment commit copy create deallocate declare delete discard do drop end execute explain fetch grant import insert listen load lock merge move notify prepare reassign refresh reindex release reset revoke rollback savepoint security select set show start table truncate unlisten update vacuum values with';
const set = (text) => new Set(text.split(' '));
const VERB = set(VERBS);
// Second words a refusal may name.
const OBJECT = set('aggregate cast collation constraint conversion database default domain event extension foreign from function global group index into language local materialized on operator or owned policy procedure publication role routine rule schema sequence server session statistics subscription table tablespace temp temporary transaction trigger type unique unlogged user view');
// Words that are no name when they stand unquoted: PostgreSQL's reserved ones, and those that start a table constraint.
const RESERVED = set('all analyse analyze and any array as asc asymmetric both case cast check collate column concurrently constraint create cross current_catalog current_date current_role current_time current_timestamp current_user default deferrable desc distinct do else end except exclude false fetch for foreign from full generated grant group having if ilike in initially inner intersect into is isnull join lateral leading left like limit localtime localtimestamp natural not notnull null offset on only or order outer overlaps placing primary references returning right select session_user similar some symmetric table then to trailing true union unique user using variadic verbose when where window with');
// Built-in types with no domain among them: a domain's check would be read against every old row.
const TYPES = set('smallint integer int bigint int2 int4 int8 real float4 float8 numeric decimal boolean bool text varchar char bpchar uuid json jsonb date time timestamp timestamptz timetz interval bytea inet cidr macaddr tsvector');
// The functions an expression may call: built in, and none writes, reads a table or waits.
const CALLS = set('now timezone gen_random_uuid uuid_generate_v4 length char_length octet_length lower upper btrim ltrim rtrim trim abs coalesce nullif greatest least jsonb_typeof json_typeof array_length cardinality num_nonnulls num_nulls date_trunc to_tsvector');
const BEFORE_PAREN = set('and or not in any all is between like ilike'); // words an expression may put before a parenthesis
const NOW = set('current_timestamp current_date current_time localtime localtimestamp');

const MAX_NAME = 63; // PostgreSQL cuts a longer name, so two of them may be one table
// A template mark another tool fills in before the database reads the file (Flyway, envsubst, Jinja, ERB).
const TEMPLATE = /[$#]\{|\{\{|\{%|<%/;
// The whole of a comment that a runner reads, for the runners known here (Drizzle; goose and sql-migrate; dbmate). It stands between two
// statements only, since the runner may cut the file there.
const RUNNER_MARK = /^--(> statement-breakpoint| \+(goose|migrate) (up( notransaction)?|statementbegin|statementend|no transaction)| migrate:up( transaction:false)?)[ \t\r]*$/i;
// Any other comment is plain words: letters of any script, digits, blanks and marks no runner reads. So no ; to split on, no -- or
// comment mark in it, no > { $ + or backslash. A list of the bad forms missed one runner after another (#1293).
const PLAIN = /^(?:(?!--|\/\*|\*\/)[\p{L}\p{M}\p{N}\s.,:()'"`!?\/_=&%#*[\]§฿–—…’‘“”-])*$/u;
const RULED = /^--[-= \t\r]*$/; // a line of dashes
// Words that are a runner's all the same, at the start of a line: a directive (atlas:delimiter, --bun:split), an include or executable
// comment (!), a batch end, the down section (a tool runs only the up one, so a table made below the mark is none).
const DIRECTIVE = /^[\s*-]*(?:!|\w+:\w|go\s*$|down\b)|liquibase/im;
// Text a string or a quoted name may not hold: a backslash (another meaning with standard_conforming_strings off), and what a naive splitter reads as SQL.
const IN_QUOTES = /[\\;\n\r]|--|\/\*|\*\//;

class Owner extends Error {}
const lineOf = (text, at) => text.slice(0, at).split('\n').length;

const LEX = [
  ['str', /'[^']*(?:''[^']*)*'/y],
  ['name', /"[^"]*(?:""[^"]*)*"/y],
  ['num', /\d+(?:\.\d+)?(?![\w.$])/y],
  ['word', /[A-Za-z_]\w*/y],
  ['op', /::|<>|<=|>=|!=|\|\||[(),;.=<>+\-*/%~![\]]/y],
];
// The file as tokens [{ t, v, at }], comments left out; a throw for the first thing this reader does not fully know.
export function tokens(text) {
  const out = [];
  const no = (why, at) => {
    throw Object.assign(new Owner(why), { at });
  };
  const odd = /[^\P{C}\n\r\t]|[^\P{Z} ]|\uFFFD|\r(?!\n)/u.exec(text);
  if (odd) no('a control, invisible or undecodable character', odd.index);
  const mark = TEMPLATE.exec(text);
  if (mark) no('a template mark another tool fills in', mark.index);
  for (let at = 0; at < text.length;) {
    const here = (re) => ((re.lastIndex = at), re.exec(text)?.[0]);
    const space = here(/[ \t\r\n]+/y);
    if (space) {
      at += space.length;
      continue;
    }
    const line = here(/--[^\n]*/y);
    if (line || text.startsWith('/*', at)) {
      const end = line ? at + line.length : text.indexOf('*/', at + 2) + 2;
      if (end < at + 2) no('a comment that does not end', at);
      const mark = line && RUNNER_MARK.test(line);
      if (mark && out.length && out.at(-1).v !== ';') no('a comment that is a runner mark inside a statement', at);
      if (!mark && !(line && RULED.test(line))) {
        // Line by line, so that the refusal names the line of a long comment.
        let from = at + 2;
        for (const l of text.slice(from, line ? end : end - 2).split('\n')) {
          if (!PLAIN.test(l) || DIRECTIVE.test(l)) no('a comment with more than plain words, which some migration runner may act on', from);
          from += l.length + 1;
        }
      }
      at = end;
      continue;
    }
    const tag = here(/\$(?:[A-Za-z_]\w*)?\$/y);
    if (tag) {
      const end = text.indexOf(tag, at + tag.length);
      if (end < 0) no('a dollar quote that does not end', at);
      const v = text.slice(at + tag.length, end);
      if (IN_QUOTES.test(v)) no('a dollar-quoted text that holds more than plain words', at);
      out.push({ t: 'str', v, at });
      at = end + tag.length;
      continue;
    }
    const [t, raw] = LEX.map(([kind, re]) => [kind, here(re)]).find(([, m]) => m) ?? [];
    if (!raw) no('a character this reader does not know there', at);
    // E'', B'', X'', N'', U&'' and U&"" start as a word; a $ goes on with one.
    if (t === 'word' && /['"$&\\]|[^\0-\x7f]/.test(text[at + raw.length] ?? '')) no('a string with a prefix, or a name that needs quotes', at);
    const v = t === 'str' ? raw.slice(1, -1).replaceAll("''", "'") : t === 'name' ? raw.slice(1, -1).replaceAll('""', '"') : t === 'word' ? raw.toLowerCase() : raw;
    if ((t === 'str' || t === 'name') && IN_QUOTES.test(v)) no('a quoted text that holds more than plain words', at);
    if ((t === 'word' || t === 'name') && (!v || Buffer.byteLength(v) > MAX_NAME)) no(`a name that is empty or over ${MAX_NAME} bytes`, at);
    out.push({ t, v, at });
    at += raw.length;
  }
  return out;
}

// One statement's tokens, read from left to right. Every read that does not find what it needs is a throw.
class Reader {
  constructor(toks) {
    this.toks = toks;
    this.i = 0;
  }
  get tok() {
    return this.toks[this.i];
  }
  no(why) {
    throw Object.assign(new Owner(why), { at: (this.tok ?? this.toks.at(-1)).at });
  }
  is(v, k = 0) {
    const x = this.toks[this.i + k];
    return x !== undefined && (x.t === 'word' || x.t === 'op') && x.v === v;
  }
  // Takes these words or signs when all of them come next.
  take(...vs) {
    if (!vs.every((v, k) => this.is(v, k))) return false;
    this.i += vs.length;
    return true;
  }
  need(...vs) {
    if (!this.take(...vs)) this.no(`something else than ${vs.join(' ').toUpperCase()}`);
  }
  lit(t) {
    if (this.tok?.t !== t) return undefined;
    return this.toks[this.i++].v;
  }
  end() {
    if (this.tok) this.no('more than this reader knows of it');
  }
  name() {
    const { t, v } = this.tok ?? {};
    if (t !== 'name' && !(t === 'word' && !RESERVED.has(v))) this.no('a missing or reserved name');
    this.i++;
    return v;
  }
  // A name with its schema, as one string that is equal for equal spellings only.
  path(max = 2) {
    const parts = [this.name()];
    while (parts.length < max && this.take('.')) parts.push(this.name());
    return JSON.stringify(parts);
  }
  numbers() {
    if (!this.take('(')) return;
    do if (this.lit('num') === undefined) this.no('a type with more than numbers in it'); while (this.take(','));
    this.need(')');
  }
  // A built-in type; false when the next word is none.
  known() {
    const { t, v } = this.tok ?? {};
    if (t !== 'word' || !(TYPES.has(v) || v === 'double' || v === 'character')) return false;
    this.i++;
    if (v === 'double') this.need('precision');
    if (v === 'character') this.take('varying');
    this.numbers();
    if (v === 'time' || v === 'timestamp') this.take('with', 'time', 'zone') || this.take('without', 'time', 'zone');
    this.brackets();
    return true;
  }
  brackets() {
    while (this.take('[')) {
      this.lit('num');
      this.need(']');
    }
  }
  casts() {
    while (this.take('::')) if (!this.known()) this.no('a cast to a type this reader does not know');
  }
  // A constant with its casts; 'null' for NULL.
  constant() {
    const minus = this.take('-');
    const isNull = !minus && this.take('null');
    if (!isNull && this.lit('num') === undefined && (minus || (this.lit('str') === undefined && !this.take('true') && !this.take('false')))) this.no('a default that is no constant');
    this.casts();
    return isNull ? 'null' : 'value';
  }
  // Names, literals and signs up to the end of the statement, or (`group`) of the parenthesis that opens here, with calls
  // of CALLS alone.
  expression(group) {
    if (group && !this.is('(')) this.no('something else than a parenthesis');
    let depth = 0;
    while (this.tok) {
      const { t, v } = this.tok;
      if (t === 'word' && VERB.has(v)) this.no('a statement inside an expression');
      const call = this.is('(', 1);
      if (call && (t === 'name' || (t === 'word' && (this.is('.', -1) || !(CALLS.has(v) || BEFORE_PAREN.has(v)))))) this.no('a function this reader does not know');
      if (this.is('::')) {
        this.casts();
        continue;
      }
      this.i++;
      if (t !== 'op') continue;
      if (v === '(') depth++;
      if (v === ')' && --depth < 0) this.no('a parenthesis too many');
      if (v === ')' && group && !depth) return;
    }
    if (depth || group) this.no('a parenthesis that does not end');
  }
  // DEFAULT in a new table: a constant, the time, or a known call.
  initial() {
    const { t, v } = this.tok ?? {};
    if (this.is('(')) this.expression(true);
    else if (t === 'word' && NOW.has(v)) this.i++;
    else if (t === 'word' && CALLS.has(v) && this.is('(', 1)) {
      this.i++;
      this.expression(true);
    } else this.constant();
    this.casts();
  }
  columns() {
    this.need('(');
    do this.name(); while (this.take(','));
    this.need(')');
  }
}

// Whether this file made it (a table, or a column's path). Sure only when the runner stops at the first error: one that goes on
// after a failed CREATE reaches the older thing of that name, which the models are told (`stops`).
const own = (state, path, kind = 'made') => {
  if (!state[kind].has(path)) return false;
  state.stops = true;
  return true;
};
const ifNot = (r, state) => {
  if (!r.take('if', 'not', 'exists')) return false;
  state.maybe = true;
  return true;
};
// REFERENCES: only to a table this file made (or makes), since the other end of a foreign key is locked too.
function references(r, state, self) {
  const table = r.path();
  if (table !== self && !own(state, table)) r.no('a foreign key to a table this file did not surely make, which locks that table');
  if (r.is('(')) r.columns();
  while (r.take('on')) {
    if (!r.take('delete') && !r.take('update')) r.no('a foreign key action this reader does not know');
    if (!r.take('cascade') && !r.take('restrict') && !r.take('no', 'action') && !r.take('set', 'null') && !r.take('set', 'default')) r.no('a foreign key action this reader does not know');
  }
}
function tableConstraint(r, state, self) {
  if (r.take('constraint')) r.name();
  if (r.take('primary', 'key') || r.take('unique')) r.columns();
  else if (r.take('check')) r.expression(true);
  else if (r.take('foreign', 'key')) {
    r.columns();
    r.need('references');
    references(r, state, self);
  } else r.no('a table constraint this reader does not know');
}
function newColumn(r, state, self) {
  r.name();
  if (!r.known()) {
    // Any type will do for a table with no rows: an enum, an extension's, a serial.
    r.path();
    r.numbers();
    r.brackets();
  }
  while (r.tok && !r.is(',') && !r.is(')')) {
    if (r.take('constraint')) r.name();
    if (r.take('not', 'null') || r.take('null') || r.take('primary', 'key') || r.take('unique')) continue;
    if (r.take('default')) r.initial();
    else if (r.take('check')) r.expression(true);
    else if (r.take('references')) references(r, state, self);
    else if (!r.take('generated', 'always', 'as', 'identity') && !r.take('generated', 'by', 'default', 'as', 'identity')) r.no('a column option this reader does not know');
  }
}
function createTable(r, state) {
  const maybe = ifNot(r, state);
  const table = r.path();
  r.need('(');
  do {
    if (['constraint', 'primary', 'unique', 'check', 'foreign'].some((w) => r.is(w))) tableConstraint(r, state, table);
    else newColumn(r, state, table);
  } while (r.take(','));
  r.need(')');
  r.end();
  if (!maybe) state.made.add(table);
  state.adds.add('new tables');
}
function createIndex(r, state, unique) {
  const live = r.take('concurrently');
  if (live && state.open) r.no('CONCURRENTLY inside a transaction, which PostgreSQL refuses');
  const maybe = ifNot(r, state);
  if (maybe || !r.is('on')) r.name();
  r.need('on');
  const table = r.path();
  const mine = !(live && !unique) && own(state, table);
  if (!mine && !live) r.no('an index without CONCURRENTLY on a table this file did not surely make, which locks its writes');
  if (!mine && unique) r.no('a unique index on a table that may hold rows, which is a new rule for old rows and old code');
  if (r.take('using')) r.name();
  r.expression(true);
  if (r.take('include')) r.columns();
  if (r.take('where')) r.expression(false);
  r.end();
  if (live) state.live = true;
  if (live && maybe) state.skips = true;
  state.adds.add('new indexes');
}
function alterTable(r, state) {
  const table = r.path();
  if (!own(state, table) && !state.limit) state.waits = true;
  do {
    r.need('add', 'column');
    const maybe = ifNot(r, state);
    const column = r.name();
    if (!maybe) state.columns.add(JSON.stringify([...JSON.parse(table), column]));
    if (!r.known()) r.no('a column type this reader does not know, for a table that may hold rows');
    let [must, value] = [false, 'null'];
    while (r.tok && !r.is(',')) {
      if (r.take('not', 'null')) must = true;
      else if (r.take('default')) value = r.constant();
      else if (!r.take('null')) r.no('a column option that is not safe on a table that may hold rows');
    }
    if (must && value === 'null') r.no('NOT NULL with no default, on a table that may hold rows');
  } while (r.take(','));
  r.end();
  state.adds.add('new columns');
}
// Only on what this file surely made: a comment replaces the old one, and some API layers read access rules from it
// (PostGraphile's @omit). An index is found by the search path, so its name may be an older one's.
function comment(r, state) {
  const column = r.take('column');
  if (!column && !r.take('table')) r.no('a comment on something else than a table or a column');
  const path = r.path(column ? 3 : 2);
  const table = column ? JSON.stringify(JSON.parse(path).slice(0, -1)) : path;
  if (!own(state, table) && !(column && own(state, path, 'columns'))) r.no('a comment on what this file did not surely make, which replaces the old one');
  r.need('is');
  if (r.lit('str') === undefined) r.need('null');
  r.end();
  state.adds.add('comments');
}
function setting(r, state) {
  const local = r.take('local');
  const lock = r.take('lock_timeout');
  if (!lock && !r.take('statement_timeout')) r.no('a setting other than lock_timeout and statement_timeout');
  if (!r.take('=')) r.need('to');
  const v = r.lit('num') ?? r.lit('str') ?? '';
  const [, n, unit = 'ms'] = /^(\d+) ?(us|ms|s|min|h)?$/.exec(v) ?? [];
  // 0 is no limit at all, which is what a file with no lock_timeout has, and a few us are rounded to it.
  const ms = { ms: 1, s: 1000 }[unit] * Number(n);
  if (n === undefined || (lock && !(ms > 0 && ms < 60_000))) r.no('a time limit that is no plain time, or a lock_timeout of none or of a minute and more');
  r.end();
  // SET LOCAL does nothing outside a transaction, and whether the runner opens one is not in the file.
  if (lock && !local) state.limit = 'session';
  else if (lock && state.open) state.limit ??= 'local';
}
function statement(r, state) {
  if (r.take('begin')) {
    r.end();
    if (state.open) r.no('a BEGIN inside a transaction');
    state.open = true;
  } else if (r.take('commit')) {
    r.end();
    if (!state.open) r.no('a COMMIT with no BEGIN');
    state.open = false;
    if (state.limit === 'local') state.limit = undefined; // SET LOCAL ends with its transaction
  } else if (r.take('set')) setting(r, state);
  else if (r.take('create', 'table')) createTable(r, state);
  else if (r.take('create', 'index')) createIndex(r, state, false);
  else if (r.take('create', 'unique', 'index')) createIndex(r, state, true);
  else if (r.take('alter', 'table')) alterTable(r, state);
  else if (r.take('comment', 'on')) comment(r, state);
  else r.no('not a statement that only adds');
}
// A statement by its SQL words alone.
const called = ([a, b]) => (a.t === 'word' && VERB.has(a.v) ? `${a.v}${b?.t === 'word' && OBJECT.has(b.v) ? ` ${b.v}` : ''}`.toUpperCase() : 'a statement this reader does not know');

// { adds: ['new tables', …], maybe, tables, waits, stops, apart, skips } for a file that only adds, or { line, what, why }. `maybe`: something in it says IF NOT
// EXISTS, so it may be there already with another shape. `waits`: it alters a table with no lock_timeout set before.
// `stops`: it is additive only under a runner that stops at the first error. `apart`: CONCURRENTLY beside another statement, which no one transaction
// takes. `skips`: CONCURRENTLY with IF NOT EXISTS. `what` and `why` hold no name or value of the file.
export function readAdditive(text) {
  let what = 'the text';
  try {
    const state = { made: new Set(), columns: new Set(), adds: new Set(), maybe: false, waits: false, stops: false, live: false, skips: false, limit: undefined, open: false };
    let part = [];
    let count = 0;
    const toks = tokens(text);
    for (const tok of [...toks, { t: 'op', v: ';' }]) {
      if (!(tok.t === 'op' && tok.v === ';')) part.push(tok);
      else if (part.length) {
        what = called(part);
        statement(new Reader(part), state);
        count++;
        part = [];
      }
    }
    if (state.open) throw Object.assign(new Owner('a BEGIN with no COMMIT, which adds nothing'), { at: text.length });
    if (!state.adds.size) throw Object.assign(new Owner('it adds nothing'), { at: 0 });
    return { adds: [...state.adds], maybe: state.maybe, tables: state.adds.has('new tables'), waits: state.waits, stops: state.stops, apart: state.live && count > 1, skips: state.skips };
  } catch (err) {
    if (!(err instanceof Owner)) throw err;
    return { line: lineOf(text, err.at), what, why: err.message };
  }
}

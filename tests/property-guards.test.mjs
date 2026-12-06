// Property tests (fast-check) for the guards and parsers: the shell-line reader the safety-guard mod and the secret scan
// share, the scan's commit/push matcher, the credential shapes of the scan and of redact, and the branch-name rule.
// Each property is metamorphic: a change of spelling (quotes, blanks, line continuations, joining lines) must not
// change the verdict, safe input stays allowed, and a command named only inside prose is not that command. Every
// property also runs the tricky inputs of earlier misses first (multi-line, wrapped, flag first, empty, quoted).
// A failure prints its seed and shrunk input; rerun with `fc.assert(…, { seed, path })` to replay it.
// The words the safety-guard mod (scripts/delete-match.mjs) and the scan read come from shellWords, covered below. Not here: a --no-verify matcher, which this
// repo does not have.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import fc from 'fast-check';
import { branchOk } from '../skills/git/branch.mjs';
import { findInDiff, gitActions } from '../scripts/secret-scan.mjs';
import { shellWords } from '../scripts/shell-words.mjs';
import { clean, hasCredential, stripPrivate, VENDOR_SHAPES } from '../scripts/lib/redact.mjs';
import { tempDir } from './helpers.mjs';
import { diffOf } from './secret-scan-helpers.mjs';

const words = (line) => shellWords(line).map((c) => c.w.map((x) => x.t));
const CWD = tempDir();
// The kinds of git steps the scan sees (commit, push, any). No alias lookup runs: every subcommand is built in.
const kinds = (line) => gitActions(line, CWD).map((a) => a.kind);

// ---- spelling a word and a line the shell reads the same ----

// One word spelled one of the ways the shell reads as that same word.
const spelled = (word) =>
  fc.oneof(
    fc.constant(word),
    fc.constant(`'${word}'`),
    fc.constant(`"${word}"`),
    fc.integer({ min: 0, max: word.length }).map((k) => `${word.slice(0, k)}""${word.slice(k)}`),
    fc.integer({ min: 0, max: word.length - 1 }).map((k) => `${word.slice(0, k)}\\${word.slice(k)}`),
    fc.integer({ min: 1, max: Math.max(1, word.length - 1) }).map((k) => `${word.slice(0, k)}\\\n${word.slice(k)}`),
  );
// Blanks between words, a line continuation among them.
const blank = fc.constantFrom(' ', '  ', '\t', ' \t ', ' \\\n', ' \\\n  ', '\\\n ');
// A line spelling these words, with blanks around it.
const line = (ws) =>
  fc
    .tuple(fc.tuple(...ws.map(spelled)), fc.array(blank, { minLength: ws.length, maxLength: ws.length }), fc.constantFrom('', ' ', '\t'), fc.constantFrom('', ' ', '\t'))
    .map(([sp, gaps, lead, trail]) => lead + sp.map((s, i) => (i ? gaps[i] : '') + s).join('') + trail);
// A command and a spelling of it, generated together.
const respelled = (cmd) => cmd.chain((ws) => line(ws).map((text) => ({ ws, text })));

const VOCAB = ['git', 'push', 'commit', 'rm', '-rf', '-f', '--', 'build', 'origin', 'main', '--force', '-u', '--no-verify', '-a', '-m', 'msg', 'HEAD', 'x.txt', 'src/a.js', 'node_modules', '.'];
const anyCmd = fc.array(fc.oneof(fc.constantFrom(...VOCAB), fc.stringMatching(/^[A-Za-z0-9._/-]{1,8}$/)), { minLength: 1, maxLength: 6 });
// A git command the scan reads without running git: optional global flags first, a built-in subcommand.
const gitCmd = fc
  .tuple(
    fc.constantFrom([], ['--no-pager'], ['-C', '.'], ['-C', 'sub', '--no-pager'], ['-c', 'color.ui=never']),
    fc.constantFrom('push', 'commit', 'status', 'log', 'diff', 'fetch'),
    fc.array(fc.constantFrom('origin', 'main', '--force', '-u', '--no-verify', '-a', '-m', 'msg', '--amend', 'HEAD', 'x.txt', '--', 'src/a.js', '-q'), { maxLength: 5 }),
  )
  .map(([g, sub, args]) => ['git', ...g, sub, ...args]);
// The step a gitCmd is, read from its words alone (no argument it draws is push or commit), so a scan that sees
// nothing fails the properties below instead of matching itself.
const step = (ws) => (ws.includes('push') ? ['push'] : ws.includes('commit') ? ['commit'] : []);
// Prose that names commands, inside one pair of quotes: no quote, $, backtick or backslash of its own.
const prose = fc
  .array(fc.oneof(fc.constantFrom('git', 'push', 'commit', 'rm', '-rf', '--no-verify', '&&', ';', '|', '||', '>', '(', ')', '#', 'later', 'then'), fc.stringMatching(/^[a-z]{1,6}$/)), { minLength: 1, maxLength: 8 })
  .map((ws) => ws.join(' '));
const quoted = prose.chain((p) => fc.constantFrom(`"${p}"`, `'${p}'`));

// The missed-bug shapes, run before the random ones.
const SEED_WORDS = [
    [{ ws: ['git', 'push'], text: 'g\\\nit push' }],
    [{ ws: ['git', 'push', 'origin', 'main'], text: 'git \\\n  push \\\n  origin main' }],
    [{ ws: ['rm', '-rf', 'build'], text: "'rm' \"-rf\" bu\"\"ild" }],
    [{ ws: ['git', '--no-pager', 'push', '--force'], text: '\tgit\t--no-pager push\\\n --force ' }],
    [{ ws: ['rm', '--', '-f'], text: 'r\\m -\\- -f' }],
];

test('property: quotes, blanks and line continuations do not change the words of a command', () => {
  fc.assert(
    fc.property(respelled(anyCmd), ({ ws, text }) => {
      assert.deepEqual(words(text), [ws], JSON.stringify(text));
    }),
    { examples: SEED_WORDS },
  );
});

test('property: the scan sees the same git steps however the command is spelled; flag order does not matter', () => {
  fc.assert(
    fc.property(respelled(gitCmd), ({ ws, text }) => {
      assert.deepEqual(kinds(text), step(ws), JSON.stringify(text));
    }),
    { examples: SEED_WORDS.filter(([x]) => x.ws[0] === 'git') },
  );
  // A flag right after the subcommand or after its arguments is the same step (global flags before it: above).
  fc.assert(
    fc.property(fc.constantFrom('push', 'commit'), fc.constantFrom('--no-verify', '--force', '-q', '-u'), fc.array(fc.constantFrom('origin', 'main', 'x.txt'), { maxLength: 3 }), (sub, flag, rest) => {
      const want = [sub];
      assert.deepEqual(kinds(['git', sub, flag, ...rest].join(' ')), want);
      assert.deepEqual(kinds(['git', sub, ...rest, flag].join(' ')), want);
    }),
  );
});

test('property: a git push or commit is seen in every place of a multi-line or joined line', () => {
  const join = fc.constantFrom(' && ', ' ; ', '\n', ' || ', ' &&\n', ';\n\n');
  fc.assert(
    fc.property(fc.array(gitCmd, { minLength: 1, maxLength: 4 }), fc.array(join, { minLength: 4, maxLength: 4 }), (cmds, joins) => {
      const text = cmds.map((c, i) => (i ? joins[i] : '') + c.join(' ')).join('');
      assert.deepEqual(kinds(text), cmds.flatMap(step), JSON.stringify(text));
    }),
    { examples: [[[['git', 'commit', '-m', 'msg'], ['git', 'push']], ['', '\n', '', '']]] },
  );
});

test('the scan budget is one hook run, not the age of a process that only imports gitActions (#992)', () => {
  // Under load the property above ran past the 20 s import-time deadline and git() threw OutOfTime. Here the budget is
  // 1500 ms and the process waits 1800 ms first: a library call must still read the line. The budget is far above a git
  // spawn on a loaded runner (a 100 ms one failed CI with OutOfTime, #1028), and the wait is still past it, so an
  // import-time deadline is spent before the call.
  const code = `import { gitActions } from ${JSON.stringify(new URL('../scripts/secret-scan.mjs', import.meta.url).href)};
    await new Promise((r) => setTimeout(r, 1800));
    console.log(JSON.stringify(gitActions('git push origin main && git commit -m x', process.argv[1]).map((a) => a.kind)));`;
  const res = spawnSync(process.execPath, ['--input-type=module', '-e', code, process.cwd()], { env: { ...process.env, ONSCOPE_SCAN_BUDGET_MS: '1500' }, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout.trim(), '["push","commit"]');
});

test('property: a command named only inside prose is not that command', () => {
  fc.assert(
    fc.property(quoted, fc.constantFrom('echo', 'printf', 'grep -n'), (q, prog) => {
      const text = `${prog} ${q}`;
      assert.deepEqual(kinds(text), [], text);
      const ws = words(text);
      assert.equal(ws.length, 1, text);
      assert.equal(ws[0][0], prog.split(' ')[0], text);
    }),
    { examples: [['"git push --force && rm -rf /"', 'echo'], ["'git commit --no-verify; git push'", 'printf']] },
  );
  // The message of a commit names push or rm: still one commit, nothing else.
  fc.assert(
    fc.property(quoted, (q) => {
      const text = `git commit -m ${q}`;
      assert.deepEqual(kinds(text), ['commit'], text);
      assert.equal(words(text).length, 1, text);
    }),
    { examples: [['"then git push && rm -rf build"'], ["'git push\nrm x'"]] },
  );
});

test('property: empty and blank lines, and safe commands, start no git step', () => {
  fc.assert(
    fc.property(fc.array(blank, { maxLength: 4 }).map((b) => b.join('')), (b) => {
      assert.deepEqual(kinds(b), []);
      assert.deepEqual(words(b), []);
    }),
    { examples: [[''], [' \\\n'], ['\n\n']] },
  );
  fc.assert(
    fc.property(respelled(fc.tuple(fc.constantFrom('ls', 'echo', 'pwd', 'node', 'npm'), fc.array(fc.stringMatching(/^[a-z0-9._/-]{1,8}$/), { maxLength: 4 })).map(([p, a]) => [p, ...a])), ({ text }) => {
      assert.deepEqual(kinds(text), [], JSON.stringify(text));
    }),
  );
});

// ---- credential shapes: the secret scan and redact ----

// Tokens of every shape in VENDOR_SHAPES, built at run time so this file holds none.
const an = (min, max, set = 'A-Za-z0-9') => fc.stringMatching(new RegExp(`^[${set}]{${min},${max}}$`));
const TOKENS = [
  an(36, 40).map((s) => `ghp${'_'}${s}`),
  an(16, 16, '0-9A-Z').map((s) => `AKIA${s}`),
  fc.tuple(fc.constantFrom('sk', 'rk'), fc.constantFrom('live', 'test'), an(16, 24)).map(([k, m, s]) => `${k}_${m}_${s}`),
  an(10, 20, 'A-Za-z0-9-').map((s) => `xox${'b-'}${s}`),
  an(36, 36).map((s) => `npm${'_'}${s}`),
  an(30, 36).map((s) => `hf${'_'}${s}`),
  an(22, 30, 'A-Za-z0-9_').map((s) => `github${'_pat_'}${s}`),
  an(16, 30).map((s) => `Bear${'er '}${s}`),
  an(20, 30).map((s) => `sk${'-'}${s}`),
  an(35, 35).map((s) => `AI${'za'}${s}`),
  an(20, 26).map((s) => `gl${'pat-'}${s}`),
  fc.tuple(an(22, 22), an(43, 43)).map(([x, y]) => `S${'G.'}${x}.${y}`),
  an(50, 60).map((s) => `pypi${'-AgEIcHlwaS5vcmc'}${s}`),
  an(20, 30).map((s) => `ya${'29.'}${s}`),
  fc.tuple(an(8, 10, 'A-Z0-9'), an(8, 10, 'A-Z0-9'), an(24, 24)).map(([t, b, x]) => `https://hooks.slack.com/services/T${t}/B${b}/${x}`),
  fc.constantFrom('RSA ', 'EC ', 'OPENSSH ', '').map((k) => `-----BEGIN ${k}PRIVATE ${'KEY'}-----`),
  fc.tuple(an(8, 16), an(8, 16), an(8, 16)).map(([x, y, z]) => `ey${'J'}${x}.ey${'J'}${y}.${z}`),
  // A password equal to its user is a stand-in the scan passes on purpose (postgres:postgres), so no sample makes one (#398).
  fc.tuple(an(1, 8, 'a-z'), an(4, 12)).filter(([u, w]) => u !== w).map(([u, w]) => `https://${u}:${w}@example.com/x`),
];
const token = fc.oneof(...TOKENS);
// Plain prose with no credential word, digit or symbol in it.
const safeWord = fc.stringMatching(/^[a-z]{1,8}$/).filter((w) => !/pass|secret|token|key|pwd|auth|bearer|basic|digest|cred/.test(w));
const safeText = fc.array(fc.array(safeWord, { maxLength: 6 }).map((ws) => ws.join(' ')), { minLength: 1, maxLength: 5 }).map((ls) => ls.join('\n'));
// What may stand right before or after a token: a blank, a quote, punctuation, an identifier's underscore.
const edge = fc.constantFrom(' ', '\t', '"', "'", '(', ')', '`', ':', '=', ',', '_', '/', '');
const AWS = 'AKIA' + 'Q7EXAMPLEX4MPLE9';
const GH = 'ghp' + '_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';

test('every vendor shape has a token here, and the scan and redact both catch every one', () => {
  // The scan and redact share VENDOR_SHAPES; a shape added without a token below fails here, so the edge property
  // covers it, and a scan that stops reading the shared list fails the findInDiff check.
  const samples = TOKENS.flatMap((t) => fc.sample(t, 20));
  for (const shape of VENDOR_SHAPES) assert.ok(samples.some((t) => shape.test(t)), `no token here for ${shape}`);
  for (const t of samples) {
    assert.ok(hasCredential(t), `redact misses ${t.slice(0, 8)}…`);
    assert.deepEqual(findInDiff(diffOf([t])), ['f.txt:1'], `the scan misses ${t.slice(0, 8)}…`);
  }
});

// What may end a publishable key the scan lets through, and key names that may stand before it.
const endEdge = fc.constantFrom('', ' ', '\t', '"', "'", '`', ')', ',', '.', ';', ':', '!', '?', '. ok', ') ok');
const keyName = fc.constantFrom('', 'api_key=', 'NEXT_PUBLIC_STRIPE_API_KEY=', 'stripeApiKey: ', 'STRIPE_SECRET=', 'password: ', 'token = ');

test('property: a Stripe publishable key passes the scan, and redact still drops it', () => {
  // Why the two differ: the comment above the pk_ shape in scripts/lib/redact.mjs.
  fc.assert(
    fc.property(fc.constantFrom('live', 'test'), an(16, 40), edge, endEdge, safeWord, keyName, fc.constantFrom('', '"', "'"), (m, s, before, after, w, k, q) => {
      const l = `${w} ${k}${k ? q : before}pk_${m}_${s}${k ? q : ''}${after}`;
      assert.deepEqual(findInDiff(diffOf([l])), [], `the scan asks on ${JSON.stringify(l)}`);
      assert.ok(hasCredential(l), `redact keeps ${JSON.stringify(l)}`);
    }),
  );
});

test('property: a token is caught by the scan and by redact whatever stands around it', () => {
  fc.assert(
    fc.property(token, edge, edge, safeWord, safeWord, (t, before, after, w1, w2) => {
      const l = `${w1} ${before}${t}${after} ${w2}`;
      assert.ok(hasCredential(l), `redact misses ${JSON.stringify(l)}`);
      assert.deepEqual(findInDiff(diffOf(['ok', l])), ['f.txt:2'], `the scan misses ${JSON.stringify(l)}`);
    }),
    { examples: [[AWS, '_', '', 'key', 'id'], [GH, 'export X=', '\n', 'a', 'b'], [GH, '"', '"', 'is', 'here'], [AWS, '', '_', 'a', 'b']] },
  );
});

test('property: what redact keeps holds no credential, and cleaning twice keeps the same text', () => {
  fc.assert(
    fc.property(fc.array(fc.oneof(safeWord, token, fc.constantFrom('<private>', '</private>', '\n', 'token:', 'password is', '-----BEGIN RSA PRIVATE ' + 'KEY-----')), { maxLength: 12 }), fc.array(fc.constantFrom(' ', '\n', '\t'), { minLength: 12, maxLength: 12 }), (parts, gaps) => {
      const text = parts.map((p, i) => p + gaps[i]).join('');
      const out = clean(text);
      // Both: a shape ending in $ matches a line on its own but not the same line inside the whole text.
      assert.ok(!hasCredential(out), JSON.stringify(text));
      assert.ok(out.split('\n').every((l) => !hasCredential(l)), JSON.stringify(text));
      assert.equal(clean(out), out, JSON.stringify(text));
    }),
    { examples: [[['token:', '\n', `  ${GH}`], [' ', ' ', ' ', ' ', ' ', ' ', ' ', ' ', ' ', ' ', ' ', ' ']]] },
  );
});

test('property: safe prose stays as it is, in redact and in the scan', () => {
  fc.assert(
    fc.property(safeText, (text) => {
      assert.equal(clean(text), text);
      assert.equal(stripPrivate(text), text);
      assert.deepEqual(findInDiff(diffOf(text.split('\n'))), []);
    }),
    { examples: [[''], ['\n\n'], ['the build is green\nplease push later']] },
  );
});

// ---- the branch-name rule ----

const TYPES = ['feat', 'fix', 'hotfix', 'release', 'chore'];
const part = fc.oneof(fc.stringMatching(/^[a-z0-9]{1,8}$/), fc.stringMatching(/^v?[0-9]{1,3}(\.[0-9]{1,3}){1,2}$/), fc.stringMatching(/^(alpha|beta|rc)\.[0-9]{1,2}$/));
const goodBranch = fc.tuple(fc.constantFrom(...TYPES), fc.array(part, { minLength: 1, maxLength: 4 })).map(([t, ps]) => `${t}/${ps.join('-')}`);

test('property: a <type>/<kebab> branch passes; a blank, quote, capital, slash, underscore or double dot anywhere fails it', () => {
  fc.assert(
    fc.property(goodBranch, (b) => {
      assert.ok(branchOk(b), b);
      for (const wrapped of [` ${b}`, `${b}\n`, `'${b}'`]) assert.ok(!branchOk(wrapped), JSON.stringify(wrapped));
    }),
    { examples: [['release/1.2.0-rc.1'], ['chore/node-20.11'], ['fix/a']] },
  );
  fc.assert(
    fc.property(goodBranch, fc.constantFrom(' ', '\t', '\n', '"', "'", '\\', 'A', '/', '_', '..', '--', '.x'), fc.nat(), (b, bad, k) => {
      const at = b.indexOf('/') + 1 + (k % (b.length - b.indexOf('/')));
      const broken = b.slice(0, at) + bad + b.slice(at);
      assert.ok(!branchOk(broken), JSON.stringify(broken));
    }),
    { examples: [['fix/a', '\n', 0], ['feat/x-y', '..', 2], ['chore/a', '.x', 1]] },
  );
  for (const b of ['', 'main ', 'fix/', 'fix/a.b', 'feat/Thing', 'onscope/x']) assert.ok(!branchOk(b), JSON.stringify(b));
});

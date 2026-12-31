import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { clean, dropPrivateSpans, hasCredential, PRIVATE_TAG, stripPrivate } from '../scripts/lib/redact.mjs';

// Fake credentials are assembled at run time so no credential-shaped literal sits in the repo.
const fill = (n, ch = 'A') => ch.repeat(n);
const FAKES = {
  aws: 'AKIA' + fill(16, 'X'),
  github: 'ghp' + '_' + fill(36, 'a'),
  githubPat: 'github' + '_pat_' + fill(30, 'b'),
  slack: 'xox' + 'b-' + fill(20, '1'),
  stripe: 'sk' + '_live_' + fill(24, 'c'),
  secretKey: 'sk' + '-' + fill(32, 'd'),
  google: 'AI' + 'za' + fill(35, 'e'),
  pem: '-----BEGIN ' + 'RSA PRIVATE KEY-----',
  jwt: 'ey' + 'J' + fill(12, 'f') + '.ey' + 'J' + fill(12, 'g') + '.' + fill(12, 'h'),
  url: 'postgres://example_user:' + 'example-pass' + '@db.example.test/app',
  assign: 'api_key = "' + fill(20, 'z') + '"',
};

test('every credential shape is caught', () => {
  for (const [name, value] of Object.entries(FAKES)) assert.ok(hasCredential(`config ${value} here`), name);
});

test('ordinary text is not flagged', () => {
  for (const text of ['git commit -m "fix login token refresh"', 'see https://example.test/docs', 'password reset flow', 'the key is in the vault', 'sk-short', `[[${'s' + 'k-'}example-memory-earnings-preview-2026]]`]) { // #513: a kebab-case slug
    assert.equal(hasCredential(text), false, text);
  }
});

test('<private> spans are removed, an unclosed one hides the rest', () => {
  assert.equal(stripPrivate('a <private>hidden</private> b'), 'a  b');
  assert.equal(stripPrivate('a <PRIVATE>x\ny</PRIVATE> b'), 'a  b');
  assert.equal(stripPrivate('keep <private>everything after'), 'keep ');
});

test('a <private> tag with attributes is stripped too, closed or not; a longer tag name is no private tag (#1381)', () => {
  assert.equal(stripPrivate('a <private reason=x>secret</private> b'), 'a  b');
  assert.equal(stripPrivate('a < private\nreason="x" >secret</ private x> b'), 'a  b');
  assert.equal(stripPrivate('a <PRIVATE reason=x>one</PRIVATE> b <private/>two</private> c'), 'a  b  c');
  assert.equal(stripPrivate('a <private>x</private/> b'), 'a  b');
  assert.ok(['<private>', '<private reason=x the blue house', '<private x>', '<private/>', '</private>', '</private x>', '</private/>'].every((tag) => PRIVATE_TAG.test(tag)));
  assert.equal(stripPrivate('keep <private reason=x>everything after'), 'keep ');
  assert.equal(clean('keep <private reason=x>one\ntwo'), 'keep ');
  for (const text of ['a <private-beta>b</private-beta> c', 'a <privateer>b</privateer> c', 'private > public']) assert.equal(stripPrivate(text), text);
});

test('a placeholder or a comparison with no closing tag is ordinary text; an unclosed real tag still hides the rest (#1381)', () => {
  for (const text of ['ssh -i <private key> user@host. Then fix the login bug', 'if (level < private && count > 0) run(); // then more', 'use <private key> and <private repo url> here', '<private a=1 b>x']) {
    assert.equal(stripPrivate(text), text);
    assert.equal(clean(text), text);
  }
  for (const tag of ['<private>', '< private\n>', '<private/>', '<private />', '<private why=x>', '<private why="x y" by=\'z\' n = 1 />', '<private why="a > b">', String.raw`<private why=\"x y\">`]) assert.equal(stripPrivate(`keep ${tag}the rest`), 'keep ', tag);
});

test('a closed span starts at the first real tag before its close, at a placeholder only when there is none (#1381)', () => {
  assert.equal(stripPrivate('ssh <private key> host, <private>x</private> b'), 'ssh <private key> host,  b');
  assert.equal(stripPrivate('a <private why=x>b <private key> c</private> d'), 'a  d');
  assert.equal(stripPrivate('a <private my note>b</private> c'), 'a  c');
  assert.equal(stripPrivate('a <private>x</private> <private key> b <private>rest'), 'a  <private key> b ');
  assert.equal(dropPrivateSpans('a <private>x</private> b <private>rest'), 'a  b <private>rest');
});

test('nested private tags are cut to the outer closing tag (#1385)', () => {
  assert.equal(stripPrivate('a <private>one <private>two</private> three</private> b'), 'a  b');
  assert.equal(stripPrivate('a <private>1<private x=y>2<private>3</private>4</private>5</private> b <private>6</private> c'), 'a  b  c');
  assert.equal(dropPrivateSpans('a <private>one <private>two</private> three</private> b'), 'a  b');
  // An outer tag that is never closed ends where it did: a mention of the tag does not hide the text after a real span.
  assert.equal(stripPrivate('the <private> tag: <private>x</private> b'), 'the  b');
  assert.equal(stripPrivate('ssh <private key> host, <private>x</private> b <private>y</private> c'), 'ssh <private key> host,  b  c');
});

test('in a nest of mixed kinds a closing tag takes the newest opening tag (#1385)', () => {
  for (const inner of ['<private my note>', '<private: x>', '<private: ', '<private reason=x ', '<private x ', '<private>']) assert.equal(stripPrivate(`a <private>one ${inner}two</private> SECRET</private> b`), 'a  b', inner);
  assert.equal(stripPrivate('a <private: one <private my note>two</private> SECRET</private> b'), 'a  b');
  assert.equal(stripPrivate('a <private>1 <private my note>2 <private>3</private> 4</private> SECRET</private> b'), 'a  b');
});

test('an opening private tag with no > does not hide the private tag after it (#1385)', () => {
  assert.equal(stripPrivate('a <private reason=x <private>y'), 'a ');
  assert.equal(stripPrivate('a <private reason=x <private>S</private> OUT</private> b'), 'a  b');
  assert.equal(stripPrivate('a <private reason=x</private> keep these words'), 'a  keep these words');
  assert.equal(stripPrivate('a <private my n="</private>">secret</private> b'), 'a  b');
  // It takes the one closing tag there is: the real tag around it is still open, and --job-add refuses it.
  const text = 'a <private>one <private x</private> SECRET';
  assert.equal(stripPrivate(text), 'a ');
  assert.equal(dropPrivateSpans(text), text);
  assert.equal(stripPrivate('a <private>1 <private x</private> 2 <private>3</private> b'), 'a  b');
  assert.equal(stripPrivate('a <private>1 <private x <private y</private> 2</private> b'), 'a  b');
  assert.equal(stripPrivate('a <private reason=x<private>S</private> OUT</private> b'), 'a  b');
  // Also when a tag inside the real one was closed before it.
  for (const inner of ['<private x', '<private r=x 4', '<private>4 <private x']) {
    assert.equal(stripPrivate(`a <private>1 <private>2</private> 3 ${inner}</private> SECRET`), 'a ', inner);
    assert.equal(stripPrivate(`a <private>1 <private>2</private> 3 ${inner}</private> SECRET <private>5</private> b`), 'a  b', inner);
  }
});

test('a closing private tag with no > does not hide the private tag after it (#1394)', () => {
  // The words up to the next private tag are cut with the closing tag that has no >.
  for (const between of [' and ', '\n', ' k="', ' 1 </private 2 ', ' <']) assert.equal(stripPrivate(`a <private>x</private${between}<private>SECRET</private> b`), 'a  b', between);
  assert.equal(dropPrivateSpans('a <private>x</private and <private>SECRET</private> b'), 'a  b');
  assert.equal(stripPrivate('a <private>x</ private and < private\nwhy=y>SECRET</private> b'), 'a  b');
  assert.equal(stripPrivate('a <private>x</private and <private: SECRET</private> b'), 'a  b');
  assert.equal(stripPrivate('a <private>x</private and <private: my note>SECRET</private> b'), 'a  b');
  assert.equal(stripPrivate('a <private>x</private and <private>SECRET'), 'a ');
  // With no tag open before it, the closing tag stays and the tag after it is still cut.
  assert.equal(stripPrivate('a </private and <private>SECRET</private> b'), 'a </private and  b');
  // In a nest, and after an opening tag that has no > either.
  assert.equal(stripPrivate('a <private>1 <private>2</private 3 <private>4</private> SECRET</private> b'), 'a  b');
  assert.equal(stripPrivate('a <private>1 <private x</private and <private>2</private> SECRET</private> b'), 'a  b');
  // The tag it took in capitals, or with a lone /.
  for (const tag of ['<PRIVATE>', '<private/>']) assert.equal(stripPrivate(`a <private>x</private and ${tag}SECRET</private> b`), 'a  b', tag);
  // The words up to the > a broken closing tag took stay cut, and so does the rest when it has none.
  assert.equal(stripPrivate('a <private>x</private SECRET</private> b'), 'a  b');
  assert.equal(stripPrivate('a <private>x</private and SECRET'), 'a ');
  assert.equal(stripPrivate('a <private>x</private <private-beta> b'), 'a  b');
  // A tag it took that is a placeholder or bare, and never closed, stays cut with it.
  for (const tag of ['<private key>', '<private\nSECRET k="SECRET</private>', '< private SECRET>']) assert.equal(stripPrivate(`a <private>x</private and ${tag} b`), 'a  b', tag);
  // A real one never closed is left over for worker.mjs --job-add to refuse.
  assert.equal(dropPrivateSpans('a <private>x</private and <private>rest'), 'a <private>rest');
});

test('a closing private tag with no > in a nest does not end the nest early (#1394)', () => {
  for (const text of [
    'a <private>1 <private>2</private> SECRET <private>4 <private>5</private and <private>6</private> 7</private and 8</private> b',
    'a <private><private>a</private> SECRET <private>b</private </private <private>c</private> b',
    'a <private>1 <private>2</private> SECRET <private>4</private and 5</private> b',
  ]) assert.equal(stripPrivate(text), 'a  b', text);
  assert.ok(!stripPrivate('a <private>1 <private>2</private> SECRET </private and b').includes('SECRET'));
  assert.equal(stripPrivate('a <private>1 <private>2</private> SECRET </private'), 'a ');
});

test('a closing private tag named in a sentence, with a sign after it, cuts nothing (#1394)', () => {
  for (const sign of ['`', ')', '"', ',']) {
    const text = `Put <private key> in the file (see </private${sign}. Keep these words.`;
    assert.equal(stripPrivate(text), text);
    assert.equal(dropPrivateSpans(text), text);
  }
});

// A small seeded generator (mulberry32) of whole numbers below n: the same texts in each run.
const seeded = (seed) => (n) => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) % n;
};

test('no word of a nest is kept when up to three of its closing tags lack their > (#1394)', () => {
  const next = seeded(1394);
  const nest = (depth) => {
    let inside = 'SECRET ';
    for (let i = depth && next(3); i > 0; i--) inside += `${nest(depth - 1)} SECRET `;
    return `${['<private>', '<PRIVATE>', '<private/>', '<private a=b>'][next(4)]}${inside}</private>`;
  };
  for (let i = 0; i < 6000; i++) {
    const parts = `a ${nest(3)} b ${nest(2)} c`.split('</private>');
    const broken = new Set(Array.from({ length: i % 4 }, () => next(parts.length - 1)));
    const text = parts.map((p, k) => p + (k === parts.length - 1 ? '' : broken.has(k) ? '</private ' : '</private>')).join('');
    const out = stripPrivate(text);
    assert.ok(!out.includes('SECRET'), JSON.stringify(text));
    if (!broken.size) assert.equal(out, 'a  b  c', JSON.stringify(text));
  }
});

test('a word in a well-formed private pair is never kept, whatever broken tags stand around it (#1394)', () => {
  const next = seeded(1394);
  const pieces = ['</private', '</private and ', '</ private\n', '</private>', '</private x>', '<private', '<private x ', '<private a=b ', '<private>', '<private key>', '<private: ', 'word ', '> ', '" ', ' k="', '\n'];
  const some = () => Array.from({ length: next(6) }, () => pieces[next(pieces.length)]).join('');
  for (let i = 0; i < 5000; i++) {
    const text = `${some()}<private>SECRET</private>${some()}<private>SECRET</private>${some()}`;
    assert.ok(!stripPrivate(text).includes('SECRET'), JSON.stringify(text));
  }
});

test('a placeholder or a bare <private is no outer tag of a nest (#1385)', () => {
  assert.equal(stripPrivate('use <private key> here. <private>pw</private> KEEP1 and end with </private> KEEP2'), 'use <private key> here.  KEEP1 and end with </private> KEEP2');
  assert.equal(stripPrivate('level <private && n. <private>pw</private> KEEP1 </private> KEEP2'), 'level <private && n.  KEEP1 </private> KEEP2');
  assert.equal(stripPrivate('use <private key>. <private>1 <private>2</private> 3</private> KEEP1 </private> KEEP2'), 'use <private key>.  KEEP1 </private> KEEP2');
  assert.equal(stripPrivate('a <private my note>one <private: two</private> b'), 'a  b');
  assert.equal(stripPrivate('level <private && n. <private: two</private> b'), 'level <private && n.  b');
});

test('an opening private tag with no > is cut to its closing tag, or to the end when it starts with name=value (#1385)', () => {
  const far = 'the blue house '.repeat(100);
  for (const open of ['<private reason=x', '<private', '<private\n', '<PRIVATE reason="x y"', '< private']) {
    for (const words of ['the blue house', far]) assert.equal(stripPrivate(`a ${open} ${words}</private> b`), 'a  b', open);
  }
  for (const rest of ['the blue house', far, 'the blue house\nnext -> line', '']) assert.equal(stripPrivate(`a <private reason=x ${rest}`), 'a ', rest);
  assert.equal(stripPrivate('a <private why="</private>">secret</private> b'), 'a  b');
});

test('a sign joined to the name of a private tag is cut to its closing tag (#1385)', () => {
  for (const open of ['<private:', '<private: ', '<private:>', '<private, ', '<private=x>', '<private: my note>']) assert.equal(stripPrivate(`a ${open}the blue house</private> b`), 'a  b', open);
  assert.equal(stripPrivate('if a <private: run() # <private>x</private> b'), 'if a <private: run() #  b');
});

test('text that only looks like one of those shapes stays word for word (#1385)', () => {
  for (const text of ['level < private && n > 0', 'level <private && n', 'a <private the blue house', 'if a <private: return 1', 'if (a <private) run()', 'wc -l < private a=b', 'cat <private | wc', 'run <private --mode=x', 'a <private b == c', 'a <private b==c', 'cat <private\nx=1 make', 'a <private.key b=c', '<private:key>v</private:key>', '<private-beta>b</private-beta>', '<privateer x=y', 'a <private-beta x</private-beta> b', 'a stray </private> here']) {
    assert.equal(stripPrivate(text), text);
    assert.equal(clean(text), text);
  }
});

test('private tags are read in linear time, whatever the text', () => {
  const n = 40000;
  for (const l of ['<private a=b '.repeat(n), `${'<private a=b '.repeat(n)}>`, '<private: '.repeat(n), `${'<private>'.repeat(n)}${'</private>'.repeat(n)}`, `${'<private x>'.repeat(n)}${'</private>'.repeat(n)}`, '<private x</private>'.repeat(n), `<private x${'<private: '.repeat(n)}</private>`, '<private a=b x\n>'.repeat(n), `<private x${`<${' '.repeat(300)}`.repeat(n / 40)}>`.repeat(4),'<private '.repeat(n), '<private>'.repeat(n), '</private>'.repeat(n), '</private '.repeat(n), `${'</private '.repeat(n)}>`, '</private <private>'.repeat(n), `${'</private '.repeat(90)}<private>`.repeat(n / 90), '<private x>'.repeat(n), `<${' '.repeat(9 * n)}`, '<private a="'.repeat(n), `<private${' '.repeat(990)}x>`.repeat(n / 100), `<private ${'a=b '.repeat(240)}x>`.repeat(n / 100)]) {
    const t = process.cpuUsage(); // this process's own time, so a loaded machine does not count
    stripPrivate(l);
    PRIVATE_TAG.test(l);
    const ms = process.cpuUsage(t).user / 1000;
    assert.ok(ms < 3000, `${ms} ms: ${l.slice(0, 20)}`);
  }
});

test('the attributes of a private tag are read without going back, whatever they are made of (#1381)', () => {
  const pieces = ['a=', '\\', '"', "'", ' ', '=', '/'];
  let units = [''];
  const all = [];
  for (let i = 0; i < 4; i++) all.push(...(units = units.flatMap((u) => pieces.map((p) => u + p))));
  let at;
  const search = () => {
    for (const unit of ['a=\\" ', ...all]) {
      for (const tail of ['"x', "'x", ' x', '=']) {
        at = `<private ${unit.repeat(Math.floor(990 / unit.length))}${tail}>`;
        stripPrivate(at);
      }
    }
  };
  // The deadline stops a pattern that runs away, which would else hang the test; the whole search takes well under a second.
  try {
    runInNewContext('search()', { search }, { timeout: 10_000 });
  } catch (e) {
    assert.fail(`${e.code ?? e}: ${at.slice(0, 40)}`);
  }
});

test('a shell redirect from a file named private is no unclosed tag (#1381)', () => {
  for (const text of ['wc -l < private a=b > /tmp/x', 'cat < private / > /tmp/x', 'cat <\nprivate a=b > /tmp/x']) assert.equal(stripPrivate(text), text);
  assert.equal(stripPrivate('cat < private a=b > /tmp/x; keep <private>rest'), 'cat < private a=b > /tmp/x; keep ');
  assert.equal(stripPrivate('a < private why=x >b</private> c'), 'a  c');
});

test('clean drops credential lines and private text, keeps the rest', () => {
  const text = ['edited src/app.ts', `export TOKEN=${FAKES.github}`, 'ran tests <private>my note</private>', 'committed abc123'].join('\n');
  assert.equal(clean(text), ['edited src/app.ts', 'ran tests ', 'committed abc123'].join('\n'));
});

test('env-style names, Bearer headers and short passwords are caught (review HIGH)', () => {
  const v = fill(20, 'Q');
  const shapes = {
    aws: 'AWS_SECRET_ACCESS_KEY=' + v,
    github: 'GITHUB_' + 'TOKEN=' + v,
    db: 'DB_PASS' + 'WORD=hunter2hunter',
    pg: 'PGPASS' + 'WORD=Sup3rS3cretPw',
    dbUrl: 'DATABASE_PASS' + 'WORD=hunter2hunter',
    json: '"client_secret": "' + v + '"',
    bearer: 'Authorization: Bear' + 'er ' + v,
    curl: 'curl -H "authorization: bear' + 'er ' + v + '" https://api.example.test',
    prefixed: 'KEY_' + FAKES.secretKey,
  };
  for (const [name, text] of Object.entries(shapes)) {
    assert.ok(hasCredential(text), name);
    assert.equal(clean(`before\n${text}\nafter`), 'before\nafter', name);
  }
});

test('a PEM private key is removed as a whole span, BEGIN to END (review HIGH)', () => {
  const body = ['MIIEowIBAAKCAQEA' + fill(48, 'k'), fill(64, 'm'), fill(30, 'n') + '=='];
  const key = [FAKES.pem, ...body, '-----END ' + 'RSA PRIVATE KEY-----'].join('\n');
  assert.equal(clean(`here is the key:\n${key}\nthanks`), 'here is the key:\n\nthanks');
  const out = clean(`unclosed\n${FAKES.pem}\n${body.join('\n')}`);
  assert.equal(out, 'unclosed\n');
  for (const b of body) assert.ok(!out.includes(b));
});

test('<private> tags with spaces or line breaks inside are still stripped (review LOW)', () => {
  assert.equal(stripPrivate('a <private >x</private > b'), 'a  b');
  assert.equal(stripPrivate('a < private\n>x< / private> b'), 'a  b');
  assert.equal(stripPrivate('a <Private\n>rest'), 'a ');
});

test('a key and its value split across lines are both dropped (M5 sweep)', () => {
  const v = fill(16, 'a') + '1234';
  assert.equal(clean(`config:\ntoken:\n  ${v}\nend`), 'config:\nend');
  assert.equal(clean(`password =\n"${v}"\nok`), 'ok');
  assert.equal(clean('the token:\nwas rotated yesterday by ops'), 'the token:\nwas rotated yesterday by ops', 'prose after a key is kept');
});

test('removing a <private> span cannot join a credential back together (M5 sweep)', () => {
  const out = clean('id ' + 'AKIA' + '<private>x</private>' + fill(16, 'B') + ' end\nnext line');
  assert.equal(out, 'next line');
});

test('more shapes: Basic/Digest, GitLab, npm, Hugging Face, Stripe test, CLI password flags, "password is" (re-review MEDIUM)', () => {
  const J = (...p) => p.join('');
  const shapes = {
    basic: J('Authorization: Ba', 'sic dXNlcjpwYXNzd29yZDEyMw=='),
    digest: J('Dig', 'est dXNlcjpwYXNzd29yZDEyMw'),
    gitlab: J('use glp', 'at-AbCdEfGhIjKlMnOpQrSt here'),
    npm: J('np', 'm_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789'),
    hf: J('h', 'f_AbCdEfGhIjKlMnOpQrStUvWxYz01234567'),
    stripeTest: J('s', 'k_test_AbCdEfGhIjKlMnOpQrSt'),
    stripePub: J('p', 'k_live_AbCdEfGhIjKlMnOpQrSt'),
    restricted: J('r', 'k_test_AbCdEfGhIjKlMnOpQrSt'),
    passFlag: J('client --pass', 'word S3cretPw123'),
    passEq: J('client --pass', '=S3cretPw123'),
    mysqlP: J('my', 'sql -u root -', 'pS3cretPw123'),
    psqlP: J('ps', 'ql -h db -U app -', 'pS3cretPw123'),
    anyP: J('client -u root -', 'pS3cretPw123'),
    pwIs: 'my password is S3cretPw123',
    pwWas: 'the passphrase was: S3cretPw123',
    thai: 'รหัสผ่านคือ S3cretPw123',
    thaiSpace: 'รหัสผ่าน คือ S3cretPw123',
    authKey: J('AUTHORIZ', 'ATION=abcdefgh12345678'),
  };
  for (const [name, text] of Object.entries(shapes)) assert.equal(clean(`a\n${text}\nb`), 'a\nb', name);
});

test('the new shapes leave ordinary text alone', () => {
  const J = (...p) => p.join('');
  for (const text of ['Basic setup is done', 'Digest of the week', 'npm install', 'the password is wrong', 'resetting the password is the first step', 'ls -p src', 'grep -pattern x', 'รหัสผ่านคือสิ่งที่ต้องเก็บ', 'use --password-file', J('my', 'sql -u root -p'), J('ps', 'ql -p 5432 app'), 'docker run -p8080:80 app', 'mkdir -p src/app2']) {
    assert.equal(hasCredential(text), false, text);
  }
});

// Accepted false positives (third re-review: at risk 6 a missed secret is worse than a lost journal
// line): 'secret_santa: assigned' and 'password was reset2fa today' are dropped.
test('ordinary lines from the second re-review are kept (false positives)', () => {
  const lines = [
    'Basic configuration/setup for the API', 'Basic auth/session handling', 'Basic Auth+OAuth2 support', 'Digest 2026/11/01 summary',
    'go build -pgo=default.pgo', 'gcc -pthread -pg2', 'xcodebuild -project App2.xcodeproj', 'clang -pedantic -std=c11', 'ffmpeg -pix_fmt yuv420p',
    'docker run -p127.0.0.1:8080:80 app', 'rsync -pavz src2/ dst/', 'tar -pczf out2.tgz dir', 'ssh -p2222 host', 'cp -pR a1 b', 'lsof -p12345abc',
    'set max_tokens: 200000', 'the token: expired yesterday', 'authorization: required for admin2', 'Authorization: missing header returns 401',
    'the pwd is /tmp/build2', 'the password is 8 chars minimum', 'password is required!',
    'รหัสผ่าน: ต้องมี 8 ตัวขึ้นไป', 'ตั้งรหัสผ่านคือ ขั้นแรก1',
    'git log --pretty=oneline', '--passes 1234567', 'pytest -p no:cacheprovider2', 'npm i -P react18',
  ];
  for (const line of lines) assert.equal(clean(line), line, line);
});

test('secrets the second narrowing let through are dropped again (third re-review HIGH)', () => {
  const J = (...p) => p.join('');
  const cases = [
    J('POSTGRES_PASS', 'WORD: example'), J('  pass', 'word: changeme'), J('  pass', 'word: s3cr3t'), J('db_pass', 'word: hunter22'),
    J('api_', 'key: abcdefabcdefabcdef'), J('client_sec', 'ret: abcdefghijklmnopqrstuv'),
    J('my pass', 'word is S3cretPw123 for the db'), J('my pass', 'word is hunter2'), J('the pass', 'word is Summer2024 and the user is admin'),
    J('pass', 'word is: correcthorsebatterystaple'),
    J('my', 'sql -u root -', 'pMyPassword'), J('my', 'sql -u root -', 'pS3cret'), J('mysql', 'dump -u app -', 'p"S3cret Pw"'),
    J('Authorization: To', 'ken abc123def456ghi'), J('authorization: Ba', 'sic dXNlcjpwYXNz'),
    J('Basic ', 'dXNlcjpwYXNzd29yZA=='), J('Basic ', 'YWRtaW46c2VjcmV0'),
    'รหัสผ่านคือ hunter2', 'รหัสผ่านคือ abcdefgh', 'รหัสผ่าน wifi คือ Home2024x',
    J('token: ', 'abcdefghijklmnopqrstuvwxyzABCDEF'), J('secret: ', 'wJalrXUtnFEMIK7MDENGbPxRfiCYEXAMPLEKEY'),
    J('export AWS_SECRET_ACCESS_', 'KEY=wJalrXUtnFEMI/K7MDENG'), J('ssh', 'pass -p S3cretPw123 ssh host'),
  ];
  for (const c of cases) assert.equal(clean(`a\n${c}\nb`), 'a\nb', c);
});

test('schema and config lines with type words, placeholders, URLs or Name/Url/Type keys are kept (fix-residuals LOW)', () => {
  const lines = [
    'access_token: string', 'refresh_token: string', 'token_type: bearer', 'password: string', '  secretName: app-secrets',
    '  tokenUrl: https://auth.example.com/token', 'useSecret: enabled', 'password: required', 'token: refreshed', 'Password: ********',
    'password: <redacted>', 'api_token: ${API_TOKEN}', 'secret: {{ .Values.secret }}', 'password: xxxxxx', 'tokenTtl: 3600s',
    'secretRef: app-secret', 'redirectUri: https://app.example.test/cb', 'secret: true', 'token: null', 'password: optional',
    'password is incorrect', 'password is required!', 'ช่องรหัสผ่าน: type=password',
  ];
  for (const line of lines) assert.equal(clean(line), line, line);
});

test('the reviewer\'s round-4 secrets are dropped', () => {
  const J = (...p) => p.join('');
  const secrets = [
    J('pass', 'word: Correct-Horse'), J('DB_PASS', 'WORD=hunter2'), J('"pass', 'word": "s3cr3t!"'), J('my', 'sql -uroot -', 'pchangeme'), J('the wifi pass', 'word is Home2024!'),
    J('PGPASS', 'WORD=example ps', 'ql -h db'), J('secret_', 'key: dj4ngoInsecureKey'), J('token = "', 'abc123def456"'), J('รหัสผ่าน wifi คือ ', 'homewifi99'), J('my pass', 'word is letmein1'),
    J('my pass', 'word is sunshine'), J('pass', 'word: sunshine'),
  ];
  for (const c of secrets) assert.equal(clean(`a\n${c}\nb`), 'a\nb', c);
});

test('a Thai password value holding = is still dropped; only a key=word field is exempt (verifier regression)', () => {
  const J = (...p) => p.join('');
  const secrets = [
    J('รหัส', 'ผ่าน: dGVzdA=='), J('รหัส', 'ผ่าน คือ abc=def12'), J('รหัส', 'ผ่าน: P@ss=word1'), J('รหัส', 'ผ่าน db: c2VjcmV0MTIz='),
    // field-name and URL exemptions do not cover a value that looks like a secret
    J('secret', 'Name: S3cr3tVal!'), J('apiToken', 'Ref: S3cr3tVal!99'), J('token_', 'url: abc123def456'), J('db_pass', 'word_type: hunter22xx'),
    J('pass', 'word: https://user:pw@host'),
    J('pass', 'word: S3cret! # prod'), // a trailing comment still ends the value's line
  ];
  for (const c of secrets) assert.equal(clean(`a\n${c}\nb`), 'a\nb', c);
  assert.equal(clean('ช่องรหัสผ่าน: type=password'), 'ช่องรหัสผ่าน: type=password');
});

test('"password is X" keeps describing words: -ed words and common adjectives (verifier)', () => {
  const lines = [
    'password is updated', 'the password is rotated', 'the password is visible', 'the password is secure', 'fix login so password is validated',
    'a password is something', 'password was strongish', 'the password is long', 'password is valid', 'the password is invalid',
  ];
  for (const line of lines) assert.equal(clean(line), line, line);
});

test('an empty assignment in prose is kept; a real value after = is still dropped (#607)', () => {
  const J = (...p) => p.join('');
  // NAME= then a space, an ordinary lower-case word and more prose: the shell's empty assignment, written about
  const kept = [
    J('the check keeps GH_', 'TOKEN= before a command'), J('run with API_', 'KEY= unset, then retry'), J('PGPASS', 'WORD= before psql runs.'),
    J('a SECRET_', 'TOKEN= prefix empties it'), J('`GH_', 'TOKEN=` before a command'), J('"GH_', 'TOKEN"= before a command'),
    J('the check keeps GH_', 'TOKEN=\nbefore a command'), J('the check keeps GH_', 'TOKEN=\r\nbefore a command'),
  ];
  for (const line of kept) assert.equal(clean(line), line, line);
  const secrets = [
    J('GH_', 'TOKEN= abc123def456'), J('GH_', 'TOKEN= Sunshine'), J('GH_', 'TOKEN= "sunshine"'), J('GH_', 'TOKEN= hunter2x'),
    J('GH_', 'TOKEN=sunshine'), J('tok', 'en = sunshine'), J('API_', 'KEY = abcdefgh'), J('GH_', 'TOKEN= abc-def_ghi'),
    J('GH_', 'TOKEN= sunshine!x'), J('GH_', 'TOKEN=\nabc123def456'),
    // a lower-case word alone is a value: it ends the line, sits after a blank line or before a comment
    J('pass', 'word= letmein'), J('DB_PASS', 'WORD= hunter.'), J('PASS', 'WORD= hunter # prod'),
    // more prose after it does not exempt a value with no space before it, or a capitalised one
    J('GH_', 'TOKEN=sunshine gh api user'), J('PASS', 'WORD= Letmein then run'), J('PASS', 'WORD= hunter (prod)'), J('GH_', 'TOKEN= sunshine 123'),
  ];
  for (const c of secrets) assert.equal(clean(`a\n${c}\nb`), 'a\nb', c);
  // split by a blank line, only the whole text reads as a credential, so nothing is kept
  assert.equal(clean(J('X_TO', 'KEN=\n\nsunshine is here')), '');
});

test('tokenize, tokenizer and tokenization before = or : are no credential names; a token name and a real token still are (#1461)', () => {
  for (const line of ["create virtual table notes using fts5(body, tokenize='trigram')", 'tokenizer=porter_stem', 'Tokenizer = "unicode61"',
    'run it with --tokenizer=unicode61', 'TOKENIZATION=wordpiece', '"tokenize"="trigram"',
    "tokenize: 'trigram'", 'tokenizer: unicode61', '"tokenizer": "porter_stem"']) assert.equal(clean(line), line, line);
  const v = 'abc123' + 'def456';
  for (const line of [`tokenized_card='${v}'`, `tokenizer_key=${v}`, `api-tokenizer=${v}`, `tokenizers=${v}`, `token=${v}`,
    `tokenize='trigram', token='${v}'`, `tokenized_card: '${v}'`, `tokenizer_key: ${v}`, `tokenize: 'trigram', token: '${v}'`, `tokenize='${FAKES.github}'`]) assert.equal(clean(`a\n${line}\nb`), 'a\nb', line);
});

test('a URL with a password and no user is a credential; compact JSON with a port and an address is not (#1461)', () => {
  const pw = 'pw-' + fill(8, 'q');
  const at = '@';
  for (const url of [`redis://:${pw}${at}cache.example.test:6379/0`, `redis://app:${pw}${at}cache.example.test`, `https://shop:a,b'${pw}${at}example.test/x`]) {
    for (const text of [url, `{"port":1,"url":"${url}","n":2}`]) assert.ok(hasCredential(text), text);
  }
  for (const text of [`{"url":"http://localhost:3000","email":"ann${at}example.test"}`, `["http://localhost:3000/","ann${at}example.test"]`,
    `{"u":"redis://:6379","m":"ann${at}example.test"}`,
    `"git://example",mailto:bob.smith${at}example.test`]) assert.ok(!hasCredential(text), text); // the user part stops at a quote too
  // a stand-in password with no user (.env.example, docs) passes; a real one after it, or a word before a real host, does not
  for (const p of ['<password>', '***', '[password]', 'password', '${REDIS_PASS}', '$REDIS_PASS', '{cfg.pass}']) {
    const line = `REDIS_URL=redis://:${p}${at}localhost:6379/0`;
    assert.ok(!hasCredential(line), line);
    assert.ok(hasCredential(`${line},redis://:${pw}${at}localhost`), p);
  }
  for (const p of ['password', '$ecret9xQ', '<Xq7mP2>', '[Xq7mP2]', '**x9']) assert.ok(hasCredential(`redis://:${p}${at}cache.example.test`), p);
});

// #713 item 4: the URL user:password shape read each start of a long dotted line on to its end (27 s for 100k characters
// on the developer Mac). Capped, it is linear: the bound is far above a linear read and far below the old one.
test('a long dotted line is read in linear time', () => {
  for (const l of ['a.'.repeat(50000), 'ab-'.repeat(33000), 'a://:'.repeat(20000), 'a://:$'.repeat(16000), `a://:$${'pass'.repeat(25000)}`, `a://${':'.repeat(100000)}`, `${'a.'.repeat(50000)}https://shop:pw-${fill(8, 'q')}@example.invalid`]) {
    const t = Date.now();
    hasCredential(l);
    assert.ok(Date.now() - t < 3000, `${Date.now() - t} ms`);
  }
  assert.ok(hasCredential(`x https://shop:pw-${fill(8, 'q')}@example.invalid`));
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mask } from './mask.mjs';

// [line, texts that must be gone, texts that must stay]
const lines = [
  ['login password=hunter2 user=amy', ['hunter2'], ['login password=', 'user=amy']],
  ['DB_PASSWORD=hunter2 DB_USER=amy', ['hunter2'], ['DB_PASSWORD=', 'DB_USER=amy']],
  ['accessToken=hunter2 user=amy', ['hunter2'], ['user=amy']],
  ['api-key=hunter2 apiKey=hunter3 API_KEY=hunter4 user=amy', ['hunter2', 'hunter3', 'hunter4'], ['user=amy']],
  ['password="two words" user=amy', ['two', 'words'], ['user=amy']],
  ["password='two words' user=amy", ['two', 'words'], ['user=amy']],
  ['GET https://shop.test/cb?token=hunter2&user=amy 200', ['hunter2'], ['https://shop.test/cb?token=', '&user=amy 200']],
  ['GET https://shop.test/cb?user=amy&access_token=hunter2 200', ['hunter2'], ['cb?user=amy&access_token=', ' 200']],
  ['run deploy --token hunter2 --user amy', ['hunter2'], ['run deploy --token ', ' --user amy']],
  ['run deploy --api-key=hunter2 --user amy', ['hunter2'], ['run deploy --api-key=', ' --user amy']],
  ['Authorization: Bearer hunter2.abc-9 user=amy', ['hunter2', 'abc-9'], ['Authorization: Bearer ', 'user=amy']],
  ['sent payload="{\\"user\\":\\"amy\\",\\"password\\":\\"s3 cret\\"}"', ['s3', 'cret'], ['sent payload="{\\"user\\":\\"amy\\",\\"password\\":\\"', '\\"}"']],
];
for (const [line, gone, stay] of lines) {
  test(`masks ${line}`, () => {
    const out = mask(line);
    for (const s of gone) assert.ok(!out.includes(s), `${s} is still in: ${out}`);
    for (const s of stay) assert.ok(out.includes(s), `${s} is gone from: ${out}`);
    assert.ok(out.includes('***'), out);
  });
}

const objects = {
  'a string': { user: 'amy', password: 's3 cret', n: 1 },
  'a quote in the value': { password: 'a"zq9', user: 'amy' },
  'a backslash at the end': { password: 'zq9\\', user: 'amy' },
  'a comma and a brace': { password: 'zq9,}zq9', user: 'amy' },
  'a number': { token: 987654, user: 'amy' },
  'a nested object': { user: 'amy', db: { DB_PASSWORD: 'zq9', host: 'h' } },
  'several': { apiKey: 'zq9', accessToken: 'zq9', clientSecret: 'zq9', user: 'amy' },
  'an Authorization field': { headers: { Authorization: 'Bearer zq9.zq9', Accept: 'json' }, user: 'amy' },
};
const secret = /password|token|secret|api_?key/i;
const masked = (v, k = '') => {
  if (k === 'Authorization') return 'Bearer ***';
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([n, x]) => [n, masked(x, n)]));
  return secret.test(k) ? '***' : v;
};
const same = (got, want, line) => {
  // The whole Authorization value may be masked, with or without the word Bearer.
  const plain = (o) => JSON.parse(JSON.stringify(o).replaceAll('Bearer ***', '***'));
  assert.deepEqual(plain(got), plain(want), line);
};
for (const [name, o] of Object.entries(objects)) {
  test(`JSON: ${name}`, () => {
    same(JSON.parse(mask(JSON.stringify(o))), masked(o));
    same(JSON.parse(mask(JSON.stringify(o, null, 1).replaceAll('\n', ' '))), masked(o));
  });
  test(`JSON in a JSON string: ${name}`, () => {
    const out = JSON.parse(mask(JSON.stringify({ id: 7, body: JSON.stringify(o) })));
    assert.equal(out.id, 7);
    same(JSON.parse(out.body), masked(o));
  });
  test(`JSON two strings deep: ${name}`, () => {
    const out = JSON.parse(mask(JSON.stringify({ body: JSON.stringify({ body: JSON.stringify(o) }) })));
    same(JSON.parse(JSON.parse(out.body).body), masked(o));
  });
}

for (const line of ['tokens=5 used', 'password_hint=dog', 'secretary=amy', 'the token expired for amy', '{"password_hint":"dog","tokens":5}', 'passwordless login ok for amy']) {
  test(`leaves alone ${line}`, () => assert.equal(mask(line), line));
}

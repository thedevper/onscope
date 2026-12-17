// plugins/media/scripts/gen.mjs end to end against a fake Gemini API on 127.0.0.1: no network, no real key, no paid
// call. The money gate reads a throwaway onscope approvals record (CLAUDE_CONFIG_DIR) the way the master writes it.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, chmodSync, constants, openSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from '../helpers.mjs';
import { questionId } from '../../plugins/media/scripts/lib/approval.mjs';
import { openStore } from '../../plugins/media/scripts/lib/store.mjs';

const GEN = join(ROOT, 'plugins', 'media', 'scripts', 'gen.mjs');
const KEY = 'AIzaFAKEtestkey-0123456789abcdef';
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const MP4 = Buffer.from('000000186674797069736f6d', 'hex');

// A fake API: records every request, answers from `routes` (method path -> handler).
async function fake(t, routes) {
  const seen = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body: body ? JSON.parse(body) : undefined });
      const h = routes[`${req.method} ${req.url.split('?')[0]}`];
      if (!h) return res.writeHead(404).end('{}');
      const [status, out, headers = { 'content-type': 'application/json' }] = h(seen.at(-1), seen);
      res.writeHead(status, headers).end(Buffer.isBuffer(out) ? out : JSON.stringify(out));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  return { seen, url: `http://127.0.0.1:${server.address().port}` };
}

function setup({ worker = 'pics', cap } = {}) {
  const dir = tempDir('media-test-');
  const home = join(dir, 'home');
  const config = join(home, '.claude');
  const repo = join(dir, 'example-app');
  const bin = join(dir, 'bin');
  for (const d of [join(config, 'plugins'), join(config, 'onscope'), repo, bin]) mkdirSync(d, { recursive: true });
  // A Keychain with no item, ahead of /usr/bin/security on PATH: no test ever reads the real one.
  writeFileSync(join(bin, 'security'), '#!/bin/sh\nexit 44\n', { mode: 0o755 });
  const assets = join(dir, 'media-assets');
  // The money side (ledger, cap, lock) is in onscope's data folder, never under the assets root.
  const money = join(config, 'onscope', 'media');
  if (cap !== undefined) {
    mkdirSync(money, { recursive: true });
    writeFileSync(join(money, 'budget.json'), JSON.stringify({ defaultUsd: 5, workers: { [worker]: cap } }));
  }
  return { dir, home, config, repo, bin, assets, money, worker, record: join(config, 'onscope', 'approvals.jsonl') };
}

// The master's line for the owner's press: allow, by the owner, of the worker's question.
const approve = (s, what, { worker = s.worker, at = new Date().toISOString(), decision = 'allow', by = 'owner', choice = 'สร้าง' } = {}) =>
  appendFileSync(s.record, `${JSON.stringify({ at, worker, id: questionId(what), kind: 'question', what, choice, decision, by, via: 'pane' })}\n`);

function gen(s, args, { base, env = {}, repo = 'example-app', assets = s.assets } = {}) {
  const e = { PATH: `${s.bin}:/usr/bin:/bin`, HOME: s.home, CLAUDE_CONFIG_DIR: s.config, GEMINI_API_KEY: KEY, MEDIA_POLL_MS: '20', ...(base ? { MEDIA_GEMINI_BASE_URL: base } : {}), ...env };
  for (const [k, v] of Object.entries(e)) if (v === null) delete e[k];
  return new Promise((done) => {
    const p = spawn(process.execPath, [GEN, ...args, '--root', s.repo, '--repo', repo, ...(assets === null ? [] : ['--assets', assets])], { env: e });
    const timer = setTimeout(() => p.kill('SIGKILL'), 60000); // no run can hang a test
    let out = '';
    let err = '';
    p.stdout.on('data', (c) => (out += c));
    p.stderr.on('data', (c) => (err += c));
    p.on('close', (code) => {
      clearTimeout(timer);
      let json;
      try {
        json = JSON.parse(out);
      } catch {}
      done({ code, json, out, err });
    });
  });
}

// The ask with another approved figure (the owner's yes for more or less than gen.mjs asked).
const upTo = (ask, usd) => ask.replace(/up to \$\d+\.\d{2}/, `up to $${usd}`);
const IMG = ['submit', '--batch', 'hero', '--kind', 'image', '--prompt', 'a red kite over a beach', '--size', '2K'];
const imageReply = () => [200, { id: 'int-img-1', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/png', data: PNG.toString('base64') }] }] }];
// Every file a run wrote, to look for the key in.
const filesUnder = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? filesUnder(join(d, n)) : [join(d, n)]));

test('--dry-run prints the estimate and the owner question, sends nothing and needs no key', async (t) => {
  const s = setup();
  const api = await fake(t, {});
  const r = await gen(s, [...IMG, '--dry-run', '--worker', s.worker], { base: api.url, env: { GEMINI_API_KEY: null } });
  assert.equal(r.code, 0, r.out + r.err);
  assert.equal(r.json.dryRun, true);
  assert.equal(r.json.estUsd, 0.06, '2K image at $0.0504, up to the cent');
  // The yes is asked for the estimate plus the job's headroom: $0.06 x 1.5.
  assert.equal(r.json.needUsd, 0.09);
  assert.match(r.json.ask, /^\[อนุมัติ\] media batch hero \([0-9a-f]{12}\): 1 job, est\. \$0\.06, up to \$0\.09 \[สร้าง \| ไม่สร้าง\]$/);
  assert.match(r.json.headroom, /estimate x 1\.5/);
  assert.deepEqual(r.json.budget, { worker: 'pics', capUsd: 5, spentUsd: 0, leftUsd: 5, file: r.json.budget.file });
  assert.equal(api.seen.length, 0);
  assert.ok(!existsSync(join(s.assets, 'example-app', 'jobs.jsonl')), 'a dry run records no job');
});

test('the gate: no record, a forged id, another worker, a deny, an old allow, another batch or too little USD are refused; nothing is sent', async (t) => {
  const s = setup();
  const api = await fake(t, { 'POST /v1beta/interactions': imageReply });
  const ask = (await gen(s, [...IMG, '--dry-run'], { base: api.url })).json.ask;
  const id = questionId(ask);
  const refused = async (why, args = []) => {
    const r = await gen(s, [...IMG, '--worker', s.worker, '--approval', id, ...args], { base: api.url });
    assert.equal(r.code, 4, r.out + r.err);
    assert.match(r.json.refused, why);
    assert.equal(r.json.ask, ask, 'the refusal repeats the question to ask');
  };
  await refused(/no recorded answer of the owner for pics a-[0-9a-f]{8}/); // no record file at all yet
  await refused(/no --approval/, ['--approval', 'yes']);
  approve(s, ask, { worker: 'other-worker' });
  await refused(/no recorded answer/);
  approve(s, ask, { decision: 'deny', by: 'master', choice: 'ไม่สร้าง' });
  await refused(/is deny by master, not the owner's allow/);
  approve(s, ask, { by: 'master' });
  await refused(/is allow by master, not the owner's allow/);
  approve(s, ask, { at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString() });
  await refused(/outside the 60 minute window/);
  // An allow of the same batch name with other words (another hash, a lower figure) is another question.
  const other = ask.replace(/\(([0-9a-f]{12})\)/, '(000000000000)');
  approve(s, other);
  const r = await gen(s, [...IMG, '--worker', s.worker, '--approval', questionId(other)], { base: api.url });
  assert.equal(r.code, 4);
  assert.match(r.json.refused, /approved batch hero \(000000000000\), not hero/);
  // A yes for the estimate alone is too little: it leaves the job no headroom.
  const cheap = upTo(ask, '0.08');
  approve(s, cheap);
  const c = await gen(s, [...IMG, '--worker', s.worker, '--approval', questionId(cheap)], { base: api.url });
  assert.equal(c.code, 4);
  assert.match(c.json.refused, /approved up to \$0\.08, under this submit's need \$0\.09 \(the estimate plus headroom\)/);
  // A line whose id is not its text's hash proves nothing.
  appendFileSync(s.record, `${JSON.stringify({ at: new Date().toISOString(), worker: 'pics', id, kind: 'question', what: cheap, choice: 'สร้าง', decision: 'allow', by: 'owner' })}\n`);
  await refused(/holds other words than that id's question/);
  assert.equal(api.seen.length, 0, 'no refused submit reached the API');
});

test('the budget cap refuses a submit over it, even with the owner\'s allow', async (t) => {
  const s = setup({ cap: 0.1 });
  // $0.05 already spent by this worker (in any repo or assets folder: the ledger) counts against the same cap.
  writeFileSync(join(s.money, 'spend.jsonl'), `${JSON.stringify({ id: 'pics:old-1', worker: 'pics', job: 'old-1', estUsd: 0.05, state: 'fetched' })}\n${JSON.stringify({ id: 'someone-else:old-2', worker: 'someone-else', job: 'old-2', estUsd: 3, state: 'fetched' })}\n`);
  const api = await fake(t, { 'POST /v1beta/interactions': imageReply });
  const ask = (await gen(s, [...IMG, '--dry-run', '--worker', s.worker], { base: api.url })).json;
  assert.equal(ask.overBudget, true);
  approve(s, ask.ask);
  const r = await gen(s, [...IMG, '--worker', s.worker, '--approval', questionId(ask.ask)], { base: api.url });
  assert.equal(r.code, 4, r.out);
  assert.match(r.json.refused, /^over budget: pics has spent or holds \$0\.05 of \$0\.10, and this batch needs up to \$0\.09 \(est\. \$0\.06; /);
  assert.equal(api.seen.length, 0);
});

test("one approval's money is spent once: a batch stops when its actual cost passes the yes, and its rest cannot go under it", async (t) => {
  const s = setup();
  // Every job comes back costing $0.30 by its usage (the estimate was $0.04 each).
  const api = await fake(t, { 'POST /v1beta/interactions': () => [200, { ...imageReply()[1], usage: { total_output_tokens: 10000 } }] });
  const spec = join(s.dir, 'shots.json');
  writeFileSync(spec, JSON.stringify({ batch: 'trio', jobs: ['a fox', 'a hare', 'an owl'].map((prompt) => ({ kind: 'image', prompt })) }));
  const dry = (await gen(s, ['submit', '--spec', spec, '--dry-run'], { base: api.url })).json;
  assert.equal(dry.estUsd, 0.12);
  assert.equal(dry.needUsd, 0.18, '$0.12 x 1.5');
  approve(s, dry.ask);
  const first = await gen(s, ['submit', '--spec', spec, '--worker', s.worker, '--approval', questionId(dry.ask)], { base: api.url });
  assert.equal(api.seen.length, 1, 'job 2 is never sent once job 1 alone cost more than the yes');
  assert.match(first.json.stopped, /^a-[0-9a-f]{8} approved up to \$0\.18 and \$0\.30 of it is spent or held: job trio-[0-9a-f]{6}-2 \(est\. \$0\.04, needs \$0\.06 left\) and the 1 after it were not sent/);
  assert.equal(first.code, 1, 'a stopped batch is an error');
  // The rest (jobs 2 and 3, up to $0.12) under the same yes: $0.30 is already past $0.18.
  const rest = await gen(s, ['submit', '--spec', spec, '--worker', s.worker, '--approval', questionId(dry.ask)], { base: api.url });
  assert.equal(rest.code, 4, rest.out);
  assert.match(rest.json.refused, /approved up to \$0\.18; \$0\.30 of it is spent or held and this needs up to \$0\.12 more: ask again/);
  // The same yes from another repo or another assets root finds the same spend.
  for (const where of [{ repo: 'other-app' }, { assets: join(s.dir, 'other-root') }, { assets: null, env: { MEDIA_ASSETS_DIR: join(s.dir, 'third-root') } }]) {
    const r = await gen(s, ['submit', '--spec', spec, '--worker', s.worker, '--approval', questionId(dry.ask)], { base: api.url, ...where });
    assert.equal(r.code, 4, r.out);
    assert.match(r.json.refused, /\$0\.30 of it is spent or held/);
  }
  assert.equal(api.seen.length, 1);
});

test('a batch whose actual cost runs past the cap stops there, even with room left in the yes', async (t) => {
  const s = setup({ cap: 0.4 });
  const api = await fake(t, { 'POST /v1beta/interactions': () => [200, { ...imageReply()[1], usage: { total_output_tokens: 10000 } }] }); // $0.30 each
  const spec = join(s.dir, 'shots.json');
  writeFileSync(spec, JSON.stringify({ batch: 'trio', jobs: ['a fox', 'a hare', 'an owl'].map((prompt) => ({ kind: 'image', prompt })) }));
  const dry = (await gen(s, ['submit', '--spec', spec, '--dry-run'], { base: api.url })).json;
  const generous = upTo(dry.ask, '1.00'); // the owner approved more than was asked
  approve(s, generous);
  const r = await gen(s, ['submit', '--spec', spec, '--worker', s.worker, '--approval', questionId(generous)], { base: api.url });
  assert.equal(api.seen.length, 2, 'job 2 fits ($0.30 + $0.06 <= $0.40); job 3 would pass the $0.40 cap after $0.60 spent');
  assert.match(r.json.stopped, /^pics has spent or holds \$0\.60 of its \$0\.40 cap: job trio-[0-9a-f]{6}-3 \(est\. \$0\.04, needs \$0\.06 left\) and the 0 after it were not sent/);
  assert.equal(r.code, 1);
});

test('a spend ledger or a budget.json that cannot be read as meant stops every paid call; a dry run still reads', async (t) => {
  const api = await fake(t, { 'POST /v1beta/interactions': imageReply });
  const sent = { id: 'pics:old-1', worker: 'pics', job: 'old-1', estUsd: 0.05, state: 'fetched' };
  const cases = [
    ['a cut last line', `${JSON.stringify(sent)}\n{"id":"pics:old-2","worker":"pi`, /spend\.jsonl has 1 unreadable line\(s\) and 0 job\(s\)/],
    ['a line with no id', `${JSON.stringify(sent)}\n${JSON.stringify({ worker: 'pics', estUsd: 3 })}\n`, /has 1 unreadable line\(s\)/],
    ['a cost that is no number', `${JSON.stringify({ ...sent, estUsd: '0.05' })}\n`, /has 0 unreadable line\(s\) and 1 job\(s\) without a number cost/],
    ['an actual cost that is no number', `${JSON.stringify({ ...sent, actualUsd: 'lots' })}\n`, /and 1 job\(s\) without a number cost/],
    // A refusal count decides a resend: '1' would grow to '11', a negative one would allow paid 4xx calls forever.
    ['a refusal count that is a string', `${JSON.stringify({ ...sent, refused: '1' })}\n`, /and 1 job\(s\) without a number cost or refusal count/],
    ['a negative refusal count', `${JSON.stringify({ ...sent, refused: -5 })}\n`, /and 1 job\(s\) without a number cost or refusal count/],
  ];
  for (const [what, ledger, error] of cases) {
    const s = setup({ cap: 0.1 });
    writeFileSync(join(s.money, 'spend.jsonl'), ledger);
    const dry = await gen(s, [...IMG, '--dry-run', '--worker', s.worker], { base: api.url });
    assert.equal(dry.code, 0, `${what}: ${dry.out}`);
    approve(s, dry.json.ask);
    const r = await gen(s, [...IMG, '--worker', s.worker, '--approval', questionId(dry.json.ask)], { base: api.url });
    assert.equal(r.code, 1, `${what}: ${r.out}`);
    assert.match(r.json.error, error, what);
  }
  // budget.json's "workers" as a list would fall back to the $5 default: refused instead.
  const s = setup();
  mkdirSync(s.money, { recursive: true });
  writeFileSync(join(s.money, 'budget.json'), JSON.stringify({ workers: ['pics'] }));
  const r = await gen(s, [...IMG, '--dry-run', '--worker', s.worker], { base: api.url });
  assert.equal(r.code, 1, r.out);
  assert.match(r.json.error, /"workers" is not an object of worker name to USD/);
  assert.equal(api.seen.length, 0);
});

test('the money side cannot be moved: a new assets root, an empty MEDIA_ASSETS_DIR or a symlinked repo folder neither resends nor resets the cap', async (t) => {
  const s = setup({ cap: 0.1 });
  const api = await fake(t, { 'POST /v1beta/interactions': imageReply });
  // The repo folder under the assets root is a symlink to a folder elsewhere.
  mkdirSync(s.assets);
  mkdirSync(join(s.dir, 'real-folder'));
  symlinkSync(join(s.dir, 'real-folder'), join(s.assets, 'example-app'));
  const ask = (await gen(s, [...IMG, '--dry-run'], { base: api.url })).json.ask;
  approve(s, ask);
  const paid = [...IMG, '--worker', s.worker, '--approval', questionId(ask)];
  assert.equal((await gen(s, paid, { base: api.url })).code, 0);
  assert.equal(api.seen.length, 1);
  // The same batch under another assets root: already sent, so nothing goes out; the cap counts it everywhere.
  for (const where of [{ assets: join(s.dir, 'other-root') }, { assets: null, env: { MEDIA_ASSETS_DIR: join(s.dir, 'third-root') } }]) {
    const again = await gen(s, paid, { base: api.url, ...where });
    assert.match(again.json.sent, /every job of this batch is submitted already/, again.out);
    const dry = await gen(s, [...IMG.slice(0, -1), '4K', '--dry-run', '--worker', s.worker], { base: api.url, ...where });
    assert.equal(dry.json.budget.spentUsd, 0.06);
    assert.equal(dry.json.overBudget, true, '$0.06 spent + a 4K image ($0.12) passes the $0.10 cap');
  }
  assert.equal(api.seen.length, 1);
  const empty = await gen(s, ['cost'], { base: api.url, assets: null, env: { MEDIA_ASSETS_DIR: '' } });
  assert.equal(empty.code, 2);
  assert.match(empty.json.error, /empty --assets or MEDIA_ASSETS_DIR/);
});

test('one paid submit at a time per worker; a provider that never answers ends the run; a --wait that is no number is refused', async (t) => {
  const s = setup();
  const api = await fake(t, { 'POST /v1beta/interactions': imageReply });
  // A provider that takes the request and never answers.
  const stuck = createServer(() => {});
  await new Promise((r) => stuck.listen(0, '127.0.0.1', r));
  t.after(() => stuck.closeAllConnections() || stuck.close());
  const ask = (await gen(s, [...IMG, '--dry-run'], { base: api.url })).json.ask;
  approve(s, ask);
  const paid = [...IMG, '--worker', s.worker, '--approval', questionId(ask)];
  const lockFile = join(s.money, 'locks', 'pics.lock');
  mkdirSync(dirname(lockFile), { recursive: true });
  writeFileSync(lockFile, String(process.pid)); // a live process holds it
  const held = await gen(s, paid, { base: api.url, repo: 'another-app' });
  assert.equal(held.code, 1);
  assert.match(held.json.error, new RegExp(`another submit of pics \\(pid ${process.pid}\\)`), 'across repos too');
  assert.equal((await gen(s, [...IMG, '--dry-run'], { base: api.url })).code, 0, 'a dry run takes no lock');
  writeFileSync(lockFile, '999999999'); // a crashed one: taken over
  const slow = await gen(s, paid, { base: `http://127.0.0.1:${stuck.address().port}`, env: { MEDIA_HTTP_TIMEOUT_MS: '300' } });
  assert.equal(slow.code, 1, slow.out);
  assert.match(slow.json.stopped, /the rest of the batch was not sent/);
  assert.ok(!existsSync(lockFile), 'the lock goes with the run');
  assert.equal(api.seen.length, 0);
  // A folder name with _ or . is still a repo name.
  assert.equal((await gen(s, ['cost'], { base: api.url, repo: 'My_App.io' })).code, 0);
  for (const [args, env] of [[['status', '--wait', 'abc'], {}], [['status'], { MEDIA_POLL_MS: 'abc' }]]) {
    const r = await gen(s, args, { base: api.url, env });
    assert.equal(r.code, 2, r.out);
  }
});

test('an approved image: the key goes only in the header, the file lands outside git, the manifest is written, the key is nowhere', async (t) => {
  const s = setup();
  const api = await fake(t, { 'POST /v1beta/interactions': imageReply });
  const ask = (await gen(s, [...IMG, '--dry-run'], { base: api.url })).json.ask;
  approve(s, ask);
  const r = await gen(s, [...IMG, '--worker', s.worker, '--approval', questionId(ask)], { base: api.url });
  assert.equal(r.code, 0, r.out + r.err);
  assert.equal(api.seen.length, 1);
  const [req] = api.seen;
  assert.equal(req.headers['x-goog-api-key'], KEY);
  assert.doesNotMatch(req.url, /key=/);
  assert.deepEqual(req.body, { model: 'gemini-nano-banana-2.1', input: [{ type: 'text', text: 'a red kite over a beach' }], response_format: { type: 'image', mime_type: 'image/png', aspect_ratio: '1:1', image_size: '2K' } });
  const [job] = r.json.submitted;
  assert.equal(job.state, 'ready');
  assert.deepEqual(readFileSync(join(s.assets, 'example-app', job.file)), PNG);
  const f = await gen(s, ['fetch', '--batch', 'hero'], { base: api.url });
  assert.equal(f.code, 0, f.out);
  const manifest = JSON.parse(readFileSync(join(s.repo, 'media', 'manifest.json'), 'utf8'));
  assert.equal(manifest.items[0].id, job.id);
  assert.equal(manifest.items[0].approval, questionId(ask));
  assert.match(manifest.items[0].sha256, /^[0-9a-f]{64}$/);
  const cost = await gen(s, ['cost', '--worker', s.worker], { base: api.url });
  assert.equal(cost.json.chargedUsd, 0.06);
  assert.equal(cost.json.budget.leftUsd, 4.94);
  // The same submit again sends nothing: every job of the batch is recorded.
  const again = await gen(s, [...IMG, '--worker', s.worker, '--approval', questionId(ask)], { base: api.url });
  assert.match(again.json.sent, /already/);
  assert.equal(api.seen.length, 1);
  for (const out of [r, f, cost, again]) assert.ok(!(out.out + out.err).includes(KEY));
  for (const file of [...filesUnder(s.assets), ...filesUnder(s.repo)]) assert.ok(!readFileSync(file).includes(KEY), `${file} holds the key`);
});

test('an async video is polled to done across restarts and downloaded; a cross-origin redirect drops the key', async (t) => {
  const s = setup();
  const storage = await fake(t, { 'GET /blob/clip.mp4': () => [200, MP4, { 'content-type': 'video/mp4' }] });
  let polls = 0;
  const api = await fake(t, {
    'POST /v1beta/interactions': () => [200, { id: 'int-vid-1', status: 'in_progress' }],
    'GET /v1beta/interactions/int-vid-1': () => (++polls < 3 ? [200, { id: 'int-vid-1', status: 'in_progress' }] : [200, { id: 'int-vid-1', status: 'completed', usage: { total_output_tokens: 28960 }, steps: [{ type: 'model_output', content: [{ type: 'video', mime_type: 'video/mp4', uri: `${apiUrl}/v1beta/files/clip1` }] }] }]),
    'GET /v1beta/files/clip1:download': () => [302, '', { location: `${storage.url}/blob/clip.mp4` }],
  });
  const apiUrl = api.url;
  const V = ['submit', '--batch', 'teaser', '--kind', 'video', '--prompt', 'waves at dusk', '--seconds', '5'];
  const dry = await gen(s, [...V, '--dry-run'], { base: api.url });
  assert.equal(dry.json.estUsd, 0.35, '5 s at 720p, $0.07 a second');
  approve(s, dry.json.ask);
  const sub = await gen(s, [...V, '--worker', s.worker, '--approval', questionId(dry.json.ask)], { base: api.url });
  assert.equal(sub.code, 0, sub.out + sub.err);
  assert.equal(sub.json.submitted[0].state, 'running');
  assert.deepEqual(api.seen[0].body.response_format, { type: 'video', aspect_ratio: '16:9', resolution: '720p', duration: '5s' });
  assert.equal(api.seen[0].body.background, true);
  const id = sub.json.submitted[0].id;
  // A new process (a restart) reads the job by id and polls it once: still running.
  const once = await gen(s, ['status', id], { base: api.url });
  assert.equal(once.json.jobs[0].state, 'running');
  const fetchEarly = await gen(s, ['fetch', id], { base: api.url });
  assert.match(fetchEarly.json.jobs[0].note, /not ready/);
  // Then polled until done.
  const done = await gen(s, ['status', id, '--wait', '5'], { base: api.url });
  assert.equal(done.json.jobs[0].state, 'ready', done.out);
  assert.equal(done.json.jobs[0].actualUsd, 28960 * 12 / 1e6, 'actual cost from the reply\'s usage');
  const f = await gen(s, ['fetch', id], { base: api.url });
  assert.equal(f.json.jobs[0].state, 'fetched', f.out);
  assert.deepEqual(readFileSync(join(s.assets, 'example-app', `${id}.mp4`)), MP4);
  const dl = api.seen.find((r) => r.url.startsWith('/v1beta/files/clip1:download'));
  assert.equal(dl.headers['x-goog-api-key'], KEY, 'the provider\'s own origin gets the key');
  assert.equal(storage.seen.length, 1);
  assert.equal(storage.seen[0].headers['x-goog-api-key'], undefined, 'another origin never does');
  const sheet = await gen(s, ['sheet', '--batch', 'teaser'], { base: api.url });
  assert.match(readFileSync(join(s.assets, 'example-app', 'teaser-sheet.html'), 'utf8'), /<video src="teaser-[0-9a-f]{6}-1\.mp4"/);
  assert.equal(sheet.code, 0);
});

test('the key from the Keychain by its fixed service name, and an error that echoes it prints [key]', async (t) => {
  const s = setup();
  const sec = join(s.bin, 'security');
  writeFileSync(sec, `#!/bin/sh\n[ "$1 $2 $3 $4" = "find-generic-password -s onscope-media-gemini -w" ] && echo ${KEY} && exit 0\nexit 44\n`);
  chmodSync(sec, 0o755);
  const api = await fake(t, { 'POST /v1beta/interactions': (req) => [400, { error: { message: `API key ${req.headers['x-goog-api-key']} not valid` } }] });
  const ask = (await gen(s, [...IMG, '--dry-run'], { base: api.url })).json.ask;
  approve(s, ask);
  const r = await gen(s, [...IMG, '--worker', s.worker, '--approval', questionId(ask)], { base: api.url, env: { GEMINI_API_KEY: null, MEDIA_KEYCHAIN_ANY_OS: '1' } });
  assert.equal(api.seen[0].headers['x-goog-api-key'], KEY, 'read from the Keychain');
  assert.match(r.json.stopped, /API key \[key\] not valid/);
  assert.ok(!(r.out + r.err).includes(KEY));
  for (const file of filesUnder(s.assets)) assert.ok(!readFileSync(file).includes(KEY), `${file} holds the key`);
  // A 400 is a refused request: it costs nothing against the budget, and the same submit sends it again.
  assert.equal((await gen(s, ['cost', '--worker', s.worker], { base: api.url })).json.chargedUsd, 0);
  const again = await gen(s, [...IMG, '--worker', s.worker, '--approval', questionId(ask)], { base: api.url, env: { GEMINI_API_KEY: null, MEDIA_KEYCHAIN_ANY_OS: '1' } });
  assert.equal(api.seen.length, 2, again.out);
});

test('no key anywhere: exit 3 with how to store one; outputs inside the repo and a plain-http remote base are refused', async (t) => {
  const s = setup();
  const api = await fake(t, { 'POST /v1beta/interactions': imageReply });
  const ask = (await gen(s, [...IMG, '--dry-run'], { base: api.url })).json.ask;
  approve(s, ask);
  const r = await gen(s, [...IMG, '--worker', s.worker, '--approval', questionId(ask)], { base: api.url, env: { GEMINI_API_KEY: null, MEDIA_KEYCHAIN_ANY_OS: '1' } });
  assert.equal(r.code, 3, r.out);
  assert.equal(api.seen.length, 0);
  assert.match(r.json.error, /security add-generic-password -s onscope-media-gemini/);
  const inRepo = await new Promise((done) => {
    const p = spawn(process.execPath, [GEN, 'cost', '--root', s.repo, '--repo', 'example-app', '--assets', join(s.repo, 'out')], { env: { PATH: '/usr/bin:/bin', HOME: s.home } });
    let out = '';
    p.stdout.on('data', (c) => (out += c));
    p.on('close', (code) => done({ code, out }));
  });
  // Not a git repo here, so only a real repo's top is checked; make it one and try again.
  assert.equal(inRepo.code, 0);
  await new Promise((done) => spawn('git', ['init', '-q', s.repo]).on('close', done));
  const refused = await new Promise((done) => {
    const p = spawn(process.execPath, [GEN, 'cost', '--root', s.repo, '--assets', join(s.repo, 'out')], { env: { PATH: '/usr/bin:/bin', HOME: s.home } });
    let out = '';
    p.stdout.on('data', (c) => (out += c));
    p.on('close', (code) => done({ code, out }));
  });
  assert.equal(refused.code, 2, refused.out);
  assert.match(refused.out, /inside the git repo/);
  const remote = await gen(s, [...IMG, '--worker', s.worker, '--approval', questionId(ask)], { base: 'http://example.com' });
  assert.equal(remote.code, 1);
  assert.match(remote.json.error, /must be https/);
});

// A dry run, the owner's allow of its question, and the paid submit line: what every paid case below starts from.
async function approved(s, api, args = IMG) {
  const dry = (await gen(s, [...args, '--dry-run', '--worker', s.worker], { base: api.url })).json;
  approve(s, dry.ask);
  return { dry, paid: [...args, '--worker', s.worker, '--approval', questionId(dry.ask)] };
}

test('a job the provider refused with a 4xx is sent again once; a second 4xx makes it failed for good, named, from any assets root', async (t) => {
  const s = setup();
  const api = await fake(t, { 'POST /v1beta/interactions': () => [400, { error: { message: 'no' } }] });
  const { paid } = await approved(s, api);
  const first = await gen(s, paid, { base: api.url });
  assert.equal(first.code, 1, first.out);
  assert.doesNotMatch(first.json.stopped, /failed for good/, 'one refusal is not final');
  const second = await gen(s, paid, { base: api.url });
  assert.equal(api.seen.length, 2, 'sent again once under the same yes');
  assert.equal(second.code, 1);
  assert.match(second.json.stopped, /refused 2 times \(4xx\), so hero-[0-9a-f]{6}-1 is failed for good and never sent again/);
  // The same yes again, here or under another assets root (the ledger holds the count): never a third call.
  for (const where of [{}, { assets: join(s.dir, 'other-root') }]) {
    const again = await gen(s, paid, { base: api.url, ...where });
    assert.equal(again.code, 1, 'a batch whose jobs all failed for good is no success: ' + again.out);
    assert.match(again.json.sent, /^nothing: no job left to send: hero-[0-9a-f]{6}-1 failed for good after 2 4xx refusals \(change the batch, which asks a new yes\)/);
    assert.match(again.json.jobs[0].state, /^refused 2 times by the provider \(4xx\): failed for good/);
  }
  assert.equal(api.seen.length, 2);
  // The dry run of such a batch asks for nothing: no ask line for 0 jobs.
  const dryAgain = (await gen(s, [...IMG, '--dry-run', '--worker', s.worker], { base: api.url })).json;
  assert.equal(dryAgain.ask, null);
  assert.match(dryAgain.next, /^no job left to send/);
  // A sent:false record from before the count (no refused field) counts as one refusal: one more call at most.
  const t2 = setup();
  const api2 = await fake(t, { 'POST /v1beta/interactions': () => [400, { error: { message: 'no' } }] });
  const { dry, paid: paid2 } = await approved(t2, api2);
  const id = dry.jobs[0].id;
  mkdirSync(t2.money, { recursive: true });
  writeFileSync(join(t2.money, 'spend.jsonl'), `${JSON.stringify({ id: `pics:${id}`, worker: 'pics', job: id, estUsd: 0.06, sent: false, state: 'failed' })}\n`);
  assert.match((await gen(t2, paid2, { base: api2.url })).json.stopped, /failed for good/);
  assert.equal((await gen(t2, paid2, { base: api2.url })).json.jobs[0].state.startsWith('refused 2 times'), true);
  assert.equal(api2.seen.length, 1);
});

test('a rate limit (429), a timeout (408) or a bad key (401) never count against the job; the 401 names the key', async (t) => {
  for (const status of [429, 408, 401]) {
    const s = setup();
    let n = 0;
    // Refused three times, then made: an uncounted 4xx never ends the job.
    const api = await fake(t, { 'POST /v1beta/interactions': () => (++n <= 3 ? [status, { error: { message: 'not now' } }] : imageReply()) });
    const { paid } = await approved(s, api);
    for (let i = 1; i <= 3; i++) {
      const r = await gen(s, paid, { base: api.url });
      assert.equal(r.code, 1, `${status} #${i}: ${r.out}`);
      assert.doesNotMatch(r.json.stopped, /failed for good/, `${status} #${i}`);
      assert.match(r.json.stopped, status === 401 ? /the provider refused the key \(401\): fix the key/ : new RegExp(`asked to try later \\(${status}\\)`));
      assert.equal(r.json.submitted[0].state, 'failed');
    }
    const ok = await gen(s, paid, { base: api.url });
    assert.equal(ok.code, 0, `${status}: ${ok.out}`);
    assert.equal(api.seen.length, 4, `${status}: sent a fourth time and made`);
  }
});

test('a ledger write that fails leaves the job as it was: a later status polls it again and the cost reaches the ledger', { skip: process.getuid?.() === 0 && 'root writes through a read-only folder' }, async (t) => {
  const s = setup();
  const api = await fake(t, {
    'POST /v1beta/interactions': () => [200, { id: 'int-vid-1', status: 'in_progress' }],
    'GET /v1beta/interactions/int-vid-1': () => [200, { id: 'int-vid-1', status: 'completed', usage: { total_output_tokens: 28960 }, steps: [{ type: 'model_output', content: [{ type: 'video', mime_type: 'video/mp4', data: MP4.toString('base64') }] }] }],
  });
  const { paid } = await approved(s, api, ['submit', '--batch', 'teaser', '--kind', 'video', '--prompt', 'waves at dusk', '--seconds', '5']);
  const id = (await gen(s, paid, { base: api.url })).json.submitted[0].id;
  // The data folder moved away and the config dir read-only: the ledger cannot be made.
  renameSync(join(s.config, 'onscope'), join(s.dir, 'onscope-moved'));
  chmodSync(s.config, 0o500);
  let failed;
  try {
    failed = await gen(s, ['status', id], { base: api.url });
  } finally {
    chmodSync(s.config, 0o700); // the temp folder's cleanup needs it writable
  }
  assert.equal(failed.code, 1, failed.out);
  assert.match(failed.out, /EACCES/);
  const store = openStore(join(s.assets, 'example-app'));
  assert.equal(store.get(id).state, 'running', 'the store was not moved on without the ledger');
  const done = await gen(s, ['status', id], { base: api.url });
  assert.equal(done.json.jobs[0].state, 'ready', done.out);
  const ledger = openStore(s.money, { name: 'spend.jsonl' });
  assert.equal(ledger.get(`pics:${id}`).actualUsd, 28960 * 12 / 1e6, 'the cost is in the ledger');
});

test('a job that failed after it was sent is not sent again; one the provider refused with a 4xx is', async (t) => {
  for (const [status, resent] of [[500, false], [503, false], [400, true]]) {
    const s = setup();
    const api = await fake(t, { 'POST /v1beta/interactions': () => [status, { error: { message: 'no' } }] });
    const { paid } = await approved(s, api);
    const first = await gen(s, paid, { base: api.url });
    assert.equal(first.code, 1, `${status}: ${first.out}`);
    assert.match(first.json.stopped, /^job hero-[0-9a-f]{6}-1 failed/);
    assert.equal(api.seen.length, 1);
    // The same yes again: a 5xx may have been billed or started, so it is never a silent resend; a 4xx billed nothing.
    const again = await gen(s, paid, { base: api.url });
    if (resent) {
      assert.equal(api.seen.length, 2, `${status} is sent again`);
      assert.equal(again.code, 1);
    } else {
      assert.equal(again.code, 0, `${status}: ${again.out}`);
      assert.match(again.json.sent, /every job of this batch is submitted already/);
      assert.equal(again.json.jobs[0].state, 'already submitted');
      assert.equal(api.seen.length, 1, `a failed ${status} job is not sent again`);
    }
    // Under any other assets root too: the ledger holds the failed job (a twice-refused 4xx job is final there too).
    const moved = await gen(s, paid, { base: api.url, assets: join(s.dir, 'other-root') });
    assert.equal(api.seen.length, resent ? 2 : 1, `${status} under a new assets root`);
    assert.equal(moved.code, resent ? 1 : 0, 'a 4xx job failed for good is no success; a 5xx one is submitted already');
  }
});

test('budget.json that cannot be read, or holds no usable cap, stops the paid call and the dry run alike', async (t) => {
  const api = await fake(t, { 'POST /v1beta/interactions': imageReply });
  const cases = [
    ['not JSON', '{"workers": {"pics": 1', /budget\.json is not JSON/],
    ['an empty file', '', /budget\.json is not JSON/],
    ['a list', '[]', /budget\.json is not a JSON object/],
    ['null', 'null', /budget\.json is not a JSON object/],
    ['a number', '5', /budget\.json is not a JSON object/],
    ['workers as null', '{"workers": null}', /"workers" is not an object/],
    ['a text cap', '{"workers": {"pics": "lots"}}', /the cap for pics is not a number of USD/],
    ['a negative cap', '{"workers": {"pics": -1}}', /the cap for pics is not a number of USD/],
    ['an object as cap', '{"workers": {"pics": {}}}', /the cap for pics is not a number of USD/],
    ['a bad default', '{"defaultUsd": "x"}', /the cap for pics is not a number of USD/],
    ['a negative default', '{"defaultUsd": -0.01}', /the cap for pics is not a number of USD/],
  ];
  for (const [what, text, error] of cases) {
    const s = setup();
    mkdirSync(s.money, { recursive: true });
    const { paid } = await approved(s, api); // approved before the file is damaged: the dry run reads it too
    writeFileSync(join(s.money, 'budget.json'), text);
    const d = await gen(s, [...IMG, '--dry-run', '--worker', s.worker], { base: api.url });
    assert.equal(d.code, 1, `${what} (dry run): ${d.out}`);
    assert.match(d.json.error, error, what);
    const r = await gen(s, paid, { base: api.url });
    assert.equal(r.code, 1, `${what}: ${r.out}`);
    assert.match(r.json.error, error, what);
  }
  assert.equal(api.seen.length, 0, 'no damaged cap reached the API');
  // A cap of 0 is a real cap (no spend), and a missing worker row falls back to the default.
  const s = setup({ cap: 0 });
  const zero = await gen(s, [...IMG, '--dry-run', '--worker', s.worker], { base: api.url });
  assert.equal(zero.code, 0, zero.out);
  assert.equal(zero.json.budget.capUsd, 0);
  assert.equal(zero.json.overBudget, true);
});

test('a paid submit needs a plain --worker name: none, a bad spelling or a path is refused before any lock, ledger or call', async (t) => {
  const s = setup();
  const api = await fake(t, { 'POST /v1beta/interactions': imageReply });
  const { dry } = await approved(s, api);
  const id = questionId(dry.ask);
  for (const worker of [null, '', 'Pics', 'my worker', '../evil', 'a/b', '_x', 'x'.repeat(41), 'pics\n']) {
    const r = await gen(s, [...IMG, ...(worker === null ? [] : ['--worker', worker]), '--approval', id], { base: api.url });
    assert.equal(r.code, 4, `${JSON.stringify(worker)}: ${r.out}`);
    assert.match(r.json.refused, /^no --worker <name>: the approval and the budget are per worker$/, JSON.stringify(worker));
  }
  assert.equal(api.seen.length, 0);
  assert.ok(!existsSync(join(s.money, 'locks')), 'no lock folder: the check runs before the lock');
  assert.ok(!existsSync(join(s.money, '..', 'evil.lock')) && !existsSync(join(s.money, 'evil.lock')));
  assert.ok(!existsSync(join(s.money, 'spend.jsonl')), 'nothing was written to the ledger');
  // The longest plain name is fine.
  const long = 'x'.repeat(40);
  approve(s, dry.ask, { worker: long });
  const ok = await gen(s, [...IMG, '--worker', long, '--approval', id], { base: api.url });
  assert.equal(ok.code, 0, ok.out);
});

test('the cap is inclusive: spending exactly up to it is sent, a cent more is refused, past float noise', async (t) => {
  // Image jobs here are est. $0.04, needing $0.06 left with headroom; $0.07 is spent already, so the batch needs a
  // $0.13 cap (0.07 + 0.06 > 0.13 in floats). $0.11 would hold the estimate alone, not its headroom.
  for (const [cap, sends] of [[0.13, true], [0.12, false], [0.11, false], [0.04, false]]) {
    const s = setup({ cap });
    mkdirSync(s.money, { recursive: true });
    writeFileSync(join(s.money, 'spend.jsonl'), `${JSON.stringify({ id: 'pics:old-1', worker: 'pics', job: 'old-1', estUsd: 0.07, state: 'fetched' })}\n`);
    const api = await fake(t, { 'POST /v1beta/interactions': imageReply });
    const args = ['submit', '--batch', 'one', '--kind', 'image', '--prompt', 'a fox'];
    const { dry, paid } = await approved(s, api, args);
    assert.equal(dry.estUsd, 0.04);
    assert.equal(dry.overBudget, !sends, `cap ${cap}`);
    const r = await gen(s, paid, { base: api.url });
    assert.equal(api.seen.length, sends ? 1 : 0, `cap ${cap}: ${r.out}`);
    assert.equal(r.code, sends ? 0 : 4);
  }
});

test('inside a batch each job needs its estimate x 1.5 left in the cap and in the yes, inclusive at the boundary', async (t) => {
  // Each job really costs $0.30 (est. $0.04, so $0.06 with headroom): job 2 is checked against $0.30 + $0.06.
  // Once with the cap as the limit (a generous yes), once with the yes as the limit (a generous cap).
  for (const [w, usd, sent] of [['cap', 0.36, 2], ['cap', 0.35, 1], ['yes', 0.36, 2], ['yes', 0.35, 1]]) {
    const s = setup({ cap: w === 'cap' ? usd : 10 });
    const api = await fake(t, { 'POST /v1beta/interactions': () => [200, { ...imageReply()[1], usage: { total_output_tokens: 10000 } }] });
    const spec = join(s.dir, 'shots.json');
    writeFileSync(spec, JSON.stringify({ batch: 'trio', jobs: ['a fox', 'a hare'].map((prompt) => ({ kind: 'image', prompt })) }));
    const dry = (await gen(s, ['submit', '--spec', spec, '--dry-run', '--worker', s.worker], { base: api.url })).json;
    assert.equal(dry.needUsd, 0.12, '$0.08 x 1.5');
    const yes = upTo(dry.ask, w === 'yes' ? usd.toFixed(2) : '1.00');
    approve(s, yes);
    const r = await gen(s, ['submit', '--spec', spec, '--worker', s.worker, '--approval', questionId(yes)], { base: api.url });
    assert.equal(api.seen.length, sent, `${w} ${usd}: ${r.out}`);
    if (sent === 1) assert.match(r.json?.stopped, w === 'cap' ? /^pics has spent or holds \$0\.30 of its \$0\.35 cap: job trio-[0-9a-f]{6}-2 \(est\. \$0\.04, needs \$0\.06 left\)/ : /^a-[0-9a-f]{8} approved up to \$0\.35 and \$0\.30 of it is spent or held: job trio-[0-9a-f]{6}-2 \(est\. \$0\.04, needs \$0\.06 left\)/);
  }
});

test('a video still running holds its estimate x 1.5 against the cap and the yes until status learns its cost', async (t) => {
  // Cap $1.00. Video A (est. $0.35) is sent and keeps running. Counted at its estimate, B (needs $0.53) would fit
  // ($0.35 + $0.53); held at $0.53 it does not: two videos at 1.4x each could pass the cap otherwise.
  const s = setup({ cap: 1 });
  const api = await fake(t, { 'POST /v1beta/interactions': () => [200, { id: 'int-vid-1', status: 'in_progress' }] });
  const V = (batch) => ['submit', '--batch', batch, '--kind', 'video', '--prompt', `waves ${batch}`, '--seconds', '5'];
  const a = await approved(s, api, V('clip-a'));
  assert.equal(a.dry.needUsd, 0.53, '$0.35 x 1.5, up to the cent');
  assert.equal((await gen(s, a.paid, { base: api.url })).json.submitted[0].state, 'running');
  const b = await approved(s, api, V('clip-b'));
  assert.equal(b.dry.budget.spentUsd, 0.53, 'the running video is held at $0.525');
  assert.equal(b.dry.overBudget, true);
  const r = await gen(s, b.paid, { base: api.url });
  assert.equal(r.code, 4, r.out);
  assert.match(r.json.refused, /^over budget: pics has spent or holds \$0\.53 of \$1\.00, and this batch needs up to \$0\.53/);
  assert.equal(api.seen.length, 1, 'video B was not sent');
});

test('a batch that fits its yes and its cap exactly is sent whole: the checks compare unrounded sums', async (t) => {
  // Two videos, est. $0.35 each, $0.525 each with headroom: $1.05 in all. Video 1 still running is held at $0.525;
  // rounded up to $0.53 on one side only, video 2 would be stopped ($0.53 + $0.525 > $1.05).
  for (const [cap, yes, sent] of [[1.05, '1.05', 2], [1.04, '1.05', 0], [10, '1.05', 2], [10, '1.04', 0]]) {
    const s = setup({ cap });
    const api = await fake(t, { 'POST /v1beta/interactions': () => [200, { id: 'int-vid-1', status: 'in_progress' }] });
    const spec = join(s.dir, 'clips.json');
    writeFileSync(spec, JSON.stringify({ batch: 'pair', jobs: ['waves', 'dunes'].map((prompt) => ({ kind: 'video', prompt, params: { durationSeconds: '5' } })) }));
    const dry = (await gen(s, ['submit', '--spec', spec, '--dry-run', '--worker', s.worker], { base: api.url })).json;
    assert.equal(dry.needUsd, 1.05, dry.out);
    const ask = upTo(dry.ask, yes);
    approve(s, ask);
    const r = await gen(s, ['submit', '--spec', spec, '--worker', s.worker, '--approval', questionId(ask)], { base: api.url });
    assert.equal(api.seen.length, sent, `cap ${cap}, yes ${yes}: ${r.out}`);
    assert.equal(r.code, sent ? 0 : 4, `cap ${cap}, yes ${yes}: ${r.out}`);
  }
});

test('status and fetch write a cost they learn to the spend ledger even where the money folder is gone, making it again', async (t) => {
  const s = setup();
  let polls = 0;
  const api = await fake(t, {
    'POST /v1beta/interactions': () => [200, { id: 'int-vid-1', status: 'in_progress' }],
    'GET /v1beta/interactions/int-vid-1': () => (++polls < 2 ? [200, { id: 'int-vid-1', status: 'in_progress' }] : [200, { id: 'int-vid-1', status: 'completed', usage: { total_output_tokens: 28960 }, steps: [{ type: 'model_output', content: [{ type: 'video', mime_type: 'video/mp4', data: MP4.toString('base64') }] }] }]),
  });
  const { paid } = await approved(s, api, ['submit', '--batch', 'teaser', '--kind', 'video', '--prompt', 'waves at dusk', '--seconds', '5']);
  const sub = await gen(s, paid, { base: api.url });
  assert.equal(sub.json.submitted[0].state, 'running', sub.out);
  const id = sub.json.submitted[0].id;
  // The whole onscope data folder is moved away (a new config, a cleanup): the money folder is gone with it.
  renameSync(join(s.config, 'onscope'), join(s.dir, 'onscope-moved'));
  // With no onscope, a dry run shows no budget: no paid submit could follow it.
  assert.equal((await gen(s, ['submit', '--batch', 'other', '--kind', 'image', '--prompt', 'a fox', '--dry-run', '--worker', s.worker], { base: api.url })).json.budget, null);
  assert.ok(!existsSync(join(s.config, 'onscope')), 'a dry run makes no folder');
  const done = await gen(s, ['status', id, '--wait', '5'], { base: api.url });
  assert.equal(done.json.jobs[0].state, 'ready', done.out);
  const ledger = join(s.money, 'spend.jsonl');
  assert.ok(existsSync(ledger), 'status made the money folder again');
  // Read as gen.mjs reads it, a cut line counted.
  const rec = () => {
    const l = openStore(s.money, { name: 'spend.jsonl' });
    assert.equal(l.bad(), 0);
    return l.all().find((r) => r.job === id) ?? {};
  };
  assert.equal(rec().actualUsd, 28960 * 12 / 1e6, 'the actual cost is in the ledger, not only the job store');
  assert.equal(rec().worker, 'pics');
  assert.ok(Date.parse(rec().heldSince) <= Date.now(), 'the submit time a stuck hold is measured from reaches the ledger');
  assert.ok(Date.parse(rec().approvedAt) <= Date.parse(rec().heldSince), 'and its approval time, for a record from before heldSince');
  // fetch after the folder is gone again: its state change reaches the ledger too.
  renameSync(join(s.config, 'onscope'), join(s.dir, 'onscope-moved-2'));
  const f = await gen(s, ['fetch', id], { base: api.url });
  assert.equal(f.json.jobs[0].state, 'fetched', f.out);
  assert.equal(rec().state, 'fetched');
  assert.equal(rec().actualUsd, 28960 * 12 / 1e6);
});

// The job store and the ledger are read at the start and again under the lock, so a submit that ran in between and
// finished is seen. The window is a few microseconds wide, so the ledger is a named pipe: its first read (the start)
// gets nothing, its second (under the lock) gets the job another submit just sent.
test('the ledger is read again under the lock: a job another submit sent meanwhile is not sent twice', { skip: process.platform === 'win32' && 'needs a named pipe (mkfifo)' }, async (t) => {
  const s = setup();
  const api = await fake(t, { 'POST /v1beta/interactions': imageReply });
  const { dry, paid } = await approved(s, api);
  mkdirSync(s.money, { recursive: true });
  const ledger = join(s.money, 'spend.jsonl');
  execFileSync('mkfifo', [ledger]);
  const job = dry.jobs[0];
  const sentLine = `${JSON.stringify({ id: `pics:${job.id}`, worker: 'pics', job: job.id, estUsd: 0.06, state: 'running', sent: true })}\n`;
  const run = gen(s, paid, { base: api.url });
  // A feed waits for a reader at most 15 s: a run that skips the second read never comes, and the test fails, not hangs.
  const feed = async (text) => {
    let timer;
    const late = new Promise((_, no) => (timer = setTimeout(() => no(new Error('the run did not read the ledger again')), 15000)));
    try {
      await Promise.race([writeFile(ledger, text), late]);
    } finally {
      clearTimeout(timer);
    }
  };
  // The second feed may open only after the run's first read reached its end: a writer that opens while that read is
  // still open is read by it (the sent line would be taken as the start's read, and the read under the lock would then
  // wait for a writer for ever). The run takes the lock after its first read and before its second, so the lock file
  // is the end condition (a fixed sleep would race the same way under load).
  const lockFile = join(s.money, 'locks', 'pics.lock');
  let ended;
  run.then((r) => (ended = r));
  const firstReadDone = async () => {
    const until = Date.now() + 15000;
    while (!existsSync(lockFile)) {
      if (ended) throw new Error(`the run ended without waiting on the ledger again:${ended.out}${ended.err}`);
      if (Date.now() > until) throw new Error('the run never took the lock');
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  try {
    await feed(''); // the start's read: nothing sent yet
    await firstReadDone();
    await feed(sentLine); // the read under the lock: sent meanwhile
  } finally {
    // A reader held open to the end (it never reads): it frees a blocked open for writing, and a write of a run that
    // skipped the second read fits the pipe instead of blocking, so neither this test nor that run can hang.
    openSync(ledger, constants.O_RDONLY | constants.O_NONBLOCK);
  }
  const r = await run;
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.json.sent, /every job of this batch is submitted already/);
  assert.equal(api.seen.length, 0, 'the job was sent already: no second payment');
});

// #1033 batch R follow-ups of #1038.
const ledgerLine = (rec) => `${JSON.stringify({ id: `${rec.worker}:${rec.job}`, ...rec })}\n`;

test('a job cut mid-call (submitting, not costed) holds its estimate x 1.5, like a running one', async (t) => {
  const s = setup({ cap: 1 });
  mkdirSync(s.money, { recursive: true });
  writeFileSync(join(s.money, 'spend.jsonl'), ledgerLine({ worker: 'pics', job: 'cut-1', estUsd: 0.4, state: 'submitting', sent: null }));
  const api = await fake(t, { 'POST /v1beta/interactions': imageReply });
  const dry = (await gen(s, [...IMG, '--dry-run', '--worker', s.worker], { base: api.url })).json;
  assert.equal(dry.budget.spentUsd, 0.6, '$0.40 x 1.5, not its $0.40 estimate');
  assert.equal(dry.budget.leftUsd, 0.4);
});

test('a paid submit with no onscope data folder is refused before any lock, ledger or call', async (t) => {
  const s = setup();
  const api = await fake(t, { 'POST /v1beta/interactions': imageReply });
  const { paid } = await approved(s, api);
  renameSync(join(s.config, 'onscope'), join(s.dir, 'onscope-moved'));
  const r = await gen(s, paid, { base: api.url });
  assert.equal(r.code, 4, r.out + r.err);
  assert.match(r.json.refused, /^not approved: no onscope data folder \(.*\): a paid submit needs onscope/);
  assert.equal(api.seen.length, 0);
  assert.ok(!existsSync(join(s.config, 'onscope')), 'no money folder or lock was made');
});

test('money is shown up to the cent: a real fraction of a cent rounds up, float noise under a millionth does not', async (t) => {
  for (const [est, shown] of [[0.1000004, 0.1], [0.100001, 0.11], [0.004, 0.01], [0, 0]]) {
    const s = setup();
    mkdirSync(s.money, { recursive: true });
    writeFileSync(join(s.money, 'spend.jsonl'), ledgerLine({ worker: 'pics', job: 'old-1', estUsd: est, state: 'fetched', sent: true }));
    const api = await fake(t, {});
    const r = await gen(s, [...IMG, '--dry-run', '--worker', s.worker], { base: api.url });
    assert.equal(r.json.budget.spentUsd, shown, `spent ${est}`);
  }
});

test('a worker under a new name counts the 4xx refusals recorded under another worker for the same job; its own sends stay its own', async (t) => {
  const s = setup();
  const api = await fake(t, { 'POST /v1beta/interactions': imageReply });
  const IMG2 = ['submit', '--spec', join(s.dir, 'two.json')];
  writeFileSync(IMG2[2], JSON.stringify({ batch: 'duo', jobs: ['a fox', 'a hare'].map((prompt) => ({ kind: 'image', prompt })) }));
  const dry = (await gen(s, [...IMG2, '--dry-run'], { base: api.url })).json;
  const [refused, sent] = dry.jobs.map((j) => j.id);
  // Worker pics was refused twice on job 1 and sent job 2, in another assets root (only the ledger holds them).
  mkdirSync(s.money, { recursive: true });
  writeFileSync(join(s.money, 'spend.jsonl'), ledgerLine({ worker: 'pics', job: refused, estUsd: 0.04, state: 'failed', sent: false, refused: 2 }) + ledgerLine({ worker: 'pics', job: sent, estUsd: 0.04, actualUsd: 0.04, state: 'fetched', sent: true }));
  approve(s, dry.ask, { worker: 'pics-two' });
  const r = await gen(s, [...IMG2, '--worker', 'pics-two', '--approval', questionId(dry.ask)], { base: api.url });
  assert.equal(r.code, 0, r.out + r.err);
  assert.equal(api.seen.length, 1, 'job 1 is not sent a third time; job 2 (another worker sent it) is');
  assert.equal(api.seen[0].body.input[0].text, 'a hare');
  assert.match(r.json.jobs[0].state, /^refused 2 times/);
  assert.equal(r.json.submitted[0].id, sent);
});

test("a 4xx under a new worker name adds to the other name's count: one refusal there and one here make the job final", async (t) => {
  const s = setup();
  const api = await fake(t, { 'POST /v1beta/interactions': () => [400, { error: { message: 'no' } }] });
  const dry = (await gen(s, [...IMG, '--dry-run'], { base: api.url })).json;
  const id = dry.jobs[0].id;
  mkdirSync(s.money, { recursive: true });
  writeFileSync(join(s.money, 'spend.jsonl'), ledgerLine({ worker: 'pics', job: id, estUsd: 0.06, state: 'failed', sent: false, refused: 1 }));
  approve(s, dry.ask, { worker: 'pics-two' });
  const paid = [...IMG, '--worker', 'pics-two', '--approval', questionId(dry.ask)];
  const first = await gen(s, paid, { base: api.url });
  assert.equal(first.code, 1, first.out + first.err);
  assert.match(first.json.stopped, new RegExp(`refused 2 times \\(4xx\\), so ${id} is failed for good`));
  const rec = openStore(s.money, { name: 'spend.jsonl' }).get(`pics-two:${id}`);
  assert.equal(rec.refused, 2, 'the new name starts from the 1 recorded under pics');
  const again = await gen(s, paid, { base: api.url, assets: join(s.dir, 'other-root') });
  assert.equal(again.code, 1, again.out);
  assert.equal(api.seen.length, 1, 'never sent a third time');
});

test('status and cost name a job held over an hour (submitting or running) with its held USD and what to do; the hold is unchanged', async (t) => {
  const s = setup();
  const old = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
  const recent = new Date(Date.now() - 60 * 1000).toISOString();
  const store = join(s.assets, 'example-app', 'jobs.jsonl');
  mkdirSync(dirname(store), { recursive: true });
  const job = (id, state, at, more = {}) => JSON.stringify({ id, batch: 'clips', kind: 'video', provider: 'gemini', worker: 'pics', estUsd: 0.4, state, sent: state === 'running' ? true : null, at, ...more });
  writeFileSync(store, [
    job('clips-aaaaaa-1', 'submitting', old),
    job('clips-aaaaaa-2', 'running', old, { providerId: 'p-2' }),
    job('clips-aaaaaa-3', 'running', recent, { providerId: 'p-3' }), // under an hour
    job('clips-aaaaaa-4', 'ready', old, { actualUsd: 0.4 }),
    job('clips-aaaaaa-5', 'running', old, { providerId: 'p-5', actualUsd: 0.4 }), // costed: holds no headroom
    // Sent two hours ago, written a minute ago by a failed poll (and again by this status): still stuck.
    job('clips-aaaaaa-6', 'running', recent, { providerId: 'p-6', heldSince: old, lastPollError: 'timeout' }),
    // From before heldSince: measured from its approval, not its last write.
    job('clips-aaaaaa-7', 'running', recent, { providerId: 'p-7', approvedAt: old }),
    // Done here, but held under another assets root by the ledger: the local record does not hide that hold.
    job('clips-aaaaaa-8', 'failed', old, { sent: true, actualUsd: 0 }),
  ].join('\n') + '\n');
  mkdirSync(s.money, { recursive: true });
  // Held in the ledger only (another assets root): cost --worker names it too.
  writeFileSync(join(s.money, 'spend.jsonl'), ledgerLine({ worker: 'pics', job: 'elsewhere-1', estUsd: 0.2, state: 'submitting', sent: null, at: old }) + ledgerLine({ worker: 'pics', job: 'no-time-1', estUsd: 0.1, state: 'submitting', sent: null }) + ledgerLine({ worker: 'pics', job: 'clips-aaaaaa-8', estUsd: 0.2, state: 'submitting', sent: null, at: old }));
  const running = (id) => () => [200, { id, status: 'in_progress' }];
  const api = await fake(t, Object.fromEntries(['p-2', 'p-3', 'p-5', 'p-6', 'p-7'].map((id) => [`GET /v1beta/interactions/${id}`, running(id)])));
  const st = await gen(s, ['status'], { base: api.url });
  assert.equal(st.code, 0, st.out + st.err);
  assert.deepEqual(st.json.stuck.map((j) => [j.id, j.state, j.heldUsd]), [['clips-aaaaaa-1', 'submitting', 0.6], ['clips-aaaaaa-2', 'running', 0.6], ['clips-aaaaaa-6', 'running', 0.6], ['clips-aaaaaa-7', 'running', 0.6]]);
  assert.match(st.json.stuck[0].next, /cut mid-call.*ask the owner/);
  assert.match(st.json.stuck[1].next, /status clips-aaaaaa-2 --wait 600/);
  assert.equal(st.json.stuck[2].since, old);
  const c = await gen(s, ['cost', '--worker', 'pics'], { base: api.url });
  assert.equal(c.code, 0, c.out + c.err);
  assert.deepEqual(c.json.stuck.map((j) => j.id), ['clips-aaaaaa-1', 'clips-aaaaaa-2', 'clips-aaaaaa-6', 'clips-aaaaaa-7', 'elsewhere-1', 'no-time-1', 'clips-aaaaaa-8']);
  const [elsewhere, noTime] = c.json.stuck.slice(4);
  assert.equal(elsewhere.heldUsd, 0.3);
  assert.match(elsewhere.next, /another repo or assets root.*run status elsewhere-1 there/, 'not a status command that fails here');
  assert.equal(noTime.since, null, 'a time that does not parse is named, its age unknown');
  // The ledger holds elsewhere-1, no-time-1, job 8 and job 6 (status wrote it when its poll worked again), each still at its
  // estimate x 1.5.
  assert.equal(c.json.budget.spentUsd, 1.35, 'nothing released: $0.20, $0.10, $0.20 and $0.40, each x 1.5');
  // Nothing held long: no stuck list at all.
  const none = await gen(s, ['cost', '--batch', 'nope'], { base: api.url });
  assert.equal(none.json.stuck, undefined);
});

test('a future heldSince (a wrong clock) is listed as stuck with an unknown age, not hidden', async (t) => {
  const s = setup();
  const future = new Date(Date.now() + 5 * 3600 * 1000).toISOString();
  mkdirSync(s.money, { recursive: true });
  writeFileSync(join(s.money, 'spend.jsonl'), ledgerLine({ worker: 'pics', job: 'future-1', estUsd: 0.2, state: 'submitting', sent: null, heldSince: future }) + ledgerLine({ worker: 'pics', job: 'now-1', estUsd: 0.2, state: 'submitting', sent: null, heldSince: new Date().toISOString() }));
  const api = await fake(t, {});
  const c = await gen(s, ['cost', '--worker', 'pics'], { base: api.url });
  assert.deepEqual(c.json.stuck.map((j) => [j.id, j.since]), [['future-1', null]]);
});

test('cost --worker lists a hold held elsewhere only for that worker, and not when a batch or ids narrow it', async (t) => {
  const s = setup();
  const old = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
  mkdirSync(s.money, { recursive: true });
  writeFileSync(join(s.money, 'spend.jsonl'), ledgerLine({ worker: 'pics', job: 'mine-1', estUsd: 0.2, state: 'submitting', sent: null, at: old }) + ledgerLine({ worker: 'other', job: 'theirs-1', estUsd: 0.2, state: 'submitting', sent: null, at: old }));
  const api = await fake(t, {});
  const ids = async (args) => ((await gen(s, args, { base: api.url })).json.stuck ?? []).map((j) => j.id);
  assert.deepEqual(await ids(['cost', '--worker', 'pics']), ['mine-1']);
  assert.deepEqual(await ids(['cost', '--worker', 'other']), ['theirs-1']);
  assert.deepEqual(await ids(['cost']), [], 'no --worker: only this repo\'s jobs');
  assert.deepEqual(await ids(['cost', '--worker', 'pics', '--batch', 'nope']), [], 'a batch narrows to its own jobs');
});

test('a hold of a fraction of a cent x 1.5 is counted up to the cent', async (t) => {
  const s = setup();
  mkdirSync(s.money, { recursive: true });
  writeFileSync(join(s.money, 'spend.jsonl'), ledgerLine({ worker: 'pics', job: 'tiny-1', estUsd: 0.0033, state: 'submitting', sent: null }));
  const api = await fake(t, {});
  const r = await gen(s, [...IMG, '--dry-run', '--worker', s.worker], { base: api.url });
  assert.equal(r.json.budget.spentUsd, 0.01, '$0.0033 x 1.5 = $0.00495, up to the cent');
});

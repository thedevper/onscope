// plugins/media/scripts/gen.mjs end to end against a fake Gemini API on 127.0.0.1: no network, no real key, no paid
// call. The money gate reads a throwaway onscope approvals record (CLAUDE_CONFIG_DIR) the way the master writes it.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { ROOT, tempDir } from '../helpers.mjs';
import { questionId } from '../../plugins/media/scripts/lib/approval.mjs';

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
    let out = '';
    let err = '';
    p.stdout.on('data', (c) => (out += c));
    p.stderr.on('data', (c) => (err += c));
    p.on('close', (code) => {
      let json;
      try {
        json = JSON.parse(out);
      } catch {}
      done({ code, json, out, err });
    });
  });
}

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
  assert.match(r.json.ask, /^\[อนุมัติ\] media batch hero \([0-9a-f]{12}\): 1 job, est\. \$0\.06 \[สร้าง \| ไม่สร้าง\]$/);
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
  const cheap = ask.replace('$0.06', '$0.01');
  approve(s, cheap);
  const c = await gen(s, [...IMG, '--worker', s.worker, '--approval', questionId(cheap)], { base: api.url });
  assert.equal(c.code, 4);
  assert.match(c.json.refused, /approved \$0\.01, under this submit's estimate \$0\.06/);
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
  assert.match(r.json.refused, /^over budget: pics has spent \$0\.05 of \$0\.10, and this batch is est\. \$0\.06/);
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
  approve(s, dry.ask);
  const first = await gen(s, ['submit', '--spec', spec, '--worker', s.worker, '--approval', questionId(dry.ask)], { base: api.url });
  assert.equal(api.seen.length, 1, 'job 2 is never sent once job 1 alone cost more than the yes');
  assert.match(first.json.stopped, /^a-[0-9a-f]{8} approved \$0\.12 and \$0\.30 of it is spent: job trio-[0-9a-f]{6}-2 \(est\. \$0\.04\) and the 1 after it were not sent/);
  assert.equal(first.code, 1, 'a stopped batch is an error');
  // The rest (jobs 2 and 3, est. $0.08) under the same yes: $0.30 is already past $0.12.
  const rest = await gen(s, ['submit', '--spec', spec, '--worker', s.worker, '--approval', questionId(dry.ask)], { base: api.url });
  assert.equal(rest.code, 4, rest.out);
  assert.match(rest.json.refused, /approved \$0\.12; \$0\.30 of it is spent and this needs \$0\.08 more: ask again/);
  // The same yes from another repo or another assets root finds the same spend.
  for (const where of [{ repo: 'other-app' }, { assets: join(s.dir, 'other-root') }, { assets: null, env: { MEDIA_ASSETS_DIR: join(s.dir, 'third-root') } }]) {
    const r = await gen(s, ['submit', '--spec', spec, '--worker', s.worker, '--approval', questionId(dry.ask)], { base: api.url, ...where });
    assert.equal(r.code, 4, r.out);
    assert.match(r.json.refused, /\$0\.30 of it is spent/);
  }
  assert.equal(api.seen.length, 1);
});

test('a batch whose actual cost runs past the cap stops there, even with room left in the yes', async (t) => {
  const s = setup({ cap: 0.4 });
  const api = await fake(t, { 'POST /v1beta/interactions': () => [200, { ...imageReply()[1], usage: { total_output_tokens: 10000 } }] }); // $0.30 each
  const spec = join(s.dir, 'shots.json');
  writeFileSync(spec, JSON.stringify({ batch: 'trio', jobs: ['a fox', 'a hare', 'an owl'].map((prompt) => ({ kind: 'image', prompt })) }));
  const dry = (await gen(s, ['submit', '--spec', spec, '--dry-run'], { base: api.url })).json;
  const generous = dry.ask.replace('est. $0.12', 'est. $1.00'); // the owner approved more than the estimate
  approve(s, generous);
  const r = await gen(s, ['submit', '--spec', spec, '--worker', s.worker, '--approval', questionId(generous)], { base: api.url });
  assert.equal(api.seen.length, 2, 'job 3 would pass the $0.40 cap after $0.60 spent');
  assert.match(r.json.stopped, /^pics has spent \$0\.60 of its \$0\.40 cap: job trio-[0-9a-f]{6}-3 \(est\. \$0\.04\) and the 0 after it were not sent/);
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

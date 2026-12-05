#!/usr/bin/env node
// gen.mjs: make images and short videos through a provider's API, as durable jobs behind a money gate.
//   submit  (--spec <file.json> | --batch <name> --kind image|video --prompt "<text>" [--model m] [--aspect r]
//           [--size 1K|2K|4K] [--seconds n] [--resolution 720p]) [--dry-run] --worker <name> --approval <a-id>
//   status  [<id>…] [--batch <name>] [--wait <seconds>]   polls running jobs
//   fetch   [<id>…] [--batch <name>]                       saves the files and adds them to the manifest
//   cost    [--batch <name>] [--worker <name>]             spend so far against the budget cap
//   sheet   --batch <name>                                 an HTML contact sheet of the batch, next to its files
// Common: --root <repo> (default .), --assets <dir> (MEDIA_ASSETS_DIR, default ~/media-assets), --repo <name>,
// --manifest <path in the repo> (default media/manifest.json), --provider gemini.
// Every command prints one JSON object. Exit 0 ok, 1 error, 2 usage, 3 no API key, 4 refused by the money gate.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { ADAPTERS } from './adapters/index.mjs';
import { askText, checkApproval, onscopeData } from './lib/approval.mjs';
import { call as httpCall } from './lib/http.mjs';
import { missingKey, readKey, scrubber } from './lib/key.mjs';
import { charged, openStore } from './lib/store.mjs';

const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const DEFAULT_CAP_USD = 5;
let scrub = (s) => s;

class Exit extends Error {
  constructor(code, body) {
    super(body.error ?? body.refused ?? 'exit');
    this.code = code;
    this.body = body;
  }
}
const say = (obj) => process.stdout.write(`${scrub(JSON.stringify(obj, null, 2))}\n`);
const cents = (usd) => Math.ceil(Math.round(usd * 1e6) / 1e4) / 100; // up to the cent, past float noise
const home = () => process.env.HOME || homedir();
const tilde = (p) => (p === home() || p.startsWith(home() + sep) ? `~${p.slice(home().length)}` : p);

const { values: o, positionals } = (() => {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        root: { type: 'string', default: '.' }, assets: { type: 'string' }, repo: { type: 'string' }, manifest: { type: 'string', default: 'media/manifest.json' },
        provider: { type: 'string', default: 'gemini' }, spec: { type: 'string' }, batch: { type: 'string' }, kind: { type: 'string' }, prompt: { type: 'string' },
        model: { type: 'string' }, aspect: { type: 'string' }, size: { type: 'string' }, seconds: { type: 'string' }, resolution: { type: 'string' }, mime: { type: 'string' },
        'dry-run': { type: 'boolean' }, worker: { type: 'string' }, approval: { type: 'string' }, wait: { type: 'string' },
      },
    });
  } catch (e) {
    say({ error: e.message });
    process.exit(2);
  }
})();
const [cmd, ...ids] = positionals;

// Where things live: the repo (for its name and the manifest), the assets folder outside git, the job store in it.
function places() {
  const root = resolve(o.root);
  const g = spawnSync('git', ['-C', root, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir'], { encoding: 'utf8' });
  const [top, common] = g.status === 0 ? g.stdout.trim().split('\n') : [];
  // A linked worktree's common dir is the main clone's .git, so every worktree of a repo shares one assets folder.
  // A folder name as a plain name: my_app and site.io become my-app and site-io.
  const raw = o.repo ?? (common ? basename(basename(common) === '.git' ? dirname(common) : common).replace(/\.git$/, '') : null);
  const repo = raw && raw.toLowerCase().replace(/[^a-z0-9-]+/g, '-');
  if (!repo || !NAME.test(repo)) throw new Exit(2, { error: repo ? `repo name ${repo} is not a plain name: pass --repo <name>` : 'not in a git repo: pass --repo <name>' });
  const asked = o.assets ?? process.env.MEDIA_ASSETS_DIR;
  if (asked !== undefined && !asked.trim()) throw new Exit(2, { error: 'an empty --assets or MEDIA_ASSETS_DIR would make the working folder the assets root: give a folder or leave it unset' });
  const assetsRoot = resolve(asked ?? join(home(), 'media-assets'));
  const dir = join(assetsRoot, repo.toLowerCase());
  // .native: the OS's own spelling, so /USERS/… on a case-insensitive volume is not taken for another folder.
  const realTop = top && realpathSync.native(top);
  const realDir = (() => {
    let p = dir;
    while (!existsSync(p)) p = dirname(p);
    return join(realpathSync.native(p), relative(p, dir));
  })();
  if (realTop && (realDir === realTop || realDir.startsWith(realTop + sep))) throw new Exit(2, { error: `the assets folder ${dir} is inside the git repo: outputs stay outside git, so pass --assets elsewhere` });
  if (isAbsolute(o.manifest) || o.manifest.split(/[\\/]/).includes('..')) throw new Exit(2, { error: '--manifest is a path inside the repo' });
  const p = { root: top ?? root, repo, assetsRoot, dir, store: openStore(dir, { clean: (s) => scrub(s) }), manifest: join(top ?? root, o.manifest) };
  // The money side lives in onscope's data folder, never under the assets root: a new --assets must not reset the cap,
  // forget what was sent or let one approval pay again. Null without onscope (no paid submit runs then).
  const { data } = onscopeData();
  p.money = data ? { dir: join(data, 'media'), ledger: openStore(join(data, 'media'), { name: 'spend.jsonl', clean: (s) => scrub(s) }) } : null;
  // A job's change goes to its store, and its money fields (keyed by worker and job id) to the ledger.
  p.put = (id, fields) => {
    const job = p.store.put(id, fields);
    if (p.money && job.worker) p.money.ledger.put(`${job.worker}:${id}`, { worker: job.worker, job: id, approvalId: job.approvalId, estUsd: job.estUsd, actualUsd: job.actualUsd, sent: job.sent, state: job.state });
    return job;
  };
  return p;
}

function adapter() {
  const a = ADAPTERS[o.provider];
  if (!a) throw new Exit(2, { error: `no provider ${o.provider}: known ${Object.keys(ADAPTERS).join(', ')}` });
  return a;
}

// A job's own provider (a job keeps the provider it was sent to, whatever --provider says now).
const adapterFor = (job) => ADAPTERS[job.provider] ?? adapter();

// The key and a call bound to it, read only when a command needs the provider; one per provider per run.
const clients = new Map();
function client(a) {
  if (!clients.has(a.name)) clients.set(a.name, connect(a));
  return clients.get(a.name);
}
function connect(a) {
  const key = readKey(a.key);
  if (!key) throw new Exit(3, { error: missingKey(a.key) });
  scrub = scrubber(key);
  const base = a.base();
  const origin = new URL(base).origin;
  const call = ({ path, url, ...rest }) => httpCall({ url: url ?? base + path, key, keyHeader: a.keyHeader, origin, ...rest });
  return { call, base };
}

// What the ledger holds as spent: by a worker, or under one approval, across every repo and assets root.
const spentBy = (p, keep) => (p.money ? p.money.ledger.all().filter(keep).reduce((s, j) => s + charged(j), 0) : 0);

// The worker's cap (onscope data folder, media/budget.json) and what it has spent; null without onscope.
function budget(p, worker) {
  if (!p.money) return null;
  let cfg = {};
  const file = join(p.money.dir, 'budget.json');
  if (existsSync(file)) {
    try {
      cfg = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      throw new Exit(1, { error: `${tilde(file)} is not JSON` });
    }
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) throw new Exit(1, { error: `${tilde(file)} is not a JSON object` });
    // A list or any other shape would read as "no cap for this worker" and fall back to the default: refused instead.
    if (cfg.workers !== undefined && (!cfg.workers || typeof cfg.workers !== 'object' || Array.isArray(cfg.workers))) throw new Exit(1, { error: `${tilde(file)}: "workers" is not an object of worker name to USD` });
  }
  const cap = Number(cfg.workers?.[worker] ?? cfg.defaultUsd ?? DEFAULT_CAP_USD);
  if (!Number.isFinite(cap) || cap < 0) throw new Exit(1, { error: `${tilde(file)}: the cap for ${worker} is not a number of USD` });
  const spent = spentBy(p, (j) => j.worker === worker);
  return { worker, capUsd: cap, spentUsd: cents(spent), leftUsd: cents(Math.max(0, cap - spent)), file: tilde(file) };
}

function readSpec() {
  if (o.spec) {
    let s;
    try {
      s = JSON.parse(readFileSync(o.spec, 'utf8'));
    } catch (e) {
      throw new Exit(2, { error: `--spec ${o.spec}: ${e.message}` });
    }
    if (!Array.isArray(s?.jobs) || !s.jobs.length || s.jobs.length > 50) throw new Exit(2, { error: 'a spec holds { "batch": "<name>", "jobs": [1 to 50 jobs] }' });
    return { batch: o.batch ?? s.batch, jobs: s.jobs };
  }
  const params = Object.fromEntries(Object.entries({ aspectRatio: o.aspect, imageSize: o.size, durationSeconds: o.seconds, resolution: o.resolution, mimeType: o.mime }).filter(([, v]) => v !== undefined));
  return { batch: o.batch, jobs: [{ kind: o.kind, prompt: o.prompt, model: o.model, params }] };
}

// Writes a finished output under the assets folder (whole or not at all) and returns the job's file fields.
function save(p, a, job, data, mime) {
  mkdirSync(p.dir, { recursive: true, mode: 0o700 });
  const file = `${job.id}.${a.ext(mime)}`;
  const tmp = join(p.dir, `.${file}.${process.pid}.tmp`);
  writeFileSync(tmp, data, { mode: 0o600 });
  renameSync(tmp, join(p.dir, file));
  return { file, mime, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') };
}

// What a provider answer does to the job record.
function apply(p, a, job, r) {
  const base = { state: r.state, providerId: r.providerId, sent: true, lastPollError: null };
  if (r.state === 'running') return p.put(job.id, base);
  if (r.state === 'failed') return p.put(job.id, { ...base, error: r.error ?? 'failed' });
  const cost = r.actualUsd === undefined ? { actualUsd: job.estUsd, actualFrom: 'estimate: the reply carries no usage' } : { actualUsd: r.actualUsd, actualFrom: 'usage' };
  const out = r.output.data ? save(p, a, job, r.output.data, r.output.mime) : { uri: r.output.uri, mime: r.output.mime };
  return p.put(job.id, { ...base, ...cost, ...out });
}

const view = (j) => ({ id: j.id, batch: j.batch, kind: j.kind, model: j.model, state: j.state, estUsd: j.estUsd, actualUsd: j.actualUsd, file: j.file, error: j.error });

// One paid submit at a time per worker, across repos: two at once would both see a job as unsent, or both fit under the
// cap, and both pay. The lock holds the pid from its first byte (a whole file linked into place, never an empty one);
// a lock whose process is gone (a crash) is taken over. Limit: two submits that both find the same dead lock at the
// same moment can both take it over.
function lock(root, worker) {
  const dir = join(root, 'locks');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const f = join(dir, `${worker}.lock`);
  const tmp = join(dir, `.${worker}.${process.pid}.tmp`);
  writeFileSync(tmp, String(process.pid), { mode: 0o600 });
  process.on('exit', () => rmSync(tmp, { force: true }));
  for (let i = 0; i < 2; i++) {
    try {
      linkSync(tmp, f);
      process.on('exit', () => rmSync(f, { force: true }));
      return;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    const pid = Number(readFileSync(f, 'utf8'));
    let alive = false;
    try {
      alive = pid > 0 && process.kill(pid, 0);
    } catch (e) {
      alive = e.code === 'EPERM';
    }
    if (alive) throw new Exit(1, { error: `another submit of ${worker} (pid ${pid}) is sending jobs: wait for it to end` });
    rmSync(f, { force: true });
  }
  throw new Exit(1, { error: 'could not take the submit lock' });
}

async function submit() {
  const p = places();
  if (!o['dry-run']) {
    if (!o.worker || !NAME.test(o.worker)) throw new Exit(4, { refused: 'no --worker <name>: the approval and the budget are per worker' });
    if (!p.money) throw new Exit(4, { refused: `not approved: ${onscopeData().why}` });
    lock(p.money.dir, o.worker);
    // Read again under the lock.
    p.store = openStore(p.dir, { clean: (s) => scrub(s) });
    p.money.ledger = openStore(p.money.dir, { name: 'spend.jsonl', clean: (s) => scrub(s) });
    // A ledger that cannot be read in full would count a cut or noisy line as $0 and "never sent": no paid call then.
    const num = (v) => typeof v === 'number' && Number.isFinite(v);
    const odd = p.money.ledger.all().filter((j) => !num(j.estUsd) || (j.actualUsd != null && !num(j.actualUsd))).length;
    if (p.money.ledger.bad() || odd) throw new Exit(1, { error: `${tilde(p.money.ledger.file)} has ${p.money.ledger.bad()} unreadable line(s) and ${odd} job(s) without a number cost: no paid call until the owner repairs it (the spend it holds cannot be counted)` });
  }
  const a = adapter();
  const spec = readSpec();
  if (!NAME.test(spec.batch ?? '')) throw new Exit(2, { error: '--batch <name>: lowercase letters, digits and dashes, at most 40' });
  let jobs;
  try {
    jobs = spec.jobs.map((j) => a.normalize(j ?? {}));
  } catch (e) {
    throw new Exit(2, { error: e.message });
  }
  const hash = createHash('sha256').update(JSON.stringify({ provider: a.name, batch: spec.batch, jobs })).digest('hex').slice(0, 12);
  const all = jobs.map((j, i) => ({ ...j, id: `${spec.batch}-${hash.slice(0, 6)}-${i + 1}`, estUsd: cents(a.estimate(j)) }));
  // A job the provider refused before any work (a 4xx: sent false) may be sent again; any other recorded job is not,
  // in this assets folder or (the ledger) under any other.
  const sentOnce = (j) => !(j.state === 'failed' && j.sent === false);
  const known = new Set([...p.store.all().filter(sentOnce).map((j) => j.id), ...(p.money && o.worker ? p.money.ledger.all().filter((j) => j.worker === o.worker && sentOnce(j)).map((j) => j.job) : [])]);
  const pending = all.filter((j) => !known.has(j.id));
  const estUsd = cents(pending.reduce((s, j) => s + j.estUsd, 0));
  const ask = askText({ batch: spec.batch, hash, jobs: pending.length, usd: estUsd });
  const plan = { batch: spec.batch, hash, provider: a.name, jobs: all.map((j) => ({ ...view(j), prompt: j.prompt, params: j.params, state: known.has(j.id) ? 'already submitted' : 'to send' })), estUsd, ask };
  const cap = o.worker ? budget(p, o.worker) : null;
  const over = cap && cap.spentUsd + estUsd > cap.capUsd + 1e-9;
  if (o['dry-run']) return say({ dryRun: true, sent: 'nothing', ...plan, budget: cap, overBudget: !!over, next: pending.length ? 'ask the owner: put the ask line in your thread\'s waiting_on_owner as is; after worker.mjs --approved prints APPROVED, run the same submit with --worker <you> --approval <its a- id>' : 'every job of this batch is submitted already: run status' });
  if (!pending.length) return say({ ...plan, sent: 'nothing: every job of this batch is submitted already' });
  if (over) throw new Exit(4, { refused: `over budget: ${o.worker} has spent $${cap.spentUsd.toFixed(2)} of $${cap.capUsd.toFixed(2)}, and this batch is est. $${estUsd.toFixed(2)}. Raising the cap in ${cap.file} is the owner's [อนุมัติ]`, budget: cap, estUsd });
  const proof = await checkApproval({ worker: o.worker, id: o.approval, batch: spec.batch, hash, estUsd });
  if (!proof.ok) throw new Exit(4, { refused: `not approved: ${proof.why}`, ask, estUsd });
  const usedUnder = () => spentBy(p, (j) => j.approvalId === o.approval);
  if (usedUnder() + estUsd > proof.approvedUsd + 1e-9) throw new Exit(4, { refused: `${o.approval} approved $${proof.approvedUsd.toFixed(2)}; $${cents(usedUnder()).toFixed(2)} of it is spent and this needs $${estUsd.toFixed(2)} more: ask again`, ask, estUsd });
  const ctx = client(a);
  const done = [];
  for (const [n, j] of pending.entries()) {
    // Before every job, from what the jobs before it really cost: a batch whose actual cost ran past the yes or the
    // cap stops there, the rest unsent.
    const used = usedUnder();
    const now = budget(p, o.worker);
    const why = used + j.estUsd > proof.approvedUsd + 1e-9 ? `${o.approval} approved $${proof.approvedUsd.toFixed(2)} and $${cents(used).toFixed(2)} of it is spent` : now.spentUsd + j.estUsd > now.capUsd + 1e-9 ? `${o.worker} has spent $${now.spentUsd.toFixed(2)} of its $${now.capUsd.toFixed(2)} cap` : null;
    if (why) {
      process.exitCode = 1;
      return say({ ...plan, submitted: done, budget: now, stopped: `${why}: job ${j.id} (est. $${j.estUsd.toFixed(2)}) and the ${pending.length - n - 1} after it were not sent; ask the owner again for the rest` });
    }
    // Written before the call: a crash mid-call leaves a 'submitting' job, never a silent resend.
    const job = p.put(j.id, { batch: spec.batch, hash, provider: a.name, worker: o.worker, kind: j.kind, model: j.model, prompt: j.prompt, params: j.params, estUsd: j.estUsd, state: 'submitting', sent: null, error: null, approvalId: o.approval, approvedAt: proof.record.at });
    let answer;
    try {
      answer = await a.submit(job, ctx);
      done.push(view(apply(p, a, job, answer)));
    } catch (e) {
      // A 4xx is the provider refusing the request before any work: nothing billed. An error after an answer came
      // (saving the file) is after the provider made it: billed, and said so.
      const sent = answer ? true : e.status >= 400 && e.status < 500 ? false : undefined;
      const error = answer ? `the provider made it (billed) but it could not be saved: ${e.message}` : e.message;
      done.push(view(p.put(j.id, { state: 'failed', ...(sent !== undefined ? { sent } : {}), providerId: answer?.providerId, error })));
      process.exitCode = 1;
      return say({ ...plan, submitted: done, stopped: `job ${j.id} failed, the rest of the batch was not sent: ${scrub(error)}` });
    }
  }
  say({ ...plan, submitted: done, budget: budget(p, o.worker), next: done.some((j) => j.state === 'running') ? 'run status --batch ' + spec.batch + ' --wait 600 until each is ready, then fetch' : 'run fetch --batch ' + spec.batch });
}

const pick = (p) => {
  const all = p.store.all();
  const set = ids.length ? all.filter((j) => ids.includes(j.id)) : o.batch ? all.filter((j) => j.batch === o.batch) : all;
  const missing = ids.filter((id) => !all.some((j) => j.id === id));
  if (missing.length) throw new Exit(1, { error: `no job ${missing.join(', ')} in ${tilde(p.store.file)}` });
  return set;
};

async function status() {
  const p = places();
  const waitMs = Number(o.wait ?? 0) * 1000;
  const every = Number(process.env.MEDIA_POLL_MS ?? 10000);
  if (!(waitMs >= 0 && waitMs <= 6 * 3600 * 1000)) throw new Exit(2, { error: '--wait is a number of seconds from 0 to 21600' });
  if (!(every >= 1 && every <= 600000)) throw new Exit(2, { error: 'MEDIA_POLL_MS is a number of milliseconds from 1 to 600000' });
  const until = Date.now() + waitMs;
  for (;;) {
    for (const j of pick(p).filter((x) => x.state === 'running')) {
      const ja = adapterFor(j);
      try {
        const r = await ja.poll(j, client(ja));
        // A poll that finds it still running writes nothing, so a long wait does not grow the store.
        if (r.state !== 'running' || r.providerId !== j.providerId || j.lastPollError) apply(p, ja, j, r);
      } catch (e) {
        if (e instanceof Exit) throw e;
        if (scrub(e.message) !== j.lastPollError) p.put(j.id, { lastPollError: e.message });
      }
    }
    const jobs = pick(p);
    if (!jobs.some((j) => j.state === 'running') || Date.now() + every > until) return say({ jobs: jobs.map((j) => ({ ...view(j), lastPollError: j.lastPollError })) });
    await new Promise((r) => setTimeout(r, every));
  }
}

function writeManifest(p, jobs) {
  let m = { v: 1, items: [] };
  if (existsSync(p.manifest)) {
    try {
      m = JSON.parse(readFileSync(p.manifest, 'utf8'));
    } catch {
      throw new Exit(1, { error: `${o.manifest} is not JSON: fix or move it, nothing was added` });
    }
  }
  if (!m || typeof m !== 'object' || Array.isArray(m)) throw new Exit(1, { error: `${o.manifest} is not a JSON object: fix or move it, nothing was added` });
  // Only the folder under the assets root: a path outside the home would put this machine's layout into git.
  m.assets = p.dir.startsWith(home() + sep) ? tilde(p.dir) : `<assets>/${basename(p.dir)}`;
  const items = new Map((m.items ?? []).map((i) => [i.id, i]));
  for (const j of jobs) items.set(j.id, { id: j.id, batch: j.batch, kind: j.kind, provider: j.provider, model: j.model, prompt: j.prompt, params: j.params, file: j.file, mime: j.mime, bytes: j.bytes, sha256: j.sha256, estUsd: j.estUsd, actualUsd: j.actualUsd, approval: j.approvalId, at: j.at });
  m.items = [...items.values()].sort((x, y) => x.id.localeCompare(y.id));
  mkdirSync(dirname(p.manifest), { recursive: true });
  // Whole or not at all: a torn manifest would stop every later fetch.
  const tmp = `${p.manifest}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(m, null, 2)}\n`);
  renameSync(tmp, p.manifest);
}

async function fetchCmd() {
  const p = places();
  const out = [];
  for (const j of pick(p)) {
    if (j.state !== 'ready' && j.state !== 'fetched') {
      out.push({ ...view(j), note: j.state === 'running' ? 'not ready: run status' : 'nothing to fetch' });
      continue;
    }
    if (!j.file || !existsSync(join(p.dir, j.file))) {
      if (!j.uri) {
        out.push({ ...view(j), note: 'the file is gone from the assets folder and the job has no uri to download again' });
        continue;
      }
      const a = adapterFor(j);
      try {
        p.put(j.id, save(p, a, j, await a.download(j, client(a)), j.mime));
      } catch (e) {
        out.push({ ...view(j), note: `download failed: ${scrub(e.message)}` });
        process.exitCode = 1;
        continue;
      }
    }
    out.push(view(p.put(j.id, { state: 'fetched' })));
  }
  const fetched = p.store.all().filter((j) => out.some((x) => x.id === j.id && x.state === 'fetched'));
  if (fetched.length) writeManifest(p, fetched);
  say({ jobs: out, assets: tilde(p.dir), manifest: fetched.length ? o.manifest : null, next: fetched.length ? `look at the files (sheet --batch <name> makes a contact sheet), then commit ${o.manifest}` : undefined });
}

function cost() {
  const p = places();
  const jobs = pick(p).filter((j) => !o.worker || j.worker === o.worker);
  const byState = {};
  for (const j of jobs) byState[j.state] = (byState[j.state] ?? 0) + 1;
  say({ jobs: jobs.length, byState, estUsd: cents(jobs.reduce((s, j) => s + (j.estUsd ?? 0), 0)), chargedUsd: cents(jobs.reduce((s, j) => s + charged(j), 0)), budget: o.worker ? budget(p, o.worker) : undefined, note: 'charged = actual cost where the reply gave usage, else the estimate; spend made outside gen.mjs is not here' });
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
function sheet() {
  const p = places();
  if (!NAME.test(o.batch ?? '')) throw new Exit(2, { error: 'sheet --batch <name>' });
  const jobs = pick(p).filter((j) => j.file);
  const cell = (j) => `<figure>${j.kind === 'video' ? `<video src="${esc(j.file)}" controls muted></video>` : `<img src="${esc(j.file)}" alt="${esc(j.prompt)}">`}<figcaption><b>${esc(j.id)}</b> ${esc(j.model)} $${esc((j.actualUsd ?? j.estUsd)?.toFixed(2))}<br>${esc(j.prompt)}</figcaption></figure>`;
  const html = `<!doctype html><meta charset="utf-8"><title>${esc(o.batch)}</title><style>body{font:14px system-ui;margin:16px}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px}img,video{width:100%}figure{margin:0}</style><h1>${esc(o.batch)}</h1><main>${jobs.map(cell).join('')}</main>\n`;
  mkdirSync(p.dir, { recursive: true, mode: 0o700 });
  const file = join(p.dir, `${o.batch}-sheet.html`);
  writeFileSync(file, html);
  say({ sheet: tilde(file), items: jobs.length });
}

const COMMANDS = { submit, status, fetch: fetchCmd, cost, sheet };
try {
  if (!COMMANDS[cmd]) throw new Exit(2, { error: `usage: gen.mjs ${Object.keys(COMMANDS).join('|')} … (see the header of this file)` });
  await COMMANDS[cmd]();
} catch (e) {
  if (e instanceof Exit) {
    say(e.body);
    process.exit(e.code);
  }
  say({ error: scrub(e?.message ?? String(e)) });
  process.exit(1);
}

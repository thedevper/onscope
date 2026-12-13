// #1109: the master's own paid media batch (a one-off test the owner asked for in the master chat) had no path through
// the money gate: worker.mjs --ask master refused "no worker named master", so gen.mjs submit --worker master had no
// approval id to pass. The master records the owner's own press under the name master, and gen.mjs's checkApproval
// takes it with the same checks as a worker's (batch hash, up to, the hour, the owner's allow).
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { askText, checkApproval, questionId } from '../../plugins/media/scripts/lib/approval.mjs';
import { approvals, peerReady, pressRows, resumes, run, setup } from '../lib/worker-fixture.mjs';

const HASH = 'abcdef012345';
const ASK = askText({ batch: 'smoke', hash: HASH, jobs: 1, usd: 0.04, upToUsd: 0.05 });
const LABELS = ['สร้าง', 'ไม่สร้าง'];

function master() {
  const s = setup();
  const dir = join(s.cfg, 'projects', '-master-desk');
  mkdirSync(dir, { recursive: true });
  const say = (rows) => writeFileSync(join(dir, 'master-sid.jsonl'), `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`);
  const records = () => { try { return readFileSync(join(s.data, 'approvals.jsonl'), 'utf8').trim().split('\n').map(JSON.parse); } catch { return []; } };
  process.env.CLAUDE_CONFIG_DIR = s.cfg;
  const gate = (o = {}) => checkApproval({ worker: 'master', id, batch: 'smoke', hash: HASH, needUsd: 0.05, ...o });
  const id = questionId(ASK);
  return { s, say, records, gate, id };
}

test('#1109 the master asks its own media batch question, records the owner\'s press, and gen.mjs\'s gate passes it', () => {
  const { s, say, records, gate, id } = master();
  const ask = run(s, ['--ask', 'master', ASK]);
  assert.equal(ask.code, 0, ask.stderr);
  assert.match(ask.stdout, new RegExp(`^master ${id} question ${ASK.replace(/[[\]().$|]/g, '\\$&')}$`, 'm'));
  assert.match(run(s, ['--pending']).stdout, new RegExp(`^master ${id} question `, 'm'), '--pending lists the master\'s own question');
  assert.equal(gate().ok, false, 'asked, not answered: no approval yet');

  // No press yet, or only a peer's "อนุมัติ": refused, nothing recorded.
  say([peerReady()]);
  const refused = run(s, ['--approve', 'master', id, 'allow', 'สร้าง']);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /not approved/);
  assert.deepEqual(records(), []);

  // The owner's press in the master's own AskUserQuestion that holds the id.
  say(pressRows(`master (${id}): media batch smoke, est. $0.04, up to $0.05`, 'สร้าง', { labels: LABELS }));
  const ok = run(s, ['--approve', 'master', id, 'allow', 'สร้าง']);
  assert.equal(ok.code, 0, ok.stderr);
  assert.match(ok.stdout, /recorded/);
  const [rec] = records();
  assert.deepEqual([rec.worker, rec.id, rec.what, rec.decision, rec.by, rec.choice], ['master', id, ASK, 'allow', 'owner', 'สร้าง']);
  assert.deepEqual(resumes(s), [], 'nobody to wake: the master is the one who asked');

  const proof = gate();
  assert.equal(proof.ok, true, proof.why);
  assert.equal(proof.approvedUsd, 0.05);
  // The same checks as a worker's: another batch hash, more than the yes allows, another name, after the hour.
  assert.match(gate({ hash: '000000000000' }).why, /the batch changed/);
  assert.match(gate({ needUsd: 0.06 }).why, /under this submit's need/);
  assert.match(gate({ worker: 'refund' }).why, /no recorded answer of the owner for refund/);
  assert.match(gate({ now: Date.now() + 61 * 60_000 }).why, /outside the 60 minute window/);
  assert.doesNotMatch(run(s, ['--pending']).stdout, new RegExp(id), 'decided: no longer pending');
});

test('#1109 the owner\'s pressed no is recorded as a deny that gen.mjs refuses', () => {
  const { s, say, records, gate, id } = master();
  assert.equal(run(s, ['--ask', 'master', ASK]).code, 0);
  say(pressRows(`master (${id}): media batch smoke`, 'ไม่สร้าง', { labels: LABELS }));
  const r = run(s, ['--approve', 'master', id, 'allow', 'สร้าง']);
  assert.equal(r.code, 1);
  assert.deepEqual(records(), []);
  assert.equal(run(s, ['--approve', 'master', id, 'deny']).code, 0);
  assert.match(gate().why, /deny by/);
});

// The master's review of #1116: "master" is the word the owner calls the master by, so a typed "master อนุมัติ" is
// no yes for the master's own batch, even when it is the one master item: the name never picks it. Only a yes that names
// the id, or a plain yes after a reply that showed the id alone (or the press, above).
test('#1109 a typed yes that calls the master by name is no yes for its batch; one naming the id or after its id alone is', () => {
  const s = setup();
  const a = approvals(s);
  process.env.CLAUDE_CONFIG_DIR = s.cfg;
  const id = questionId(ASK);
  assert.equal(run(s, ['--ask', 'master', ASK]).code, 0);
  const refund = a.qid.exec(run(s, ['--pending']).stdout)[1];
  const records = () => a.records().filter((r) => r.worker === 'master');
  const approve = () => run(s, ['--approve', 'master', id, 'allow', 'สร้าง']);
  for (const said of ['master อนุมัติ', 'yes master', 'master: approve', 'master yes', 'approve master', 'อนุมัติ master', 'master, อนุมัติ', 'ok master']) {
    for (const shown of [`refund (${refund}) asks: push feat/refund and open the PR?`, `master asks: media batch smoke, est. $0.04`]) {
      a.say([a.reply(shown), a.prompt(said)]);
      const r = approve();
      assert.equal(r.code, 1, `${said} after "${shown}": ${r.stdout}`);
      assert.deepEqual(records(), [], said);
    }
  }
  assert.equal(checkApproval({ worker: 'master', id, batch: 'smoke', hash: HASH, needUsd: 0.05 }).ok, false);
  // A plain yes after a reply that showed the id with another worker's is none either.
  a.say([a.reply(`master (${id}) and refund (${refund}) wait`), a.prompt('อนุมัติ')]);
  assert.equal(approve().code, 1);
  // A yes naming the id passes.
  a.say([a.reply(`refund (${refund}) asks: push?`), a.prompt(`yes ${id}`)]);
  const ok = approve();
  assert.equal(ok.code, 0, ok.stderr);
  assert.equal(records().length, 1);
  assert.equal(checkApproval({ worker: 'master', id, batch: 'smoke', hash: HASH, needUsd: 0.05 }).ok, true);
});

test('#1109 a plain yes after a reply that showed only the master\'s id passes', () => {
  const s = setup();
  const a = approvals(s);
  process.env.CLAUDE_CONFIG_DIR = s.cfg;
  const id = questionId(ASK);
  assert.equal(run(s, ['--ask', 'master', ASK]).code, 0);
  a.say([a.reply(`master (${id}): media batch smoke, est. $0.04, up to $0.05`), a.prompt('อนุมัติ')]);
  const r = run(s, ['--approve', 'master', id, 'allow', 'สร้าง']);
  assert.equal(r.code, 0, r.stderr);
});

test('#1109 only the master asks or approves for master: a worker or another session is refused', () => {
  const { s, records, id } = master();
  const outside = { ONSCOPE_MASTER: '' };
  for (const args of [['--ask', 'master', ASK], ['--approve', 'master', id, 'allow', 'สร้าง']]) {
    const r = run(s, args, outside);
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.stderr, /not an onscope master session/);
  }
  assert.deepEqual(records(), []);
});

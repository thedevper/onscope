// #1281: the tier a worker's start proposes (skills/master/scripts/lib/model-tier.mjs).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { proposalLine, proposeTier, RISKY_ROWS, tierOf, tierRefusal } from '../skills/master/scripts/lib/model-tier.mjs';
import { BASE, roles, run, setup, workers } from './lib/worker-fixture.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const tier = (facts) => proposeTier({ owns: 'src/list/**', destination: 'the list shows ten rows a page', type: 'feat', ...facts }).tier;

test('every riskiest row is named in the master skill and in review depth 2', () => {
  const master = read('skills/master/SKILL.md').split('\n').find((l) => l.trim().startsWith('- `opus`:'));
  const review = read('skills/review/SKILL.md').split('\n').find((l) => l.startsWith('| 2 deep |'));
  for (const { row, says } of RISKY_ROWS) for (const words of says) {
    assert.ok(master.includes(words), `${row}: "${words}" not in the master skill's opus line`);
    assert.ok(review.includes(words), `${row}: "${words}" not in the review depth 2 row`);
  }
});

test('a riskiest row is proposed from the destination or from an owned code file', () => {
  for (const destination of [
    'a payment is taken once', 'the sign-in page keeps the password hidden', 'an approval check reads the last message',
    'the guard blocks a push to main', 'the database migration adds a column', 'the worker kills the process it started',
    'two writers take a lock', 'the SQL is built from the search box', 'delete the customer data on request',
  ]) assert.equal(tier({ destination }), 'opus', destination);
  for (const owns of ['scripts/kill-guard.mjs', 'scripts/broker.mjs', 'src/auth/**', 'db/migrations/**', 'scripts/lib/lock.mjs', 'hooks/**', 'plugins/x/hooks/hooks.json', 'scripts/lib/redact.mjs',
    'src/token-store.ts', 'src/session.ts', 'api/payouts/**', 'src/process-runner.ts', 'scripts/judge-deploys.mjs']) {
    const p = proposeTier({ owns, destination: 'a tidier message' });
    assert.equal(p.tier, 'opus', owns);
    assert.equal(p.risky, true);
    assert.match(p.reasons.join(' '), new RegExp(`owns ${owns.replaceAll('*', '\\*')}`));
  }
});

test('#1201: the master files that carry a go, a ship yes or a worker\'s end are risky, a file of that name elsewhere is not', () => {
  for (const [file, row] of [['go', 'approvals'], ['land', 'approvals'], ['ship', 'approvals'], ['fresh', 'processes']]) {
    const owns = `skills/master/scripts/lib/${file}.mjs`;
    const p = proposeTier({ owns, destination: 'a tidier message' });
    assert.deepEqual([p.tier, p.risky, p.reasons], ['opus', true, [`${row}: owns ${owns}`]]);
  }
  for (const owns of ['cmd/go/main.ts', 'src/lib/go.mjs', 'src/land.ts', 'skills/master/scripts/lib/teammate.mjs']) assert.equal(tier({ owns }), 'sonnet', owns);
});

// #1335: --owns and --shares are split by spaces and commas, as worker.mjs reads them elsewhere.
test('a space or comma separated list is read file by file', () => {
  const risky = 'scripts/kill-guard.mjs';
  for (const sep of [' ', ',', ', ', '\n']) {
    for (const files of [[risky, 'src/list.ts'], ['src/list.ts', risky], [risky, 'README.md'], ['README.md', risky], ['docs/a.md', risky, 'README.md']]) {
      const owns = files.join(sep);
      const p = proposeTier({ owns, destination: 'a tidier message' });
      assert.equal(p.risky, true, JSON.stringify(owns));
      assert.ok(p.reasons.includes(`guards: owns ${risky}`), p.reasons.join('; '));
    }
    // One doc in the list does not make the code beside it docs only.
    assert.equal(tier({ owns: ['src/list.ts', 'README.md'].join(sep) }), 'sonnet', JSON.stringify(sep));
    assert.equal(tier({ owns: 'docs/**', shares: ['src/list.ts', 'README.md'].join(sep) }), 'sonnet', JSON.stringify(sep));
    assert.equal(tier({ owns: ['docs/**', 'README.md'].join(sep) }), 'haiku', JSON.stringify(sep));
  }
  // Prose is no file name, in brackets or not (lib/globs.mjs pathy, as the scope guard reads owns); a path inside a
  // note is one, and so is a bracketed folder.
  assert.equal(tier({ owns: 'src/list/** (no auth changes)' }), 'sonnet');
  assert.equal(tier({ owns: 'src/list.ts no money changes' }), 'sonnet');
  for (const owns of ['src/list.ts (and also scripts/kill-guard.mjs too)', 'src/list.ts (legacy scripts/kill-guard.mjs app/(shop)/x.ts']) {
    const p = proposeTier({ owns, destination: 'a tidier message' });
    assert.equal(p.risky, true, owns);
    assert.ok(p.reasons.includes('guards: owns scripts/kill-guard.mjs'), p.reasons.join('; '));
  }
  assert.match(proposalLine(proposeTier({ owns: 'app/(shop)/payments/** src/list/**' })), /owns app\/\(shop\)\/payments\/\*\*/);
});

test('a near word, an asset, a UI file, a test or a doc is no risk', () => {
  for (const destination of [
    'the lockfile is refreshed', 'count the tokens of a session',
  ]) assert.equal(tier({ destination }), 'sonnet', destination);
  for (const destination of ['The guard does not stop a force push: fix it', 'Make sure no user can bypass login']) assert.equal(tier({ destination }), 'opus', destination);
  for (const owns of ['ui/confirm-dialog.tsx', 'ui/secret-garden.tsx', 'assets/broker-logo.svg', 'src/hooks/useList.ts', 'src/guardian.ts']) assert.equal(tier({ owns }), 'sonnet', owns);
  for (const owns of ['tests/kill-guard.test.mjs', 'docs/approvals.md']) assert.notEqual(tier({ owns: `${owns},src/list/**` }), 'opus', owns);
  // A shared file is often the large one everybody adds a line to.
  assert.equal(tier({ shares: 'scripts/broker.mjs' }), 'sonnet');
});

test('mechanical low-risk work is haiku, unless a product or QA role reads it', () => {
  assert.equal(tier({ owns: 'docs/**,README.md', destination: 'the readme says how to install' }), 'haiku');
  assert.equal(tier({ type: 'release', destination: 'release 1.2.0' }), 'sonnet');
  assert.deepEqual(proposeTier({ type: 'release', owns: 'docs/**', destination: 'version bump to 1.2.0' }).reasons, ['--type release'], 'above a mechanical word and docs only');
  assert.equal(tier({ destination: 'rename the list folder' }), 'haiku');
  assert.equal(tier({ destination: 'the tiers are: haiku for docs only work' }), 'sonnet');
  assert.equal(tier({ owns: 'skills/list/SKILL.md', destination: 'the skill lists ten rows' }), 'sonnet', 'a skill is behaviour');
  assert.equal(tier({ owns: 'docs/**', role: 'product' }), 'sonnet');
  assert.equal(tier({ owns: 'docs/**', destination: 'the payment doc is current' }), 'opus', 'a riskiest row wins');
});

test('words alone only propose opus: --why goes lower, and the line says which it was', () => {
  const word = proposeTier({ owns: 'src/list/**', destination: 'the payment total is bold' });
  const file = proposeTier({ owns: 'api/payments/**', destination: 'x' });
  assert.equal(word.tier, 'opus');
  assert.equal(word.risky, false);
  assert.match(tierRefusal({ model: 'sonnet', proposal: word }), /add --why/);
  assert.equal(tierRefusal({ model: 'sonnet', proposal: word, why: 'a label only' }), null);
  assert.match(proposalLine(word), /by words only, --why goes lower/);
  assert.match(proposalLine(file), /by an owned file, never lowered/);
});

test('every name --model takes has its family\'s tier', () => {
  for (const [model, want] of [['us.anthropic.claude-opus-4-8', 'opus'], ['claude-3-opus-20240229', 'opus'], ['arn:aws:bedrock:us-east-1:1:inference-profile/us.anthropic.claude-sonnet-5-6', 'sonnet'],
    ['claude-haiku-5-5@20261001', 'haiku'], ['opus[1m]', 'opus'], ['opusplan', 'sonnet'], ['default', null]]) assert.equal(tierOf(model), want, model);
});

test('a model other than the proposed tier needs --why, and a risky one is never lowered', () => {
  const risky = proposeTier({ owns: 'scripts/kill-guard.mjs', destination: 'x' });
  const normal = proposeTier({ owns: 'src/list/**', destination: 'x' });
  assert.equal(tierRefusal({ model: 'opus', proposal: risky }), null);
  assert.equal(tierRefusal({ model: 'claude-sonnet-5-6', proposal: normal }), null);
  for (const model of ['sonnet', 'haiku', 'default']) assert.match(tierRefusal({ model, proposal: risky, why: 'it is small' }), /never lowered/, model);
  assert.match(tierRefusal({ model: 'fable', proposal: risky }), /add --why/);
  assert.equal(tierRefusal({ model: 'fable', proposal: risky, why: 'two rounds failed' }), null);
  for (const model of ['opus', 'haiku']) {
    assert.match(tierRefusal({ model, proposal: normal, why: '  ' }), /add --why/, model);
    assert.equal(tierRefusal({ model, proposal: normal, why: 'a subtle part' }), null, model);
  }
  assert.equal(tierOf('claude-opus-5-5[1m]'), 'opus');
  assert.equal(tierOf('default'), null);
});

test('a start prints and keeps the proposed tier; a risky one is never lowered and any other change needs --why', () => {
  const s = setup();
  const NO_MODEL = BASE.slice(0, BASE.indexOf('--model'));
  const go = (name, model, more = []) => run(s, ['--repo', s.repo, '--name', name, ...NO_MODEL, '--thread', `shop-demo/${name}`, '--model', model, ...more]);
  const low = go('refund', 'sonnet', ['--why', 'small']);
  assert.equal(low.code, 1);
  assert.match(low.stderr, /riskiest row \(money: .*\): it is never lowered/);
  assert.deepEqual(workers(s), []);
  const plain = ['--destination', 'the list shows ten rows a page', '--owns', 'src/list/**'];
  assert.match(go('list', 'opus', plain).stderr, /not the proposed sonnet .*add --why/);
  const dry = JSON.parse(go('list', 'opus', [...plain, '--why', 'two <private>x</private>  subtle\nparts', '--dry-run']).stdout);
  assert.equal(dry.tier.proposed, undefined);
  assert.equal(dry.tier.tier, 'sonnet');
  assert.equal(dry.tier.chosen, 'opus');
  assert.equal(dry.entry.proposed, 'sonnet');
  assert.equal(dry.entry.why, 'two subtle parts');
  assert.match(go('list', 'opus', [...plain, '--why', `key ${'ghp_'}${'a'.repeat(36)}`]).stderr, /--why holds .*: give the reason without it/);
  const res = go('refund', 'opus');
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /model proposed: opus \(by an owned file, never lowered: money: .*\); started on opus/);
  assert.equal(workers(s)[0].proposed, 'opus');
});

test('an old role name keeps the product and QA exemption', () => {
  const s = setup();
  roles(s, 'product');
  const res = run(s, ['--repo', s.repo, '--name', 'spec', '--domain', 'shop-demo', '--destination', 'the list is described', '--owns', 'docs/**', '--role', 'po-pm', '--model', 'sonnet', '--dry-run']);
  assert.equal(res.code, 0, res.stderr);
  assert.equal(JSON.parse(res.stdout).tier.tier, 'sonnet');
});

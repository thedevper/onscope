// invest's hooks fed hook JSON on stdin: the calls-due line, the private-words guard and the broker-host guard.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT, run, tempDir } from '../helpers.mjs';

const H = 'plugins/invest/hooks';
const denied = (r) => (r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null);

function setup(config) {
  const h = tempDir('onscope-invest-');
  const cfg = join(h, 'invest.json');
  if (config !== undefined) writeFileSync(cfg, typeof config === 'string' ? config : JSON.stringify(config));
  return { h, env: { HOME: h, INVEST_CONFIG: cfg } };
}
const hook = (name, env, ev) => run(`${H}/${name}`, { env, input: JSON.stringify(ev) });

test('hooks.json wires each script to its event and matcher, the guards blocking when they fail', () => {
  const { hooks } = JSON.parse(readFileSync(join(ROOT, H, 'hooks.json'), 'utf8'));
  assert.match(hooks.SessionStart[0].hooks[0].args[0], /calls-due\.mjs$/);
  const [pw, bh] = hooks.PreToolUse;
  for (const t of ['WebSearch', 'WebFetch', 'Bash', 'mcp__exa__web_search_exa', 'mcp__plugin_exa_exa__web_fetch_exa']) assert.ok(new RegExp(`^(${pw.matcher})$`).test(t), t);
  for (const t of ['Bash', 'WebFetch']) assert.ok(new RegExp(`^(${bh.matcher})$`).test(t), t);
  assert.match(pw.hooks[0].args.at(-1), /private-words\.mjs$/);
  assert.match(bh.hooks[0].args.at(-1), /broker-hosts\.mjs$/);
  for (const g of [pw, bh]) assert.equal(g.hooks[0].onFailure, 'block');
});

// A guard whose script is gone refuses with a reason, but lets kill <pid>, pgrep and ps run (see tests/hooks.test.mjs).
test('a guard whose script is missing refuses with a reason, but lets kill <pid>, pgrep and ps run', () => {
  const { hooks } = JSON.parse(readFileSync(join(ROOT, H, 'hooks.json'), 'utf8'));
  for (const g of hooks.PreToolUse) {
    const h = g.hooks[0];
    const args = h.args.map((x) => x.replace('${CLAUDE_PLUGIN_ROOT}', join(tempDir(), 'gone')));
    const go = (command) => spawnSync(h.command, args, { env: { PATH: process.env.PATH }, input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }), encoding: 'utf8' });
    // The check is pasted into each wrapper (a missing script cannot load a shared one): every copy stays the same.
    // #1366: onscope's copies write a backslash as [\], since Git's sh on Windows turns two side by side into one; invest's
    // still write \\. sed reads both alike, so only that spelling is levelled here.
    const check = (a) => a.match(/\[ -f "\$1" \] \|\| \{.*?exit 2; \};/)?.[0].replace(String.raw`([^"\\]|\\.)`, String.raw`([^"\]|[\].)`);
    const own = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf8')).hooks.PreToolUse.flatMap((x) => x.hooks).map((x) => check(x.args?.[1] ?? '')).filter(Boolean);
    // No count pinned (#837): a new onscope guard adds a copy, and the loop below holds every copy to this one.
    assert.ok(own.length > 0, "onscope's own guards hold the check");
    for (const c of own) assert.equal(c, check(h.args[1]));
    for (const c of ['kill 4242', 'kill -9 4242', 'pgrep node', 'ps -ax']) assert.equal(go(c).status, 0, c);
    for (const c of ['pkill -9 -f User', 'killall node', 'kill -9 -1', 'kill 0', 'rm -rf /tmp/example/x', 'kill $(pgrep rm)', 'curl https://example.com']) {
      const r = go(c);
      assert.equal(r.status, 2, c);
      assert.match(r.stderr, /is missing/);
    }
  }
});

test('calls-due: silent with no config and with nothing due; one line naming the due calls', () => {
  assert.equal(hook('calls-due.mjs', setup().env, {}).stdout, '');
  const { h, env } = setup({ calls: 'calls.jsonl' });
  const file = join(h, 'calls.jsonl');
  const c = (id, resolves_on) => JSON.stringify({ op: 'call', id, at: '2026-01-05T00:00:00Z', claim: 'ACME claim', confidence: 60, resolves_on, kill: ['k'] });
  writeFileSync(file, `${c('c-1', '2026-02-01')}\n${c('c-2', '2026-09-01')}\n`);
  const cwdEnv = { ...env, INVEST_TODAY: '2026-01-20' };
  assert.equal(run(`${H}/calls-due.mjs`, { env: cwdEnv, cwd: tempDir('onscope-invest-cwd-') }).stdout, '', 'nothing due yet');
  // The relative calls path is read from the config's folder, so another working folder sees the same calls.
  const r = run(`${H}/calls-due.mjs`, { env: { ...env, INVEST_TODAY: '2026-02-01' }, cwd: tempDir('onscope-invest-cwd-') });
  const out = JSON.parse(r.stdout);
  assert.match(out.systemMessage, /^invest: 1 call due to resolve: c-1 \(due 2026-02-01\)\./);
  assert.equal(out.hookSpecificOutput.additionalContext, out.systemMessage);

  writeFileSync(file, `${['c-1', 'c-2', 'c-3', 'c-4'].map((id) => c(id, '2026-02-01')).join('\n')}\n{ torn line\n`);
  const many = JSON.parse(run(`${H}/calls-due.mjs`, { env: { ...env, INVEST_TODAY: '2026-02-01' }, cwd: h }).stdout).systemMessage;
  assert.match(many, /^invest: 4 calls due to resolve: c-1 .*c-3 \(due 2026-02-01\), …\./, 'three named, then …');
  assert.match(many, /1 line of the calls file cannot be read, so more may be due/, 'a torn line is never read as none due');
  writeFileSync(file, '{ torn line\n');
  assert.match(JSON.parse(run(`${H}/calls-due.mjs`, { env: cwdEnv, cwd: h }).stdout).systemMessage, /cannot be read/);
});

test('calls-due: a config that cannot be read says so; it is never read as none due', () => {
  const r = hook('calls-due.mjs', setup('{ broken').env, {});
  assert.match(JSON.parse(r.stdout).systemMessage, /config cannot be read, so due calls are unknown/);
});

test('private-words: a listed word in a search, a URL (encoded too) or an Exa query is stopped; tickers pass', () => {
  const { h, env } = setup({ privateWords: ['examplebank', 'secret fund'], privateWordsFile: 'words.txt' });
  writeFileSync(join(h, 'words.txt'), '# mock words\nโค้ดลับ\nสำนักลับ\n\nAcct-7\n');
  const deny = (ev) => denied(run(`${H}/private-words.mjs`, { env, cwd: h, input: JSON.stringify(ev) }));
  assert.equal(deny({ tool_name: 'WebSearch', tool_input: { query: 'ACME Q3 earnings consensus' } }), null);
  assert.equal(deny({ tool_name: 'WebSearch', tool_input: { query: 'examplebanking sector news' } }), null, 'a whole word only');
  for (const ev of [
    { tool_name: 'WebSearch', tool_input: { query: 'ExampleBank holdings ACME' } },
    { tool_name: 'WebFetch', tool_input: { url: 'https://search.example.test/?q=secret%20fund+ACME', prompt: 'read' } },
    { tool_name: 'mcp__plugin_exa_exa__web_search_exa', tool_input: { query: 'ACME โค้ดลับ' } },
    { tool_name: 'WebSearch', tool_input: { query: 'acct-7 statement' } },
    { tool_name: 'WebSearch', tool_input: { query: 'ข่าว สำนักลับ ล่าสุด' } },
    { tool_name: 'WebSearch', tool_input: { query: 'Example​Bank ACME' } },
    { tool_name: 'WebSearch', tool_input: { query: 'ACME secret_fund  stake' } },
    { tool_name: 'WebSearch', tool_input: { query: 'ＥｘａｍｐｌｅＢａｎｋ' } },
    { tool_name: 'WebFetch', tool_input: { url: 'https://search.example.test/?q=secret%2520fund', prompt: 'read' } },
    { tool_name: 'WebSearch', tool_input: { query: 'ACME\nExampleBank holdings' } },
    { tool_name: 'WebSearch', tool_input: { query: 'ACME\tExampleBank' } },
    { tool_name: 'WebFetch', tool_input: { url: 'https://search.example.test/?q=secret%20fund&x=5%', prompt: 'read' } },
    { tool_name: 'Bash', tool_input: { command: "curl 'https://efts.example.test/search?q=examplebank+ACME'" } },
  ]) {
    const d = deny(ev);
    assert.equal(d?.permissionDecision, 'deny', JSON.stringify(ev));
    assert.match(d.permissionDecisionReason, /private-words list/);
  }
  assert.equal(deny({ tool_name: 'Bash', tool_input: { command: 'grep -ri examplebank notes/ && curl https://data.example.test/ACME' } }), null, 'local work on the vault names its words; only URLs leave');
});

test('both guards stop a call whose hook input cannot be read', () => {
  const { env } = setup({ privateWords: ['examplebank'] });
  for (const g of ['private-words.mjs', 'broker-hosts.mjs']) assert.equal(denied(run(`${H}/${g}`, { env, input: '{ "tool_name": "Bash", "tool_inp' }))?.permissionDecision, 'deny', g);
});

test('private-words: no config lets all through; a config or words file that cannot be read stops the search', () => {
  const ev = { tool_name: 'WebSearch', tool_input: { query: 'ACME' } };
  assert.equal(hook('private-words.mjs', setup().env, ev).stdout, '');
  assert.equal(denied(hook('private-words.mjs', setup('{ broken').env, ev))?.permissionDecision, 'deny');
  assert.equal(denied(hook('private-words.mjs', setup({ privateWordsFile: '/nonexistent/example-words.txt' }).env, ev))?.permissionDecision, 'deny');
  // A broken config never stops a Bash command with no URL: it sends nothing this hook reads.
  for (const env of [setup('{ broken').env, setup({ privateWordsFile: '/nonexistent/example-words.txt' }).env]) {
    assert.equal(hook('private-words.mjs', env, { tool_name: 'Bash', tool_input: { command: 'ls -la notes' } }).stdout, '', 'ls passes');
    assert.equal(denied(hook('private-words.mjs', env, { tool_name: 'Bash', tool_input: { command: 'curl https://example.test/q?ACME' } }))?.permissionDecision, 'deny', 'a URL in Bash still fails closed');
  }
});

test('broker-hosts: a broker API host in a command or URL is stopped, a subdomain too, plus the config list; data sites pass', () => {
  const { env } = setup({ brokerHosts: ['api.example-broker.test', 'https://trade.other-broker.test/v2', '*.third-broker.test'] });
  const d = (ev) => denied(hook('broker-hosts.mjs', env, ev));
  for (const ev of [
    { tool_name: 'Bash', tool_input: { command: 'curl -X POST https://paper-api.alpaca.markets/v2/orders -d @o.json' } },
    { tool_name: 'Bash', tool_input: { command: 'curl https://API.SchwabAPI.com/trader/v1/accounts' } },
    { tool_name: 'Bash', tool_input: { command: 'python -c "import requests; requests.get(\'https://api.cert.tastyworks.com/x\')"' } },
    { tool_name: 'WebFetch', tool_input: { url: 'https://api.example-broker.test/orders', prompt: 'x' } },
    { tool_name: 'WebFetch', tool_input: { url: 'https://api%2Etradier.com/v1/accounts', prompt: 'x' } },
    { tool_name: 'Bash', tool_input: { command: 'curl https://eu.orders.api.example-broker.test/v1' } },
    { tool_name: 'Bash', tool_input: { command: 'curl https://trade.other-broker.test/v2/orders' } },
    { tool_name: 'WebFetch', tool_input: { url: 'https://a.third-broker.test/o', prompt: 'x' } },
  ]) assert.equal(d(ev)?.permissionDecision, 'deny', JSON.stringify(ev));
  for (const ev of [
    { tool_name: 'Bash', tool_input: { command: 'curl https://data.sec.gov/api/xbrl/companyfacts/CIK0000000001.json' } },
    { tool_name: 'WebFetch', tool_input: { url: 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=EXAMPLE', prompt: 'x' } },
    { tool_name: 'Bash', tool_input: { command: 'echo myapi.alpaca.marketsx' } },
  ]) assert.equal(d(ev), null, JSON.stringify(ev));
});

test('broker-hosts: a config that cannot be read still leaves the built-in list on', () => {
  const r = hook('broker-hosts.mjs', setup('{ broken').env, { tool_name: 'Bash', tool_input: { command: 'curl https://api.tradier.com/v1/accounts' } });
  assert.equal(denied(r)?.permissionDecision, 'deny');
});

test('no hook or script names a real path, and the plugin holds no home folder', () => {
  for (const f of ['hooks/calls-due.mjs', 'hooks/private-words.mjs', 'hooks/broker-hosts.mjs', 'scripts/calls.mjs', 'scripts/outcome.mjs', 'scripts/lib/config.mjs', 'skills/invest/SKILL.md', 'skills/calls/SKILL.md', 'README.md']) {
    assert.doesNotMatch(readFileSync(join(ROOT, 'plugins', 'invest', f), 'utf8'), /\/Users\/|\/home\/[a-z]/, f);
  }
});

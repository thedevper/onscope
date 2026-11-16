import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.mjs';

const md = readFileSync(join(ROOT, 'skills/research/SKILL.md'), 'utf8');
const section = (title) => md.split(/^## /m).find((s) => s.startsWith(title)) ?? '';

test('research uses Exa when its tools are listed and falls back to WebSearch/WebFetch otherwise', () => {
  const tools = section('2. Tools');
  assert.ok(tools, 'a Tools section');
  for (const name of ['web_search_exa', 'web_fetch_exa', 'agent_run', 'WebSearch', 'WebFetch']) assert.ok(tools.includes(name), name);
  assert.match(tools, /\*\*Exa absent\*\*, or only its `authenticate` tool is listed: WebSearch and WebFetch/);
  assert.match(tools, /\*\*Which for what:\*\*/);
  assert.match(tools, /Exa errors or hits its rate limit/, 'the fallback covers an Exa failure');
});

test('the Exa privacy rule: public words only, with the policy and ZDR sources, and it wins over the exa plugin', () => {
  const rule = /^- \*\*Exa queries are public words only\.\*\*.*$/m.exec(md)?.[0] ?? '';
  for (const word of ['client', 'project', 'product', 'machine', 'person', 'repo path', 'code', 'private detail']) assert.ok(rule.includes(word), word);
  assert.match(rule, /`agent_run`/, 'agent_run is covered too');
  assert.match(rule, /https:\/\/exa\.ai\/privacy-policy/);
  assert.match(rule, /updated 2026-06-29/);
  assert.match(rule, /https:\/\/exa\.ai\/docs\/admin\/security\/zero-data-retention\.md/);
  assert.match(rule, /train/);
  assert.match(rule, /Rewrite such a question in general words.*or send it to WebSearch/);
  assert.match(rule, /wins over the exa plugin's own skills/);
});

test('paid Exa features are money and ask the user first', () => {
  const money = /^- \*\*Exa money:\*\*.*$/m.exec(md)?.[0] ?? '';
  assert.match(money, /`agent_run` past the free credit/);
  assert.match(money, /Exa Connect data providers/);
  assert.match(money, /ask the user first \(rule 2\)/);
  assert.match(money, /https:\/\/exa\.ai\/pricing/);
});

test('the depth stays the research skill\'s own call', () => {
  assert.match(section('1. Pick the depth'), /stands over any other research skill's own "ask which depth" step/);
});

test('when Exa runs out of quota or fails, research says so once and carries on with WebSearch/WebFetch', () => {
  const line = /^- \*\*Exa fails: say so once and keep going\.\*\*.*$/m.exec(md)?.[0] ?? '';
  assert.ok(line, 'an Exa-fails line');
  assert.match(line, /Only for Exa that is listed and then fails/);
  assert.match(section('2. Tools'), /\*\*Exa absent\*\*.*Say nothing about Exa here and do not suggest installing it/, 'no Exa: silent fallback');
  for (const cause of ['429', 'quota exceeded', 'insufficient credits', 'rate limit', '401/403', 'unreachable']) assert.ok(line.includes(cause), cause);
  assert.match(line, /tell the user once in one line/);
  assert.match(line, /same query, in general words, through WebSearch\/WebFetch/);
  assert.match(line, /rest of this research/);
  assert.match(line, /Never stop the search or the task/);
  assert.match(line, /do not retry Exa on each query/);
  assert.match(line, /retry once, then fall back/);
  assert.match(line, /Never offer to buy credit or a plan mid-task.*rule 2/);
});

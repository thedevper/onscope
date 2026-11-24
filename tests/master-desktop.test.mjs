import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { desktopEntry, desktopMaster, lastPermissionMode } from '../scripts/lib/master.mjs';
import { tempDir } from './helpers.mjs';

// #591: a desktop master has no ONSCOPE_MASTER; worker.mjs records it in D/master-session.json with desktop: true.
const SID = '7a1b2c3d-0000-4000-8000-00000000d351';

test('a desktop master is its record: the desktop mark, this id and this folder, all three', () => {
  const rec = { sessionId: SID, cwd: '/work/m', desktop: true };
  assert.equal(desktopMaster(rec, SID, '/work/m'), true);
  for (const [r, sid, cwd] of [[{ ...rec, desktop: undefined }, SID, '/work/m'], [rec, 'other-id-0001', '/work/m'], [rec, SID, '/work/other'], [rec, undefined, '/work/m'], [undefined, SID, '/work/m'], [{ ...rec, sessionId: '$(x)' }, '$(x)', '/work/m']]) {
    assert.equal(desktopMaster(r, sid, cwd), false, JSON.stringify([r, sid, cwd]));
  }
});

test('the desktop app is claude-desktop, also on a third-party API, and nothing else', () => {
  assert.deepEqual(['claude-desktop', 'claude-desktop-3p', 'cli', 'local-agent', undefined].map(desktopEntry), [true, true, false, false, false]);
});

test('the permission mode is the transcript\'s last one', () => {
  assert.equal(lastPermissionMode('{"type":"permission-mode","permissionMode":"default"}\n{"permissionMode":"bypassPermissions"}\n'), 'bypassPermissions');
  assert.equal(lastPermissionMode('{"type":"user"}'), undefined);
  assert.equal(lastPermissionMode(undefined), undefined);
});

test('safety-confirm takes the recorded desktop session as the master, and no other', async () => {
  const cfg = tempDir();
  mkdirSync(join(cfg, 'onscope'), { recursive: true });
  const before = { cfg: process.env.CLAUDE_CONFIG_DIR, master: process.env.ONSCOPE_MASTER };
  process.env.CLAUDE_CONFIG_DIR = cfg;
  delete process.env.ONSCOPE_MASTER;
  try {
    const { master } = await import('../scripts/safety-confirm.mjs');
    assert.equal(master(SID), false, 'no record');
    writeFileSync(join(cfg, 'onscope', 'master-session.json'), JSON.stringify({ sessionId: SID, cwd: '/work/m', desktop: true }));
    assert.equal(master(SID), true);
    assert.equal(master('8b2c3d4e-0000-4000-8000-00000000d351'), false);
    writeFileSync(join(cfg, 'onscope', 'master-session.json'), JSON.stringify({ sessionId: SID }));
    assert.equal(master(SID), false, 'a terminal master\'s record counts by ONSCOPE_MASTER, not by its id');
  } finally {
    if (before.cfg === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = before.cfg;
    if (before.master !== undefined) process.env.ONSCOPE_MASTER = before.master;
  }
});

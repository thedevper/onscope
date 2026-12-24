import { expect } from 'claude-code/testing'
import { destructive, jobTmp, parseRequest } from '../../mods/lib/requests'
import {
  CONFIG, DATA, QUEUE, NOW, NONCE, CLONE, MASTER_ENV, MOCKED_BUDGET_MS, running, registered, test, request, workers,
  oldWorkers, thread, threads, AGENTS, bytes, world, woke, pane, SURFACES, START, MASTER_CMD, texts, buttons, label,
  asking, CHECKOUT, inSet, SET, sends, closedSession, missPolls, DAY, flat, journal, rowOf, before, iso, REAL_ANSWER, eventsOfKind,
} from './helpers/master-pane-world'
import type { Ui } from './helpers/master-pane-world'


test('a test that advances more mocked time than its budget fails, naming itself and the time used', { mockedBudgetMs: 2_000 }, async ($, on) => {
  const w = world(on, {})
  await $.session.start(START)
  await w.clock.advance(1_000)
  await w.clock.set(NOW + 2_000) // set counts too; exactly the budget still passes
  await expect(w.clock.advance(1)).rejects.toThrow('mocked time: "a test that advances more mocked time than its budget fails, naming itself and the time used" advanced 2.001 s, over its budget of 2 s')
})

test('the next test starts from no mocked time used, with the 5-minute budget', async () => {
  expect(running).toEqual({ name: 'the next test starts from no mocked time used, with the 5-minute budget', budgetMs: MOCKED_BUDGET_MS, usedMs: 0 })
})

// Issue #312: the wall limit leaves room for a test's own cost under load (WALL_BASE_MS), beside its mocked budget.
test('a test gets a wall limit of 15 s plus 15 ms per mocked second of the 5-minute budget', async () => {
  expect(registered.get(running.name)?.timeoutMs).toBe(19_500)
})

test('a test with its own budget gets a wall limit of 15 s plus 15 ms per mocked second of it', { mockedBudgetMs: 17 * 60_000 }, async () => {
  expect(registered.get(running.name)?.timeoutMs).toBe(30_300)
})

// Seen 2026-11-18 under load: a test past its wall limit is reported, but its body runs on and advances its clock;
// that time was charged to the next test, which failed its budget at 840 s for the 720 s it advances, and its polls
// ran on beside it. Once a later test starts, the earlier test's clock refuses to move, which ends such a body.
let leftRunning: { clock: ReturnType<typeof world>['clock']; record: typeof running } | undefined
test('a test whose body runs on keeps its clock', async ($, on) => {
  const w = world(on, {})
  await $.session.start(START)
  leftRunning = { clock: w.clock, record: running }
})

test('a clock left running by an earlier test no longer moves, and charges no one', async () => {
  expect(leftRunning).toBeDefined() // set by the test above
  const { clock, record } = leftRunning!
  const at = clock.now()
  await expect(clock.advance(1_000)).rejects.toThrow('mocked time: "a test whose body runs on keeps its clock" has ended')
  await expect(clock.set(at + 1_000)).rejects.toThrow('has ended')
  expect(clock.now()).toBe(at)
  expect(record.usedMs).toBe(0)
  expect(running.usedMs).toBe(0)
})
// A button's frame (the Mix design's chip) is filled only for the primary choice.
const filled = async (ui: Ui, key: string) => Boolean((await ui.findAll({ key: `${key}-chip` }))[0]?.props.backgroundColor)

test('a pending request is drawn as a card: worker, tool, command, cwd, age', async ($, on) => {
  world(on, { ...request(), ...workers(), ...threads() })
  await $.session.start(START)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount(pane(surface))
    const all = await texts(ui)
    expect(all).toContain('worker-2')
    expect(all).toContain('Bash')
    expect(all).toContain('npm test -- --watch=false')
    expect(all).toContain(CLONE)
    expect(all).toMatch(/2m ที่แล้ว · เหลือ 8:00/)
    expect(all).toContain('เหตุผล: Run the tests')
    expect(all).toContain('▲ รอคุณ 1')
    expect(all).not.toMatch(/อันตราย/)
    await ui.unmount()
  }
})

test('a destructive request carries the destructive marker and its reason', async ($, on) => {
  world(on, { ...request({ input: { command: 'rm -rf build/cache' } }), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toMatch(/⚠ อันตราย: ลบไฟล์/)
  await ui.unmount()
})

test('Allow writes `allow <nonce>` through a temp file in the queue folder and a link', async ($, on) => {
  const w = world(on, { ...request(), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const allow = (await buttons(ui)).find(b => b.key?.startsWith('allow-'))
  expect(await filled(ui, allow?.key ?? '')).toBe(true)
  // Keys 1-8 in order (the Mix design): อนุมัติ 1, ปฏิเสธ 2. A press within CONFIRM_MS of the last
  // decision is ignored, so a key pressed twice as one card leaves does not land on the next.
  expect(allow?.props.hotkey).toBe('1')
  expect((await buttons(ui)).find(b => b.key?.startsWith('deny-'))?.props.hotkey).toBe('2')
  expect(await label(ui, 'allow-1793471160963-31327')).toBe('อนุมัติ')
  expect(await label(ui, 'deny-1793471160963-31327')).toBe('ปฏิเสธ')
  expect((await buttons(ui)).filter(b => /^(allow|deny)-/.test(b.key ?? '')).map(b => b.props.hotkey)).toEqual(['1', '2'])
  await ui.press({ key: 'allow-1793471160963-31327' })
  expect(w.decisions()).toEqual({ '1793471160963-31327.decision': `allow ${NONCE}` })
  // Never a write to the decision file itself: the text goes to a temp file beside it, then link.
  expect(w.writes.map(x => x.path).filter(p => p.endsWith('.decision'))).toEqual([])
  expect(w.writes).toHaveLength(1)
  const tmp = w.writes[0]?.path ?? ''
  expect(tmp.startsWith(`${QUEUE}/.`)).toBe(true)
  expect(tmp.endsWith('.tmp')).toBe(true)
  // A hard link never overwrites a decision already there; the temp file is removed after.
  expect(w.runs.filter(r => r[0] === '/bin/link' || r[0] === '/bin/ln' || r[0] === '/bin/mv' || r[0] === '/bin/rm')).toEqual([
    ['/bin/link', tmp, `${QUEUE}/1793471160963-31327.decision`],
    ['/bin/rm', '-f', tmp],
  ])
  expect(tmp in w.files).toBe(false)
  // Decided: the card keeps no buttons, so a second press cannot write again.
  expect(await buttons(ui)).toEqual([])
  await ui.unmount()
})

test('Deny writes `deny`', async ($, on) => {
  const w = world(on, { ...request(), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('desktop'))
  await ui.press({ key: 'deny-1793471160963-31327' })
  expect(w.decisions()).toEqual({ '1793471160963-31327.decision': 'deny' })
  await ui.unmount()
})

// #625: a press on a request left no record of who decided it or when (only item.undrawn when its card left).
for (const decision of ['allow', 'deny'] as const) test(`a press of ${decision} on a request is written to pane-events.jsonl at once: its id, the decision, the owner by the pane, the worker and the command`, async ($, on) => {
  const w = world(on, { ...request({ input: { command: 'git push origin fix/example 2>&1 | tail -5' } }), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: `${decision}-1793471160963-31327` })
  const ev = eventsOfKind(w, 'request.decided')
  expect(ev.map(({ at: _at, ...e }) => e)).toEqual([{ kind: 'request.decided', id: '1793471160963-31327', decision, by: 'owner', via: 'pane', worker: 'worker-2', tool: 'Bash', what: 'git push origin fix/example 2>&1 | tail -5' }])
  expect(Number.isFinite(Date.parse(String(ev[0]?.at)))).toBe(true)
  await ui.unmount()
})
test('a press on a request whose command holds a credential is still recorded, the command left out', async ($, on) => {
  const token = ['ghp', 'x'.repeat(36)].join('_') // made up here, so no credential shape sits in the source
  const w = world(on, { ...request({ input: { command: `curl -H "Authorization: Bearer ${token}" https://example.com` } }), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'deny-1793471160963-31327' })
  expect(eventsOfKind(w, 'request.decided').map(({ at: _at, ...e }) => e)).toEqual([{ kind: 'request.decided', id: '1793471160963-31327', decision: 'deny', by: 'owner', via: 'pane', worker: 'worker-2', tool: 'Bash', what: '' }])
  await ui.unmount()
})

// Master review of #653: what the broker reads in the decision is what is recorded. Between pressAllow's read and
// decide's own, the request is rewritten with a new nonce (an allow the broker takes as deny) or is gone.
for (const [change, decision] of [['rewritten with another nonce', 'deny'], ['gone', 'unknown']] as const) test(`an allow press on a request ${change} before decide reads it is recorded as ${decision}, not the owner's allow or deny`, async ($, on) => {
  const w = world(on, { ...request(), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const path = `${QUEUE}/1793471160963-31327.json`
  let n = 0
  w.live.onRead = (p) => {
    if (p !== path || ++n !== 2) return // the first read is pressAllow's, the second decide's
    if (change === 'gone') delete w.files[path]
    else Object.assign(w.files, request({ nonce: 'ffffffffffffffffffffffffffffffff' }))
  }
  await ui.press({ key: 'allow-1793471160963-31327' })
  expect(n).toBeGreaterThanOrEqual(2)
  expect(eventsOfKind(w, 'request.decided').map(({ at: _at, ...e }) => e)).toEqual([{ kind: 'request.decided', id: '1793471160963-31327', decision, by: 'owner', via: 'pane', worker: null, tool: null, what: null }])
  await ui.unmount()
})

const DESTRUCTIVE: [string, Record<string, unknown>][] = [
  ['rm', { input: { command: 'rm -rf node_modules' } }],
  ['force push', { input: { command: 'git push --force origin onscope/worker-2' } }],
  ['reset --hard', { input: { command: 'git reset --hard HEAD~3' } }],
  ['DROP', { input: { command: `psql -c 'DROP TABLE orders'` } }],
  ['TRUNCATE', { input: { command: `mysql -e "truncate table refunds"` } }],
  ['write outside the clone', { tool: 'Write', input: { file_path: '/work/shop-demo-api/handlers/x.go', content: 'x' } }],
  ['redirect outside the clone', { input: { command: 'echo hi > /etc/hosts' } }],
  ['an unknown tool', { tool: 'mcp__db__query', input: { sql: 'select 1' } }],
  ['timeout wrapper with a value: git clean', { input: { command: 'timeout 60 git clean -fdx' } }],
  ['nice -n wrapper: git stash clear', { input: { command: 'nice -n 5 git stash clear' } }],
  ['timeout wrapper: truncate', { input: { command: 'timeout 5 truncate -s0 x' } }],
  ['timeout wrapper: dd', { input: { command: 'timeout 5 dd if=/dev/zero of=disk.img bs=1m count=1' } }],
  // Caught only after bare() strips the wrapper: no RAW rule names dd or mkfs (truncate above also
  // matches the SQL TRUNCATE rule, so it does not prove the wrapper is read).
  ['timeout wrapper: dd of=x (bare only)', { input: { command: 'timeout 5 dd if=/dev/zero of=x' } }],
  ['nice wrapper: mkfs (bare only)', { input: { command: 'nice -n 5 mkfs.ext4 x' } }],
  ['python3 -c', { input: { command: `python3 -c "import shutil; shutil.copy('a','b')"` } }],
  ['node -e', { input: { command: `node -e "require('fs').writeFileSync('a','b')"` } }],
  ['node --eval', { input: { command: `node --eval "console.log(1)"` } }],
  ['perl -e', { input: { command: `perl -e 'print 1'` } }],
  ['ruby -e', { input: { command: `ruby -e 'puts 1'` } }],
  ['php -r', { input: { command: `php -r 'echo 1;'` } }],
  ['deno eval', { input: { command: `deno eval 'console.log(1)'` } }],
  ['unlink( in code', { input: { command: `make clean-files ARGS="unlink(x)"` } }],
  ['push :main', { input: { command: 'git push origin :main' } }],
  ['checkout .', { input: { command: 'git checkout .' } }],
  ['checkout -f', { input: { command: 'git checkout -f main' } }],
  ['switch -f', { input: { command: 'git switch -f main' } }],
  ['switch --discard-changes', { input: { command: 'git switch --discard-changes main' } }],
  ['cp to a relative path outside the clone', { input: { command: 'cp x ../../y' } }],
  ['a hidden bidi character', { input: { command: 'echo safe \u202e; npm test' } }],
  ['a zero-width space', { input: { command: 'echo safe\u200b; npm test' } }],
  ['a zero-width joiner', { input: { command: 'echo safe\u200d; npm test' } }],
  ['a right-to-left mark', { input: { command: 'echo safe\u200f; npm test' } }],
  ['a line separator', { input: { command: 'echo safe\u2028; npm test' } }],
  ['a paragraph separator', { input: { command: 'echo safe\u2029; npm test' } }],
  ['a byte order mark', { input: { command: 'echo safe\ufeff; npm test' } }],
  ['an Arabic letter mark', { input: { command: 'echo safe\u061c; npm test' } }],
  ['a Mongolian vowel separator', { input: { command: 'echo safe\u180e; npm test' } }],
  ['a command too long to draw whole (over 2000)', { input: { command: `echo ${'a'.repeat(2100)}` } }],
]

for (const [name, o] of DESTRUCTIVE) {
  test(`destructive (${name}): no primary button; Allow needs a second press`, async ($, on) => {
    const w = world(on, { ...request(o), ...workers(), ...threads() })
    await $.session.start(START)
    const ui = await $.ui.mount(pane('terminal'))
    const before = await buttons(ui)
    expect(before.map(b => b.key).sort()).toEqual(['allow-1793471160963-31327', 'deny-1793471160963-31327'])
    expect(await filled(ui, 'allow-1793471160963-31327')).toBe(false)
    expect(before.filter(b => b.props.hotkey !== undefined)).toEqual([])
    expect(await label(ui, 'allow-1793471160963-31327')).toBe('อนุมัติ…')
    expect(await texts(ui)).toMatch(/อันตราย: กดอนุมัติสองครั้ง/)
    await ui.press({ key: 'allow-1793471160963-31327' })
    expect(w.decisions()).toEqual({})
    expect(w.writes).toEqual([])
    expect(await label(ui, 'allow-1793471160963-31327')).toBe('ยืนยันอนุมัติ')
    await w.clock.advance(600)
    await ui.press({ key: 'allow-1793471160963-31327' })
    expect(w.decisions()).toEqual({ '1793471160963-31327.decision': `allow ${NONCE}` })
    await ui.unmount()
  })
}

test('the classifier leaves plain work inside the clone alone', () => {
  const req = (o: Record<string, unknown>) => {
    const r = parseRequest('1-1', JSON.stringify({ id: '1-1', nonce: NONCE, tool: 'Bash', input: {}, cwd: CLONE, session: 's', worker: 'w', created: '2026-11-01T10:00:00Z', expires: '2026-11-01T10:10:00Z', ...o }))
    if (typeof r === 'string') throw new Error(r)
    return r
  }
  expect(destructive(req({ input: { command: 'npm test' } }), CLONE)).toBeUndefined()
  // #1315: a command behind onscope's own runner is judged as main judged the line, and as the command alone too.
  for (const runner of ['node scripts/done-check.mjs --', 'node /p/scripts/lib/heavy-slot.mjs run --label t --']) {
    for (const command of ['npx tsx -e "1"', 'uv run python -c "1"', 'docker run img python -c "1"', 'psql -c "UPDATE t SET a = 1"', 'node --eval=1 -e 1']) expect(`${command}: ${destructive(req({ input: { command: `${runner} ${command}` } }), CLONE)}`).toBe(`${command}: รันโค้ด inline`)
    expect(destructive(req({ input: { command: `${runner} cp a.txt /etc/x` } }), CLONE)).toBe('เขียนนอก clone ของ worker')
    for (const command of ['npm test', 'node --test tests/a.test.mjs', 'git diff main -- handlers/refunds.go']) expect(destructive(req({ input: { command: `${runner} ${command}` } }), CLONE)).toBeUndefined()
  }
  expect(destructive(req({ input: { command: 'node scripts/lib/heavy-slot.mjs run --label "$(date)" -- npm test' } }), CLONE)).toBeDefined()
  expect(destructive(req({ input: { command: 'go test ./... > out.txt' } }), CLONE)).toBeUndefined()
  expect(destructive(req({ tool: 'Edit', input: { file_path: `${CLONE}/handlers/refunds.go` } }), CLONE)).toBeUndefined()
  expect(destructive(req({ tool: 'Edit', input: { file_path: 'handlers/refunds.go' } }), CLONE)).toBeUndefined()
  expect(destructive(req({ tool: 'Edit', input: { file_path: `${CLONE}/../x.go` } }), CLONE)).toBe('เขียนนอก clone ของ worker')
  // With no clone on record, a write cannot be judged inside: destructive.
  expect(destructive(req({ tool: 'Edit', input: { file_path: `${CLONE}/a.go` } }), undefined)).toBe('เขียนนอก clone ของ worker')
  expect(destructive(req({ input: { command: `bash -c "rm -rf ~"` } }), CLONE)).toBe('ลบไฟล์')
  expect(destructive(req({ input: { command: 'git clean -fdx' } }), CLONE)).toBe('git clean')
  expect(destructive(req({ input: { command: 'cp a.txt ~/a.txt' } }), CLONE)).toBe('เขียนนอก clone ของ worker')
})

// Owner 2026-11-25: a worker's push with its log in its own job tmp folder was marked as a write outside its clone.
const JOB = 'abcd1234-0000-4000-8000-000000000002'
test('jobTmp names a session\'s own job tmp folder, and none without a config dir or a session id of that shape', () => {
  expect(jobTmp(CONFIG, JOB)).toBe(`${CONFIG}/jobs/abcd1234/tmp`)
  expect(jobTmp(CONFIG, 'sess-w2')).toBeUndefined()
  expect(jobTmp(undefined, JOB)).toBeUndefined()
})
// Only a Bash redirect may write into the job tmp folder: an Edit or Write there is still outside the clone (the
// worktree guard refuses one there too).
test('an Edit or Write into the worker\'s own job tmp folder is a write outside its clone, and a redirect there is not', () => {
  const tmp = jobTmp(CONFIG, JOB)
  const req = (o: Record<string, unknown>) => {
    const r = parseRequest('1-1', JSON.stringify({ id: '1-1', nonce: NONCE, tool: 'Bash', input: {}, cwd: CLONE, session: JOB, worker: 'w', created: '2026-11-01T10:00:00Z', expires: '2026-11-01T10:10:00Z', ...o }))
    if (typeof r === 'string') throw new Error(r)
    return r
  }
  for (const tool of ['Edit', 'Write']) expect(destructive(req({ tool, input: { file_path: `${tmp}/notes.md` } }), CLONE, tmp)).toBe('เขียนนอก clone ของ worker')
  expect(destructive(req({ input: { command: `npm test > ${tmp}/test.log 2>&1` } }), CLONE, tmp)).toBeUndefined()
})
for (const [command, danger] of [
  [`git push -u origin fix/example > ${CONFIG}/jobs/abcd1234/tmp/push.log 2>&1; echo "exit $?" >> ${CONFIG}/jobs/abcd1234/tmp/push.log`, false],
  [`git push origin fix/example > ${CONFIG}/jobs/ffff0000/tmp/push.log`, true], // another session's job folder
  [`git push origin fix/example > ${CONFIG}/jobs/abcd1234/push.log`, true], // the job folder, not its tmp
] as const) test(`a write ${danger ? 'outside the worker\'s own job tmp folder is outside its clone' : 'into the worker\'s own job tmp folder is inside'}: ${command.slice(-40)}`, async ($, on) => {
  const list = [{ name: 'worker-2', kind: 'bg', session: JOB, repo: 'shop-demo-api', worktree: CLONE, owns: null, thread: 'thread:refund-flow', started: new Date(NOW - 600_000).toISOString() }]
  world(on, { ...request({ session: JOB, input: { command } }), ...workers(list), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect((await texts(ui)).includes('เขียนนอก clone ของ worker')).toBe(danger)
  await ui.unmount()
})
// The press checks the request again on its own (pressAllow): a write into the worker's own job tmp folder is allowed
// by one press, with no confirm, even when the drawing knew nothing of it.
test('one Allow press on a push whose log goes into the worker\'s own job tmp folder writes the allow', async ($, on) => {
  const list = [{ name: 'worker-2', kind: 'bg', session: JOB, repo: 'shop-demo-api', worktree: CLONE, owns: null, thread: 'thread:refund-flow', started: new Date(NOW - 600_000).toISOString() }]
  const w = world(on, { ...request({ session: JOB, input: { command: `git push origin fix/example > ${CONFIG}/jobs/abcd1234/tmp/push.log 2>&1` } }), ...workers(list), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'allow-1793471160963-31327' })
  expect(w.decisions()).toEqual({ '1793471160963-31327.decision': `allow ${NONCE}` })
  await ui.unmount()
})

test('a malformed request shows an error card with Deny only, and Deny writes deny', async ($, on) => {
  const w = world(on, { [`${QUEUE}/1793471160963-31327.json`]: { text: '{"id": "1793471160963-31327", "nonce": ', mtimeMs: NOW }, ...workers() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toMatch(/แสดงคำขอไม่ได้: ไฟล์คำขอไม่ใช่ JSON/)
  expect((await buttons(ui)).map(b => b.key)).toEqual(['deny-1793471160963-31327'])
  await ui.press({ key: 'deny-1793471160963-31327' })
  expect(w.decisions()).toEqual({ '1793471160963-31327.decision': 'deny' })
  await ui.unmount()
})

test('a request with no nonce, or an odd one, cannot be allowed', async ($, on) => {
  world(on, { ...request({ nonce: undefined }), ...request({ nonce: 'abc' }, '1793471160964-2'), ...workers() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect((await buttons(ui)).map(b => b.key).sort()).toEqual(['deny-1793471160963-31327', 'deny-1793471160964-2'])
  expect(await texts(ui)).toMatch(/คำขอไม่มี nonce ที่ถูกต้อง/)
  await ui.unmount()
})

test('an unreadable request shows an error card with Deny only', async ($, on) => {
  world(on, { [`${QUEUE}/1793471160963-31327.json`]: { unreadable: true, mtimeMs: NOW }, ...workers() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toMatch(/อ่านไฟล์คำขอไม่ได้/)
  expect((await buttons(ui)).map(b => b.key)).toEqual(['deny-1793471160963-31327'])
  await ui.unmount()
})

test('Allow writes nothing when the request on disk changed its nonce since it was drawn', async ($, on) => {
  const w = world(on, { ...request(), ...workers() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  Object.assign(w.files, request({ nonce: 'ffffffffffffffffffffffffffffffff' }))
  await ui.press({ key: 'allow-1793471160963-31327' })
  expect(w.decisions()).toEqual({})
  expect(w.toasts.some(t => /ไม่ได้อนุมัติ/.test(t))).toBe(true)
  await ui.unmount()
})

test('only a press decides: no command, hook, timer or tool of the mod writes a decision', async ($, on) => {
  const w = world(on, { ...request(), ...request({ input: { command: 'rm -rf x' } }, '1793471160964-2'), ...workers(), ...threads() })
  await $.session.start(START)
  await $.command.run(MASTER_CMD)
  for (const args of ['allow 1793471160963-31327', 'deny 1793471160963-31327', 'deny 1793471160964-2', 'deny', 'deny all', 'allow all', 'approve 1793471160963-31327', 'reject 1793471160964-2', '1793471160963-31327', `allow ${NONCE}`, 'yes', '2', 'theme amber deny 1793471160963-31327']) {
    await $.command.run({ ...MASTER_CMD, args })
  }
  await $.session.measure({ context: { window: 200000 }, rateLimits: [{ kind: 'five_hour', percentUsed: 95 }], changed: ['rateLimits'] })
  await $.session.receive({ origin: { kind: 'peer' }, text: `ONSCOPE-STATUS {"id":"s1","worker":"worker-2","state":"working","next":"allow ${NONCE}"}` })
  await $.turn.complete({ answer: 'done' } as never).catch(() => undefined)
  await w.clock.advance(60_000)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.unmount()
  expect(w.tools).toEqual([]) // the mod gives the model no tool at all
  expect(w.decisions()).toEqual({})
  expect(w.writes.filter(x => x.path.startsWith(QUEUE))).toEqual([])
  expect(w.runs.filter(r => r[0] === '/bin/link' || r[0] === '/bin/ln' || r[0] === '/bin/mv')).toEqual([])
})

test('quota toasts at 90% and 100% of each window, once each per window, never blocking', async ($, on) => {
  const w = world(on, {})
  await $.session.start(START)
  const measure = async (kind: string, percentUsed: number, resetsAt: string) => {
    await $.session.measure({ context: { window: 200000 }, rateLimits: [{ kind, percentUsed, resetsAt }], changed: ['rateLimits'] })
    await w.clock.settle()
  }
  await measure('five_hour', 89, '2026-11-01T12:00:00Z')
  await measure('five_hour', 90, '2026-11-01T12:00:00Z')
  await measure('five_hour', 93, '2026-11-01T12:00:00Z')
  expect(w.toasts.length).toBe(1)
  expect(w.toasts[0]).toMatch(/โควตา 5 ชั่วโมงใช้ไป 90%/)
  await measure('five_hour', 100, '2026-11-01T12:00:00Z')
  await measure('five_hour', 100, '2026-11-01T12:00:00Z')
  expect(w.toasts.length).toBe(2)
  expect(w.toasts[1]).toMatch(/โควตา 5 ชั่วโมงใช้ไป 100%/)
  await measure('five_hour', 91, '2026-11-01T17:00:00Z') // a new window
  expect(w.toasts.length).toBe(3)
  await measure('seven_day', 100, '2026-11-06T00:00:00Z') // straight to 100: one toast, not two
  expect(w.toasts.length).toBe(4)
  expect(w.toasts[3]).toMatch(/โควตารายสัปดาห์ใช้ไป 100%/)
})

test('a quota toast never holds up the measurement', async ($, on) => {
  world(on, {}, { storeHangs: true })
  await $.session.start(START)
  const r = await $.session.measure({ context: { window: 200000 }, rateLimits: [{ kind: 'five_hour', percentUsed: 99 }], changed: ['rateLimits'] })
  expect(r.changed).toEqual(['rateLimits'])
})

test('rows: one per worker with state, pending approval, destination and thread', async ($, on) => {
  world(on, { ...request(), ...workers(), ...threads() })
  await $.session.start(START)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount(pane(surface))
    const rows = (await ui.findAll({ type: 'Box' })).filter(t => /^row-/.test(t.key ?? ''))
    expect(rows.map(r => r.key).sort()).toEqual(['row-worker-2', 'row-worker-3'])
    const w2 = rows.find(r => r.key === 'row-worker-2')?.text ?? ''
    expect(w2).toContain('รออนุมัติ: Bash')
    // Each card carries its own destination (owner 2026-11-03: the tree was dropped).
    expect(w2).toContain('🎯 admin approves a refund in one click')
    const w3 = rows.find(r => r.key === 'row-worker-3')?.text ?? ''
    expect(w3).toContain('ทำงาน · 30m')
    expect(w3).toContain('🎯 new checkout page')
    await ui.unmount()
  }
})

test('STATUS messages from peers are taken by the mod and deduped by id', async ($, on) => {
  world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  const status = (id: string, next: string) => `<cross-session-message from-name="worker-3">\nONSCOPE-STATUS {"id":"${id}","worker":"worker-3","state":"working","next":"${next}"}\n</cross-session-message>`
  expect(await $.session.receive({ origin: { kind: 'peer' }, text: status('m1', 'write tests') })).toMatchObject({ consumed: expect.any(String) })
  expect(await $.session.receive({ origin: { kind: 'peer' }, text: status('m2', 'open the PR') })).toMatchObject({ consumed: expect.any(String) })
  // S6: a message can arrive twice; the late copy of m1 must not roll the row back.
  expect(await $.session.receive({ origin: { kind: 'peer' }, text: status('m1', 'write tests') })).toMatchObject({ consumed: expect.any(String) })
  const ui = await $.ui.mount(pane('terminal'))
  const row = (await ui.findAll({ key: 'row-worker-3' }))[0]?.text ?? ''
  expect(row).toContain('open the PR')
  expect(row).not.toContain('write tests')
  await ui.unmount()
  // Anything else, and a STATUS line from the person's own bridge, reaches the model.
  expect(await $.session.receive({ origin: { kind: 'peer' }, text: 'hello master' })).toEqual({ text: 'hello master' })
  expect(await $.session.receive({ origin: { kind: 'bridge' }, text: status('m3', 'x') })).toMatchObject({ text: expect.any(String) })
})

test('STATUS dedupe is per sender and message id: another worker\'s same id, and a repeated body without an id, both count', async ($, on) => {
  world(on, { ...workers(), ...threads() }, { agents: [] })
  await $.session.start(START)
  const status = (from: string, id: string | undefined, next: string) => `<cross-session-message from-name="${from}">\nONSCOPE-STATUS {${id ? `"id":"${id}",` : ''}"worker":"${from}","state":"working","next":"${next}"}\n</cross-session-message>`
  await $.session.receive({ origin: { kind: 'peer' }, text: status('worker-2', 'm1', 'fix refunds') })
  await $.session.receive({ origin: { kind: 'peer' }, text: status('worker-3', 'm1', 'style checkout') })
  for (const next of ['write tests', 'open the PR', 'write tests']) await $.session.receive({ origin: { kind: 'peer' }, text: status('worker-2', undefined, next) })
  const ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ key: 'row-worker-3' }))[0]?.text).toContain('style checkout')
  expect((await ui.findAll({ key: 'row-worker-2' }))[0]?.text).toContain('write tests')
  await ui.unmount()
})

test('a STATUS of a worker that left workers.json is forgotten: the same name registered again starts clean', async ($, on) => {
  const w = world(on, { ...oldWorkers(), ...threads() }, { agents: [] })
  await $.session.start(START)
  await $.session.receive({ origin: { kind: 'peer' }, text: `<cross-session-message from-name="worker-3">\nONSCOPE-STATUS {"id":"p1","worker":"worker-3","state":"working","next":"old work"}\n</cross-session-message>` })
  const full = w.files[`${DATA}/workers.json`]
  Object.assign(w.files, workers(JSON.parse('text' in full! ? full.text : '{}').workers.slice(0, 1).map((x: { kind?: string }) => ({ ...x, kind: undefined }))))
  await w.clock.advance(1_000)
  Object.assign(w.files, { [`${DATA}/workers.json`]: full! })
  const ui = await $.ui.mount(pane('terminal'))
  const row = (await ui.findAll({ key: 'row-worker-3' }))[0]?.text ?? ''
  expect(row).toMatch(/ไม่ได้รัน/)
  expect(row).not.toContain('old work')
  await ui.unmount()
})

test('views: b board (default), l ล่าสุด', async ($, on) => {
  world(on, { ...workers(), ...threads(), ...journal('sess-w2', ['10:01 prompt  go', '10:05 stop    Wired approve to the endpoint.']) })
  await $.session.start(START)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount(pane(surface))
    expect(await ui.findAll({ key: 'view-t' })).toHaveLength(0)
    // Before any press: the board, รอคุณ then ทำงาน then ว่าง then เสร็จ, empty columns left out. worker-2 waits on the
    // master with nothing for the owner to press, so it works, as the รอคุณ box says (#764).
    expect((await ui.findAll({ type: 'Box' })).filter(b => /^col-/.test(b.key ?? '')).map(b => b.key)).toEqual(['col-ทำงาน'])
    expect((await ui.findAll({ type: 'Box' })).filter(b => /^count-(รอคุณ|ทำงาน|ว่าง|เสร็จ)$/.test(b.key ?? '')).map(b => b.key)).toEqual(['count-รอคุณ', 'count-ทำงาน', 'count-ว่าง', 'count-เสร็จ'])
    expect((await ui.findAll({ key: 'col-ทำงาน' }))[0]?.text).toMatch(/^ทำงาน 2[\s\S]*🎯 new checkout page/)
    expect((await ui.findAll({ key: 'col-ทำงาน' }))[0]?.text).toMatch(/🎯 admin approves a refund in one click/)
    await ui.press({ key: 'view-l' })
    // ล่าสุด: the worker whose journal moved last comes first, with its last turn's summary.
    const recent = (await ui.findAll({ type: 'Box' })).filter(b => b.key?.startsWith('recent-')).map(b => b.key)
    expect(recent[0]).toBe('recent-worker-2')
    expect(await texts(ui)).toMatch(/Wired approve to the endpoint\./)
    await ui.press({ key: 'view-b' })
    expect(await texts(ui)).toMatch(/🎯 new checkout page/)
    await ui.unmount()
  }
})

test('empty state: nothing waiting and no workers still draws the header, quota and Sessions', async ($, on) => {
  world(on, {}, { agents: [] })
  await $.session.start(START)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount(pane(surface))
    const t = await texts(ui)
    expect(t).toMatch(/onscope \/\/ master/)
    expect(t).toMatch(/ไม่มีอะไรรอคุณ ✨ 0 sessions กำลังทำงาน/)
    expect(t).toMatch(/Sessions 0/)
    expect(t).toMatch(/ยังไม่มี worker/)
    await ui.unmount()
  }
})

// #545: the owner's open decisions live in one place the owner finds again, so the master's chat names one only when it
// is added or answered. The master writes D/owner-decisions.md; the pane draws its `- ` lines, read only.
const DECISIONS = `${DATA}/owner-decisions.md`
test('the owner\'s open decisions the master keeps are drawn in their own box, under รอคุณ', async ($, on) => {
  world(on, { ...workers(), ...threads(), [DECISIONS]: { text: '# Open decisions\r\n- merge PR #12 now or after golden?\r\n\n*\trelease 0.5.0 today?\nnot a list line\n-   \n- hidden\u202e text\n- line\u2028separated\n', mtimeMs: NOW } })
  await $.session.start(START)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount(pane(surface))
    const t = await texts(ui)
    expect(t).toMatch(/รอคุณตัดสิน 4/)
    expect(t).toMatch(/1\. merge PR #12 now or after golden\?/)
    expect(t).toMatch(/2\. release 0\.5\.0 today\?/)
    expect(t).toMatch(/3\. hidden text/)
    expect(t).toMatch(/4\. lineseparated/)
    expect(t).not.toContain('\u202e')
    expect(t).not.toMatch(/Open decisions|not a list line/)
    // Nothing for the owner to press, but not nothing at all: the empty line does not say nothing waits.
    expect(before(t, 'ไม่มีคำขอหรือคำถามรอคุณ', 'รอคุณตัดสิน 4')).toBe(true)
    expect(t).not.toMatch(/ไม่มีอะไรรอคุณ/)
    // Read only: no button of its own, so nothing the owner presses here decides one.
    expect((await ui.findAll({ type: 'Button' })).filter(b => /decision/.test(b.key ?? ''))).toEqual([])
    await ui.unmount()
  }
})

test('a decision the master writes shows within a poll, and a cut never splits an emoji', async ($, on) => {
  const w = world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await w.clock.advance(1_000)
  const base = w.invalidates()
  w.files[DECISIONS] = { text: `- ${'y'.repeat(298)}😀 tail\n`, mtimeMs: NOW + 5_000 }
  await w.clock.advance(6_000)
  expect(w.invalidates()).toBeGreaterThan(base)
  const t = await texts(ui)
  expect(t).toMatch(/รอคุณตัดสิน 1/)
  expect(t).toContain(`${'y'.repeat(298)}😀…`)
  expect(t).not.toContain('\ud83d…')
  await ui.unmount()
})

test('no decisions file draws no decisions box', async ($, on) => {
  world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).not.toMatch(/รอคุณตัดสิน|owner-decisions/)
  await ui.unmount()
})

test('a decisions file that cannot be read is a problem line, never an empty list', async ($, on) => {
  world(on, { ...workers(), ...threads(), [DECISIONS]: { unreadable: true, mtimeMs: NOW } })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const t = await texts(ui)
  expect(t).toMatch(/อ่าน owner-decisions\.md ไม่ได้/)
  expect(t).not.toMatch(/รอคุณตัดสิน/)
  await ui.unmount()
})

test('a long decision is cut and past 20 the rest are counted', async ($, on) => {
  const lines = Array.from({ length: 22 }, (_, i) => `- decision ${i + 1} ${i === 0 ? 'x'.repeat(400) : ''}`).join('\n')
  world(on, { [DECISIONS]: { text: lines, mtimeMs: NOW } }, { agents: [] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const t = await texts(ui)
  expect(t).toMatch(/รอคุณตัดสิน 22/)
  expect(t).toMatch(/x…/)
  expect(t).not.toMatch(/x{300}/)
  expect(t).toMatch(/20\. decision 20/)
  expect(t).not.toMatch(/21\. decision 21/)
  expect(t).toMatch(/อีก 2 เรื่องในไฟล์ owner-decisions\.md/)
  await ui.unmount()
})

test('nothing waiting with workers running: the empty line, then the rows', async ($, on) => {
  world(on, { ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toMatch(/ไม่มีอะไรรอคุณ ✨ 1 sessions กำลังทำงาน/)
  expect(await buttons(ui)).toEqual([])
  await ui.unmount()
})

test('outside a master session the pane reads no queue and offers no button', async ($, on) => {
  const w = world(on, { ...request(), ...workers() }, { env: { CLAUDE_CONFIG_DIR: CONFIG } })
  await $.session.start(START)
  const r = await $.command.run(MASTER_CMD)
  expect(r.text).toMatch(/ไม่ใช่ master/)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toMatch(/ไม่ใช่ master/)
  expect(await ui.findAll({ type: 'Button' })).toEqual([])
  expect(w.listed.filter(p => p.startsWith(QUEUE))).toEqual([])
  await ui.unmount()
})

// #591: a desktop master has no ONSCOPE_MASTER; worker.mjs records its session id and folder in master-session.json.
const DESKTOP_ENV = { CLAUDE_CONFIG_DIR: CONFIG, CLAUDE_CODE_ENTRYPOINT: 'claude-desktop', PATH: '/usr/local/bin' }
const desktopRecord = (r: Record<string, unknown>) => ({ text: JSON.stringify({ at: iso(NOW), ...r }), mtimeMs: NOW })
test('a desktop session is the master when the record names its id and folder, once it is written, and not for another id', async ($, on) => {
  const files = { ...request(), ...workers() } as Parameters<typeof world>[1]
  world(on, files, { env: DESKTOP_ENV, idle: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toMatch(/ไม่ใช่ master/)
  await ui.unmount()
  // Recorded after the session started (worker.mjs --master-settings --open): the next /master-pane shows the pane.
  files[`${DATA}/master-session.json`] = desktopRecord({ sessionId: 'sess-master', cwd: '/work/master', desktop: true })
  await $.command.run(MASTER_CMD)
  const on2 = await $.ui.mount(pane('terminal'))
  expect(await texts(on2)).toMatch(/รอคุณ/)
  await on2.unmount()
  // Another session recorded (a /clear, a master opened elsewhere): no longer the master.
  files[`${DATA}/master-session.json`] = desktopRecord({ sessionId: 'sess-other', cwd: '/work/master', desktop: true })
  await $.command.run(MASTER_CMD)
  const off = await $.ui.mount(pane('terminal'))
  expect(await texts(off)).toMatch(/ไม่ใช่ master/)
  await off.unmount()
})

for (const [why, rec, env] of [
  ['a terminal master\'s record (no desktop mark)', { sessionId: 'sess-master', cwd: '/work/master' }, DESKTOP_ENV],
  ['a record of another folder', { sessionId: 'sess-master', cwd: '/work/else', desktop: true }, DESKTOP_ENV],
  ['a session outside the desktop app', { sessionId: 'sess-master', cwd: '/work/master', desktop: true }, { ...DESKTOP_ENV, CLAUDE_CODE_ENTRYPOINT: 'cli' }],
] as const) {
  test(`${why} makes no desktop master`, async ($, on) => {
    const w = world(on, { ...request(), ...workers(), [`${DATA}/master-session.json`]: desktopRecord(rec) }, { env: { ...env }, idle: true })
    await $.session.start(START)
    const ui = await $.ui.mount(pane('terminal'))
    expect(await texts(ui)).toMatch(/ไม่ใช่ master/)
    expect(w.listed.filter(p => p.startsWith(QUEUE))).toEqual([])
    await ui.unmount()
  })
}

test('a worker session (ONSCOPE_CLAIM set) is never a master, even with ONSCOPE_MASTER', async ($, on) => {
  const w = world(on, { ...request(), ...workers() }, { env: { ...MASTER_ENV, ONSCOPE_CLAIM: 'token' } })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await ui.findAll({ type: 'Button' })).toEqual([])
  expect(w.listed.filter(p => p.startsWith(QUEUE))).toEqual([])
  await ui.unmount()
})

// #465: Claude Code's background service, started by a `claude --bg` run with the master's environment, gave it to every
// background session after; each read as a master (ONSCOPE_MASTER inherited) and ran the whole poll in its worktree.
test('a background session that inherited the master\'s variables in its own worktree is no master', async ($, on) => {
  const w = world(on, { ...request(), ...workers(), ...closedSession('/work/old') }, { idle: true })
  w.self.root = '/work/shop-demo-web-workers/worker-3'
  await $.session.start({ ...START, cwd: w.self.root })
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toMatch(/ไม่ใช่ master/)
  await missPolls(w)
  expect(w.listed.filter(p => p.startsWith(QUEUE))).toEqual([])
  expect(w.runs.filter(r => r[0] === 'grep' || r.includes('agents'))).toEqual([])
  await ui.unmount()
})

test('a master whose root moved below ONSCOPE_CWD is the master; a folder that only starts with its name is not', async ($, on) => {
  const w = world(on, { ...request(), ...workers() }, { idle: true })
  w.self.root = '/work/master/.claude/worktrees/side'
  await $.session.start({ ...START, cwd: w.self.root })
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toMatch(/รอคุณ/)
  await ui.unmount()
  w.self.root = '/work/master-old'
  await $.session.start({ ...START, cwd: w.self.root })
  const other = await $.ui.mount(pane('terminal'))
  expect(await texts(other)).toMatch(/ไม่ใช่ master/)
  await other.unmount()
})

test('a master whose root is a link to ONSCOPE_CWD is the master', async ($, on) => {
  const w = world(on, { ...request(), ...workers() }, { idle: true })
  w.self.root = '/links/master'
  w.self.links['/links/master'] = '/work/master'
  await $.session.start({ ...START, cwd: w.self.root })
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).not.toMatch(/ไม่ใช่ master/)
  expect(await texts(ui)).toMatch(/รอคุณ/)
  await ui.unmount()
})

test('the pane wakes and stops a worker without the master\'s variables, so a background service it starts has none', async ($, on) => {
  const w = world(on, { ...workers(), ...asking('ใช้คลิปรีวิวเดิมหรือถ่ายใหม่? [คลิปเดิม | ถ่ายใหม่]') }, { idle: true, env: { ...MASTER_ENV, CMUX_SOCKET_PATH: '/tmp/cmux.sock', CLAUDECODE: '1' } })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  expect(woke(w)).toEqual(['ถ่ายใหม่'])
  expect(w.claudeEnvs.some(c => c.argv[1] === 'agents')).toBe(true)
  const wakes = w.claudeEnvs.filter(c => c.argv[1] === '--resume' || c.argv[1] === 'stop' || c.argv[1] === 'agents')
  expect(wakes.filter(c => c.argv[1] !== 'agents').map(c => c.argv[1])).toEqual(['stop', '--resume'])
  for (const c of wakes) {
    expect(Object.keys(c.env).filter(k => /^(ONSCOPE_|CMUX_|CLAUDECODE$)/.test(k))).toEqual([])
    expect(c.env.PATH).toBe('/usr/local/bin') // the rest of the environment is kept
  }
  await ui.unmount()
})

// #465: a closed worker's question asked processLive at every poll, and each one grepped its whole transcript (22 MB).
test('a closed session\'s folder is read from its transcript once across polls, again only when the file changes', async ($, on) => {
  const files = closedSession('/work/old')
  const w = world(on, files, { idle: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await missPolls(w, 12)
  const greps = () => w.runs.filter(r => r[0] === 'grep').length
  expect(greps()).toBe(1)
  const t = `${CONFIG}/projects/-work-old/sess-gone.jsonl`
  files[t] = { text: `${(files[t] as { text: string }).text}{"type":"user","cwd":"/work/old"}\n`, mtimeMs: NOW + 1 }
  await missPolls(w, 3)
  expect(greps()).toBe(2)
  await ui.unmount()
})

test('a closed session\'s transcript that names no folder is grepped once, not at every poll', async ($, on) => {
  const files = closedSession('/work/old')
  files[`${CONFIG}/projects/-work-old/sess-gone.jsonl`] = { text: '{"type":"user"}\n', mtimeMs: NOW - 60_000 }
  const w = world(on, files, { idle: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await missPolls(w, 12)
  expect(w.runs.filter(r => r[0] === 'grep').length).toBe(1)
  await ui.unmount()
})

test('a grep killed by a signal is not kept: the next poll reads the transcript again', async ($, on) => {
  const files = closedSession('/work/old')
  const t = `${CONFIG}/projects/-work-old/sess-gone.jsonl`
  files[t] = { ...(files[t] as { text: string; mtimeMs: number }), grepKilled: true }
  const w = world(on, files, { idle: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await missPolls(w, 12)
  expect(w.runs.filter(r => r[0] === 'grep').length).toBeGreaterThan(1)
  await ui.unmount()
})

test('the waiting block and the rows carry the Thai labels of master-pane.md', async ($, on) => {
  world(on, { ...request(), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const all = await texts(ui)
  expect(all).toMatch(/รอคุณ 1/)
  expect(all).toMatch(/Sessions 2/)
  expect(await label(ui, 'view-b')).toBe('บอร์ด')
  expect(await label(ui, 'view-l')).toBe('ล่าสุด')
  await ui.unmount()
})

test('a worker question is a card; a choice wakes the worker with it, as a user message', async ($, on) => {
  const w = world(on, { ...workers(), ...asking('ใช้คลิปรีวิวเดิมหรือถ่ายใหม่? [คลิปเดิม | ถ่ายใหม่]') }, { idle: true, cmux: true })
  await $.session.start(START)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount(pane(surface))
    const all = await texts(ui)
    expect(all).toMatch(/worker-3 \? ใช้คลิป/)
    expect(all).toContain('ใช้คลิปรีวิวเดิมหรือถ่ายใหม่?')
    expect(all).not.toContain('[คลิปเดิม')
    const opts = (await ui.findAll({ type: 'Button' })).filter(b => (b.key ?? '').startsWith('ans-worker-3-'))
    expect(opts.map(b => b.text)).toEqual(['คลิปเดิม', 'ถ่ายใหม่', 'ไม่ทำ', 'เก็บไว้ทีหลัง', 'อื่นๆ (พิมพ์คำตอบเอง)'])
    expect(opts.map(b => b.props.hotkey ?? null)).toEqual(['1', '2', null, null, null]) // a plain Button draws its key as `1: `
    expect(await Promise.all(opts.map(b => filled(ui, b.key ?? '')))).toEqual([true, false, false, false, false])
    // The row carries the badge too.
    expect((await ui.findAll({ key: 'row-worker-3' }))[0]?.text).toMatch(/\? คำถาม/)
    await ui.unmount()
  }
  let ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  // In the background: the owner stays in the master.
  expect(woke(w)).toEqual(['ถ่ายใหม่'])
  expect(w.toasts.at(-1)).toMatch(/ตอบ worker-3 แล้ว: ถ่ายใหม่/)
  // Answered: gone from the master at once, and still gone after the pane looked for it in its transcript and found
  // the woken prompt there (#596).
  w.live.transcript = `${JSON.stringify({ ...REAL_ANSWER, timestamp: iso(NOW + 1_000), message: { role: 'user', content: 'ถ่ายใหม่' } })}\n`
  const shown = async () => (await ui.findAll({ type: 'Button' })).map(b => b.key).filter(k => /^(ans|resend)-/.test(k ?? ''))
  expect(await shown()).toEqual([])
  expect(await texts(ui)).toContain('ไม่มีอะไรรอคุณ')
  await ui.unmount()
  await w.clock.advance(6_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await shown()).toEqual([])
  expect(w.sends).toEqual([]) // never across sessions while it is idle: a worker takes that as a peer's word
  expect(w.fills).toEqual([])
  expect(w.decisions()).toEqual({})
  await ui.unmount()
})

// A busy worker gets an answer as a cross-session message, which it reads when it gets to it: the pane keeps
// looking until the worker's transcript holds the answer.
test('an answer sent as a message comes back until it is in the worker transcript; a tool result quoting it does not count', async ($, on) => {
  const q = 'แผนให้ทุก worker มี worktree ของตัวเอง แต่ยังมีทางใช้ session ว่างในโฟลเดอร์หลัก ซึ่งไม่ใช่ worktree ควรทำอย่างไร'
  const a = 'เลิกทางใช้ session ว่าง: ทุก worker เปิด session ใหม่ด้วย claude --worktree <name> เสมอ (แนะนำ)'
  const w = world(on, { ...workers(), ...asking(`${q} [${a} | เก็บทางนี้ไว้แต่ให้ session นั้นเข้า worktree ก่อนเริ่มงาน | เก็บทางนี้ไว้เป็นข้อยกเว้นเดียว]`) })
  const line = (o: unknown) => JSON.stringify(o)
  const at = (ms: number) => new Date(NOW + ms).toISOString()
  // Before the send; after it, a tool result that quotes the choice (the worker reading its thread) and a
  // message that only holds it.
  w.live.transcript = [
    line({ type: 'user', timestamp: at(-60_000), message: { content: a } }),
    line({ type: 'user', timestamp: at(1_000), message: { content: [{ type: 'tool_result', content: `waiting_on_owner: ${q} [${a} | …]` }] } }),
    line({ type: 'user', timestamp: at(2_000), message: { content: `ไม่ ${a}` } }),
  ].join('\n')
  // Its inbox cannot be written: the answer goes as before, its words in the message, looked for in the transcript (#628).
  w.live.failPaths.add(`${DATA}/inbox/worker-3.jsonl`)
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  const shown = async () => (await ui.findAll({ type: 'Button' })).map(b => b.key).filter(k => /^(ans|resend)-/.test(k ?? ''))
  await ui.press({ key: 'ans-worker-3-0' })
  expect(w.sends.map(x => x.text)).toEqual([a])
  expect(await shown()).toEqual([])
  // The pane stays open and nothing else changes: the poll looks, and the question comes back.
  await w.clock.advance(6_000)
  expect(await texts(ui)).toContain(`⚠ คำตอบ "${a}" ยังไม่ถึง worker-3`)
  expect(await shown()).toEqual(['ans-worker-3-other'])
  await ui.unmount()
  // Still not there a minute on: still shown (a single look no longer decides it).
  await w.clock.advance(60_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await shown()).toEqual(['ans-worker-3-other'])
  await ui.unmount()
  // It had gone through, queued while the worker was busy (an enqueue is written at once).
  w.live.transcript += `\n${line({ type: 'queue-operation', operation: 'enqueue', timestamp: at(30_000), content: a })}`
  await w.clock.advance(10_000) // the next look, 40 s after the last
  ui = await $.ui.mount(pane('terminal'))
  expect(await shown()).toEqual([])
  const reads = w.runs.filter(r => r[0] === '/bin/dd').length
  await ui.unmount()
  await w.clock.advance(60_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await shown()).toEqual([])
  expect(w.runs.filter(r => r[0] === '/bin/dd').length).toBe(reads) // seen: never read for it again
  await ui.unmount()
})

test('an answer sent as a message and not found is looked for at 5 s, and again after 10, 20, 40 s, then every 60 s: one read per worker per look', async ($, on) => {
  const w = world(on, { ...workers(), ...asking('merge PR #1 ไหม [merge เลย | รอก่อน] ;; push branch ขึ้น origin [push | ไม่ push]') })
  w.live.transcript = ''
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  await ui.press({ key: 'ans-worker-3-1-0' }) // both answers go in one message, under two keys
  await ui.unmount()
  const tails = () => w.runs.filter(r => r[0] === '/bin/dd').length
  const readsAt: number[] = []
  for (let s = 1; s <= 200; s++) {
    const before = tails()
    await w.clock.advance(1_000)
    if (tails() > before) readsAt.push(s)
    expect(tails() - before).toBeLessThanOrEqual(1)
  }
  expect(w.sends).toHaveLength(1)
  expect(readsAt).toEqual([5, 15, 35, 75, 135, 195])
})

test('a question its thread writes again (waiting_at) after the answer landed is asked again; a later Next alone does not', async ($, on) => {
  const q = 'push ได้ไหม [push เลย | รอก่อน]'
  const path = `${DATA}/domains/shop-demo/threads/checkout.md`
  const write = (askedAt: number, mtimeMs: number, next = 'Wire the approve button.') => {
    w.files[path] = { text: thread('thread:checkout', 'new checkout page', q).replace('waiting_on_owner:', `waiting_at: ${new Date(askedAt).toISOString()}\nwaiting_on_owner:`).replace('Wire the approve button.', next), mtimeMs }
  }
  const w = world(on, { ...workers(), ...threads() }, { idle: true, cmux: true })
  write(NOW - 60_000, NOW - 60_000)
  w.live.transcript = JSON.stringify({ type: 'user', timestamp: new Date(NOW + 500).toISOString(), message: { content: 'รอก่อน' } })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  await w.clock.advance(3_000)
  await ui.unmount()
  // The worker updates its Next: the question line is as it was, so it stays answered.
  write(NOW - 60_000, NOW + 10_000, 'Pushing now.')
  await w.clock.advance(2_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).not.toContain('push ได้ไหม')
  await ui.unmount()
  // It writes the same question again: asked again, with its buttons.
  write(NOW + 20_000, NOW + 20_000)
  await w.clock.advance(2_000)
  expect(w.statuses.at(-1)).toMatch(/🔔 1 รอคุณ/)
  ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ type: 'Button' })).map(b => b.key)).toContain('ans-worker-3-1')
  await ui.unmount()
})

test('with waiting_stamps, only the question\'s own stamp asks it again: a rewrite that keeps it leaves the answer standing', async ($, on) => {
  const q = 'push ได้ไหม [push เลย | รอก่อน]'
  const other = 'ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่]'
  const path = `${DATA}/domains/shop-demo/threads/checkout.md`
  const iso = (ms: number) => new Date(NOW + ms).toISOString()
  // waiting_at is the write's time; each question's stamp is when it was first asked in its words.
  const write = (at: number, line: [string, number][]) => {
    w.files[path] = { text: thread('thread:checkout', 'new checkout page', line.map(([x]) => x).join(' ;; ')).replace('waiting_on_owner:', `waiting_at: ${iso(at)}\nwaiting_stamps: ${line.map(([, ms]) => iso(ms)).join(' ;; ')}\nwaiting_on_owner:`), mtimeMs: NOW + at }
  }
  const w = world(on, { ...workers(), ...threads() }, { idle: true, cmux: true })
  write(-60_000, [[q, -60_000]])
  w.live.transcript = JSON.stringify({ type: 'user', timestamp: iso(500), message: { content: 'รอก่อน' } })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  await w.clock.advance(3_000)
  await ui.unmount()
  // The worker adds a question before it takes the answered one out: waiting_at is newer than the landing, but the
  // answered question keeps its stamp, so it is not asked again (an older pane asked it again here).
  write(10_000, [[q, -60_000], [other, 10_000]])
  await w.clock.advance(2_000)
  ui = await $.ui.mount(pane('terminal'))
  let all = await texts(ui)
  expect(all).toContain('ใช้คลิปเดิม?')
  expect(all).not.toContain('push ได้ไหม')
  await ui.unmount()
  // It takes it out and asks it again between two polls: map.mjs gives it a new stamp, newer than the landing.
  write(20_000, [[other, 10_000], [q, 20_000]])
  await w.clock.advance(2_000)
  ui = await $.ui.mount(pane('terminal'))
  all = await texts(ui)
  expect(all).toContain('push ได้ไหม')
  expect(before(all, 'ใช้คลิปเดิม?', 'push ได้ไหม')).toBe(true)
  await ui.unmount()
})

test('an answer is looked for from where the transcript ended at the send: one that a busy worker buried under 4 MB is still found', async ($, on) => {
  const w = world(on, { ...workers(), ...asking('push ได้ไหม [push เลย | รอก่อน]') })
  const line = (o: unknown) => JSON.stringify(o)
  const at = (ms: number) => new Date(NOW + ms).toISOString()
  w.live.transcript = `${line({ type: 'user', timestamp: at(-60_000), message: { content: 'x'.repeat(200_000) } })}\n`
  const size = bytes(w.live.transcript).length
  // Its inbox cannot be written: the answer goes as before, its words in the message, looked for in the transcript (#628).
  w.live.failPaths.add(`${DATA}/inbox/worker-3.jsonl`)
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1' })
  await ui.unmount()
  // Queued while the worker was busy, then 4 MB of its work: a 3 MB tail no longer holds the answer.
  w.live.transcript += `${line({ type: 'queue-operation', operation: 'enqueue', timestamp: at(1_000), content: 'รอก่อน' })}\n`
  for (let i = 0; i < 40; i++) w.live.transcript += `${line({ type: 'assistant', timestamp: at(2_000 + i), message: { content: [{ type: 'text', text: 'y'.repeat(100_000) }] } })}\n`
  await w.clock.advance(6_000)
  const dd = w.runs.filter(r => r[0] === '/bin/dd')
  expect(dd.length).toBeGreaterThan(0)
  expect(dd[0]).toContain(`skip=${Math.floor(size / 65_536)}`)
  // Never the 3 MB tail (the usage-limit read takes its own 64 KB tail: lib/limit.ts).
  expect(w.runs.filter(r => r[0] === '/usr/bin/tail' && r[2] !== '65536')).toEqual([])
  const again = await $.ui.mount(pane('terminal'))
  expect(await texts(again)).not.toContain('ยังไม่ถึง')
  await again.unmount()
})

test('the master\'s session start clears masterPaneReplies, which a pane before 0.3.11 kept, and nothing else', async ($, on) => {
  const w = world(on, { ...workers(), ...threads() }, { idle: true })
  w.store.set('masterPaneReplies', [['worker-3', { text: 'เช็ค CI ด้วย', at: NOW - 86_400_000 }]])
  w.store.set('masterPaneTheme', 'amber')
  await $.session.start(START)
  await w.clock.advance(10)
  expect(w.store.has('masterPaneReplies')).toBe(false)
  expect(w.store.get('masterPaneTheme')).toBe('amber')
})

test('a session that is no master leaves masterPaneReplies alone', async ($, on) => {
  const w = world(on, {}, { env: { CLAUDE_CONFIG_DIR: CONFIG, PATH: '/usr/local/bin' } })
  w.store.set('masterPaneReplies', [['worker-3', { text: 'x', at: NOW }]])
  await $.session.start(START)
  await w.clock.advance(10)
  expect(w.store.has('masterPaneReplies')).toBe(true)
})

// The incident's own state: an answer kept in the store by the old one-look check, never delivered.
test('an answer stored as sent by an older pane is looked for again, and its question comes back', async ($, on) => {
  const w = world(on, { ...workers(), ...asking('ใช้คลิปรีวิวเดิมหรือถ่ายใหม่? [คลิปเดิม | ถ่ายใหม่]') }, { idle: true, cmux: true })
  w.store.set('masterPaneAnswered', [['worker-3\nใช้คลิปรีวิวเดิมหรือถ่ายใหม่?', { text: 'คลิปเดิม', at: NOW - 3_600_000, ws: '9A8ED0B5-0174-4BF9-9EA2-574056C5C164', panel: '0DF315B9-DD55-4388-8579-18885DED5E65', stuck: false, checked: true }]])
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toContain('⚠ คำตอบ "คลิปเดิม" ยังไม่ถึง worker-3')
  await ui.unmount()
})

test('every open question of a worker shows at once; an answer names its question and leaves the others', async ($, on) => {
  const w = world(on, { ...workers(), ...asking('merge PR #1 ไหม [merge เลย | รอก่อน] ;; [อนุมัติ] push branch ขึ้น origin [push | ไม่ push]') }, { idle: true, cmux: true, agents: AGENTS.map(a => ({ ...a, status: 'idle', state: undefined })) })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const keys = async () => (await ui.findAll({ type: 'Button' })).map(b => b.key).filter(k => /^ans-/.test(k ?? ''))
  expect(await keys()).toEqual(['ans-worker-3-0', 'ans-worker-3-1', 'ans-worker-3-no', 'ans-worker-3-later', 'ans-worker-3-other', 'ans-worker-3-1-0', 'ans-worker-3-1-1', 'ans-worker-3-1-no', 'ans-worker-3-1-later', 'ans-worker-3-1-other'])
  expect(await texts(ui)).toContain('รอคุณ 2')
  // worker-2 asks nothing and does nothing: its card is under ว่าง with its Next and its actions.
  expect(await texts(ui)).toMatch(/ว่าง 1[\s\S]*worker-2[\s\S]*Wire the approve button\./)
  const w2 = (await ui.findAll({ type: 'Button' })).map(b => b.key).filter(k => /-worker-2$/.test(k ?? ''))
  expect(w2).toEqual(['reply-worker-2', 'open-worker-2'])
  expect((await ui.findAll({ key: 'row-worker-3' }))[0]?.text).toMatch(/\? คำถาม 2 ข้อ/)
  // A pick is held until every question has one (owner 2026-11-03: the worker started on the first answer).
  await ui.press({ key: 'ans-worker-3-1-0' })
  expect(sends(w)).toEqual([])
  expect(await keys()).toEqual(['ans-worker-3-0', 'ans-worker-3-1', 'ans-worker-3-no', 'ans-worker-3-later', 'ans-worker-3-other', 'ans-worker-3-1-change'])
  expect(await texts(ui)).toContain('ตอบแล้ว 1/2')
  await ui.press({ key: 'ans-worker-3-1-change' })
  expect(await texts(ui)).toContain('ตอบแล้ว 0/2')
  await ui.press({ key: 'ans-worker-3-1-0' })
  await ui.press({ key: 'ans-worker-3-0' })
  expect(sends(w)).toEqual(['คำตอบทุกข้อ (2): 1. merge PR #1 ไหม → merge เลย ;; 2. push branch ขึ้น origin → push'])
  expect(await keys()).toEqual([])
  // Kept in the store: a reload of the master does not ask them again.
  expect((w.store.get('masterPaneAnswered') as unknown[]).length).toBe(2)
  await ui.unmount()
})

test('a question added to an open set joins the held picks and sends nothing; the full set sends once', async ($, on) => {
  const w = world(on, { ...workers(), ...threads(), [CHECKOUT]: { text: inSet('ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่] ;; ปุ่มสีไหน? [เขียว | ฟ้า]', SET, NOW - 60_000), mtimeMs: NOW - 60_000 } }, { idle: true, cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  expect(await texts(ui)).toContain('ตอบแล้ว 1/2')
  await ui.unmount()
  // The worker adds a question to its open set (map.mjs keeps the set's id): the pick stays held.
  w.files[CHECKOUT] = { text: inSet('ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่] ;; ปุ่มสีไหน? [เขียว | ฟ้า] ;; ลงวันไหน? [ศุกร์ | จันทร์]', SET, NOW + 5_000), mtimeMs: NOW + 5_000 }
  await w.clock.advance(6_000)
  const again = await $.ui.mount(pane('terminal'))
  expect(await texts(again)).toContain('ตอบแล้ว 1/3')
  await again.press({ key: 'ans-worker-3-1-1' })
  expect(sends(w)).toEqual([])
  await again.press({ key: 'ans-worker-3-2-0' })
  expect(sends(w)).toEqual(['คำตอบทุกข้อ (3): 1. ใช้คลิปเดิม? → คลิปเดิม ;; 2. ปุ่มสีไหน? → ฟ้า ;; 3. ลงวันไหน? → ศุกร์'])
  await again.unmount()
})

test('a review item is a set of its own: a question beside it is sent at once, and a review item alone marks no row as asking', async ($, on) => {
  const review = '[รีวิว] เก็บ route เก่าไว้ไหม [เก็บไว้ (แนะนำ) | ลบทิ้ง]'
  const w = world(on, { ...workers(), ...threads(), [CHECKOUT]: { text: inSet(`${review} ;; ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่]`, SET, NOW - 60_000), mtimeMs: NOW - 60_000 } }, { idle: true, cmux: true })
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  expect(await rowOf(ui, 'worker-3')).toContain('คำถาม 1 ข้อ รอคำตอบ')
  await ui.press({ key: 'ans-worker-3-1-0' })
  expect(sends(w)).toHaveLength(1)
  expect(await texts(ui)).not.toContain('ตอบแล้ว 1/2')
  await ui.unmount()
  w.files[CHECKOUT] = { text: inSet(review, SET, NOW + 5_000), mtimeMs: NOW + 5_000 }
  await w.clock.advance(6_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toMatch(/รีวิวทีหลัง 1/)
  expect(await rowOf(ui, 'worker-3')).not.toContain('รอคำตอบ')
  await ui.unmount()
})

test('ส่งเท่าที่ตอบ sends the picks so far, marked partial; the rest of the set stays open and is sent together', async ($, on) => {
  const w = world(on, { ...workers(), ...threads(), [CHECKOUT]: { text: inSet('ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่] ;; ปุ่มสีไหน? [เขียว | ฟ้า] ;; ลงวันไหน? [ศุกร์ | จันทร์]', SET, NOW - 60_000), mtimeMs: NOW - 60_000 } }, { idle: true, cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const keys = async () => (await ui.findAll({ type: 'Button' })).map(b => b.key ?? '')
  expect(await keys()).not.toContain('send-part-worker-3')
  await ui.press({ key: 'ans-worker-3-1-0' })
  expect(await label(ui, 'send-part-worker-3')).toBe('ส่งเท่าที่ตอบ (1)')
  await ui.press({ key: 'send-part-worker-3' })
  expect(sends(w)).toEqual(['คำตอบบางข้อ (1/3) คุณเลือกส่งเท่าที่ตอบ ข้อที่เหลือยังเปิดอยู่: 1. ปุ่มสีไหน? → เขียว'])
  expect(await keys()).toContain('ans-worker-3-0')
  expect(await keys()).not.toContain('ans-worker-3-1-0')
  // The sent one counts as answered: the other two are held for each other, then go together.
  await ui.press({ key: 'ans-worker-3-0' })
  expect(sends(w)).toHaveLength(1)
  await ui.press({ key: 'ans-worker-3-2-1' })
  expect(sends(w).at(-1)).toBe('คำตอบทุกข้อ (2): 1. ใช้คลิปเดิม? → คลิปเดิม ;; 2. ลงวันไหน? → จันทร์')
  await ui.unmount()
})

test('picks left held when the worker takes the set\'s other question out are sent with ส่งคำตอบ, as the whole set', async ($, on) => {
  const three = 'ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่] ;; ปุ่มสีไหน? [เขียว | ฟ้า] ;; ลงวันไหน? [ศุกร์ | จันทร์]'
  const w = world(on, { ...workers(), ...threads(), [CHECKOUT]: { text: inSet(three, SET, NOW - 60_000), mtimeMs: NOW - 60_000 } }, { idle: true, cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  await ui.press({ key: 'ans-worker-3-1-1' })
  await ui.unmount()
  // The worker decides the third itself and takes it out: the set keeps its id (two of its questions are left).
  w.files[CHECKOUT] = { text: inSet('ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่] ;; ปุ่มสีไหน? [เขียว | ฟ้า]', SET, NOW + 5_000), mtimeMs: NOW + 5_000 }
  await w.clock.advance(6_000)
  const again = await $.ui.mount(pane('terminal'))
  expect(await label(again, 'send-part-worker-3')).toBe('ส่งคำตอบ (2)')
  await again.press({ key: 'send-part-worker-3' })
  expect(sends(w)).toEqual(['คำตอบทุกข้อ (2): 1. ใช้คลิปเดิม? → คลิปเดิม ;; 2. ปุ่มสีไหน? → ฟ้า'])
  await again.unmount()
})

test('a question added after a sent answer that has not landed yet is sent at once, not held for it', async ($, on) => {
  // Busy: the answer goes as a cross-session message, not yet read.
  const w = world(on, { ...workers(), ...threads(), [CHECKOUT]: { text: inSet('ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่]', SET, NOW - 60_000), mtimeMs: NOW - 60_000 } })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  expect(sends(w)).toEqual(['คลิปเดิม'])
  await ui.unmount()
  await w.clock.advance(6_000) // not in the transcript: back, still unseen
  w.files[CHECKOUT] = { text: inSet('ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่] ;; ปุ่มสีไหน? [เขียว | ฟ้า]', SET, NOW + 7_000), mtimeMs: NOW + 7_000 }
  await w.clock.advance(2_000)
  const again = await $.ui.mount(pane('terminal'))
  expect(await texts(again)).toContain('⚠ คำตอบ "คลิปเดิม" ยังไม่ถึง worker-3')
  await again.press({ key: 'ans-worker-3-1-0' })
  expect(sends(w).at(-1)).toBe('ปุ่มสีไหน? → เขียว')
  await again.unmount()
})

test('an open approval is no part of the set: the design answers go once their set is complete, the approval alone', async ($, on) => {
  const line = '[อนุมัติ] merge PR #3 เมื่อ CI เขียว? [merge | รอก่อน] ;; ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่] ;; ปุ่มสีไหน? [เขียว | ฟ้า]'
  const w = world(on, { ...workers(), ...threads(), [CHECKOUT]: { text: inSet(line, SET, NOW - 60_000), mtimeMs: NOW - 60_000 } }, { idle: true, cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-1-0' })
  expect(sends(w)).toEqual([])
  expect(await texts(ui)).toContain('ตอบแล้ว 1/2')
  await ui.press({ key: 'ans-worker-3-2-1' })
  expect(sends(w)).toEqual(['คำตอบทุกข้อ (2): 1. ใช้คลิปเดิม? → คลิปเดิม ;; 2. ปุ่มสีไหน? → ฟ้า'])
  // The set's wake is in its transcript: the approval's wake may stop the session (#596).
  w.live.transcript = `${JSON.stringify({ ...REAL_ANSWER, timestamp: iso(NOW + 1_000), message: { role: 'user', content: sends(w)[0] } })}\n`
  await ui.press({ key: 'ans-worker-3-0' })
  expect(sends(w).at(-1)).toBe('merge PR #3 เมื่อ CI เขียว? → merge')
  await ui.unmount()
})

test('approvals alone (a set id of their own) are each answered at once; ทิ้ง on a set\'s question sends the rest as partial', async ($, on) => {
  const w = world(on, { ...workers(), ...threads(), [CHECKOUT]: { text: inSet('[อนุมัติ] push? [push | รอก่อน] ;; [อนุมัติ] ลบ bucket? [ลบ | เก็บไว้]', SET, NOW - 60_000), mtimeMs: NOW - 60_000 } }, { idle: true, cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  expect(sends(w)).toEqual(['push? → push'])
  await ui.unmount()
  w.files[CHECKOUT] = { text: inSet('ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่] ;; ปุ่มสีไหน? [เขียว | ฟ้า] ;; ลงวันไหน? [ศุกร์ | จันทร์]', '2026-11-05T10:10:00.000Z', NOW + 5_000), mtimeMs: NOW + 5_000 }
  await w.clock.advance(6_000)
  const again = await $.ui.mount(pane('terminal'))
  const keys = (await again.findAll({ type: 'Button' })).map(b => b.key ?? '')
  // The first choice of each of the three questions (ใช้คลิปเดิม?, ปุ่มสีไหน?, ลงวันไหน?), in that order.
  const firsts = keys.filter(k => /^ans-worker-3(-\d+)?-0$/.test(k))
  expect(firsts).toHaveLength(3)
  const [a = '', b = '', c = ''] = firsts
  await again.press({ key: a })
  await again.press({ key: b })
  await again.press({ key: `close-q-${c.replace(/^ans-/, '').replace(/-0$/, '')}` })
  expect(sends(w).at(-1)).toBe('คำตอบบางข้อ (2/3) คุณเลือกส่งเท่าที่ตอบ ข้อที่เหลือยังเปิดอยู่: 1. ใช้คลิปเดิม? → คลิปเดิม ;; 2. ปุ่มสีไหน? → เขียว')
  await again.unmount()
})

test('a twin across sets: the worker asking it alone gets the answer at once, the other holds it until its set is complete', async ($, on) => {
  const refund = `${DATA}/domains/shop-demo/threads/refund-flow.md`
  const ask = 'ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่]'
  const w = world(on, {
    ...workers(), ...threads(),
    [refund]: { text: inSet(ask, '2026-11-05T09:58:00.000Z', NOW - 120_000).replace('id: thread:checkout', 'id: thread:refund-flow'), mtimeMs: NOW - 120_000 },
    [CHECKOUT]: { text: inSet(`${ask} ;; ปุ่มสีไหน? [เขียว | ฟ้า]`, SET, NOW - 60_000), mtimeMs: NOW - 60_000 },
  }, { idle: true, cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-2-0' }) // drawn once, for both workers
  expect(sends(w)).toEqual(['คลิปเดิม'])
  expect(await texts(ui)).toContain('ตอบแล้ว 1/2')
  await ui.press({ key: 'ans-worker-3-1-0' })
  expect(sends(w).at(-1)).toBe('คำตอบทุกข้อ (2): 1. ใช้คลิปเดิม? → คลิปเดิม ;; 2. ปุ่มสีไหน? → เขียว')
  expect(sends(w)).toHaveLength(2)
  await ui.unmount()
})

test('two question sets of one worker are answered and sent apart', async ($, on) => {
  const other = `${DATA}/domains/shop-demo/threads/emails.md`
  const w = world(on, {
    ...workers(), ...threads(),
    [CHECKOUT]: { text: inSet('ใช้คลิปเดิม? [คลิปเดิม | ถ่ายใหม่] ;; ปุ่มสีไหน? [เขียว | ฟ้า]', SET, NOW - 60_000), mtimeMs: NOW - 60_000 },
    [other]: { text: inSet('ส่งอีเมลยืนยันไหม? [ส่ง | ไม่ส่ง]', '2026-11-05T10:05:00.000Z', NOW - 30_000, 'sess-w3').replace('id: thread:checkout', 'id: thread:emails'), mtimeMs: NOW - 30_000 },
  }, { idle: true, cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-worker-3-0' })
  await ui.press({ key: 'ans-worker-3-2-0' }) // the other set's one question: sent at once, the first set still held
  expect(sends(w)).toEqual(['ส่งอีเมลยืนยันไหม? → ส่ง'])
  await ui.press({ key: 'ans-worker-3-1-0' })
  expect(sends(w).at(-1)).toBe('คำตอบทุกข้อ (2): 1. ใช้คลิปเดิม? → คลิปเดิม ;; 2. ปุ่มสีไหน? → เขียว')
  await ui.unmount()
})

test('a long question and its choices are shown whole, never cut', async ($, on) => {
  const long = 'Group 2 (staging) ใช้เงิน OpenAI ไม่เกิน US$5 และสร้าง campaign measurement ใหม่ใน staging ได้ไหม เพื่อวัด cost และ latency ของทุก model'
  const a = 'ยืนยัน รันได้ ใช้งบไม่เกิน US$5 แล้วลบ campaign ทิ้งหลังวัดเสร็จ'
  const b = 'ข้าม Group 2 ไปก่อน วัดแค่ Group 1 จาก metric ที่มีอยู่แล้ว'
  world(on, { ...workers(), ...asking(`${long} [${a} | ${b}]`) })
  await $.session.start(START)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount(pane(surface))
    const all = (await texts(ui)).replace(/\s+/g, ' ')
    for (const want of [long, a, b]) expect(all).toContain(want)
    expect(all).not.toMatch(/…/)
    await ui.unmount()
  }
})

test('a question written with no choices gets ขอตัวเลือก, which asks the worker to rewrite it; an open [] one does not', async ($, on) => {
  const w = world(on, { ...workers(), ...asking('ราคาส่งฟรีเริ่มที่เท่าไร') }, { idle: true, cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const keys = async () => (await ui.findAll({ type: 'Button' })).map(b => b.key).filter(k => /^ans-/.test(k ?? ''))
  expect(await keys()).toEqual(['ans-worker-3-no', 'ans-worker-3-later', 'ans-worker-3-choices', 'ans-worker-3-other'])
  await ui.press({ key: 'ans-worker-3-choices' })
  expect(sends(w).at(-1)).toMatch(/^ราคาส่งฟรีเริ่มที่เท่าไร → ขอตัวเลือก: เขียนคำถามนี้ใหม่/)
  await ui.unmount()
})

test('a worker whose registry thread lacks the thread: prefix still gets its question with buttons', async ($, on) => {
  const list = JSON.parse(workers()[`${DATA}/workers.json`].text).workers.map((w: { thread: string }) => ({ ...w, thread: w.thread.replace(/^thread:/, '') }))
  world(on, { ...workers(list), ...asking('ใช้คลิปรีวิวเดิมหรือถ่ายใหม่? [คลิปเดิม | ถ่ายใหม่]') }, { idle: true, cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const all = (await texts(ui)).replace(/\s+/g, ' ')
  expect(all).not.toContain('session ของคำถามนี้ปิดอยู่')
  expect(all).not.toContain('ไม่ได้เป็น worker แล้ว')
  const keys = (await ui.findAll({ type: 'Button' })).map(b => b.key).filter(k => /^ans-/.test(k ?? ''))
  expect(keys).toContain('ans-worker-3-0')
  await ui.unmount()
})

test('questions in a thread no worker holds are shown: handed to its session while it runs, without buttons once it is closed', async ($, on) => {
  const list = JSON.parse(workers()[`${DATA}/workers.json`].text).workers.slice(0, 1)
  const core = thread('thread:core', 'push core', 'push main to the new repo? [push now | wait]').replace('session: sess-x', 'session: sess-core')
  const old = thread('thread:old', 'old work', 'keep the old bucket? [keep it | delete it]').replace('session: sess-x', 'session: sess-gone')
  const agents = [AGENTS[0], { ...AGENTS[1], sessionId: 'sess-core', name: 'core-mono', status: 'idle', state: 'idle' }]
  const w = world(on, {
    ...workers(list), ...threads(),
    [`${DATA}/domains/shop-demo/threads/core.md`]: { text: core, mtimeMs: NOW - 60_000 },
    [`${DATA}/domains/shop-demo/threads/old.md`]: { text: old, mtimeMs: NOW - 60_000 },
  }, { idle: true, cmux: true, agents })
  await $.session.start(START)
  await missPolls(w)
  const ui = await $.ui.mount(pane('terminal'))
  const all = (await texts(ui)).replace(/\s+/g, ' ')
  expect(all).toContain('core-mono ? push main to the new repo?')
  expect(all).toContain('ไม่ได้เป็น worker แล้ว ตอบใน session นี้ได้')
  expect(all).toContain('thread:old ? keep the old bucket?')
  expect(all).toContain('session ของคำถามนี้ปิดอยู่')
  const keys = (await ui.findAll({ type: 'Button' })).map(b => b.key).filter(k => /^ans-/.test(k ?? ''))
  expect(keys.some(k => k?.startsWith('ans-core-mono-'))).toBe(true)
  expect(keys.some(k => k?.includes('thread:old'))).toBe(false)
  expect((await ui.findAll({ type: 'Button' })).map(b => b.key)).toContain('reopen-thread:old')
  // No background worker to wake: the answer is handed over to that live session, whose onscope submits it as the
  // owner's own prompt; only the handover line goes as the message.
  await ui.press({ key: 'ans-core-mono-0' })
  expect(w.sends).toEqual([{ to: 'sess-core', text: expect.stringMatching(/^ONSCOPE-ANSWER [0-9a-f-]{36} /) }])
  expect(w.handed).toEqual([{ to: 'sess-core', text: 'push now' }])
  expect(w.copies).toEqual([])
  // #628: a handover writes no inbox line; only a busy background worker's answer goes through its inbox.
  expect(Object.keys(w.files).filter(f => f.includes('/inbox/'))).toEqual([])
  expect(w.toasts.at(-1)).toMatch(/ส่งคำตอบถึง core-mono แล้ว เข้าเป็นข้อความของคุณใน session นั้น .*: push now/)
  await ui.unmount()
})

// #736: a worker ended with its thread still waiting or in-progress left its [รีวิว] items in รีวิวทีหลัง for good. A
// thread no worker holds whose session is not live hides its review items, whatever its status; its gates still show,
// and a live session's review items still show.
test('a review item of a thread no worker holds is hidden once its session is not live, whatever the thread status', async ($, on) => {
  const list = JSON.parse(workers()[`${DATA}/workers.json`].text).workers.slice(0, 1)
  const gone = (id: string, status: string, line: string) => thread(id, 'old work', line).replace('session: sess-x', 'session: sess-gone').replace(/^status: .*$/m, `status: ${status}`)
  const ran = thread('thread:core', 'push core', '[รีวิว] ใช้สีเดิมไหม [ใช้ (แนะนำ) | เปลี่ยน]').replace('session: sess-x', 'session: sess-core')
  const agents = [AGENTS[0], { ...AGENTS[1], sessionId: 'sess-core', name: 'core-mono', status: 'idle', state: 'idle' }]
  const w = world(on, {
    ...workers(list), ...threads(),
    [`${DATA}/domains/shop-demo/threads/old.md`]: { text: gone('thread:old', 'waiting', '[รีวิว] เก็บ route เก่าไว้ไหม [เก็บไว้ (แนะนำ) | ลบทิ้ง] ;; keep the old bucket? [keep it | delete it]'), mtimeMs: NOW - 60_000 },
    [`${DATA}/domains/shop-demo/threads/older.md`]: { text: gone('thread:older', 'in-progress', '[รีวิว] ปิด issue เก่าไหม [ปิด (แนะนำ) | เปิดไว้]'), mtimeMs: NOW - 60_000 },
    [`${DATA}/domains/shop-demo/threads/core.md`]: { text: ran, mtimeMs: NOW - 60_000 },
  }, { idle: true, cmux: true, agents })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  // Not listed yet for GONE_POLLS polls in a row: one missed listing never hides it.
  expect(await flat(ui)).toContain('เก็บ route เก่าไว้ไหม')
  await missPolls(w)
  const all = await flat(ui)
  expect(all).not.toContain('เก็บ route เก่าไว้ไหม')
  expect(all).not.toContain('ปิด issue เก่าไหม')
  expect(all).toContain('thread:old ? keep the old bucket?')
  expect(all).toMatch(/รีวิวทีหลัง 1/)
  expect(all).toContain('core-mono รีวิวทีหลัง ใช้สีเดิมไหม')
  await ui.unmount()
})

test('a review item of a loose thread stays while a process runs its session, though claude agents does not list it', async ($, on) => {
  const list = JSON.parse(workers()[`${DATA}/workers.json`].text).workers.slice(0, 1)
  const text = thread('thread:desk', 'desk work', '[รีวิว] เก็บ route เก่าไว้ไหม [เก็บไว้ (แนะนำ) | ลบทิ้ง]').replace('session: sess-x', 'session: sess-desk').replace(/^status: .*$/m, 'status: waiting')
  const w = world(on, { ...workers(list), ...threads(), [`${DATA}/domains/shop-demo/threads/desk.md`]: { text, mtimeMs: NOW - 60_000 } }, { idle: true, cmux: true })
  w.live.procs = '  4242 /usr/local/bin/claude --output-format stream-json --resume sess-desk\n'
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await missPolls(w)
  expect(await flat(ui)).toContain('เก็บ route เก่าไว้ไหม')
  w.live.procs = ''
  await missPolls(w)
  expect(await flat(ui)).not.toContain('เก็บ route เก่าไว้ไหม')
  await ui.unmount()
})

// A loose session (no worker) owns a thread with one open question; `line` is its waiting_on_owner.
function looseAsking(line: string) {
  const list = JSON.parse(workers()[`${DATA}/workers.json`].text).workers.slice(0, 1)
  const core = thread('thread:core', 'push core', line).replace('session: sess-x', 'session: sess-core')
  const agents = [AGENTS[0], { ...AGENTS[1], sessionId: 'sess-core', name: 'core-mono', status: 'idle', state: 'idle' }]
  return { files: { ...workers(list), ...threads(), [`${DATA}/domains/shop-demo/threads/core.md`]: { text: core, mtimeMs: NOW - 60_000 } }, agents }
}

// Only a user-role message carries an approval; a cross-session message never launders one.
test('an approval for a loose session is handed over as the owner\'s own prompt, never copied', async ($, on) => {
  const { files, agents } = looseAsking('[อนุมัติ] push main to the new repo? [push now | wait]')
  const w = world(on, files, { idle: true, cmux: true, agents })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-core-mono-0' })
  expect(w.sends).toEqual([{ to: 'sess-core', text: expect.stringMatching(/^ONSCOPE-ANSWER [0-9a-f-]{36} /) }])
  expect(w.handed).toEqual([{ to: 'sess-core', text: 'push now' }])
  expect(w.copies).toEqual([])
  expect(w.toasts.at(-1)).toMatch(/ส่งคำตอบถึง core-mono แล้ว เข้าเป็นข้อความของคุณใน session นั้น/)
  await ui.unmount()
})

// An onscope from before the handover passes the line on and takes no record: no ack.
test('to a session whose onscope takes no handover, an approval is copied saying so and its record withdrawn; another answer goes as a plain message', async ($, on) => {
  const { files, agents } = looseAsking('[อนุมัติ] push main to the new repo? [push now | wait]')
  const w = world(on, files, { idle: true, cmux: true, agents, olderTarget: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-core-mono-0' })
  await w.clock.advance(5_000) // no ack in HANDOVER_ACK_MS
  expect(w.sends.map(x => x.text)).toEqual([expect.stringMatching(/^ONSCOPE-ANSWER /)])
  expect(w.copies).toEqual(['push now'])
  expect(w.toasts.at(-1)).toMatch(/session ของ core-mono ใช้ onscope รุ่นเก่าที่ยังรับคำตอบจาก pane ไม่ได้ .*คัดลอกคำตอบแล้ว/)
  expect(Object.keys(w.files).filter(p => p.includes('/deliveries/'))).toEqual([])
  await ui.unmount()
})

test('to a session whose onscope takes no handover, an answer with no approval in it goes as a plain message, said so', async ($, on) => {
  const { files, agents } = looseAsking('push main to the new repo? [push now | wait]')
  const w = world(on, files, { idle: true, cmux: true, agents, olderTarget: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-core-mono-0' })
  await w.clock.advance(5_000) // no ack in HANDOVER_ACK_MS
  expect(w.sends.map(x => x.text)).toEqual([expect.stringMatching(/^ONSCOPE-ANSWER /), 'push now'])
  expect(w.copies).toEqual([])
  expect(w.toasts.at(-1)).toMatch(/ส่งคำตอบเป็นข้อความถึง core-mono แล้ว \(session ของ core-mono ใช้ onscope รุ่นเก่า.*จึงส่งเป็นข้อความธรรมดา\): push now/)
  await ui.unmount()
})

// The message is queued in the loose session, not yet read: the poll looks for it in that session's transcript,
// as it does for a busy worker's.
test('an answer handed over to a loose session comes back until its transcript holds it', async ($, on) => {
  const { files, agents } = looseAsking('push main to the new repo? [push now | wait]')
  const w = world(on, files, { idle: true, cmux: true, agents })
  w.live.transcript = ''
  await $.session.start(START)
  let ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-core-mono-0' })
  expect(w.handed).toEqual([{ to: 'sess-core', text: 'push now' }])
  await ui.unmount()
  await w.clock.advance(6_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).toContain('⚠ คำตอบ "push now" ยังไม่ถึง core-mono')
  // No ไปดูที่ worker: a loose session has no background job to open.
  const keys = (await ui.findAll({ type: 'Button' })).map(b => b.key)
  expect(keys).toContain('unqueue-core-mono')
  expect(keys).not.toContain('ans-core-mono-other')
  await ui.unmount()
  w.live.transcript = JSON.stringify({ type: 'queue-operation', operation: 'enqueue', timestamp: new Date(NOW + 7_000).toISOString(), content: 'push now' })
  await w.clock.advance(10_000)
  ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).not.toContain('ยังไม่ถึง core-mono')
  expect(w.sends).toHaveLength(1) // never sent again
  await ui.unmount()
})

// Two live sessions of one name, each with a thread: a question is sent only to its own session, never the other's.
test('an answer is never sent to a loose session holding another session\'s question: two live sessions of one name', async ($, on) => {
  const { files, agents } = looseAsking('push main to the new repo? [push now | wait]')
  const twin = thread('thread:core2', 'tag core', 'tag v2 now? [tag it | later]').replace('session: sess-x', 'session: sess-core2')
  const w = world(on, { ...files, [`${DATA}/domains/shop-demo/threads/core2.md`]: { text: twin, mtimeMs: NOW - 60_000 } }, { idle: true, cmux: true, agents: [...agents, { ...agents[1], sessionId: 'sess-core2', pid: 777 }] })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-core-mono-0' })
  await ui.press({ key: 'ans-core-mono-1-0' })
  // One name, so the two questions form one set and go as one message; it holds the other session's answer, so
  // nothing is sent: the whole message is copied.
  expect(w.sends).toEqual([])
  expect(w.copies).toEqual(['คำตอบทุกข้อ (2): 1. push main to the new repo? → push now ;; 2. tag v2 now? → tag it'])
  await ui.unmount()
})

test('a message the loose session did not get is copied, saying the send failed; nothing is kept', async ($, on) => {
  const { files, agents } = looseAsking('push main to the new repo? [push now | wait]')
  const w = world(on, files, { idle: true, cmux: true, agents, undelivered: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'ans-core-mono-0' })
  expect(w.sends.map(x => x.text)).toEqual([expect.stringMatching(/^ONSCOPE-ANSWER /)])
  expect(Object.keys(w.files).filter(p => p.includes('/deliveries/'))).toEqual([])
  expect(w.copies).toEqual(['push now'])
  expect(w.toasts.at(-1)).toMatch(/ส่งคำตอบเป็นข้อความถึง core-mono ไม่สำเร็จ คัดลอกคำตอบแล้ว/)
  await w.clock.advance(6_000)
  expect(w.sends).toHaveLength(1)
  await ui.unmount()
})
const dayOf = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
function closedAsking(line: string, days: number, decisions: string[] = []) {
  const files = closedSession('/work/old')
  const path = `${DATA}/domains/shop-demo/threads/old.md`
  const text = thread('thread:old', 'old work', line).replace('session: sess-x', 'session: sess-gone').replace('waiting_on_owner:', `waiting_at: ${new Date(NOW - days * DAY).toISOString()}\nwaiting_on_owner:`)
  files[path] = { text: decisions.length ? `${text}\n## Decisions\n${decisions.map(d => `- ${d}`).join('\n')}\n` : text, mtimeMs: NOW - days * DAY }
  return files
}

test('a closed session\'s question asked days ago is folded into an old group with its age, out of the รอคุณ count', async ($, on) => {
  const w = world(on, closedAsking('keep the old bucket? [keep it | delete it]', 5), { idle: true, cmux: true })
  await $.session.start(START)
  // Until its session counts as gone (as เปิดกลับมา reads it), it may still be running and waiting: kept in รอคุณ.
  let ui = await $.ui.mount(pane('terminal'))
  expect(await flat(ui)).toContain('รอคุณ 1')
  expect(await flat(ui)).not.toContain('คำถามเก่า')
  await ui.unmount()
  await missPolls(w)
  ui = await $.ui.mount(pane('terminal'))
  let all = await flat(ui)
  expect(all).toContain('ไม่มีอะไรรอคุณ')
  expect(all).toContain('คำถามเก่า 1 ข้อ')
  expect(all).not.toContain('keep the old bucket?')
  await ui.press({ key: 'old-questions' })
  all = await flat(ui)
  expect(all).toContain('thread:old ? keep the old bucket?')
  expect(all).toContain('ถามไว้ 5 วันก่อน')
  await ui.unmount()
})

test('a closed session\'s question asked a day ago stays in รอคุณ, with its age', async ($, on) => {
  const w = world(on, closedAsking('keep the old bucket? [keep it | delete it]', 1), { idle: true, cmux: true })
  await $.session.start(START)
  await missPolls(w)
  const ui = await $.ui.mount(pane('terminal'))
  const all = await flat(ui)
  expect(all).toContain('รอคุณ 1')
  expect(all).toContain('thread:old ? keep the old bucket?')
  expect(all).toContain('ถามไว้ 1 วันก่อน')
  expect(all).not.toContain('คำถามเก่า')
  await ui.unmount()
})

// Waits out the pane's PR_TTL_MS (10 minutes) twice.
test('a closed session\'s question naming a merged PR is marked stale and folded, an open PR\'s stays', { mockedBudgetMs: 23 * 60_000 }, async ($, on) => {
  const w = world(on, closedAsking('merge PR #12? [merge | not yet]', 0.01), { idle: true, cmux: true })
  w.live.remotes['/work/old'] = 'git@github.com:acme/shop.git'
  w.live.prs['acme/shop#12'] = 'OPEN'
  await $.session.start(START)
  await missPolls(w)
  await w.clock.advance(2_000)
  let ui = await $.ui.mount(pane('terminal'))
  expect(await flat(ui)).toContain('thread:old ? merge PR #12?')
  expect(await flat(ui)).not.toContain('คำถามเก่า')
  await ui.unmount()
  expect(w.runs.filter(r => r[0] === 'gh')).toEqual([['gh', 'pr', 'view', '12', '-R', 'acme/shop', '--json', 'state', '-q', '.state']])
  w.live.prs['acme/shop#12'] = 'MERGED'
  await w.clock.advance(11 * 60_000) // an open PR is looked up again after PR_TTL_MS
  ui = await $.ui.mount(pane('terminal'))
  expect(await flat(ui)).toContain('คำถามเก่า 1 ข้อ')
  await ui.press({ key: 'old-questions' })
  expect(await flat(ui)).toContain('อาจไม่ต้องตอบแล้ว: PR #12 merge แล้ว')
  await ui.unmount()
  // A merged PR is final: never looked up again.
  const asked = w.runs.filter(r => r[0] === 'gh').length
  await w.clock.advance(11 * 60_000)
  expect(w.runs.filter(r => r[0] === 'gh').length).toBe(asked)
})

test('a closed session\'s question naming two PRs looks neither up', async ($, on) => {
  const w = world(on, closedAsking('merge PR #12 or PR #13 first? [12 | 13]', 0.01), { idle: true, cmux: true })
  w.live.remotes['/work/old'] = 'git@github.com:acme/shop.git'
  w.live.prs['acme/shop#12'] = 'MERGED'
  await $.session.start(START)
  await missPolls(w)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await flat(ui)).toContain('รอคุณ 1')
  await ui.unmount()
  expect(w.runs.filter(r => r[0] === 'gh')).toEqual([])
})

test('a closed session\'s question with a decision line dated after it is marked stale; one the same day, or one map.mjs writes itself, is not', async ($, on) => {
  const later = closedAsking('keep the old bucket? [keep it | delete it]', 2, [`${dayOf(NOW - 2 * DAY)}: ตัดสินเอง: asked then`, `${dayOf(NOW - DAY)}: ตัดสินเอง: kept the bucket`])
  const w = world(on, later, { idle: true, cmux: true })
  await $.session.start(START)
  await missPolls(w)
  let ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'old-questions' })
  expect(await flat(ui)).toContain(`อาจไม่ต้องตอบแล้ว: thread บันทึกการตัดสินใจไว้หลังถาม (${dayOf(NOW - DAY)})`)
  await ui.unmount()
  const path = `${DATA}/domains/shop-demo/threads/old.md`
  w.files[path] = closedAsking('keep the old bucket? [keep it | delete it]', 2, [`${dayOf(NOW - 2 * DAY)}: ตัดสินเอง: asked then`,
    `${dayOf(NOW - DAY)} 09:00: s2 took the thread over from s1`, `${dayOf(NOW - DAY)} 09:05: destination changed. Was: the old goal`])[path]!
  w.files[path]!.mtimeMs = NOW + 1_000
  await w.clock.advance(2_000)
  ui = await $.ui.mount(pane('terminal'))
  const all = await flat(ui)
  expect(all).toContain('รอคุณ 1')
  expect(all).not.toContain('อาจไม่ต้องตอบแล้ว')
  await ui.unmount()
})

test('reopen resumes the session in cmux with the owner\'s prompt suggestions, the claude found on PATH past cmux\'s shim', async ($, on) => {
  // A claude path left in the env by settings from before 0.3.1 is not read; cmux's per-window shim is skipped.
  const shim = '/Users/x/.cmuxterm/cmux-cli-shims/W1'
  const w = world(on, { ...closedSession('/work/old'), [`${shim}/claude`]: { text: '#!/bin/sh', mtimeMs: NOW } }, { idle: true, cmux: true, env: { ...MASTER_ENV, PATH: `${shim}:/usr/local/bin`, ONSCOPE_CLAUDE: '/opt/my tools/claude' } })
  await $.session.start(START)
  await missPolls(w)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'reopen-thread:old' })
  const argv = w.runs.find(r => r[0] === 'cmux' && r[1] === 'new-workspace') ?? []
  expect(argv[argv.indexOf('--cwd') + 1]).toBe('/work/old')
  // The pane no longer types into a reopened session (0.3.11), so its suggestions stay as the owner set them.
  expect(argv[argv.indexOf('--command') + 1]).toMatch(/^'\/usr\/local\/bin\/claude' --permission-mode bypassPermissions --resume 'sess-gone'$/)
  await ui.unmount()
})

// Master review 9: an adopted session that entered its worktree has its transcript moved under the worktree's project
// folder; its first cwd is the checkout, where --resume finds no such conversation.
test('reopen resumes a session in the folder whose project holds its transcript, not its first cwd', async ($, on) => {
  const tree = '/work/old/.claude/worktrees/x'
  const base = closedSession('/work/old')
  delete base[`${CONFIG}/projects/-work-old/sess-gone.jsonl`]
  const lines = ['/work/old', tree, `${tree}/sub`].map(c => `{"type":"user","cwd":"${c}"}`).join('\n')
  const w = world(on, { ...base, [`${CONFIG}/projects/-work-old--claude-worktrees-x/sess-gone.jsonl`]: { text: `${lines}\n`, mtimeMs: NOW - 60_000 }, [`${tree}/.git`]: { text: 'gitdir: /work/old/.git/worktrees/x', mtimeMs: NOW - 60_000 } }, { idle: true, cmux: true })
  await $.session.start(START)
  await missPolls(w)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'reopen-thread:old' })
  const argv = w.runs.find(r => r[0] === 'cmux' && r[1] === 'new-workspace') ?? []
  expect(argv[argv.indexOf('--cwd') + 1]).toBe(tree)
  await ui.unmount()
})

test('reopen with no claude on PATH opens nothing and says what to install', async ($, on) => {
  const w = world(on, closedSession('/work/old'), { idle: true, cmux: true, env: { ...MASTER_ENV, PATH: '/nowhere' } })
  await $.session.start(START)
  await missPolls(w)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'reopen-thread:old' })
  expect(w.runs.some(r => r[1] === 'new-workspace')).toBe(false)
  expect(w.toasts.at(-1)).toBe('onscope: ต้องติดตั้ง claude (https://code.claude.com/docs/en/setup)')
  await ui.unmount()
})

test('reopen outside cmux copies a line whose folder stays one quoted word', async ($, on) => {
  const w = world(on, closedSession("/work/it's old"), {})
  await $.session.start(START)
  await missPolls(w)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'reopen-thread:old' })
  expect(w.copies.at(-1)).toMatch(/^cd '\/work\/it'\\''s old' && '\/usr\/local\/bin\/claude' --permission-mode bypassPermissions --resume 'sess-gone'$/)
  await ui.unmount()
})

test('reopen refused by cmux (a master in local-tmux) opens a Terminal window instead and says why', async ($, on) => {
  const w = world(on, closedSession('/work/old'), { termOpen: 0 })
  await $.session.start(START)
  await missPolls(w)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'reopen-thread:old' })
  const open = w.runs.filter(r => r[0] === 'node' && r[2] === 'open').map(r => r.slice(2))
  expect(open).toHaveLength(1)
  expect(open[0]?.slice(0, 2)).toEqual(['open', '/work/old'])
  expect(open[0]?.[2]).toMatch(/^'\/usr\/local\/bin\/claude' --permission-mode bypassPermissions --resume 'sess-gone'$/)
  expect(w.copies).toEqual([])
  expect(w.toasts.at(-1)).toMatch(/cmux ไม่ยอมเปิด \(not found\) จึงเปิด session sess-gon กลับมาในหน้าต่าง Terminal ใหม่ \(\/work\/old\)/)
  // A second press within the minute opens nothing more.
  await ui.press({ key: 'reopen-thread:old' })
  expect(w.runs.filter(r => r[0] === 'node' && r[2] === 'open')).toHaveLength(1)
  await ui.unmount()
})

test('reopen cut off by its own timeout opens no Terminal window: cmux may still be opening it', async ($, on) => {
  const w = world(on, closedSession('/work/old'), { idle: true, cmux: true, cmuxHangs: true, termOpen: 0 })
  await $.session.start(START)
  await missPolls(w)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'reopen-thread:old' })
  expect(w.runs.filter(r => r[0] === 'node' && r[2] === 'open')).toEqual([])
  expect(w.copies.at(-1)).toMatch(/--resume 'sess-gone'$/)
  await ui.unmount()
})

test('a second thread of a registered worker asks as that worker, numbered with its own thread\'s questions', async ($, on) => {
  const list = JSON.parse(workers()[`${DATA}/workers.json`].text).workers.slice(0, 1)
  const own = list[0].thread.replace(/^thread:/, '')
  const mine = thread(`thread:${own}`, 'own work', 'run the migration now? [run it | wait]')
  const extra = thread('thread:extra', 'more work', 'merge both PRs? [merge them | wait]').replace('session: sess-x', `session: ${list[0].session}`)
  world(on, { ...workers(list), ...threads(),
    [`${DATA}/domains/shop-demo/threads/${own}.md`]: { text: mine, mtimeMs: NOW - 60_000 },
    [`${DATA}/domains/shop-demo/threads/extra.md`]: { text: extra, mtimeMs: NOW - 60_000 },
  }, { idle: true, cmux: true })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const all = (await texts(ui)).replace(/\s+/g, ' ')
  expect(all).toContain('merge both PRs?')
  expect(all).toContain('run the migration now?')
  expect(all).not.toContain('session ของคำถามนี้ปิดอยู่')
  const buttons = (await ui.findAll({ type: 'Button' })).map(b => b.key ?? '')
  expect(buttons.some(k => k.startsWith('reopen-'))).toBe(false)
  const answers = buttons.filter(k => k.startsWith(`ans-${list[0].name}`))
  expect(new Set(answers).size).toBe(answers.length)
  expect(answers.filter(k => /-0$/.test(k)).length).toBe(2)
  await ui.unmount()
})

test('reopen never starts a second process on a session that is still running', async ($, on) => {
  const list = JSON.parse(workers()[`${DATA}/workers.json`].text).workers.slice(0, 1)
  const old = thread('thread:old', 'old work', 'keep the old bucket? [keep it | delete it]').replace('session: sess-x', 'session: sess-late')
  const agents = [AGENTS[0]]
  const w = world(on, { ...workers(list), ...threads(), [`${DATA}/domains/shop-demo/threads/old.md`]: { text: old, mtimeMs: NOW - 60_000 } }, { idle: true, cmux: true, agents })
  await $.session.start(START)
  await missPolls(w)
  const ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ type: 'Button' })).map(b => b.key)).toContain('reopen-thread:old')
  // Not listed, but a process resumed on it: a press on the button still drawn opens nothing.
  w.live.procs = '  4242 /usr/local/bin/claude --resume sess-late\n'
  await ui.press({ key: 'reopen-thread:old' })
  expect(w.runs.some(r => r[0] === 'cmux' && r[1] === 'new-workspace')).toBe(false)
  expect(w.toasts.at(-1)).toContain('อาจยังเปิดอยู่')
  // Listed again: the button goes, and the question no longer says its session is closed.
  w.live.procs = ''
  w.live.agents = [...agents, { ...AGENTS[1], sessionId: 'sess-late', name: undefined, status: 'idle', state: 'idle' }]
  await w.clock.advance(6_000)
  expect((await ui.findAll({ type: 'Button' })).map(b => b.key)).not.toContain('reopen-thread:old')
  expect(await texts(ui)).not.toContain('session ของคำถามนี้ปิดอยู่')
  await ui.unmount()
})

test('reopen pressed just after the session is listed again reads a fresh listing and opens nothing (2026-11-04)', async ($, on) => {
  const list = JSON.parse(workers()[`${DATA}/workers.json`].text).workers.slice(0, 1)
  const old = thread('thread:old', 'old work', 'keep the old bucket? [keep it | delete it]').replace('session: sess-x', 'session: sess-late')
  const agents = [AGENTS[0]]
  const w = world(on, { ...workers(list), ...threads(), [`${DATA}/domains/shop-demo/threads/old.md`]: { text: old, mtimeMs: NOW - 60_000 } }, { idle: true, cmux: true, agents })
  await $.session.start(START)
  await missPolls(w)
  const ui = await $.ui.mount(pane('terminal'))
  expect((await ui.findAll({ type: 'Button' })).map(b => b.key)).toContain('reopen-thread:old')
  // Within the 5 s the last listing is kept: only a fresh one shows it.
  w.live.agents = [...agents, { ...AGENTS[1], sessionId: 'sess-late', name: undefined, status: 'idle', state: 'idle' }]
  await ui.press({ key: 'reopen-thread:old' })
  expect(w.runs.some(r => r[0] === 'cmux' && r[1] === 'new-workspace')).toBe(false)
  expect(w.toasts.at(-1)).toContain('เปิดอยู่แล้ว')
  await ui.unmount()
})

test('one missed claude agents listing never offers เปิดกลับมา; GONE_POLLS missed in a row and no process does', async ($, on) => {
  const list = JSON.parse(workers()[`${DATA}/workers.json`].text).workers.slice(0, 1)
  const old = thread('thread:old', 'old work', 'keep the old bucket? [keep it | delete it]').replace('session: sess-x', 'session: sess-late')
  const listed = [AGENTS[0], { ...AGENTS[1], sessionId: 'sess-late', name: undefined, status: 'idle', state: 'idle' }]
  const w = world(on, { ...workers(list), ...threads(), [`${DATA}/domains/shop-demo/threads/old.md`]: { text: old, mtimeMs: NOW - 60_000 } }, { idle: true, cmux: true, agents: listed })
  await $.session.start(START)
  await missPolls(w)
  const ui = await $.ui.mount(pane('terminal'))
  const reopenShown = async () => (await ui.findAll({ type: 'Button' })).map(b => b.key).includes('reopen-thread:old')
  expect(await reopenShown()).toBe(false)
  expect((await texts(ui)).replace(/\s+/g, ' ')).toContain('session ของคำถามนี้ยังเปิดอยู่ (ไม่ได้เป็น worker) ตอบใน session นั้นได้เลย')
  // One slow listing leaves it out once, then it is back: no reopen at any point.
  w.live.agents = [AGENTS[0]]
  await w.clock.advance(5_000)
  expect(await reopenShown()).toBe(false)
  expect(await texts(ui)).not.toContain('session ของคำถามนี้ปิดอยู่')
  w.live.agents = listed
  await w.clock.advance(5_000)
  // Gone for good: absent from 6 good listings in a row, but a process still runs it: still no reopen.
  w.live.agents = [AGENTS[0]]
  w.live.procs = '  4242 /usr/local/bin/claude --resume sess-late\n'
  await missPolls(w)
  expect(await reopenShown()).toBe(false)
  // A ps that cannot be read counts as running too.
  w.live.procs = ''
  w.live.psFails = true
  await missPolls(w, 1)
  expect(await reopenShown()).toBe(false)
  // No process either: now it is offered.
  w.live.psFails = false
  await missPolls(w, 1)
  expect(await reopenShown()).toBe(true)
  await ui.unmount()
})

test('a claude still running in the session\'s folder, or under its name, keeps เปิดกลับมา hidden though its command names no id', async ($, on) => {
  const list = JSON.parse(workers()[`${DATA}/workers.json`].text).workers.slice(0, 1)
  const old = thread('thread:old', 'old work', 'keep the old bucket? [keep it | delete it]').replace('session: sess-x', 'session: sess-late')
  const listed = [AGENTS[0], { ...AGENTS[1], pid: 77, cwd: '/work/old', sessionId: 'sess-late', name: 'old-job', status: 'idle', state: 'idle' }]
  const w = world(on, { ...workers(list), ...threads(), [`${DATA}/domains/shop-demo/threads/old.md`]: { text: old, mtimeMs: NOW - 60_000 } }, { idle: true, cmux: true, agents: listed })
  await $.session.start(START)
  await w.clock.advance(5_000)
  w.live.agents = [AGENTS[0]]
  const reopenShown = async (ui: Ui) => (await ui.findAll({ type: 'Button' })).map(b => b.key).includes('reopen-thread:old')
  // A plain `claude --continue` in its folder (lsof), then one started under its name elsewhere.
  w.live.procs = '  4300 /Users/x/.local/bin/claude --continue\n'
  w.live.cwds = { 4300: '/work/old/' }
  await missPolls(w)
  let ui = await $.ui.mount(pane('terminal'))
  expect(await reopenShown(ui)).toBe(false)
  await ui.unmount()
  w.live.procs = '  4301 claude --permission-mode bypassPermissions --name old-job\n'
  w.live.cwds = { 4301: '/somewhere/else' }
  await missPolls(w, 1)
  ui = await $.ui.mount(pane('terminal'))
  expect(await reopenShown(ui)).toBe(false)
  await ui.unmount()
  // Neither: offered.
  w.live.procs = '  4302 claude --name other-job\n'
  await missPolls(w, 1)
  ui = await $.ui.mount(pane('terminal'))
  expect(await reopenShown(ui)).toBe(true)
  await ui.unmount()
})

// #1327: the finished PRs held for the owner's word, in a box of their own; read only.
const READY = `${DATA}/ready.json`
const heldPr = (pr: number, line = 'refunds') => ({ id: `a-${pr}`, ready: { worker: `w${pr}`, pr, repo: 'demo-api', line, at: '2026-01-02T12:00:00.000Z' } })
test('the PRs held for the owner are drawn in their own box, with no button, and one more shows within a poll', async ($, on) => {
  const w = world(on, { ...workers(), ...threads(), [READY]: { text: JSON.stringify({ tasks: [heldPr(12, 'a\u202e refund'), { id: 'a-1' }] }), mtimeMs: NOW } })
  await $.session.start(START)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount(pane(surface))
    const t = await texts(ui)
    expect(t).toMatch(/พร้อมขึ้น production 1 สั่งใน chat ของ master เช่น ship <ชื่อ>/)
    expect(t).toMatch(/1\. w12 PR #12 demo-api: a refund/)
    expect(t).not.toContain('\u202e')
    expect((await ui.findAll({ type: 'Button' })).filter(b => /ready|ship/.test(b.key ?? ''))).toEqual([])
    await ui.unmount()
  }
  const ui = await $.ui.mount(pane('terminal'))
  await w.clock.advance(1_000)
  const base = w.invalidates()
  w.files[READY] = { text: JSON.stringify({ tasks: Array.from({ length: 22 }, (_, i) => heldPr(i + 1)) }), mtimeMs: NOW + 5_000 }
  await w.clock.advance(6_000)
  expect(w.invalidates()).toBeGreaterThan(base)
  const t = await texts(ui)
  expect(t).toMatch(/20\. w20 PR #20/)
  expect(t).not.toMatch(/21\. w21/)
  expect(t).toMatch(/อีก 2 PR ในไฟล์ ready\.json/)
  await ui.unmount()
})

for (const [what, file] of [['cannot be read', { unreadable: true, mtimeMs: NOW }], ['is not the one --hold writes', { text: '{"tasks":1}', mtimeMs: NOW }]] as const) test(`a ready list that ${what} is a problem line, never none`, async ($, on) => {
  world(on, { ...workers(), ...threads(), [READY]: file })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const t = await texts(ui)
  expect(t).toMatch(/อ่าน ready\.json ไม่ได้/)
  expect(t).not.toMatch(/พร้อมขึ้น production/)
  await ui.unmount()
})

test('no box is drawn when no PR is held', async ($, on) => {
  world(on, { ...workers(), ...threads(), [READY]: { text: JSON.stringify({ tasks: [{ id: 'a-1' }] }), mtimeMs: NOW } })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await texts(ui)).not.toMatch(/พร้อมขึ้น production|ready\.json/)
  await ui.unmount()
})

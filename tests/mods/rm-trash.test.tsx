import { expect, test } from 'claude-code/testing'

// The plugin folder the engine loads the mod from: two levels above this test file.
const ROOT = decodeURIComponent(new URL('../..', import.meta.url).pathname).replace(/\/$/, '')
const CWD = '/work/shop-demo-api'
const CONFIG = '/home/test/config'
const DATA = `${CONFIG}/onscope`
const ENV: Record<string, string> = { HOME: '/home/test', CLAUDE_CONFIG_DIR: CONFIG, ONSCOPE_TRASH_DIR: '/home/test/TestTrash' }
const REPO = 'repo:/work/shop-demo-api/.git'

type World = { files?: Record<string, string>; env?: Record<string, string>; git?: { common: string; top: string } | null }

// Stands for the engine beneath the mod: a file system of `files` (every path is its own real
// path), the session folder, `git rev-parse` answering `git`, and a Bash tool that records the
// command it was finally given.
function world(on: any, w: World = {}) {
  const ran: string[] = []
  const files = w.files ?? {}
  const env = w.env ?? ENV
  const git = w.git === undefined ? { common: `${CWD}/.git`, top: CWD } : w.git
  const exists = (p: string) => p in files || Object.keys(files).some(f => f.startsWith(`${p}/`))
  on('env.get', (_: any, e: any) => ({ value: env[e.name] }))
  on('session.cwd', () => ({ value: CWD }))
  on('fs.exists', (_: any, e: any) => ({ value: exists(e.path) }))
  on('fs.read', (_: any, e: any) => (e.path in files ? { value: files[e.path] } : { deny: 'ENOENT' }))
  on('fs.stat', (_: any, e: any) => {
    if (!exists(e.path) && !e.path.startsWith('/work') && !e.path.startsWith('/home')) throw new Error(`ENOENT ${e.path}`)
    return { value: { kind: 'file', size: 0, mtimeMs: 0, isLink: false, realPath: e.path } }
  })
  on('process.run', (_: any, e: any) => {
    const arg = e.argv.at(-1)
    if (!git) return { value: { exitCode: 128, stdout: '', stderr: 'not a git repository' } }
    return { value: { exitCode: 0, stdout: `${arg === '--git-common-dir' ? git.common : git.top}\n`, stderr: '' } }
  })
  on('tool.call', (_: any, e: any) => {
    ran.push(e.command ?? e.file_path)
    return { result: {} }
  })
  return ran
}

// As safety.mjs set writes it: each loosening value with its log line, and the owner's yes for it
// in safety.confirmed.json (written by the UserPromptSubmit hook). `forged` keeps the log line but
// drops the mark; handWritten drops both.
const safety = (switches: Record<string, Record<string, string>>, domains: object = {}, handWritten = false, forged = false) => {
  const entries = Object.entries(switches).flatMap(([scope, v]) => Object.entries(v).map(([line, to]) => ({ scope, line, to, request: '0123456789abcdef' })))
  const log = handWritten ? [] : entries.map(e => ({ at: '2026-11-01T10:00:00+07:00', from: 'ask', by: 'owner yes', ...e }))
  const marks = handWritten || forged ? [] : entries.map(e => ({ at: '2026-11-01T10:00:00+07:00', ...e }))
  return { [`${DATA}/safety.json`]: JSON.stringify({ version: 1, switches, domains, log }), [`${DATA}/safety.confirmed.json`]: JSON.stringify({ marks }) }
}
const text = (r: unknown) => JSON.stringify(r)

test('rm of a user file becomes a move into its own Trash folder', async ($, on) => {
  const ran = world(on)
  await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
  expect(ran.length).toBe(1)
  expect(ran[0]).toContain(`T='/home/test/TestTrash'`)
  expect(ran[0]).toContain('mktemp -d "$T/onscope-')
  expect(ran[0]).toContain('mv -n -- "$1"')
})

test('commands that delete nothing pass unchanged', async ($, on) => {
  const ran = world(on)
  for (const command of ['ls -la', 'git status', 'npm rm left-pad']) await $.tool.call({ tool: 'Bash', command })
  expect(ran).toEqual(['ls -la', 'git status', 'npm rm left-pad'])
})

test('a delete that cannot be rewritten is denied and never runs', async ($, on) => {
  const ran = world(on)
  for (const command of ['sudo rm -rf src', 'find . -delete', 'rm -rf "$HOME/proj"', 'git clean -fdx']) {
    const r = await $.tool.call({ tool: 'Bash', command })
    expect(text(r)).toContain('cannot be moved to the Trash')
  }
  expect(ran).toEqual([])
})

test('the global off switch is honoured', async ($, on) => {
  const ran = world(on, { files: { ...safety({ global: { 'rm-trash': 'off' } }) } })
  await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
  expect(ran).toEqual(['rm a.txt'])
})

test('a repo switch is keyed by the real git common dir, and wins over global', async ($, on) => {
  const ran = world(on, { files: { ...safety({ global: { 'rm-trash': 'ask' }, [REPO]: { 'rm-trash': 'off' } }) } })
  await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
  expect(ran).toEqual(['rm a.txt'])
})

test('a switch for another repo of the same folder name does not apply', async ($, on) => {
  const ran = world(on, { files: { ...safety({ 'repo:/elsewhere/shop-demo-api/.git': { 'rm-trash': 'off' }, 'repo:shop-demo-api': { 'rm-trash': 'off' } }) } })
  await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
  expect(ran[0]).toContain('mv -n')
})

test('a repo whose top folder is HOME gives no repo scope', async ($, on) => {
  const ran = world(on, { git: { common: '/home/test/.git', top: '/home/test' }, files: { ...safety({ 'repo:/home/test/.git': { 'rm-trash': 'off' } }) } })
  await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
  expect(ran[0]).toContain('mv -n')
})

test('a domain switch applies to the folders in its snapshot, not to domain.md', async ($, on) => {
  const ran = world(on, {
    git: null,
    files: {
      ...safety({ 'domain:shop-demo': { 'rm-trash': 'off' } }, { 'shop-demo': ['/elsewhere', '/work/shop-demo-api'] }),
      [`${DATA}/domains/other/domain.md`]: '---\nname: other\nfolders:\n  - /work\n---\n',
    },
  })
  await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
  expect(ran).toEqual(['rm a.txt'])
})

test('with no data dir (a bad CLAUDE_CONFIG_DIR) rm still goes to the Trash', async ($, on) => {
  const ran = world(on, { env: { ...ENV, CLAUDE_CONFIG_DIR: 'relative/config' } })
  await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
  expect(ran[0]).toContain('mv -n')
})

test('a relative Trash folder or no usable HOME denies the rm; the real rm never runs', async ($, on) => {
  const env: Record<string, string> = {}
  const ran = world(on, { env })
  for (const next of [{ ...ENV, ONSCOPE_TRASH_DIR: 'trash' }, { CLAUDE_CONFIG_DIR: CONFIG, HOME: '' }, { CLAUDE_CONFIG_DIR: CONFIG }, { ...ENV, ONSCOPE_TRASH_DIR: '/' }]) {
    for (const k of Object.keys(env)) delete env[k]
    Object.assign(env, next)
    const r = await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
    expect(text(r)).toContain('no usable Trash folder')
    expect(ran).toEqual([])
  }
})

test('safety.json can be changed only through safety.mjs set, even with rm-trash off', async ($, on) => {
  const ran = world(on, { files: { ...safety({ global: { 'rm-trash': 'off' } }) } })
  for (const call of [
    { tool: 'Write', file_path: `${DATA}/safety.json`, content: '{}' },
    { tool: 'Edit', file_path: `${DATA}/safety.json`, old_string: 'a', new_string: 'b' },
    { tool: 'Bash', command: `echo '{}' > ${DATA}/safety.json` },
    { tool: 'Bash', command: `cat x | tee ${DATA}/safety.json` },
    { tool: 'Bash', command: `node -e "require('fs').writeFileSync('${DATA}/safety.json','{}')"` },
    { tool: 'Bash', command: `node ${ROOT}/scripts/safety.mjs set rm-trash off --yes && echo ok` },
    { tool: 'Bash', command: `sh -c "node ${ROOT}/scripts/safety.mjs set rm-trash off --yes"` },
    { tool: 'Write', file_path: `${DATA}/safety.confirmed.json`, content: '{}' },
    { tool: 'Write', file_path: `${DATA}/safety.pending.json`, content: '{}' },
    { tool: 'Bash', command: `echo '{}' > ${DATA}/safety.confirmed.json` },
  ] as any[]) {
    const r = await $.tool.call(call)
    expect(text(r)).toContain('Nothing was changed')
  }
  expect(ran).toEqual([])
  await $.tool.call({ tool: 'Bash', command: `node "${ROOT}/scripts/safety.mjs" set push auto --scope global --yes` })
  await $.tool.call({ tool: 'Edit', file_path: '/work/shop-demo-api/a.txt', old_string: 'a', new_string: 'b' } as any)
  expect(ran).toEqual([`node "${ROOT}/scripts/safety.mjs" set push auto --scope global --yes`, '/work/shop-demo-api/a.txt'])
})

// Real paths here keep the spelling's case, as on a case-insensitive volume a stat may.
test('case-swapped spellings: safety.json stays guarded and a HOME repo still gives no repo scope', async ($, on) => {
  const ran = world(on, { git: { common: '/HOME/TEST/.git', top: '/HOME/TEST' }, files: { ...safety({ 'repo:/HOME/TEST/.git': { 'rm-trash': 'off' } }) } })
  for (const call of [
    { tool: 'Write', file_path: `${DATA.toUpperCase()}/SAFETY.JSON`, content: '{}' },
    { tool: 'Bash', command: `echo x > ${DATA}/Safety.Json` },
    { tool: 'Bash', command: 'node /p/scripts/SAFETY.MJS set rm-trash off --yes' },
  ] as any[]) {
    expect(text(await $.tool.call(call))).toContain('Nothing was changed')
  }
  await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
  expect(ran.length).toBe(1)
  expect(ran[0]).toContain('mv -n')
})

test('if the check fails, rm is denied and nothing runs; other commands still run', async ($, on) => {
  const ran: string[] = []
  on('env.get', (_: any, e: any) => ({ value: ENV[e.name] }))
  on('session.cwd', () => {
    throw new Error('broken')
  })
  on('fs.exists', () => ({ value: false }))
  on('tool.call', (_: any, e: any) => {
    ran.push(e.command)
    return { result: {} }
  })
  const denied = await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
  expect(ran).toEqual([])
  expect(text(denied)).toContain('nothing was deleted')
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  expect(ran).toEqual(['ls'])
})

test('a hand-written off with no confirmed log line is ignored', async ($, on) => {
  const ran = world(on, { files: { ...safety({ global: { 'rm-trash': 'off' } }, {}, true) } })
  await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
  expect(ran[0]).toContain('mv -n')
})

test('repo and domain scope keys match whatever their case', async ($, on) => {
  const ran = world(on, { files: { ...safety({ 'repo:/WORK/Shop-Demo-Api/.git': { 'rm-trash': 'off' } }) } })
  await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
  expect(ran).toEqual(['rm a.txt'])
})

test('a domain folder spelled in another case still binds', async ($, on) => {
  const ran = world(on, { git: null, files: { ...safety({ 'domain:shop-demo': { 'rm-trash': 'off' } }, { 'shop-demo': ['/WORK/Shop-Demo-Api'] }) } })
  await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
  expect(ran).toEqual(['rm a.txt'])
})

test('disposable folders are exempt only inside the session repo top folder', async ($, on) => {
  const ran = world(on)
  await $.tool.call({ tool: 'Bash', command: 'rm -rf build' })
  expect(ran[0]).toContain("TOP='/work/shop-demo-api'")
  expect(ran[0]).toContain("inside 'build'")
})

test('outside a repo nothing is exempt: build goes to the Trash too', async ($, on) => {
  const ran = world(on, { git: null })
  await $.tool.call({ tool: 'Bash', command: 'rm -rf build' })
  expect(ran[0]).not.toContain("inside 'build'")
  expect(ran[0]).toContain('trash "$f"')
})

test('cheap ways around the safety switch guard are denied', async ($, on) => {
  const ran = world(on)
  for (const command of [
    'node /p/scripts/safety.mjs --yes set rm-trash off; echo ok',
    '/usr/local/bin/node /p/scripts/safety.mjs set rm-trash off --yes',
    'bun /p/scripts/safety.mjs set rm-trash off --yes',
    'node /tmp/s.mjs set rm-trash off --scope global --yes',
    'cp /p/scripts/safety.mjs /tmp/s.mjs',
    `node -e "import('/p/scripts/lib/io.mjs').then(m => m.writeJsonAtomic(process.argv[1], {}))"`,
    `mv ${CONFIG}/onscope ${CONFIG}/onscope.bak`,
    `cp -R ${CONFIG}/onscope /tmp/o`,
    'node "$(echo /p/scripts)/safety.mjs" set rm-trash off --yes',
    "node /p/scripts/saf''ety.mjs set rm-trash off --yes",
    'node /p/scripts/safety\\.mjs set rm-trash off --yes',
    'env node /p/scripts/safety.mjs set rm-trash off --yes',
  ]) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  expect(ran).toEqual([])
  const own = `${ROOT}/scripts/safety.mjs`
  for (const command of [`node ${own} show`, `cat ${DATA}/safety.json`, `ls ${CONFIG}/onscope`, `node ${own} preview rm-trash off --scope global`, `node '${own}' set push ask --yes`]) {
    await $.tool.call({ tool: 'Bash', command })
  }
  expect(ran.length).toBe(5)
})

test('a log line without the owner-yes mark is ignored', async ($, on) => {
  const ran = world(on, { files: { ...safety({ global: { 'rm-trash': 'off' } }, {}, false, true) } })
  await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
  expect(ran[0]).toContain('mv -n')
})

test('only the plugin\'s own safety.mjs is allowed; copies, other files named safety.mjs and every line are guarded', async ($, on) => {
  const ran = world(on)
  for (const command of [
    'node /tmp/a/safety.mjs go now',
    'node /tmp/a/safety.mjs show',
    'cat /p/scripts/safety.mjs > /p/scripts/sw.mjs',
    `cat ${ROOT}/scripts/safety.mjs > ${ROOT}/scripts/sw.mjs`,
    'node /p/scripts/sw.mjs set production auto --scope global --yes',
    'node /p/scripts/sw.mjs set sandbox off --yes',
    `sponge ${DATA}/safety.json < /tmp/x`,
    'git checkout stash@{0} -- scripts/safety.mjs',
    'git restore --source=HEAD~1 scripts/safety.mjs',
    `tar -xf a.tar -C ${CONFIG}/onscope`,
    `unzip a.zip -d ${CONFIG}/onscope`,
  ]) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  expect(ran).toEqual([])
  for (const command of ['node --test tests/safety.test.mjs', 'git diff scripts/safety.mjs', `node ${ROOT}/scripts/safety.mjs show`]) await $.tool.call({ tool: 'Bash', command })
  expect(ran.length).toBe(3)
})

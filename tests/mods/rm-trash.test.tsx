import { expect, mock, test } from 'claude-code/testing'

const CWD = '/work/shop-demo-api'
const DATA = '/home/test/data'
const ENV = { HOME: '/home/test', CLAUDE_PLUGIN_DATA: DATA, ONSCOPE_TRASH_DIR: '/home/test/TestTrash' }

// Stands for the engine beneath the mod: a file system of `files`, the session folder, and a
// Bash tool that records the command it was finally given.
function world(on: any, files: Record<string, string>, ran: string[]) {
  mock.env(on, ENV)
  on('session.cwd', () => ({ value: CWD }))
  on('fs.exists', (_: any, e: any) => ({ value: e.path in files || Object.keys(files).some(f => f.startsWith(`${e.path}/`)) }))
  on('fs.read', (_: any, e: any) => (e.path in files ? { value: files[e.path] } : { deny: 'ENOENT' }))
  on('fs.list', (_: any, e: any) => ({
    value: [...new Set(Object.keys(files).filter(f => f.startsWith(`${e.path}/`)).map(f => f.slice(e.path.length + 1).split('/')[0]))].map(name => ({ name, kind: 'dir', size: 0, mtimeMs: 0, isLink: false })),
  }))
  on('tool.call', (_: any, e: any) => {
    ran.push(e.command)
    return { result: {} }
  })
}

const safety = (switches: object) => JSON.stringify({ version: 1, switches, log: [] })

test('rm of a user file becomes a move into the Trash', async ($, on) => {
  const ran: string[] = []
  world(on, { [`${CWD}/.git/HEAD`]: 'ref' }, ran)
  await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
  expect(ran.length).toBe(1)
  expect(ran[0]).toContain(`T='/home/test/TestTrash'`)
  expect(ran[0]).toContain('mv -- "$f"')
  expect(ran[0].startsWith('rm ')).toBe(false)
})

test('rm in build, temp and cache folders and other commands are untouched', async ($, on) => {
  const ran: string[] = []
  world(on, {}, ran)
  for (const command of ['rm -rf build', 'rm -rf node_modules dist', 'ls -la', 'git status']) await $.tool.call({ tool: 'Bash', command })
  expect(ran).toEqual(['rm -rf build', 'rm -rf node_modules dist', 'ls -la', 'git status'])
})

test('the global off switch is honoured', async ($, on) => {
  const ran: string[] = []
  world(on, { [`${DATA}/safety.json`]: safety({ global: { 'rm-trash': 'off' } }) }, ran)
  await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
  expect(ran).toEqual(['rm a.txt'])
})

test('a repo switch wins over global', async ($, on) => {
  const ran: string[] = []
  world(on, { [`${CWD}/.git/HEAD`]: 'ref', [`${DATA}/safety.json`]: safety({ global: { 'rm-trash': 'ask' }, 'repo:shop-demo-api': { 'rm-trash': 'off' } }) }, ran)
  await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
  expect(ran).toEqual(['rm a.txt'])
})

test('a domain switch applies to its bound folders', async ($, on) => {
  const ran: string[] = []
  world(on, {
    [`${DATA}/safety.json`]: safety({ 'domain:shop-demo': { 'rm-trash': 'off' } }),
    [`${DATA}/domains/shop-demo/domain.md`]: '---\nname: shop-demo\nfolders:\n  - ~/elsewhere\n  - /work/shop-demo-api\n---\n',
  }, ran)
  await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
  expect(ran).toEqual(['rm a.txt'])
})

test('in a linked worktree the main repo name is a scope too', async ($, on) => {
  const ran: string[] = []
  world(on, { [`${CWD}/.git`]: 'gitdir: /src/shop-demo/.git/worktrees/shop-demo-api\n', [`${DATA}/safety.json`]: safety({ 'repo:shop-demo': { 'rm-trash': 'off' } }) }, ran)
  await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
  expect(ran).toEqual(['rm a.txt'])
})

test('if the check fails, rm is denied and nothing runs; other commands still run', async ($, on) => {
  const ran: string[] = []
  mock.env(on, ENV)
  on('session.cwd', () => {
    throw new Error('broken')
  })
  on('fs.exists', () => ({ value: false }))
  on('tool.call', (_: any, e: any) => {
    ran.push(e.command)
    return { result: {} }
  })
  const denied: any = await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
  expect(ran).toEqual([])
  expect(JSON.stringify(denied)).toContain('nothing was deleted')
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  expect(ran).toEqual(['ls'])
})

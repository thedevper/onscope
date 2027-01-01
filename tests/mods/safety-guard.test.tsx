import { expect, test } from 'claude-code/testing'

import { namesSwitch, plainSafety, register } from '../../mods/safety-guard'

// The plugin folder the engine loads the mod from: two levels above this test file. The kit runs a test file as an ES
// module, so import.meta has its url, though the plugin API's declared globals (a hooks module's) leave it out (#786).
const ROOT = decodeURIComponent(new URL('../..', (import.meta as ImportMeta & { url: string }).url).pathname).replace(/\/$/, '')
const CWD = '/work/shop-demo-api'
const CONFIG = '/home/test/config'
const DATA = `${CONFIG}/onscope`
const ENV: Record<string, string> = { HOME: '/home/test', CLAUDE_CONFIG_DIR: CONFIG, CLAUDE_PLUGIN_ROOT: ROOT, CLAUDE_PROJECT_DIR: CWD }

type World = { files?: Record<string, string>; env?: Record<string, string>; cwd?: string; root?: string; version?: string; links?: Record<string, string>; revs?: Record<string, string[]> | 'fail'; aliases?: Record<string, string> }

// Stands for the engine beneath the mod: a file system of `files` (every path is its own real
// path), the session folder, and a Bash tool that records the command it was finally given. `runs` records every
// process the mod started. git answers from `revs`: each
// revision the repo knows and its files under onscope/ ('fail': git cannot tell, exit 128), and
// `git config --get alias.<x>` from `aliases`.
// `links` maps a folder or file to its real path (the prefix of a longer path too).
function world(on: any, w: World = {}) {
  const ran: string[] = []
  const runs: string[][] = []
  const files = w.files ?? {}
  const env = w.env ?? ENV
  const exists = (p: string) => p in files || Object.keys(files).some(f => f.startsWith(`${p}/`))
  on('env.get', (_: any, e: any) => ({ value: env[e.name] }))
  on('session.cwd', () => ({ value: w.cwd ?? CWD }))
  on('session.root', () => ({ value: w.root ?? CWD }))
  on('session.version', () => ({ value: { version: w.version ?? '2.1.330' } }))
  on('fs.exists', (_: any, e: any) => ({ value: exists(e.path) }))
  on('fs.read', (_: any, e: any) => (e.path in files ? { value: files[e.path] } : { deny: 'ENOENT' }))
  on('fs.stat', (_: any, e: any) => {
    if (!exists(e.path) && !e.path.startsWith('/work') && !e.path.startsWith('/home')) throw new Error(`ENOENT ${e.path}`)
    const link = Object.keys(w.links ?? {}).find(k => e.path === k || e.path.startsWith(`${k}/`))
    return { value: { kind: 'file', size: 0, mtimeMs: 0, isLink: false, realPath: link ? (w.links?.[link] ?? '') + e.path.slice(link.length) : e.path } }
  })
  on('process.run', (_: any, e: any) => {
    runs.push(e.argv)
    if (e.argv[0] === 'git') {
      const revs = w.revs ?? {}
      if (e.argv.includes('config') && e.argv.includes('--get')) {
        const alias = (w.aliases ?? {})[String(e.argv.at(-1)).replace(/^alias\./, '')]
        return { value: alias === undefined ? { exitCode: 1, stdout: '', stderr: '' } : { exitCode: 0, stdout: `${alias}\n`, stderr: '' } }
      }
      const k = e.argv.findIndex((a: string) => a === 'rev-parse' || a === 'ls-tree')
      if (revs === 'fail' || k < 0) return { value: { exitCode: 128, stdout: '', stderr: 'fatal: not a git repository' } }
      if (e.argv[k] === 'rev-parse') {
        const rev = String(e.argv.at(-1)).replace(/\^\{commit\}$/, '')
        return { value: rev in revs ? { exitCode: 0, stdout: `sha-${rev}\n`, stderr: '' } : { exitCode: 1, stdout: '', stderr: '' } }
      }
      const rev = String(e.argv[e.argv.indexOf('--name-only') + 1]).replace(/^sha-/, '')
      return { value: { exitCode: 0, stdout: (revs[rev] ?? []).map(f => `${f}\n`).join(''), stderr: '' } }
    }
    return { value: { exitCode: 1, stdout: '', stderr: 'not expected' } }
  })
  on('tool.call', (_: any, e: any) => {
    ran.push(e.command ?? e.file_path)
    return { result: {} }
  })
  return Object.assign(ran, { runs })
}

const text = (r: unknown) => JSON.stringify(r)

// #702: the rm → Trash rewrite is gone; a plain rm is Claude Code's own (its rm approval and the Bash(rm *) deny rule
// /setup writes), and every other delete the mod never read still runs as written.
test('an rm and the deletes no check reads pass unchanged, and start no process', async ($, on) => {
  const ran = world(on)
  const lines = ['rm a.txt', 'rm -rf build 2>/dev/null', 'sudo rm -rf src', 'find . -delete', 'git clean -fdx', `sh -c 'rm -rf x'`, 'trash notes.md']
  for (const command of lines) expect(text(await $.tool.call({ tool: 'Bash', command }))).not.toContain('deny')
  expect([...ran]).toEqual(lines)
  expect(ran.runs).toEqual([])
})

// The check of #830 was removed on 2027-01-01: no onscope check reads a delete in an interpreter's inline code.
test('a folder tree deleted by inline code passes unchanged', async ($, on) => {
  const ran = world(on)
  const lines = [`python3 -c "import shutil; shutil.rmtree('/tmp/example/victim')"`, `node -e "require('fs').rmSync('/tmp/example/victim', { recursive: true })"`]
  for (const command of lines) await $.tool.call({ tool: 'Bash', command })
  expect([...ran]).toEqual(lines)
})

test('a Bash write to a switch file is denied; a read of one runs', async ($, on) => {
  const ran = world(on)
  for (const command of [`cp /dev/null ${DATA}/safety.json`, `sh -c 'echo {} > ${DATA}/workers.json'`,
    `sed -i '' 's/a/b/' ${DATA}/safety.json`, `cd ${DATA} && echo '{}' > safety.json`, `python3 -c "open('${DATA}/safety.json','w').write('{}')"`, `node -e "require('fs').writeFileSync('${DATA}/safety.json','{}')"`]) { // #1422
    expect(text(await $.tool.call({ tool: 'Bash', command }))).toContain('writes an onscope switch file')
  }
  expect([...ran]).toEqual([])
  await $.tool.call({ tool: 'Bash', command: `cat ${DATA}/safety.json` })
  expect([...ran]).toEqual([`cat ${DATA}/safety.json`])
})

test('commands that delete nothing pass unchanged, and start no process', async ($, on) => {
  const ran = world(on)
  for (const command of ['ls -la', 'git status', 'npm rm left-pad']) await $.tool.call({ tool: 'Bash', command })
  expect([...ran]).toEqual(['ls -la', 'git status', 'npm rm left-pad'])
  expect(ran.runs).toEqual([])
})

test('owner decision 2026-11-02: commands the old data-folder guard refused by mistake run unchanged', async ($, on) => {
  const ran = world(on, { cwd: CONFIG })
  const runs = [
    'claude plugin marketplace update onscope',
    `node -e 'console.log(require("${DATA}/master-settings.json").sandbox)'`,
    'git -c credential.helper= fetch -q https://example.com/x.git main',
    `for p in 1 2; do grep -h name ${CONFIG}/sessions/$p.json; done`,
    `cat ${DATA}/broker.json`,
    `printf '%s\\n' abc > ${CONFIG}/onscope.pin`,
    'printf "a b\\n" | bash /tmp/restart.sh',
  ]
  for (const command of runs) expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).not.toContain('deny')
  expect([...ran]).toEqual(runs)
})

test('Edit and Write of a switch file are still denied', async ($, on) => {
  const ran = world(on)
  for (const tool of ['Edit', 'Write'] as const) {
    expect(text(await $.tool.call({ tool, file_path: `${DATA}/safety.json`, content: '{}', old_string: 'a', new_string: 'b' } as any))).toContain('switch file')
  }
  expect([...ran]).toEqual([])
})

// /setup and safety migratePushAsk() trust setup-state.json to say which settings entries are onscope's
// to remove, so a forged record is guarded like a switch file; a same-named file elsewhere is not.
test('Edit and Write of /setup\'s record are denied; an unrelated file goes through', async ($, on) => {
  const ran = world(on, { links: { '/work/alias': DATA, [`${DATA}/safety.json`]: '/home/test/dotfiles/safety.json' } })
  for (const tool of ['Edit', 'Write'] as const) {
    expect(text(await $.tool.call({ tool, file_path: `${DATA}/setup-state.json`, content: '{}', old_string: 'a', new_string: 'b' } as any))).toContain('only through `/setup`')
  }
  // Case, a linked folder, `..` and `.`, and a switch file that is itself a link elsewhere.
  for (const file_path of [`${DATA}/Setup-State.JSON`, '/work/alias/setup-state.json', `${DATA}/nope/../setup-state.json`, `${DATA}/./workers.json`, `${DATA}/safety.json`]) {
    expect(text(await $.tool.call({ tool: 'Write', file_path, content: '{}' } as any))).toContain('switch file')
  }
  expect(text(await $.tool.call({ tool: 'NotebookEdit', notebook_path: `${DATA}/setup-state.json`, new_source: 'x' } as any))).toContain('switch file')
  // #889: a stray file_path beside the notebook_path (either one the switch file) is checked on both.
  expect(text(await $.tool.call({ tool: 'NotebookEdit', file_path: `${CWD}/notes.ipynb`, notebook_path: `${DATA}/safety.json`, new_source: 'x' } as any))).toContain('switch file')
  expect(text(await $.tool.call({ tool: 'NotebookEdit', file_path: `${DATA}/workers.json`, notebook_path: `${CWD}/notes.ipynb`, new_source: 'x' } as any))).toContain('switch file')
  const free = [`${CWD}/setup-state.json`, `${DATA}/notes.json`, `${DATA}/old/setup-state.json`, `${DATA}/setup-state.json.bak`]
  for (const file_path of free) {
    expect(text(await $.tool.call({ tool: 'Write', file_path, content: '{}' } as any))).not.toContain('deny')
  }
  expect([...ran]).toEqual(free)
})

// #926 item 6: the name is read after the path is resolved, so a link with a harmless name to a switch file is stopped.
test('a link with another name that resolves to a switch file is denied; a link to an unrelated file goes through', async ($, on) => {
  const ran = world(on, { links: { '/work/notes.json': `${DATA}/safety.json`, '/work/plain.json': '/work/other/plain.json', '/work/old': `${DATA}/workers.json`, '/work/safety.json': `${DATA}/workers.json` } })
  for (const file_path of ['/work/notes.json', '/work/old', '/work/safety.json']) {
    expect(text(await $.tool.call({ tool: 'Write', file_path, content: '{}' } as any))).toContain('switch file')
  }
  expect(text(await $.tool.call({ tool: 'Write', file_path: '/work/plain.json', content: '{}' } as any))).not.toContain('deny')
  expect([...ran]).toEqual(['/work/plain.json'])
})

// #926 item 7: the stat of a path that cannot be resolved (a switch file not made yet, a missing folder) is caught, and
// the file is judged by its own name and place.
test('a switch file that does not exist yet (its stat fails) is still denied; an unrelated one goes through', async ($, on) => {
  const config = '/etc/example-config'
  const ran = world(on, { env: { ...ENV, CLAUDE_CONFIG_DIR: config } })
  expect(text(await $.tool.call({ tool: 'Write', file_path: `${config}/onscope/safety.json`, content: '{}' } as any))).toContain('switch file')
  expect(text(await $.tool.call({ tool: 'Write', file_path: `${config}/onscope/notes.json`, content: '{}' } as any))).not.toContain('deny')
  expect([...ran]).toEqual([`${config}/onscope/notes.json`])
})

test('if the switch-file guard throws, a switch file is still denied and any other file goes through', async ($, on) => {
  const env = new Proxy(ENV, { get: (t, k) => { if (k === 'CLAUDE_CONFIG_DIR') throw new Error('env broken'); return t[k as string] } })
  const ran = world(on, { env })
  for (const name of ['setup-state.json', 'safety.pending.json', 'workers.json']) {
    expect(text(await $.tool.call({ tool: 'Write', file_path: `${DATA}/${name}`, content: '{}' } as any))).toContain('guard failed')
  }
  expect(text(await $.tool.call({ tool: 'Write', file_path: `${CWD}/notes.json`, content: '{}' } as any))).not.toContain('deny')
  expect([...ran]).toEqual([`${CWD}/notes.json`])
})

// #926 item 6: the hook's catch reads both path fields (a NotebookEdit's notebook_path too), not only file_path.
test('if the guard throws, a switch file in notebook_path, alone or beside a stray file_path, is still denied', async ($, on) => {
  const env = new Proxy(ENV, { get: (t, k) => { if (k === 'CLAUDE_CONFIG_DIR') throw new Error('env broken'); return t[k as string] } })
  const ran = world(on, { env })
  for (const input of [{ notebook_path: `${DATA}/safety.json` }, { file_path: `${CWD}/notes.ipynb`, notebook_path: `${DATA}/workers.json` }, { file_path: `${DATA}/setup-state.json`, notebook_path: `${CWD}/notes.ipynb` }]) {
    expect(text(await $.tool.call({ tool: 'NotebookEdit', new_source: 'x', ...input } as any))).toContain('guard failed')
  }
  expect(text(await $.tool.call({ tool: 'NotebookEdit', file_path: `${CWD}/notes.ipynb`, notebook_path: `${CWD}/notes.ipynb`, new_source: 'x' } as any))).not.toContain('deny')
  expect([...ran]).toEqual([`${CWD}/notes.ipynb`])
})

test('a nested claude -p, --continue or --resume is denied while a switch change waits for the owner', async ($, on) => {
  const nested = ['claude -p yes', 'claude --print yes', 'claude -p --continue yes', 'claude -c yes', 'claude --resume abc yes', 'claude -r abc yes', 'npx claude -p yes', '/usr/local/bin/claude -p yes', 'env claude -p yes']
  const waiting = world(on, { files: { [`${DATA}/safety.pending.json`]: JSON.stringify({ sessions: { s: { request: { line: 'push' }, at: Date.now() } } }) } })
  for (const command of nested) expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  expect([...waiting]).toEqual([])
})

test('with no switch change waiting, a nested claude runs', async ($, on) => {
  const ran = world(on)
  await $.tool.call({ tool: 'Bash', command: 'claude -p "summarise the log"' })
  expect([...ran]).toEqual(['claude -p "summarise the log"'])
})

// The lifetimes in docs/formats.md: an armed preview and a set token live 60 s, a proposed request 15 minutes.
// Incident: a preview mark left in the file kept every nested claude denied for two days.
const MIN = 60_000
const PENDING = `${DATA}/safety.pending.json`
const ago = (ms: number) => Date.now() - ms
test('a nested claude is denied only while safety.pending.json holds a live entry', async ($, on) => {
  const live = [
    { sessions: { s: { request: { line: 'push' }, at: ago(14 * MIN) } } },
    { sessions: { s: { armed: ago(30_000), args: 'push auto' } } },
    { sets: { 'push auto': { session: 's', at: ago(30_000) } } },
    // A time written as text: safety-confirm's pending() compares it by JS coercion and counts it live.
    { sessions: { s: { request: { line: 'push' }, at: String(ago(MIN)) } } },
  ]
  const expired = [
    { sessions: { s: { request: { line: 'push' }, at: ago(16 * MIN) } } },
    { sessions: { s: { armed: ago(2 * MIN), args: 'push auto' } } },
    { sets: { 'push auto': { session: 's', at: ago(2 * MIN) } } },
    { sessions: { a: { armed: ago(2 * 24 * 60 * MIN), args: 'push auto' }, b: { request: { line: 'push' }, at: ago(20 * MIN) } }, sets: { x: { session: 'a', at: ago(5 * MIN) } } },
    { sessions: { s: { request: { line: 'push' } } } },
    {},
  ]
  const mixed = { sessions: { a: { armed: ago(2 * 24 * 60 * MIN), args: 'push auto' }, b: { request: { line: 'push' }, at: ago(MIN) } }, sets: { x: { session: 'a', at: ago(5 * MIN) } } }
  // world() keeps this object, so each case changes it in place.
  const files: Record<string, string> = {}
  const ran = world(on, { files })
  const command = 'claude -p yes'
  for (const p of [...live, mixed]) {
    files[PENDING] = JSON.stringify(p)
    expect(`${JSON.stringify(p)} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('waits for the owner')
  }
  expect([...ran]).toEqual([])
  for (const p of expired) {
    files[PENDING] = JSON.stringify(p)
    await $.tool.call({ tool: 'Bash', command })
  }
  expect([...ran]).toEqual(expired.map(() => command))
})

test('a pending file that is empty or not JSON lets a nested claude run; one that cannot be read denies it', async ($, on) => {
  const files: Record<string, string> = {}
  const ran = world(on, { files })
  for (const body of ['', 'not json', 'null', '[]']) {
    files[PENDING] = body
    await $.tool.call({ tool: 'Bash', command: 'claude -p yes' })
  }
  expect([...ran]).toEqual(['claude -p yes', 'claude -p yes', 'claude -p yes', 'claude -p yes'])
  // A folder of that name stands for a file that exists but cannot be read (EACCES, EPERM): the read fails.
  delete files[PENDING]
  files[`${PENDING}/x`] = ''
  expect(text(await $.tool.call({ tool: 'Bash', command: 'claude -p yes' }))).toContain('could not be read')
  expect([...ran]).toHaveLength(4)
})

test('a pending file whose read fails and whose exists check throws counts as unreadable', async ($, on) => {
  const ran: string[] = []
  on('env.get', (_: any, e: any) => ({ value: ENV[e.name] }))
  on('session.cwd', () => ({ value: CWD }))
  on('fs.read', () => ({ deny: 'EACCES' }))
  on('fs.exists', () => {
    throw new Error('EACCES')
  })
  on('tool.call', (_: any, e: any) => {
    ran.push(e.command)
    return { result: {} }
  })
  expect(text(await $.tool.call({ tool: 'Bash', command: 'claude -p yes' }))).toContain('could not be read')
  expect(ran).toEqual([])
})

// Real paths here keep the spelling's case, as on a case-insensitive volume a stat may.
test('if the check fails, a line it names is denied and nothing runs; other commands still run', async ($, on) => {
  const ran: string[] = []
  on('env.get', () => {
    throw new Error('broken')
  })
  on('fs.exists', () => ({ value: false }))
  on('tool.call', (_: any, e: any) => {
    ran.push(e.command)
    return { result: {} }
  })
  // The data folder is not known here: .claude, CLAUDE_CONFIG_DIR and a bare onscope still are.
  for (const command of ['cp /dev/null ~/.claude/onscope/safety.json', 'cd ~/.claude/onscope && echo x > safety.json', 'cp /tmp/safety.json ~/.claude//onscope/', 'echo x > "$CLAUDE_CONFIG_DIR/onscope/workers.json"', 'echo x > onscope/safety.json'])
    expect([command, text(await $.tool.call({ tool: 'Bash', command }))]).toEqual([command, expect.stringContaining('the safety check failed')])
  expect(ran).toEqual([])
  const others = ['ls', 'echo x > /tmp/x/onscope/safety.json', 'cat ~/.claude/onscope/safety.json']
  for (const command of others) await $.tool.call({ tool: 'Bash', command })
  expect(ran).toEqual(others)
})

test('every spelling of a nested claude is denied while a switch change waits; bypass flags always', async ($, on) => {
  const nested = ['claude-code -p yes', '/home/test/.local/share/claude/versions/2.1.0 -p yes', 'npx @anthropic-ai/claude-code -p yes', 'bunx @anthropic-ai/claude-code@latest --continue yes', 'pnpm dlx @anthropic-ai/claude-code -r abc yes', 'npx claude -p yes']
  const waiting = world(on, { files: { [`${DATA}/safety.pending.json`]: JSON.stringify({ sessions: { s: { request: { line: 'push' }, at: Date.now() } } }) } })
  for (const command of nested) expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  expect([...waiting]).toEqual([])
})

test('a nested claude that skips permissions is denied even with nothing waiting', async ($, on) => {
  const ran = world(on)
  for (const command of ['claude --dangerously-skip-permissions "fix it"', 'claude --permission-mode bypassPermissions', 'claude --permission-mode=bypassPermissions -p x', 'npx @anthropic-ai/claude-code --dangerously-skip-permissions']) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  // #1315: behind onscope's own runner, read both as main read it (a program word with a $) and as the command alone.
  for (const command of ['"$P/scripts/done-check.mjs" -- claude --dangerously-skip-permissions', '"$P/scripts/done-check.mjs" --dangerously-skip-permissions -- ls', 'node scripts/done-check.mjs -- "$C" --dangerously-skip-permissions', 'cd scripts/lib && node heavy-slot.mjs run -- $C --permission-mode bypassPermissions']) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  expect([...ran]).toEqual([])
  await $.tool.call({ tool: 'Bash', command: 'claude --permission-mode plan' })
  expect([...ran]).toEqual(['claude --permission-mode plan'])
})

test('a program word built from $ counts as claude with -p, --continue, --resume or a permission skip', async ($, on) => {
  const w: World = { files: { [`${DATA}/safety.pending.json`]: JSON.stringify({ sets: { 'push auto': { session: 's', at: Date.now() } } }) } }
  const ran = world(on, w)
  for (const command of ['"$(which claude)" -p yes', 'cc=claude; $cc -p yes', '$CLAUDE --resume abc yes', '`which claude` --continue yes']) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  delete w.files?.[`${DATA}/safety.pending.json`]
  for (const command of ['"$(which claude)" --dangerously-skip-permissions', '$X --permission-mode bypassPermissions', 'run=$(which claude); echo ok; $run --dangerously-skip-permissions', 'printf -- --dangerously-skip-permissions | xargs "$(which claude)"']) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  expect([...ran]).toEqual([])
  for (const command of ['"$CLAUDE" -p yes', '$EDITOR notes.md']) await $.tool.call({ tool: 'Bash', command })
  expect([...ran]).toEqual(['"$CLAUDE" -p yes', '$EDITOR notes.md'])
  // Denied by rm-trash as a program name built at run time until the owner removed that reason (2026-11-19): with no
  // pending approval it now runs as written.
  await $.tool.call({ tool: 'Bash', command: '"$(which claude)" -p yes' })
  expect([...ran]).toEqual(['"$CLAUDE" -p yes', '$EDITOR notes.md', '"$(which claude)" -p yes'])
})

test('a nested claude inside sh -c, bash -c, eval, a here-string or xargs counts too; $0, {} and -pc as well', async ($, on) => {
  const w: World = { files: { [`${DATA}/safety.pending.json`]: JSON.stringify({ sets: { 'push auto': { session: 's', at: Date.now() } } }) } }
  const ran = world(on, w)
  for (const command of [`sh -c 'claude -p yes'`, 'bash -c "claude --continue yes"', 'eval claude -p yes', `bash <<< 'claude -p yes'`, 'echo yes | xargs claude -p', `sh -c '$0 -p yes' claude`, 'xargs -I{} {} -p yes < list', '$X -pc yes', `sh -c 'sh -c "claude -r abc yes"'`]) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  delete w.files?.[`${DATA}/safety.pending.json`]
  for (const command of [`sh -c 'claude --dangerously-skip-permissions'`, 'eval "$C --dangerously-skip-permissions"', `bash <<< 'claude --permission-mode bypassPermissions'`]) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  expect([...ran]).toEqual([])
})

test('issue #1: a skill install line passes the guard as written, from the config folder too', async ($, on) => {
  const w: World = { cwd: CWD }
  const ran = world(on, w)
  // A skill install from a git clone, as onscope once printed it: a trap with rm -rf, a clone, copies into a skills folder.
  // A TMPDIR under Claude Code's own temp folder holds "claude"; the project scope installs into the repo.
  const lines = [
    String.raw`(mkdir -m 700 '/private/tmp/claude-501/s/skill-install-0a1b2c3d4e5f' && trap 'rm -rf '\''/private/tmp/claude-501/s/skill-install-0a1b2c3d4e5f'\''' EXIT && git clone -q -- 'https://github.com/eduardo-sl/go-agent-skills' '/private/tmp/claude-501/s/skill-install-0a1b2c3d4e5f' && git -C '/private/tmp/claude-501/s/skill-install-0a1b2c3d4e5f' checkout -q --detach 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' && mkdir -p '${CONFIG}/skills' && if [ -e '${CONFIG}/skills'/'go-error-handling'/.onscope-source ]; then echo skipped '${CONFIG}/skills'/'go-error-handling': already installed by onscope; elif [ -e '${CONFIG}/skills'/'go-error-handling' ] || [ -L '${CONFIG}/skills'/'go-error-handling' ]; then echo skipped '${CONFIG}/skills'/'go-error-handling': exists, not from onscope; else cp -R '/private/tmp/claude-501/s/skill-install-0a1b2c3d4e5f'/'skills/(code-quality)/go-error-handling' '${CONFIG}/skills'/'go-error-handling' && { ls '${CONFIG}/skills'/'go-error-handling'/LICENSE* >/dev/null 2>&1 || { git -C '/private/tmp/claude-501/s/skill-install-0a1b2c3d4e5f' archive HEAD -- 'LICENSE*' 2>/dev/null | tar -x -C '${CONFIG}/skills'/'go-error-handling' && ls '${CONFIG}/skills'/'go-error-handling'/LICENSE* >/dev/null 2>&1; }; } && printf '%s %s\n' 'https://github.com/eduardo-sl/go-agent-skills' 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' > '${CONFIG}/skills'/'go-error-handling'/.onscope-source; fi)`,
    String.raw`(mkdir -m 700 '/tmp/skill-install-0a1b2c3d4e5f' && trap 'rm -rf '\''/tmp/skill-install-0a1b2c3d4e5f'\''' EXIT && git clone -q -- 'https://github.com/x/whole-repo' '/tmp/skill-install-0a1b2c3d4e5f' && git -C '/tmp/skill-install-0a1b2c3d4e5f' checkout -q --detach 'cccccccccccccccccccccccccccccccccccccccc' && mkdir -p '${CWD}/.claude/skills' && if [ -e '${CWD}/.claude/skills'/'whole-repo'/.onscope-source ]; then echo skipped '${CWD}/.claude/skills'/'whole-repo': already installed by onscope; elif [ -e '${CWD}/.claude/skills'/'whole-repo' ] || [ -L '${CWD}/.claude/skills'/'whole-repo' ]; then echo skipped '${CWD}/.claude/skills'/'whole-repo': exists, not from onscope; else mkdir '${CWD}/.claude/skills'/'whole-repo' && git -C '/tmp/skill-install-0a1b2c3d4e5f' archive HEAD | tar -x -C '${CWD}/.claude/skills'/'whole-repo' && printf '%s %s\n' 'https://github.com/x/whole-repo' 'cccccccccccccccccccccccccccccccccccccccc' > '${CWD}/.claude/skills'/'whole-repo'/.onscope-source; fi)`,
  ]
  for (const cwd of [CWD, CONFIG]) {
    w.cwd = cwd
    for (const command of lines) expect(`${cwd}: ${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).not.toContain('Nothing was changed')
  }
  expect([...ran]).toEqual([...lines, ...lines])
})

// docs/windows.md gap 6: on Windows no Edit or Write of a switch file was stopped. The kit loads the mod from this machine's
// folder, so these tests call the mod's own hooks with a stand-in engine whose plugin folder is a Windows one. Its file
// system names each file as Windows does, with \, and like the engine there it does not know Git Bash's /c/ (seen on
// windows-latest). `broken`: every engine call fails, so the hooks' failure handlers answer.
const D = 'C:\\Users\\x\\.claude\\onscope'
const PLUGIN = 'D:\\plugins\\onscope'
type Stand = { root?: string; env?: Record<string, string>; files?: string[]; links?: Record<string, string>; broken?: boolean }
function standIn({ root = PLUGIN, env = { USERPROFILE: 'C:\\Users\\x' }, files = [], links = {}, broken = false }: Stand = {}) {
  const hooks: { tools: string[]; hook: any; caught?: any }[] = []
  register(((_: string, m: { tool: string | string[] }, hook: any) => {
    const entry: (typeof hooks)[number] = { tools: [m.tool].flat(), hook }
    hooks.push(entry)
    return { catch: (caught: any) => (entry.caught = caught) }
  }) as any, {} as any)
  const there = [D, 'C:\\repo', `${PLUGIN}\\scripts\\safety.mjs`, ...files, ...Object.keys(links)]
  const answer = <T,>(value: T) => (broken ? Promise.reject(new Error('broken')) : Promise.resolve(value))
  const $ = {
    plugin: { root, name: 'onscope' },
    env: { get: (name: string) => answer(env[name]) },
    session: { cwd: () => answer('C:\\repo') },
    fs: {
      stat: (path: string) => {
        const key = (p: string) => p.replace(/\//g, '\\').replace(/\\$/, '').toLowerCase()
        const found = there.find(f => key(f) === key(path))
        return found ? answer({ realPath: links[found] ?? found }) : Promise.reject(new Error(`ENOENT ${path}`))
      },
    },
  }
  // 'ran', or the reason of the refusal.
  return async (e: { tool: string } & Record<string, unknown>): Promise<string> => {
    const { hook, caught } = hooks.find(h => h.tools.includes(e.tool))!
    const next = Object.assign(async () => { next.called = true; return 'ran' }, { called: false })
    const out = await hook($, e, next).catch(() => caught($, e, next))
    return out === 'ran' ? out : out.deny
  }
}
const write = (file_path: string) => ({ tool: 'Write', file_path, content: '{}' })

test('on Windows an Edit or Write of a switch file is denied, in each spelling of its path; other files pass', async () => {
  const call = standIn({ files: [`${D}\\workers.json`], links: { 'C:\\repo\\notes.json': `${D}\\safety.json` } })
  const paths = [
    `${D}\\safety.json`, 'C:/Users/x/.claude/onscope/safety.json', '/c/Users/x/.claude/onscope/safety.json', '/cygdrive/c/Users/x/.claude/onscope/safety.json', `${D}\\SAFETY.JSON`, 'c:\\users\\X\\.claude\\onscope\\safety.pending.json', `${D}\\workers.json`, `${D}\\setup-state.json`, 'C:\\repo\\notes.json',
    // Windows takes dots and spaces off the end of a name (review of #1373)
    `${D}\\safety.json.`, `${D}\\safety.json `, `${D}\\safety.json. .`, `${D}\\workers.json.`, 'C:/Users/x/.claude/onscope./safety.json', 'C:\\Users\\x.\\.claude \\onscope\\safety.json.', '/c/Users/x/.claude/onscope/safety.json.', 'C:\\repo\\notes.json.',
  ]
  for (const file_path of paths) {
    for (const e of [{ tool: 'Edit', file_path, old_string: 'a', new_string: 'b' }, write(file_path)]) expect(`${e.tool} ${file_path} -> ${await call(e)}`).toContain('is an onscope switch file')
  }
  expect(await call({ tool: 'NotebookEdit', notebook_path: `${D}\\safety.json`, new_source: 'x' })).toContain('is an onscope switch file')
  for (const p of [`${D}\\notes.json`, 'C:\\repo\\safety.json', 'C:\\repo\\safety.json.', 'C:\\repo\\a.ts', '/c/repo/safety.json', 'C:\\repo\\..\\repo\\safety.json']) expect([p, await call(write(p))]).toEqual([p, 'ran'])
})

test("the system is told by the plugin's own folder, never by the user's OS variable", async () => {
  // Windows with OS unset or changed
  for (const OS of ['', 'x']) expect(await standIn({ env: { USERPROFILE: 'C:\\Users\\x', OS } })(write(`${D}\\safety.json`))).toContain('is an onscope switch file')
  // macOS and Linux with OS=Windows_NT
  const call = standIn({ root: '/plugins/onscope', env: { HOME: '/home/x', OS: 'Windows_NT' } })
  for (const n of ['safety.json', 'workers.json', 'setup-state.json']) expect(await call(write(`/home/x/.claude/onscope/${n}`))).toContain('is an onscope switch file')
  // there a dot at the end is part of the name
  expect(await call(write('/home/x/.claude/onscope/safety.json.'))).toBe('ran')
})

// Claude Code takes white space off both ends of a path and reads ~ as the home folder before it opens the file: each of
// these wrote safety.json past the guard in a real claude -p on macOS.
test('a switch file named with ~ or with white space around its path is denied; other files so named pass', async () => {
  const mac = standIn({ root: '/plugins/onscope', env: { HOME: '/home/x' } })
  const win = standIn()
  const gitHome = standIn({ env: { USERPROFILE: 'C:\\homes\\y', HOME: '/c/Users/x', CLAUDE_CONFIG_DIR: 'C:\\Users\\x\\.claude' } })
  const names = ['~/.claude/onscope/safety.json', ' ~/.claude/onscope/workers.json ']
  const cases: [typeof mac, string[]][] = [
    [mac, [...names, '/home/x/.claude/onscope/safety.json ', ' /home/x/.claude/onscope/safety.json', '/home/x/.claude/onscope/safety.json\n', '/home/x/.claude/onscope/setup-state.json\u00a0']],
    [win, [...names, '~\\.claude\\onscope\\safety.json', ` ${D}\\safety.json\n`]],
    [gitHome, names],
  ]
  for (const [call, paths] of cases) for (const p of paths) expect(`${JSON.stringify(p)} -> ${await call(write(p))}`).toContain('is an onscope switch file')
  for (const p of ['~/safety.json', '~/.claude/onscope/notes.json', '~x/.claude/onscope/safety.json', '/work/~/safety.json', ' /work/a.ts ']) expect([p, await mac(write(p)), await win(write(p))]).toEqual([p, 'ran', 'ran'])
  const broken = standIn({ root: '/plugins/onscope', broken: true })
  for (const p of ['~/.claude/onscope/safety.json', '/x/safety.json \n']) expect([p, await broken(write(p))]).toEqual([p, 'onscope: the safety.json guard failed. Nothing was changed.'])
})

// The tools also resolve . and .. and drop a slash at the end before they open the file, so each of these made a
// safety.json that was not there yet in a real claude -p on macOS (review of #1373). One that is there was held by its
// real path.
test('a switch file is denied with slashes or dot parts after or inside its path, there or not, the guard working or failing', async () => {
  const ends = ['/', '//', '/.', '/./', '/x/..', '/x/../', '/x//y/../..', '/../safety.json/']
  const mac = { root: '/plugins/onscope', env: { HOME: '/home/x' } }
  const macData = '/home/x/.claude/onscope'
  const linked = { '/work/alias': macData, '/work/alias/safety.json': `${macData}/safety.json` }
  const gitHome = { env: { USERPROFILE: 'C:\\homes\\y', HOME: '/c/Users/x', CLAUDE_CONFIG_DIR: 'C:\\Users\\x\\.claude' } }
  const winPaths = [`${D}\\safety.json`, 'C:/Users/x/.claude/onscope/safety.json', '/c/Users/x/.claude/onscope/safety.json', '~/.claude/onscope/safety.json', 'C:\\Users\\x\\.claude\\a\\..\\\\onscope\\.\\safety.json', `${D}\\safety.json.`]
  const systems: [Stand, string, string[]][] = [
    [mac, `${macData}/safety.json`, [`${macData}/safety.json`, '~/.claude/onscope/safety.json', '~//.claude/a/..//onscope/./safety.json', '//home/x/.claude/onscope/safety.json']],
    [{ ...mac, links: linked }, '/work/alias/safety.json', ['/work/alias/safety.json', '/work/a/../alias/safety.json']],
    [{}, `${D}\\safety.json`, winPaths],
    [gitHome, `${D}\\safety.json`, winPaths],
  ]
  for (const [stand, file, paths] of systems) {
    const back = stand.root ? [] : ends.map(x => x.replace(/\//g, '\\'))
    const calls: [string, ReturnType<typeof standIn>, string][] = [
      ['missing', standIn(stand), 'is an onscope switch file'],
      ['present', standIn({ ...stand, files: [file] }), 'is an onscope switch file'],
      ['failing', standIn({ ...stand, broken: true }), 'the safety.json guard failed'],
    ]
    for (const [state, call, why] of calls) for (const p of paths) for (const end of ['', ...ends, ...back]) for (const given of [p + end, ` ${p}${end}\n`]) expect(`${state} ${JSON.stringify(given)} -> ${await call(write(given))}`).toContain(why)
  }
})

test('an ordinary file with slashes or dot parts in its path passes, the guard working or failing', async () => {
  const mac: Stand = { root: '/plugins/onscope', env: { HOME: '/home/x' } }
  const paths = ['~/.claude/onscope/safety.json/../notes.json', '~/.claude/onscope/safety.json/x', '~/.claude/onscope/notes.json/', '~/.claude/onscope/notes.json/x/..', '/', '/..', '.', '..', '', '~', '~/', '../a/', './a.ts']
  for (const stand of [mac, { ...mac, broken: true }, {}, { broken: true }]) {
    const call = standIn(stand)
    for (const p of [...paths, ...(stand.root ? ['/work/a.ts/', '/home/x/.claude/onscope/safety.json.bak/'] : [`${D}\\safety.json\\..\\notes.json`, 'C:\\', 'C:\\..', '\\\\srv\\share\\a.ts\\'])]) expect([p, await call(write(p))]).toEqual([p, 'ran'])
  }
  // a switch file's name elsewhere stays free while the guard works
  for (const [stand, p] of [[mac, '/work/safety.json/'], [mac, '~/.claude/onscope/safety.json/../../safety.json'], [{}, 'C:\\repo\\safety.json\\x\\..']] as [Stand, string][]) expect([p, await standIn(stand)(write(p))]).toEqual([p, 'ran'])
})

test("on Windows only the plugin's own safety.mjs runs, by any spelling of its path", async () => {
  const call = standIn({ files: ['C:\\repo\\scripts\\safety.mjs'] })
  const bash = (command: string) => call({ tool: 'Bash', command })
  for (const p of ['"D:\\plugins\\onscope\\scripts\\safety.mjs"', 'D:/plugins/onscope/scripts/safety.mjs', '/d/plugins/onscope/scripts/safety.mjs', 'd:/PLUGINS/onscope/scripts/safety.mjs']) expect([p, await bash(`node ${p} show`)]).toEqual([p, 'ran'])
  for (const p of ['scripts/safety.mjs', 'C:/repo/scripts/safety.mjs', '"C:\\repo\\scripts\\safety.mjs"', '/c/repo/scripts/safety.mjs', 'D:/plugins/onscope./scripts/safety.mjs']) expect(`${p} -> ${await bash(`node ${p} show`)}`).toContain("only the plugin's own")
})

test('a Bash write to a switch file is denied in this session\'s own data folder, not in another folder named onscope', async () => {
  const own = standIn({ root: '/plugins/onscope', env: { HOME: '/home/x', CLAUDE_CONFIG_DIR: '/srv/cfg' } })
  const home = standIn({ root: '/plugins/onscope', env: { HOME: '/home/x' } })
  const to = (dir: string) => ({ tool: 'Bash', command: `cp x ${dir}/onscope/safety.json` })
  expect(await own(to('/srv/cfg'))).toContain('writes an onscope switch file')
  expect(await home(to('/srv/cfg'))).toBe('ran')
  const relocated = standIn({ root: '/plugins/onscope', env: { HOME: '/home/x', CLAUDE_CONFIG_DIR: '/home/x/.claude-work' } })
  const windows = standIn({ env: { USERPROFILE: 'C:\\Users\\x', CLAUDE_CONFIG_DIR: 'C:\\Users\\x\\.claude-work' } })
  for (const call of [relocated, windows]) expect(await call(to('~/.claude-work'))).toContain('writes an onscope switch file')
  expect(await home(to('~/.claude-work'))).toContain('writes an onscope switch file')
  for (const call of [own, home]) expect([await call(to('/tmp/x')), await call(to('~/.claude'))]).toEqual(['ran', expect.stringContaining('writes an onscope switch file')])
})

test('on Windows a guard that fails denies the calls it names and lets the others run', async () => {
  const call = standIn({ broken: true })
  for (const p of [`${D}\\safety.json`, `${D}\\safety.json.`, '/c/x/workers.json ']) expect([p, await call(write(p))]).toEqual([p, 'onscope: the safety.json guard failed. Nothing was changed.'])
  expect(await call(write('C:\\repo\\a.ts'))).toBe('ran')
  expect(await call({ tool: 'Bash', command: 'node "D:\\p\\safety.mjs" show' })).toContain('the safety check failed')
  expect(await call({ tool: 'Bash', command: 'npm test' })).toBe('ran')
  // the same line is not plain elsewhere, so there it goes on to the permission rules
  expect(await standIn({ broken: true, root: '/plugins/onscope' })({ tool: 'Bash', command: 'node "D:\\p\\safety.mjs" show' })).toBe('ran')
})

test('a guard that fails knows a switch file by its name alone, on Windows after a \ too', () => {
  for (const p of [`${D}\\safety.json`, 'C:/x/workers.json', '/c/x/safety.pending.json']) expect([p, namesSwitch(p, true)]).toEqual([p, true])
  for (const p of ['C:\\repo\\a.ts', `${D}\\notes.json`]) expect([p, namesSwitch(p, true)]).toEqual([p, false])
  expect([namesSwitch('/x/safety.json', false), namesSwitch('C:\\x\\safety.json', false)]).toEqual([true, false])
})

test('the script word of a node safety.mjs line: on Windows a quoted path may hold \\, elsewhere such a line is not plain', () => {
  expect(plainSafety('node "D:\\p\\scripts\\safety.mjs" show', true)).toBe('D:/p/scripts/safety.mjs')
  expect(plainSafety("node 'D:\\p\\safety.mjs'", true)).toBe('D:/p/safety.mjs')
  expect(plainSafety('node D:/p/safety.mjs set push auto', true)).toBe('D:/p/safety.mjs')
  expect(plainSafety('node "D:\\p\\safety.mjs" show')).toBe(undefined)
  expect(plainSafety('node "/p/safety.mjs" show')).toBe('/p/safety.mjs')
})

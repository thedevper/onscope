import { expect, test } from 'claude-code/testing'

import { nativeGuarded } from '../../mods/rm-trash.tsx'
import { skillInstall } from '../../scripts/install-command.mjs'

// The plugin folder the engine loads the mod from: two levels above this test file.
const ROOT = decodeURIComponent(new URL('../..', import.meta.url).pathname).replace(/\/$/, '')
const CWD = '/work/shop-demo-api'
const CONFIG = '/home/test/config'
const DATA = `${CONFIG}/onscope`
const ENV: Record<string, string> = { HOME: '/home/test', CLAUDE_CONFIG_DIR: CONFIG, CLAUDE_PLUGIN_ROOT: ROOT, CLAUDE_PROJECT_DIR: CWD, ONSCOPE_TRASH_DIR: '/home/test/TestTrash' }

// What `node <root>/scripts/safety.mjs show --json --cwd <cwd>` answers (that script owns the
// scope and confirmation rules, tested in tests/safety.test.mjs): the rm-trash value in force here
// and the session repo's top folder (null outside a repo or for a repo at HOME). 'fail' exits 1;
// 'off-but-failed' prints off but exits 1.
type Show = { rmTrash: string; top: string | null } | 'fail' | 'garbage' | 'off-but-failed'
type World = { files?: Record<string, string>; env?: Record<string, string>; show?: Show; cwd?: string; root?: string; version?: string; links?: Record<string, string>; revs?: Record<string, string[]> | 'fail'; aliases?: Record<string, string> }

// Stands for the engine beneath the mod: a file system of `files` (every path is its own real
// path), the session folder, `node … show --json` answering `show`, and a Bash tool that records
// the command it was finally given. `runs` records every process the mod started. `w.show` is
// read at each run, so one test can change it between calls. git answers from `revs`: each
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
    const show = w.show ?? { rmTrash: 'ask', top: CWD }
    if (show === 'off-but-failed') return { value: { exitCode: 1, stdout: JSON.stringify({ cwd: CWD, top: CWD, lines: { 'rm-trash': { value: 'off', scope: 'global' } } }), stderr: '' } }
    if (show === 'fail') return { value: { exitCode: 1, stdout: '', stderr: 'onscope safety: broken' } }
    const stdout = show === 'garbage' ? 'not json' : JSON.stringify({ cwd: CWD, top: show.top, lines: { 'rm-trash': { value: show.rmTrash, scope: 'global' } } })
    return { value: { exitCode: 0, stdout, stderr: '' } }
  })
  on('tool.call', (_: any, e: any) => {
    ran.push(e.command ?? e.file_path)
    return { result: {} }
  })
  return Object.assign(ran, { runs })
}

const text = (r: unknown) => JSON.stringify(r)

test('rm of a user file becomes a move into its own Trash folder', async ($, on) => {
  const ran = world(on)
  await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
  expect(ran.length).toBe(1)
  expect(ran[0]).toContain(`T='/home/test/TestTrash'`)
  expect(ran[0]).toContain('mktemp -d "$T/onscope-')
  expect(ran[0]).toContain('mv -n -- "$f"')
})

test('a trailing 2>/dev/null on a plain rm is kept on the move; any other redirect is still denied', async ($, on) => {
  const ran = world(on)
  await $.tool.call({ tool: 'Bash', command: 'cd q3 && rm -r filt2 2>/dev/null; git clone -q src filt2' })
  expect(ran.length).toBe(1)
  expect(ran[0]).toContain('mv -n -- "$f"')
  expect(ran[0]).toMatch(/^cd q3 && \( .* \) 2>\/dev\/null; git clone -q src filt2$/)
  for (const command of ['rm a.txt > log', 'rm a.txt 2>&1', 'rm a.txt 2>/dev/null > log']) {
    expect(text(await $.tool.call({ tool: 'Bash', command }))).toContain('cannot be moved to the Trash')
  }
  expect(ran.length).toBe(1)
})

test('commands that delete nothing pass unchanged, and start no process', async ($, on) => {
  const ran = world(on)
  for (const command of ['ls -la', 'git status', 'npm rm left-pad']) await $.tool.call({ tool: 'Bash', command })
  expect([...ran]).toEqual(['ls -la', 'git status', 'npm rm left-pad'])
  expect(ran.runs).toEqual([])
})

test('a delete that cannot be rewritten is denied and never runs', async ($, on) => {
  const ran = world(on)
  // Owner 2026-11-19: rm -rf "$HOME/proj" now goes to the Trash with a run-time check; a built path with a glob is denied.
  for (const command of ['sudo rm -rf src', 'find . -delete', 'git clean -fdx']) {
    const r = await $.tool.call({ tool: 'Bash', command })
    expect(text(r)).toContain('cannot be moved to the Trash')
  }
  expect([...ran]).toEqual([])
  // Denied until the owner removed its reason (2026-11-19): a built path with a glob now runs as written.
  await $.tool.call({ tool: 'Bash', command: 'rm -rf $S/*' })
  expect([...ran]).toEqual(['rm -rf $S/*'])
})

test('owner 2026-11-15: an rm through a literal $ name goes to the Trash, a temp one is checked when it runs', async ($, on) => {
  const ran = world(on)
  await $.tool.call({ tool: 'Bash', command: 'S=/work/shop-demo-api/scratch; rm -rf $S/pr44 && mkdir -p $S/pr44' })
  expect(ran[0]).toContain(`for f in '/work/shop-demo-api/scratch/pr44'; do if [ ! -e "$f" ]`)
  expect(ran[0]).toMatch(/\)\s*&& mkdir -p \$S\/pr44$/)
  await $.tool.call({ tool: 'Bash', command: 'rm -rf "$TMPDIR/old"; mkdir "$TMPDIR/old"' })
  expect(ran[1]).toContain('set -- "${TMPDIR}"\'/old\'; rc=0; for f in "$@"; do')
  expect(ran[1]).not.toContain('mv -n')
  expect(ran[1]).toMatch(/; mkdir "\$TMPDIR\/old"$/)
  // A temp rm still counts as a delete for the line's other denies. Owner 2026-11-19: a built program name runs as
  // written, so the probe names / (still refused); it was '$X -rf /a', denied as a command name built from $.
  expect(text(await $.tool.call({ tool: 'Bash', command: 'rm -rf "$TMPDIR/old"; $X -rf /' }))).toContain('it names /, ~, $HOME or the repo root')
  expect(ran.length).toBe(2)
  await $.tool.call({ tool: 'Bash', command: 'rm -rf "$HOME/proj"' })
  expect(ran[2]).toMatch(/set -o noglob; set -- "\$HOME\/proj"; set \+o noglob; .*do far=0; /)
})

test('owner 2026-11-15: with rm-trash off, a temp rm through $ runs as written', async ($, on) => {
  const off = world(on, { show: { rmTrash: 'off', top: CWD } })
  await $.tool.call({ tool: 'Bash', command: 'rm -rf "$TMPDIR/old"' })
  expect(off.at(-1)).toBe('rm -rf "$TMPDIR/old"')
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

test('an interpreter here-document runs unless its text deletes; code from a pipe is still denied', async ($, on) => {
  const ran = world(on)
  const ok = "python3 - <<'EOF'\nprint(open('a.txt').read())\nEOF"
  expect(text(await $.tool.call({ tool: 'Bash', command: ok }))).not.toContain('deny')
  expect(text(await $.tool.call({ tool: 'Bash', command: 'cat x.py | python3' }))).toContain('cannot be moved to the Trash')
  // Denied until the owner removed its reason (2026-11-19): interpreter code that deletes now runs as written.
  const deletes = ["python3 - <<'EOF'\nimport os\nos.remove('a.txt')\nEOF", "node <<'EOF'\nrequire('fs').rmSync('a', { recursive: true })\nEOF"]
  for (const command of deletes) expect(text(await $.tool.call({ tool: 'Bash', command }))).not.toContain('deny')
  expect([...ran]).toEqual([ok, ...deletes])
})

test('Edit and Write of a switch file are still denied', async ($, on) => {
  const ran = world(on)
  for (const tool of ['Edit', 'Write'] as const) {
    expect(text(await $.tool.call({ tool, file_path: `${DATA}/safety.json`, content: '{}', old_string: 'a', new_string: 'b' } as any))).toContain('switch file')
  }
  expect([...ran]).toEqual([])
})

// /setup and safety defaults() trust setup-state.json to say which settings entries are onscope's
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
  const free = [`${CWD}/setup-state.json`, `${DATA}/notes.json`, `${DATA}/old/setup-state.json`, `${DATA}/setup-state.json.bak`]
  for (const file_path of free) {
    expect(text(await $.tool.call({ tool: 'Write', file_path, content: '{}' } as any))).not.toContain('deny')
  }
  expect([...ran]).toEqual(free)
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

test('the switch comes from the plugin\'s own safety.mjs show --json for the session folder', async ($, on) => {
  const ran = world(on, { show: { rmTrash: 'off', top: CWD } })
  await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
  expect([...ran]).toEqual(['rm a.txt'])
  expect(ran.runs).toEqual([['node', `${ROOT}/scripts/safety.mjs`, 'show', '--json', '--cwd', CWD]])
})

test('ask and auto keep the rewrite on', async ($, on) => {
  const w: World = {}
  const ran = world(on, w)
  for (const rmTrash of ['ask', 'auto']) {
    w.show = { rmTrash, top: CWD }
    await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
    expect(ran.at(-1)).toContain('mv -n')
  }
  expect(ran.length).toBe(2)
})

test('if safety.mjs fails or answers garbage, rm still goes to the Trash', async ($, on) => {
  const w: World = {}
  const ran = world(on, w)
  for (const show of ['fail', 'garbage'] as const) {
    w.show = show
    await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
    expect(ran.at(-1)).toContain('mv -n')
  }
  expect(ran.length).toBe(2)
})

test('disposable folders are exempt only inside the repo top folder safety.mjs reports', async ($, on) => {
  const ran = world(on)
  await $.tool.call({ tool: 'Bash', command: 'rm -rf build' })
  expect(ran[0]).toContain("TOP='/work/shop-demo-api'")
  expect(ran[0]).toContain("[ ! -L 'build' ]")
})

test('outside a repo (or a repo at HOME) nothing is exempt: build goes to the Trash too', async ($, on) => {
  const ran = world(on, { show: { rmTrash: 'ask', top: null } })
  await $.tool.call({ tool: 'Bash', command: 'rm -rf build' })
  expect(ran[0]).not.toContain("[ ! -L 'build' ]")
  expect(ran[0]).toContain('mv -n -- "$f"')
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
    expect([...ran]).toEqual([])
  }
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
  expect([...ran]).toEqual([])
  await $.tool.call({ tool: 'Bash', command: 'claude --permission-mode plan' })
  expect([...ran]).toEqual(['claude --permission-mode plan'])
})

test('show --json counts only when it exits 0', async ($, on) => {
  const ran = world(on, { show: 'off-but-failed' })
  await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
  expect(ran[0]).toContain('mv -n')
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

test('a show --json that exits 1 gives no repo top folder either', async ($, on) => {
  const ran = world(on, { show: 'off-but-failed' })
  await $.tool.call({ tool: 'Bash', command: 'rm -rf build' })
  expect(ran[0]).not.toContain("[ ! -L 'build' ]")
  expect(ran[0]).toContain('mv -n -- "$f"')
})

const GIT_SAFE = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '--no-optional-locks']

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

test('issue #1: the skill install line recommend.mjs prints passes the guard as printed, from the config folder too', async ($, on) => {
  const w: World = { cwd: CWD }
  const ran = world(on, w)
  const items = [
    { source: 'https://github.com/samber/cc-skills-golang', ref: 'a'.repeat(40), skills: ['skills/golang-testing', 'skills/golang-concurrency'], names: ['golang-testing', 'golang-concurrency'] },
    { source: 'https://github.com/eduardo-sl/go-agent-skills', ref: 'b'.repeat(40), skills: ['skills/(code-quality)/go-error-handling'], names: ['go-error-handling'] },
    { source: 'https://github.com/x/whole-repo', ref: 'c'.repeat(40), skills: ['.'], names: ['whole-repo'] },
  ]
  // A TMPDIR under Claude Code's own temp folder holds "claude"; the project scope installs into the repo.
  const lines = items.flatMap(it => [skillInstall(it, `${CONFIG}/skills`, '/private/tmp/claude-501/s/skill-install-0a1b2c3d4e5f'), skillInstall(it, `${CWD}/.claude/skills`, '/tmp/skill-install-0a1b2c3d4e5f')])
  for (const cwd of [CWD, CONFIG]) {
    w.cwd = cwd
    for (const command of lines) expect(`${cwd}: ${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).not.toContain('Nothing was changed')
  }
  expect([...ran]).toEqual([...lines, ...lines])
})


// Master review of #393: a recursive delete built from $ or backticks on the repo root, by its literal path, ran, since
// the first probe has no repo top. Such a line is probed again with the top; a built delete elsewhere still runs.
test('a built recursive delete of the repo top folder by its literal path is denied; elsewhere it runs as written', async ($, on) => {
  const ran = world(on)
  const R = 'r' + 'm'
  for (const command of [`$X -rf ${CWD}/*`, `X=${CWD}; ${R} -rf $X/*`, `$X -rf "${CWD}"`, `\`which ${R}\` -r ${CWD}/`]) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('names /, ~, $HOME or the repo root')
  }
  for (const command of ['$X -rf build', `$X -rf ${CWD}/build`, 'ls -R $DIR']) await $.tool.call({ tool: 'Bash', command })
  expect([...ran]).toEqual(['$X -rf build', `$X -rf ${CWD}/build`, 'ls -R $DIR'])
})

// Master review of #393 at 8bc5f4a: interpreter code that deletes the repo top folder by its literal path ran, since only
// a $ or backtick -r line was probed again with the top. A line naming a delete and an absolute path is probed again too.
test('interpreter code that deletes the repo top folder by its literal path is denied; a named folder in it runs', async ($, on) => {
  const ran = world(on)
  const R = 'r' + 'm'
  for (const command of [`python3 -c 'import shutil; shutil.${R}tree("${CWD}")'`, `python3 - <<'EOF'\nimport shutil\nshutil.${R}tree("${CWD}/")\nEOF`]) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('the repo root or a switch file')
  }
  const fine = `python3 -c 'import shutil; shutil.${R}tree("${CWD}/build")'`
  await $.tool.call({ tool: 'Bash', command: fine })
  expect([...ran]).toEqual([fine])
})

// #522: Claude Code 2.1.330's own dangerous-rm check refused, even in a headless bypassPermissions session, an rm of
// the root, a top-level folder, the home folder or the working folder and its parents; the move hid the rm from it and
// the working folder went to the Trash. Such an rm by an absolute or ~ path now reaches that check as written.
test('an rm of the root, a top-level folder, home or the working folder and its parents passes on as written', async ($, on) => {
  const ran = world(on)
  const lines = ['rm -rf /', 'rm -d /', 'rm -rf /opt', 'rm -rf /opt/', 'rm -rf ~', 'rm -d ~/', 'rm -rf /home/test', `rm -rf ${CWD}`, 'rm -rf /work', 'rm -rf /work/', 'rm -rf /tmp /opt', 'rm -rf / && rm -d /opt']
  for (const command of lines) await $.tool.call({ tool: 'Bash', command })
  expect([...ran]).toEqual(lines)
})

test('an rm below those, or by a relative path, still becomes a move into the Trash', async ($, on) => {
  const ran = world(on)
  const lines = ['rm -rf ~/build', 'rm -rf /opt/tool', `rm -rf ${CWD}/build2`, 'rm -rf .', 'rm -rf ..', 'rm -rf ~x', `rm -rf ${CWD}/x/..`, 'rm -rf //opt', 'rm a.txt && rm -rf /tmp', 'rm -rf ~ ~/tmp/x', 'rm -rf /opt a.txt', 'rm -rf -- /opt', `rm -rf ~/build ; rm -rf ${CWD}`]
  for (const command of lines) await $.tool.call({ tool: 'Bash', command })
  expect(ran.length).toBe(lines.length)
  for (const [i, command] of lines.entries()) expect(`${command} -> ${ran[i]}`).toContain('mv -n -- "$f"')
})

test('a \\rm of a top-level folder never runs as written: its spelling was not measured against the native check', async ($, on) => {
  const ran = world(on)
  await $.tool.call({ tool: 'Bash', command: '\\rm -rf /opt' })
  expect(ran).not.toContain('\\rm -rf /opt')
})

test('the pass-through itself: every path guarded, rm spelled plainly, no --', () => {
  const g = (line: string) => nativeGuarded(line, '/home/test', [CWD, CWD])
  expect(g('rm -rf ~ /opt')).toBe(true)
  expect(g('rm -rf ~ /home/test/tmp/x')).toBe(false)
  expect(g('\\rm -rf /')).toBe(false)
  expect(g("'rm' -rf /")).toBe(false)
  expect(g('rm -rf -- /')).toBe(false)
})

test('the working folder counts when it holds both the project root and the folder a shell cd moved to', async ($, on) => {
  const ran = world(on, { cwd: `${CWD}/sub` })
  await $.tool.call({ tool: 'Bash', command: `rm -rf ${CWD}` })
  await $.tool.call({ tool: 'Bash', command: `rm -rf ${CWD}/sub` })
  expect(ran[0]).toBe(`rm -rf ${CWD}`)
  expect(ran[1]).toContain('mv -n -- "$f"')
})

test('after a cd out of the project, neither the project root nor the new folder passes on', async ($, on) => {
  const ran = world(on, { cwd: '/srv/elsewhere/deep' })
  await $.tool.call({ tool: 'Bash', command: `rm -rf ${CWD}` })
  await $.tool.call({ tool: 'Bash', command: 'rm -rf /srv/elsewhere' })
  expect(ran[0]).toContain('mv -n -- "$f"')
  expect(ran[1]).toContain('mv -n -- "$f"')
})

test('an engine older than 2.1.330 keeps the move, since its own rm check was not measured', async ($, on) => {
  const ran = world(on, { version: '2.1.329' })
  await $.tool.call({ tool: 'Bash', command: 'rm -rf /opt' })
  expect(ran[0]).toContain('mv -n -- "$f"')
})

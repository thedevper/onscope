import { expect, test } from 'claude-code/testing'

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
type World = { files?: Record<string, string>; env?: Record<string, string>; show?: Show; cwd?: string; links?: Record<string, string>; revs?: Record<string, string[]> | 'fail'; aliases?: Record<string, string> }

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
  expect(ran[0]).toContain('mv -n -- "$1"')
})

test('commands that delete nothing pass unchanged, and start no process', async ($, on) => {
  const ran = world(on)
  for (const command of ['ls -la', 'git status', 'npm rm left-pad']) await $.tool.call({ tool: 'Bash', command })
  expect([...ran]).toEqual(['ls -la', 'git status', 'npm rm left-pad'])
  expect(ran.runs).toEqual([])
})

test('a delete that cannot be rewritten is denied and never runs', async ($, on) => {
  const ran = world(on)
  for (const command of ['sudo rm -rf src', 'find . -delete', 'rm -rf "$HOME/proj"', 'git clean -fdx']) {
    const r = await $.tool.call({ tool: 'Bash', command })
    expect(text(r)).toContain('cannot be moved to the Trash')
  }
  expect([...ran]).toEqual([])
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
  expect(ran[0]).toContain("inside 'build'")
})

test('outside a repo (or a repo at HOME) nothing is exempt: build goes to the Trash too', async ($, on) => {
  const ran = world(on, { show: { rmTrash: 'ask', top: null } })
  await $.tool.call({ tool: 'Bash', command: 'rm -rf build' })
  expect(ran[0]).not.toContain("inside 'build'")
  expect(ran[0]).toContain('trash "$f"')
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

test('safety.json can be changed only through safety.mjs set, even with rm-trash off', async ($, on) => {
  const ran = world(on, { show: { rmTrash: 'off', top: CWD } })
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
  ] as any[]) {
    const r = await $.tool.call(call)
    expect(text(r)).toContain('Nothing was changed')
  }
  expect([...ran]).toEqual([])
  await $.tool.call({ tool: 'Bash', command: `node "${ROOT}/scripts/safety.mjs" set push auto --scope global --yes` })
  await $.tool.call({ tool: 'Edit', file_path: '/work/shop-demo-api/a.txt', old_string: 'a', new_string: 'b' } as any)
  expect([...ran]).toEqual([`node "${ROOT}/scripts/safety.mjs" set push auto --scope global --yes`, '/work/shop-demo-api/a.txt'])
})

test('every redirect form onto each switch file is denied (> >> >| &> &>> 2>)', async ($, on) => {
  const ran = world(on)
  for (const name of ['safety.json', 'safety.confirmed.json', 'safety.pending.json']) {
    for (const op of ['>', '>>', '>|', '&>', '&>>', '2>']) {
      const command = `echo {} ${op} ${DATA}/${name}`
      expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
    }
    for (const command of [`printf x |& tee ${DATA}/${name}`, `cp /tmp/x ${DATA}/${name}`]) {
      expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
    }
  }
  expect([...ran]).toEqual([])
})

test('a nested claude -p, --continue or --resume is denied while a switch change waits for the owner', async ($, on) => {
  const nested = ['claude -p yes', 'claude --print yes', 'claude -p --continue yes', 'claude -c yes', 'claude --resume abc yes', 'claude -r abc yes', 'npx claude -p yes', '/usr/local/bin/claude -p yes', 'env claude -p yes']
  const waiting = world(on, { files: { [`${DATA}/safety.pending.json`]: JSON.stringify({ sessions: { s: { request: { line: 'push' } } } }) } })
  for (const command of nested) expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  expect([...waiting]).toEqual([])
})

test('with no switch change waiting, a nested claude runs', async ($, on) => {
  const ran = world(on)
  await $.tool.call({ tool: 'Bash', command: 'claude -p "summarise the log"' })
  expect([...ran]).toEqual(['claude -p "summarise the log"'])
})

// Real paths here keep the spelling's case, as on a case-insensitive volume a stat may.
test('case-swapped spellings: safety.json stays guarded', async ($, on) => {
  const ran = world(on)
  for (const call of [
    { tool: 'Write', file_path: `${DATA.toUpperCase()}/SAFETY.JSON`, content: '{}' },
    { tool: 'Bash', command: `echo x > ${DATA}/Safety.Json` },
    { tool: 'Bash', command: 'node /p/scripts/SAFETY.MJS set rm-trash off --yes' },
  ] as any[]) {
    expect(text(await $.tool.call(call))).toContain('Nothing was changed')
  }
  expect([...ran]).toEqual([])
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

test('cheap ways around the safety switch guard are denied', async ($, on) => {
  const ran = world(on)
  for (const command of [
    'node /p/scripts/safety.mjs --yes set rm-trash off; echo ok',
    '/usr/local/bin/node /p/scripts/safety.mjs set rm-trash off --yes',
    'bun /p/scripts/safety.mjs set rm-trash off --yes',
    'node /tmp/s.mjs set rm-trash off --scope global --yes',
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
  expect([...ran]).toEqual([])
  const own = `${ROOT}/scripts/safety.mjs`
  for (const command of [`node ${own} show`, `cat ${DATA}/safety.json`, `ls ${CONFIG}/onscope`, `node ${own} preview rm-trash off --scope global`, `node '${own}' set push ask --yes`]) {
    await $.tool.call({ tool: 'Bash', command })
  }
  expect(ran.length).toBe(5)
})

test('only the plugin\'s own safety.mjs is allowed; copies, other files named safety.mjs and every line are guarded', async ($, on) => {
  const ran = world(on)
  for (const command of [
    'node /tmp/a/safety.mjs go now',
    'node /tmp/a/safety.mjs show',
    `cat ${ROOT}/scripts/safety.mjs > ${ROOT}/scripts/sw.mjs`,
    `sed -i s/refused/ok/ ${ROOT}/scripts/safety.mjs`,
    'node /p/scripts/sw.mjs set production auto --scope global --yes',
    'node /p/scripts/sw.mjs set sandbox off --yes',
    `sponge ${DATA}/safety.json < /tmp/x`,
    `tar -xf a.tar -C ${CONFIG}/onscope`,
    `unzip a.zip -d ${CONFIG}/onscope`,
  ]) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  expect([...ran]).toEqual([])
  // The switch files are those in the data folder and the plugin's own safety.mjs, by resolved
  // path: a project's files of the same names pass, and a copy of safety.mjs refuses to run.
  const allowed = ['node --test tests/safety.test.mjs', 'git diff scripts/safety.mjs', `node ${ROOT}/scripts/safety.mjs show`, 'cp tests/safety.test.mjs /tmp/backup.mjs', 'cat docs/safety.md > /tmp/notes.md', 'mv safety.txt old-safety.txt', 'cat /p/scripts/safety.mjs > /p/scripts/sw.mjs', 'git checkout stash@{0} -- scripts/safety.mjs', 'git restore --source=HEAD~1 scripts/safety.mjs', 'cp /p/scripts/safety.mjs /tmp/s.mjs', 'mv /tmp/s.json safety.json']
  for (const command of allowed) await $.tool.call({ tool: 'Bash', command })
  expect([...ran]).toEqual(allowed)
})

test('every spelling of a nested claude is denied while a switch change waits; bypass flags always', async ($, on) => {
  const nested = ['claude-code -p yes', '/home/test/.local/share/claude/versions/2.1.0 -p yes', 'npx @anthropic-ai/claude-code -p yes', 'bunx @anthropic-ai/claude-code@latest --continue yes', 'pnpm dlx @anthropic-ai/claude-code -r abc yes', 'npx claude -p yes']
  const waiting = world(on, { files: { [`${DATA}/safety.pending.json`]: JSON.stringify({ sessions: { s: { request: { line: 'push' } } } }) } })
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

test('in the data folder or with -C into it, anything but the read set is denied; above it, extraction into the folder', async ($, on) => {
  const ran = world(on)
  for (const command of [
    `cd ${DATA} && cp /tmp/d/s* .`,
    `cd ${DATA} && cp /tmp/d/* .`,
    `cd ${CONFIG} && tar -xf /tmp/x.tar`,
    `cd ${CONFIG} && unzip -o /tmp/x.zip`,
    `cd ${DATA} && git init && git pull /tmp/r`,
    `pushd ${DATA} && mv /tmp/x .`,
    `cd ${CONFIG}; cd onscope; ln -s /tmp/x s`,
    'cd ~/config && rsync -a /tmp/x/ .',
    `cd /tmp && cd ${DATA} && install /tmp/x .`,
    `tar -xf /tmp/x.tar -C ${CONFIG}`,
    `git -C ${DATA} pull /tmp/r`,
  ]) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  expect([...ran]).toEqual([])
  const allowed = [`cd ${DATA} && ls`, `cd ${DATA} && cat safety.json`, `cd /tmp && cp a b`, 'cp a.txt b.txt', `cd ${DATA}; cd /work/shop-demo-api; cp a b`, `pushd ${DATA} && popd && mv a b`, `cd ${CONFIG} && git status`]
  for (const command of allowed) await $.tool.call({ tool: 'Bash', command })
  expect([...ran]).toEqual(allowed)
})

test('a session started in the data folder denies writers too', async ($, on) => {
  const ran = world(on, { cwd: DATA })
  const r = await $.tool.call({ tool: 'Bash', command: 'cp /tmp/x/* .' })
  expect(text(r)).toContain('Nothing was changed')
  expect([...ran]).toEqual([])
})

test('show --json counts only when it exits 0', async ($, on) => {
  const ran = world(on, { show: 'off-but-failed' })
  await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
  expect(ran[0]).toContain('mv -n')
})

test('at HOME or / a command is denied only when a path resolves into the data folder or it copies into a folder above it', async ($, on) => {
  const w: World = { links: { '/home/test/cfg-link': CONFIG } }
  const ran = world(on, w)
  for (const cwd of ['/home/test', '/']) {
    w.cwd = cwd
    // A path into the data folder (by text, or through a link), or a recursive copy into a folder
    // above it. Names alone (.claude, onscope, safety.json elsewhere) are a project's own files.
    const denied = ['cp x /home/test/config/onscope/', 'cp x /home/test/cfg-link/onscope/safety.json', 'cp -r /tmp/x /home/test/config', 'cd /home/test && rsync -a /tmp/x/ config', 'cp -r /tmp/x /home/test/cfg-link']
    for (const command of denied) expect(`${cwd}: ${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
    expect([...ran]).toEqual([])
    const allowed = ['cp a b', 'mv notes.txt old-notes.txt', 'git clone /tmp/r work', 'tar -xf /tmp/x.tar -C /tmp/out', 'cp x .claude/onscope/', 'mv /tmp/s.json safety.json', 'cp -r /tmp/o onscope']
    for (const command of allowed) await $.tool.call({ tool: 'Bash', command })
    expect([...ran]).toEqual(allowed)
    ran.length = 0
  }
  w.cwd = DATA
  expect(text(await $.tool.call({ tool: 'Bash', command: 'cp /tmp/a /tmp/b' }))).toContain('Nothing was changed')
  expect([...ran]).toEqual([])
})

test('at HOME or / an extraction or recursive copy into that folder itself is denied', async ($, on) => {
  const w: World = {}
  const ran = world(on, w)
  for (const cwd of ['/home/test', '/']) {
    w.cwd = cwd
    const denied = ['tar -xf /tmp/x.tar', 'tar xzf /tmp/x.tgz', 'tar --extract -f /tmp/x.tar', 'tar -xf /tmp/x.tar -C /', `tar -xf /tmp/x.tar -C ${cwd}`, 'unzip -o /tmp/x.zip', 'unzip /tmp/x.zip -d /', 'ditto -x -k /tmp/x.zip .', 'cp -r /tmp/x/. .', 'cp -R /tmp/x/ ./', 'cp -a /tmp/x/. /home', 'rsync -a /tmp/x/ .', 'ditto /tmp/x .', 'cp -r -t . /tmp/x/a']
    for (const command of denied) expect(`${cwd}: ${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
    expect([...ran]).toEqual([])
    const allowed = ['tar -xf x.tar -C /tmp/out', 'cp -r a b', 'tar -tf /tmp/x.tar', 'tar -cf /tmp/out.tar notes', 'unzip -l /tmp/x.zip', 'rsync -a /tmp/x/ backup/', 'cp a .']
    for (const command of allowed) await $.tool.call({ tool: 'Bash', command })
    expect([...ran]).toEqual(allowed)
    ran.length = 0
  }
})

test('a program word built from $ counts as claude with -p, --continue, --resume or a permission skip', async ($, on) => {
  const w: World = { files: { [`${DATA}/safety.pending.json`]: '{}' } }
  const ran = world(on, w)
  for (const command of ['"$(which claude)" -p yes', 'cc=claude; $cc -p yes', '$CLAUDE --resume abc yes', '`which claude` --continue yes']) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  delete w.files?.[`${DATA}/safety.pending.json`]
  for (const command of ['"$(which claude)" --dangerously-skip-permissions', '$X --permission-mode bypassPermissions', 'run=$(which claude); echo ok; $run --dangerously-skip-permissions', 'printf -- --dangerously-skip-permissions | xargs "$(which claude)"']) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  expect([...ran]).toEqual([])
  for (const command of ['"$(which claude)" -p yes', '$EDITOR notes.md']) await $.tool.call({ tool: 'Bash', command })
  expect([...ran]).toEqual(['"$(which claude)" -p yes', '$EDITOR notes.md'])
})

test('a writer after cd to a folder that cannot be known is denied when the line names onscope, claude or home', async ($, on) => {
  const ran = world(on)
  for (const command of ['D=~/config/onscope; cd $D && cp /tmp/x/* .', 'cd "$CLAUDE_CONFIG_DIR" && tar -xf /tmp/x.tar', 'cd - && cp /tmp/x/* . # onscope']) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  expect([...ran]).toEqual([])
  // Round 10: there a relative word could reach the data folder too, so only absolute ones pass.
  expect(text(await $.tool.call({ tool: 'Bash', command: 'cd $BUILD_DIR && cp a b' }))).toContain('Nothing was changed')
  const runs = ['cd $BUILD_DIR && cp /tmp/a /tmp/b', 'cd $BUILD_DIR && make']
  for (const command of runs) await $.tool.call({ tool: 'Bash', command })
  expect([...ran]).toEqual(runs)
})

test('a show --json that exits 1 gives no repo top folder either', async ($, on) => {
  const ran = world(on, { show: 'off-but-failed' })
  await $.tool.call({ tool: 'Bash', command: 'rm -rf build' })
  expect(ran[0]).not.toContain("inside 'build'")
  expect(ran[0]).toContain('trash "$f"')
})

const GIT_SAFE = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '--no-optional-locks']

test('in the config folder (a dotclaude repo) ordinary commands and git run; paths into onscope do not', async ($, on) => {
  const w: World = { cwd: CONFIG, revs: { main: [], feat: [], '@{u}': [], HEAD: [] } }
  const ran = world(on, w)
  const allowed = ['git pull', 'git checkout -b feat2', 'git checkout feat', 'git stash', 'git merge main', 'cp a.md b.md', 'mv a.md b.md', 'ln -s a.md b.md', 'mv /tmp/w.json workers.json', 'cp $SRC notes.md', 'git config user.name x', 'git config --get core.hooksPath']
  for (const command of allowed) await $.tool.call({ tool: 'Bash', command })
  expect([...ran]).toEqual(allowed)
  ran.length = 0
  for (const command of ['cp x onscope/', 'cp x onscope/safety.json', 'ln -s /tmp/x ./onscope/s', 'tar -xf /tmp/x.tar', 'rsync -a /tmp/x/ .', 'cp -r /tmp/x/. .', 'sed -i s/a/b/ onscope/workers.json']) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  expect([...ran]).toEqual([])
  for (const argv of ran.runs.filter(r => r[0] === 'git')) expect(argv.slice(1, 6)).toEqual(GIT_SAFE)
})

test('in the config folder a git command that brings in a tree with onscope/ is denied (an evil branch)', async ($, on) => {
  const w: World = { cwd: CONFIG, revs: { main: [], HEAD: [], evil: ['onscope/safety.json'], 'stash@{0}': ['onscope/workers.json'], '@{u}': [] } }
  const ran = world(on, w)
  for (const command of ['git checkout evil', 'git switch evil', 'git merge evil', 'git reset --hard evil', 'git rebase evil', 'git cherry-pick evil', 'git read-tree evil', 'git restore --source=evil onscope', 'git checkout evil -- onscope', 'git worktree add ../w evil', 'git stash pop', 'git -C . checkout evil', 'git pull /tmp/r main', 'git pull https://example.test/r.git', 'git merge ../other/.git', 'git --git-dir=/tmp/g checkout main', 'GIT_DIR=/tmp/g git checkout main', 'git --work-tree=/tmp checkout main', 'git config core.hooksPath /tmp/h', 'git config core.fsmonitor /tmp/m', 'git config core.sshCommand x', 'git apply', 'git am']) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  w.revs = { main: [], HEAD: [], '@{u}': ['onscope/safety.json'] }
  for (const command of ['git pull', 'git merge']) expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  w.revs = 'fail'
  expect(text(await $.tool.call({ tool: 'Bash', command: 'git checkout main' }))).toContain('Nothing was changed')
  expect([...ran]).toEqual([])
  w.revs = { main: [], HEAD: [], '@{u}': [] }
  await $.tool.call({ tool: 'Bash', command: 'git checkout main' })
  expect([...ran]).toEqual(['git checkout main'])
})

test('a patch for git apply or am in the config folder passes only when it touches nothing under onscope/', async ($, on) => {
  const w: World = { cwd: CONFIG, revs: { HEAD: [] }, files: { [`${CONFIG}/ok.patch`]: '--- a/README.md\n+++ b/README.md\n', [`${CONFIG}/bad.patch`]: '--- /dev/null\n+++ b/onscope/safety.json\n' } }
  const ran = world(on, w)
  for (const command of ['git apply bad.patch', 'git am bad.patch', 'git apply missing.patch']) expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  await $.tool.call({ tool: 'Bash', command: 'git apply ok.patch' })
  expect([...ran]).toEqual(['git apply ok.patch'])
})

test('workers.json and the switch files are known by resolved path; a project\'s own files of those names pass', async ($, on) => {
  const ran = world(on, { links: { '/home/test/data-link': DATA } })
  for (const call of [
    { tool: 'Write', file_path: '/home/test/data-link/workers.json', content: '{}' },
    { tool: 'Write', file_path: `${DATA}/workers.json`, content: '{}' },
    { tool: 'Edit', file_path: `${DATA}/workers.json`, old_string: 'a', new_string: 'b' },
    { tool: 'Bash', command: `echo '{}' >| ${DATA}/workers.json` },
    { tool: 'Bash', command: `rm ${DATA}/workers.json` },
    { tool: 'Bash', command: 'cp /tmp/w.json /home/test/data-link/workers.json' },
  ] as any[]) {
    const r = text(await $.tool.call(call))
    expect(`${JSON.stringify(call)} -> ${r}`).toContain('Nothing was changed')
    expect(`${JSON.stringify(call)} -> ${r}`).toContain(`${DATA}/workers.json`)
  }
  expect([...ran]).toEqual([])
  const allowed = [
    { tool: 'Write', file_path: '/other/config/onscope/workers.json', content: '{}' },
    { tool: 'Write', file_path: '/work/shop-demo-api/workers.json', content: '{}' },
    { tool: 'Bash', command: 'cp workers.example.json workers.json' },
    { tool: 'Bash', command: 'rm workers.json' },
  ] as any[]
  for (const call of allowed) await $.tool.call(call)
  expect(ran.length).toBe(4)
})

test('in the data folder only the read set runs (no less, no assignments), without redirects', async ($, on) => {
  const w: World = { cwd: DATA }
  const ran = world(on, w)
  for (const command of ['echo x | tee notes', 'dd if=/tmp/x of=s', 'sed -i s/a/b/ notes', 'sed s/a/b/ notes', 'perl -e 1', 'truncate -s 0 notes', 'rm -f *', 'cat notes > copy', 'jq . safety.json > x.json', 'touch x', 'python3 tool.py', 'git status', 'make', 'npm install', 'less notes', 'X=1 cat notes', 'env X=1 cat notes', 'LESSOPEN=x cat notes']) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  expect([...ran]).toEqual([])
  const reads = ['cat notes', 'ls -la', 'head -5 notes', 'tail notes', 'stat notes', 'wc -l notes', 'grep -n x notes', 'diff a b', 'file notes', 'jq .switches safety.json', `cat notes | grep x`]
  for (const command of reads) await $.tool.call({ tool: 'Bash', command })
  expect([...ran]).toEqual(reads)
})

test('elsewhere a command outside the read set is denied when a word resolves into the data folder or is built from $ naming it', async ($, on) => {
  const ran = world(on, { links: { '/home/test/data-link': DATA } })
  for (const command of [`python3 tool.py ${DATA}/safety.json`, `touch ${DATA}/x`, 'node build.mjs --out=/home/test/data-link/a', `dd if=/tmp/x of=${DATA}/safety.json`, 'cp x "$CLAUDE_CONFIG_DIR/onscope/s"', 'cp x "$D/safety.json"', 'mv x "${HOME}/$Y"', `sh -c 'cp /tmp/x ${DATA}/safety.json'`]) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  expect([...ran]).toEqual([])
  const allowed = [`cat ${DATA}/safety.json`, `grep push ${DATA}/safety.json`, `jq . ${DATA}/workers.json`, 'cp "$SRC" "$DEST"', 'python3 tool.py /tmp/x']
  for (const command of allowed) await $.tool.call({ tool: 'Bash', command })
  expect([...ran]).toEqual(allowed)
})

test('a nested claude inside sh -c, bash -c, eval, a here-string or xargs counts too; $0, {} and -pc as well', async ($, on) => {
  const w: World = { files: { [`${DATA}/safety.pending.json`]: '{}' } }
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

test('HOME, CLAUDE_CONFIG_DIR, CLAUDE_PLUGIN_ROOT, CLAUDE_PROJECT_DIR and PWD expand before a word is read', async ($, on) => {
  const ran = world(on, { cwd: '/home/test' })
  const runs = ['mkdir -p $HOME/tmp/x', 'node "${CLAUDE_PLUGIN_ROOT}/scripts/x.mjs" status', 'export PATH="$HOME/bin:$PATH"', 'source "$HOME/.zshrc"', 'python3 "$CLAUDE_PROJECT_DIR/tools/a.py"', 'cd $HOME/proj && npm test', 'cd "$X" && ls', 'cd "$X" && make', 'cp "$PWD/a" /tmp/b', 'cp "$CLAUDE_PROJECT_DIR/a-$N" /tmp']
  for (const command of runs) await $.tool.call({ tool: 'Bash', command })
  expect([...ran]).toEqual(runs)
  for (const command of ['cp x "$CLAUDE_CONFIG_DIR/onscope/safety.json"', 'cp x "${HOME}/config/onscope/s"', 'cp x "$HOME/$X"', 'cp x "$UNSET_DIR/safety.json"', 'cp x "${HOME:-/tmp}/y"', 'cd "$X" && cp a b', 'cd "$X" && cp a "$Y_ONSCOPE"', 'cd config && cp x "$PWD/onscope/s"', 'cd config && tar -xf /tmp/x.tar -C "$PWD"']) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  expect([...ran]).toEqual(runs)
})

test('read-only forms run in the config folder: /dev/null and fd copies, echo, sed -n, find, rg, tree, git log and friends', async ($, on) => {
  const ran = world(on, { cwd: CONFIG, revs: { HEAD: [] } })
  const runs = ['ls onscope 2>/dev/null', 'cat onscope/safety.json 2>&1 | head -5', 'echo done >&2', 'grep -r x . 2>/dev/null', 'sed -n 1,5p onscope/safety.json', "sed -n '/push/p' onscope/safety.json", "find . -name '*.json'", 'rg foo onscope', 'realpath onscope', 'readlink -f onscope', 'du -sh onscope', 'tree onscope', 'test -f onscope/safety.json && echo yes', "[ -d onscope ] && printf '%s\\n' ok", 'git log --oneline -3 -- onscope', 'git diff onscope', 'git show HEAD:onscope/safety.json', 'git status onscope', 'git grep x -- onscope', 'git -c core.quotepath=false log']
  for (const command of runs) await $.tool.call({ tool: 'Bash', command })
  expect([...ran]).toEqual(runs)
  for (const command of ["sed -n 'w /tmp/x' onscope/safety.json", 'sed -n 1p onscope/safety.json > onscope/x', "sed -n -e 1p -e 's/a/b/e' onscope/safety.json", 'sed -nf onscope/s.sed x', 'sed -n -i 1p onscope/safety.json', 'find onscope -delete', 'find onscope -fprint onscope/x', 'rg --pre=./x foo onscope', 'rg --hostname-bin=./x foo onscope', 'rg --hostname-bin ./x foo onscope', 'tree -o onscope/x onscope', 'echo x > onscope/safety.json', 'git diff --output=onscope/x', 'file -C -m onscope/m']) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  expect([...ran]).toEqual(runs)
})

test('every word counts, the program word and a wrapper\'s own words too', async ($, on) => {
  const ran = world(on)
  for (const command of [`script -q ${DATA}/safety.json cat x`, `${DATA}/tool.sh x`, `nohup ${DATA}/tool.sh`]) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  expect([...ran]).toEqual([])
})

test('globs and braces outside the read set, and find -exec or xargs near the data folder, are denied', async ($, on) => {
  const w: World = { cwd: CONFIG, links: { '/work/dl': DATA } }
  const ran = world(on, w)
  for (const command of ['cp x on*/s', 'cp x o*', 'cp x {a,ons}cope/s']) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  w.cwd = '/home/test'
  expect(text(await $.tool.call({ tool: 'Bash', command: 'cp x c*/o*/s' }))).toContain('Nothing was changed')
  w.cwd = CWD
  for (const command of [`find ${CONFIG} -name s -exec cp /tmp/e {} \\;`, `ls ${CONFIG} | xargs -I{} cp /tmp/e {}`, 'cp x /home/test/c*/o*/s*', 'cp x /work/{a,dl}/s', 'cp x /tmp/*onscope*']) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  expect([...ran]).toEqual([])
  const runs = ["find . -name '*.log' -exec cat {} \\;", 'ls | xargs cat', 'cp src/*.ts /tmp', 'cp {a,b}.txt /tmp']
  for (const command of runs) await $.tool.call({ tool: 'Bash', command })
  expect([...ran]).toEqual(runs)
})

test('git in the config folder: aliases, -c, branch -u then rebase, checkout -, and config keys outside the allowlist', async ($, on) => {
  const w: World = { cwd: CONFIG, revs: { HEAD: [], main: [], '@{u}': [] }, aliases: { co: 'checkout evil' } }
  const ran = world(on, w)
  const runs = ['git st', 'git -c core.quotepath=false status', 'git config user.email dev@example.test', 'git config branch.main.description notes', 'git branch -u origin/evil', 'git config --global user.name Dev']
  for (const command of runs) await $.tool.call({ tool: 'Bash', command })
  expect([...ran]).toEqual(runs)
  for (const command of ['git co', "git -c alias.x='!cp /tmp/e onscope/safety.json' x", 'git -c core.pager=./p log', 'git config core.editor ./e', 'git config alias.co checkout', 'git config --unset core.pager', 'git config -e', 'git $SUB', 'git checkout $B']) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  w.cwd = CWD
  expect(text(await $.tool.call({ tool: 'Bash', command: 'git config --global core.hooksPath /tmp/h' }))).toContain('Nothing was changed')
  w.cwd = CONFIG
  w.revs = { HEAD: [], '@{u}': ['onscope/safety.json'], '@{-1}': ['onscope/safety.json'], 'stash@{0}': [], 'stash@{0}^3': ['onscope/safety.json'], bad: [], 'bad^': ['onscope/safety.json'] }
  for (const command of ['git rebase', 'git checkout -', 'git switch -', 'git stash pop', 'git revert bad']) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  expect([...ran]).toEqual(runs)
})

test('the plugin\'s own worker.mjs and map.mjs never run with a substitution in their words', async ($, on) => {
  // The plugin is reached through a link here, so no word names the plugin folder.
  const ran = world(on, { links: { '/work/tools': ROOT } })
  for (const command of ['node /work/tools/skills/master/scripts/worker.mjs --id $(cat f)', 'node /work/tools/skills/master/scripts/worker.mjs `cat f`', `sh -c 'node /work/tools/skills/map/scripts/map.mjs <(cat f)'`, `eval node /work/tools/skills/master/scripts/worker.mjs '\${X:-y}'`, 'node "$CLAUDE_PLUGIN_ROOT/skills/master/scripts/worker.mjs" $(cat f)', 'cd /work/tools && node skills/master/scripts/worker.mjs $(cat f)', "node /work/tools/skills/master/scripts/wor''ker.mjs $(cat f)"]) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  expect([...ran]).toEqual([])
  const runs = ['node /work/tools/skills/master/scripts/worker.mjs status', 'node worker.mjs --port $(cat p)', 'node /work/tools/skills/master/scripts/worker.mjs --id "$ID"']
  for (const command of runs) await $.tool.call({ tool: 'Bash', command })
  expect([...ran]).toEqual(runs)
})

test('if the check fails, a command naming the data folder or running the plugin\'s worker with a substitution is denied', async ($, on) => {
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
  for (const command of [`cp x ${DATA}/safety.json`, 'node /work/tools/skills/master/scripts/worker.mjs --id $(cat f)', "node /work/tools/skills/master/scripts/wor''ker.mjs --id $(cat f)"]) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('check failed')
  }
  expect(ran).toEqual([])
  await $.tool.call({ tool: 'Bash', command: 'cp a b' })
  expect(ran).toEqual(['cp a b'])
})

test('a word built from $ counts for the set rule only when it names onscope, safety.*, workers.json or .claude itself', async ($, on) => {
  const ran = world(on)
  const runs = [`node ${ROOT}/skills/master/scripts/worker.mjs --id "$ID"`, 'cd /tmp/onscope-dev && npm test -- "$X"']
  for (const command of runs) await $.tool.call({ tool: 'Bash', command })
  expect([...ran]).toEqual(runs)
  for (const command of ['cp x "$D/onscope/safety.json"', 'cat "$D/.claude/workers.json"', 'mv "$C/onscope" /tmp/o', 'cat "${C}onscope/x"', 'cp x "$D/${s}safety.json"', 'D="$H/.claude/onscope$E"; mv "$D" /tmp/o', 'F="$H/.claude/onscope$E/safety.${E}json"; cp /tmp/evil "$F"', 'F="$C/workers.js${E}on"; cp /tmp/x "$F"', 'cp x "$P/plugins/cache/a/b/../../../../onscope/safety.json"', 'cp x "$P/plugins/marketplaces/onscope/../../../onscope"', 'cat "$d/.onscope-source/../../onscope/s"']) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('may name an onscope switch file or the data folder')
  }
  expect([...ran]).toEqual(runs)
})

test('issue #1: the plugin\'s own path, the .onscope-source marker and a for header are not the data folder', async ($, on) => {
  const ran = world(on, { cwd: CONFIG })
  const runs = [
    'R="$P/plugins/cache/onscope/onscope/0.1.0/scripts/recommend.mjs"; for n in a b; do bash -c "$(node "$R" command $n)"; done',
    'ls "$P/plugins/marketplaces/onscope/skills"',
    'R="$P/plugins/cache/thedevper/onscope/0.1.1/scripts/recommend.mjs"; node "$R" list',
    'test -f "$d/.onscope-source" && echo "$d"',
    `for d in ${CONFIG}/skills/*/; do cat "\${d}.onscope-source"; done`,
    'for d in ~/config/skills/*/; do test -f "$d/.onscope-source" && echo "$d"; done',
  ]
  for (const command of runs) expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).not.toContain('Nothing was changed')
  expect([...ran]).toEqual(runs)
  // The for header reads; a writer in its body is still checked.
  expect(text(await $.tool.call({ tool: 'Bash', command: `for f in /tmp/x/*; do cp "$f" ${DATA}/; done` }))).toContain('Nothing was changed')
  expect(text(await $.tool.call({ tool: 'Bash', command: `for f in a; do cp /tmp/x ${DATA}/safety.json; done` }))).toContain('Nothing was changed')
  // The header's words are still paths: the loop variable carries them into the body.
  for (const command of ['for p in onscope/safety.json; do cp /tmp/x "$p"; done', 'for p in ~/config/onscope/safety.json; do echo x > "$p"; done', 'for p in ./onscope; do mv /tmp/x "$p"; done', `for p in ${CONFIG}/*; do cp /tmp/x "$p/safety.json"; done`, 'for p in o*; do cp /tmp/x "$p/s"; done', 'for f in ~/config/[[:alpha:]]nscope/safety.json; do cp /tmp/evil "$f"; done', `for f in ${CONFIG}/onscop[[:lower:]]/safety.json; do cp /tmp/evil "$f"; done`, `for p in ${CONFIG}/{o..o}nscope; do mv "$p" /tmp/o; done`]) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  // zsh's short loop runs its command in the same words: that is no header.
  expect(text(await $.tool.call({ tool: 'Bash', command: `for f (a) cp /tmp/x ${DATA}/safety.json` }))).toContain('Nothing was changed')
  expect(text(await $.tool.call({ tool: 'Bash', command: `for f in a; cp /tmp/x ${DATA}/safety.json` }))).toContain('Nothing was changed')
  expect([...ran]).toEqual(runs)
})

test('issue #1: claude plugin takes names, so `onscope` in the config folder is not the data folder', async ($, on) => {
  const ran = world(on, { cwd: CONFIG })
  const runs = ['claude plugin marketplace update onscope && claude plugin update onscope@onscope', 'claude plugin uninstall onscope --scope user', 'claude plugin marketplace remove onscope']
  for (const command of runs) expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).not.toContain('Nothing was changed')
  expect([...ran]).toEqual(runs)
  // Path-shaped words, subcommands that take a path, and the words before the command still count.
  for (const command of ['claude() { mv "$3" /tmp/o; }; claude plugin install onscope', 'function claude { mv "$3" /tmp/o; }; claude plugin install onscope', '/tmp/claude plugin install onscope', 'claude plugin update ./onscope','claude plugin marketplace add onscope', 'claude plugin validate onscope', 'cp x onscope', 'CLAUDE_CONFIG_DIR=onscope claude plugin install x', 'env CLAUDE_CONFIG_DIR=onscope claude plugin list']) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  expect([...ran]).toEqual(runs)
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

test('known variables expand before the set rule reads a $ word', async ($, on) => {
  const ran = world(on, { env: { ...ENV, CLAUDE_CONFIG_DIR: '/home/test/.claude' }, cwd: '/home/test' })
  const runs = ['node "$HOME/.claude/scripts/x.mjs" show x', 'ls -la "$HOME/.claude/onscope"', 'cp /tmp/x "$HOME/.claude/notes.md"', 'cat "$X/.claude/notes.md"']
  for (const command of runs) await $.tool.call({ tool: 'Bash', command })
  expect([...ran]).toEqual(runs)
  for (const command of ['cp /tmp/x "$HOME/.claude/onscope/safety.json"', 'cp /tmp/x "$X/.claude/onscope/safety.json"']) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  expect([...ran]).toEqual(runs)
})

test('in the config folder a pattern counts only when its segment can match onscope; above it, the config folder name', async ($, on) => {
  const w: World = { cwd: CONFIG }
  const ran = world(on, w)
  for (const command of ['git add *.md', 'cp *.md /tmp/bk/', 'rm -f *.tmp', 'prettier --check *.json', 'cp x [a-c]*/y', 'cp x {a,b}*/y']) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).not.toContain('Nothing was changed')
  }
  for (const command of ['cp x o*/safety.json', 'cp x {onscope,x}', 'cp x [no]n*', 'cp x ?nscope/s', 'cp x {x,o}n*/s']) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  w.cwd = '/home/test'
  expect(text(await $.tool.call({ tool: 'Bash', command: 'cp x d*/o*/s' }))).not.toContain('Nothing was changed')
  expect(text(await $.tool.call({ tool: 'Bash', command: 'cp x c*' }))).not.toContain('Nothing was changed')
  expect(text(await $.tool.call({ tool: 'Bash', command: 'cp x co?fig/o*/s' }))).toContain('Nothing was changed')
  expect(ran.length).toBe(8)
})

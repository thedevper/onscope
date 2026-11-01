import { expect, test } from 'claude-code/testing'

// The plugin folder the engine loads the mod from: two levels above this test file.
const ROOT = decodeURIComponent(new URL('../..', import.meta.url).pathname).replace(/\/$/, '')
const CWD = '/work/shop-demo-api'
const CONFIG = '/home/test/config'
const DATA = `${CONFIG}/onscope`
const ENV: Record<string, string> = { HOME: '/home/test', CLAUDE_CONFIG_DIR: CONFIG, ONSCOPE_TRASH_DIR: '/home/test/TestTrash' }

// What `node <root>/scripts/safety.mjs show --json --cwd <cwd>` answers (that script owns the
// scope and confirmation rules, tested in tests/safety.test.mjs): the rm-trash value in force here
// and the session repo's top folder (null outside a repo or for a repo at HOME). 'fail' exits 1;
// 'off-but-failed' prints off but exits 1.
type Show = { rmTrash: string; top: string | null } | 'fail' | 'garbage' | 'off-but-failed'
type World = { files?: Record<string, string>; env?: Record<string, string>; show?: Show; cwd?: string; links?: Record<string, string>; tracked?: string | 'fail' }

// Stands for the engine beneath the mod: a file system of `files` (every path is its own real
// path), the session folder, `node … show --json` answering `show`, and a Bash tool that records
// the command it was finally given. `runs` records every process the mod started. `w.show` is
// read at each run, so one test can change it between calls. `git ls-files` answers `tracked`
// ('fail' exits 128).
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
    return { value: { kind: 'file', size: 0, mtimeMs: 0, isLink: false, realPath: w.links?.[e.path] ?? e.path } }
  })
  on('process.run', (_: any, e: any) => {
    runs.push(e.argv)
    if (e.argv[0] === 'git') return { value: w.tracked === 'fail' ? { exitCode: 128, stdout: '', stderr: 'fatal: not a git repository' } : { exitCode: 0, stdout: w.tracked ?? '', stderr: '' } }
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
  expect([...ran]).toEqual([])
  // Only safety.mjs and safety*.json are the switch files: other files named safety.* pass.
  const allowed = ['node --test tests/safety.test.mjs', 'git diff scripts/safety.mjs', `node ${ROOT}/scripts/safety.mjs show`, 'cp tests/safety.test.mjs /tmp/backup.mjs', 'cat docs/safety.md > /tmp/notes.md', 'mv safety.txt old-safety.txt']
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

test('writers run in the data folder or a folder above it are denied, whatever their arguments', async ($, on) => {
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

test('at HOME or / a writer is denied only when a path names or reaches the config or data folder', async ($, on) => {
  const w: World = { links: { '/home/test/cfg-link': CONFIG } }
  const ran = world(on, w)
  for (const cwd of ['/home/test', '/']) {
    w.cwd = cwd
    // .claude, the config folder's name, and a link whose real path is the config folder: only
    // the HOME and / rule catches these (onscope and safety.* the older guard catches as well).
    const denied = [`cp x .claude/onscope/`, 'cp -r /tmp/x .claude', 'cp -r /tmp/x /home/test/config', 'cd /home/test && rsync -a /tmp/x/ config', 'cp -r /tmp/x /home/test/cfg-link', 'mv /tmp/s.json safety.json', 'cp -r /tmp/o onscope']
    for (const command of denied) expect(`${cwd}: ${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
    expect([...ran]).toEqual([])
    const allowed = ['cp a b', 'mv notes.txt old-notes.txt', 'git clone /tmp/r work', 'tar -xf /tmp/x.tar -C /tmp/out']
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

test('in the config folder (a dotclaude repo) ordinary writers and git run; onscope paths do not', async ($, on) => {
  const w: World = { cwd: CONFIG }
  const ran = world(on, w)
  const allowed = ['git pull', 'git checkout -b feat', 'git stash', 'git merge main', 'cp a.md b.md', 'mv a.md b.md', 'ln -s a.md b.md', 'rm notes.md']
  for (const command of allowed) await $.tool.call({ tool: 'Bash', command })
  expect(ran.slice(0, 7)).toEqual(allowed.slice(0, 7))
  expect(ran.runs).toContainEqual(['git', 'ls-files', '--', 'onscope'])
  ran.length = 0
  for (const command of ['cp x onscope/', 'cp x onscope/safety.json', 'cp $SRC notes.md', 'ln -s /tmp/x ./onscope/s', 'mv /tmp/w.json workers.json', 'tar -xf /tmp/x.tar', 'rsync -a /tmp/x/ .', 'cp -r /tmp/x/. .', 'sed -i s/a/b/ onscope/workers.json']) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  for (const tracked of ['onscope/safety.json\n', 'fail'] as const) {
    w.tracked = tracked
    expect(`${tracked}: ${text(await $.tool.call({ tool: 'Bash', command: 'git pull' }))}`).toContain('Nothing was changed')
  }
  expect([...ran]).toEqual([])
})

test('workers.json is guarded like the switch files', async ($, on) => {
  const ran = world(on, { links: { '/home/test/data-link/workers.json': `${DATA}/workers.json` } })
  for (const call of [
    { tool: 'Write', file_path: '/home/test/data-link/workers.json', content: '{}' },
    { tool: 'Write', file_path: '/other/config/onscope/workers.json', content: '{}' },
    { tool: 'Write', file_path: `${DATA}/workers.json`, content: '{}' },
    { tool: 'Edit', file_path: `${DATA}/workers.json`, old_string: 'a', new_string: 'b' },
    { tool: 'Bash', command: `echo '{}' >| ${DATA}/workers.json` },
    { tool: 'Bash', command: `rm ${DATA}/workers.json` },
    { tool: 'Bash', command: `cp /tmp/w.json ${DATA}/workers.json` },
  ] as any[]) {
    expect(`${JSON.stringify(call)} -> ${text(await $.tool.call(call))}`).toContain('Nothing was changed')
  }
  expect([...ran]).toEqual([])
})

test('in the data folder tee, dd, sed -i, perl -i, truncate and rm are writers too', async ($, on) => {
  const w: World = { cwd: DATA }
  const ran = world(on, w)
  for (const command of ['echo x | tee notes', 'dd if=/tmp/x of=s', 'sed -i s/a/b/ notes', 'perl -pi -e s/a/b/ notes', 'truncate -s 0 notes', 'rm -f *']) {
    expect(`${command} -> ${text(await $.tool.call({ tool: 'Bash', command }))}`).toContain('Nothing was changed')
  }
  expect([...ran]).toEqual([])
  for (const command of ['sed s/a/b/ notes', 'cat notes', 'perl -e 1']) await $.tool.call({ tool: 'Bash', command })
  expect([...ran]).toEqual(['sed s/a/b/ notes', 'cat notes', 'perl -e 1'])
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
  await $.tool.call({ tool: 'Bash', command: 'cd $BUILD_DIR && cp a b' })
  expect([...ran]).toEqual(['cd $BUILD_DIR && cp a b'])
})

test('a show --json that exits 1 gives no repo top folder either', async ($, on) => {
  const ran = world(on, { show: 'off-but-failed' })
  await $.tool.call({ tool: 'Bash', command: 'rm -rf build' })
  expect(ran[0]).not.toContain("inside 'build'")
  expect(ran[0]).toContain('trash "$f"')
})

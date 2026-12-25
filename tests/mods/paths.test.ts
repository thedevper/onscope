import { expect, test } from 'claude-code/testing'

import { absDir, configDir, dataDir, keepAt } from '../../mods/lib/paths'
import { destructive } from '../../mods/lib/requests'
import { isWin, toolPath, winSlash } from '../../mods/lib/win-path.mjs'

// Master review 6: the pane's transcript cache dropped its oldest key whenever it was full, a key already kept included.
test('keepAt drops the oldest key only for a new key past the limit; a kept key takes its new value alone', () => {
  const m = new Map([['a', 1], ['b', 2], ['c', 3]])
  keepAt(m, 'b', 20, 3)
  expect([...m]).toEqual([['a', 1], ['b', 20], ['c', 3]])
  keepAt(m, 'd', 4, 3)
  expect([...m]).toEqual([['b', 20], ['c', 3], ['d', 4]])
  keepAt(m, 'e', 5, 5)
  expect(m.size).toBe(4)
})

// docs/windows.md gap 6: only a path that starts with / was taken, so no mod found the data folder on Windows.
const at = (env: Record<string, string>, win: boolean) => dataDir({ plugin: { root: win ? 'D:\\plugins\\onscope' : '/plugins/onscope' }, env: { get: async (name: string) => env[name] } } as unknown as Parameters<typeof dataDir>[0])
test('dataDir finds the data folder on Windows, by the rules of scripts/lib/paths.mjs', async () => {
  const cases: [Record<string, string>, string | undefined][] = [
    [{ CLAUDE_CONFIG_DIR: 'C:\\Users\\x\\.claude' }, 'C:/Users/x/.claude/onscope'],
    [{ CLAUDE_CONFIG_DIR: 'c:/homes/x/../y//.claude/' }, 'C:/homes/y/.claude/onscope'],
    [{ CLAUDE_CONFIG_DIR: '\\\\srv\\share\\x\\.claude' }, '//srv/share/x/.claude/onscope'],
    [{ CLAUDE_PLUGIN_DATA: 'D:\\cfg\\plugins\\data\\onscope', USERPROFILE: 'C:\\Users\\x' }, 'D:/cfg/onscope'],
    [{ CLAUDE_PLUGIN_DATA: 'D:\\plugins\\data\\onscope', USERPROFILE: 'C:\\Users\\x' }, 'C:/Users/x/.claude/onscope'],
    [{ HOME: 'C:\\Users\\x', USERPROFILE: 'C:\\homes\\y' }, 'C:/Users/x/.claude/onscope'],
    [{ USERPROFILE: 'C:\\Users\\x' }, 'C:/Users/x/.claude/onscope'],
    [{ HOME: '/c/Users/x', USERPROFILE: 'C:\\homes\\y' }, 'C:/homes/y/.claude/onscope'],
    [{ HOME: 'C:\\' }, 'C:/.claude/onscope'],
    // refused, never replaced by the home: a value with no drive, a relative one, a root
    ...['/c/Users/x/.claude', '\\Users\\x', 'C:x', 'x\\y', 'C:\\', '\\\\srv\\share'].map((v): [Record<string, string>, undefined] => [{ CLAUDE_CONFIG_DIR: v, USERPROFILE: 'C:\\Users\\x' }, undefined]),
  ]
  for (const [env, want] of cases) expect([env, await at(env, true)]).toEqual([env, want])
  expect(configDir('C:/Users/x/.claude/onscope')).toBe('C:/Users/x/.claude')
})

test('dataDir on macOS and Linux takes no Windows path and no USERPROFILE', async () => {
  const none: Record<string, string>[] = [{ CLAUDE_CONFIG_DIR: 'C:\\x', HOME: '/home/x' }, { HOME: 'C:\\x' }, { USERPROFILE: 'C:\\x' }]
  for (const env of none) expect(await at(env, false)).toBe(undefined)
  expect(await at({ HOME: '/home/x', USERPROFILE: 'C:\\x' }, false)).toBe('/home/x/.claude/onscope')
  expect(await at({ HOME: '/' }, false)).toBe('/.claude/onscope')
})

// Review of #1373: with OS=Windows_NT set on macOS no folder was found, and the switch files could be edited.
test("dataDir tells Windows by the plugin's own folder, never by the OS variable", async () => {
  expect(await at({ HOME: '/home/x', OS: 'Windows_NT' }, false)).toBe('/home/x/.claude/onscope')
  for (const OS of ['', 'Linux']) expect(await at({ USERPROFILE: 'C:\\Users\\x', OS }, true)).toBe('C:/Users/x/.claude/onscope')
})

test('a Windows path is told by its drive or share, and /c/x is C:/x', () => {
  expect(['C:\\x', 'c:/x', '\\\\srv\\share', '/x', 'x', '/c/x', 'cc:/x'].map(isWin)).toEqual([true, true, true, false, false, false, false])
  expect(['C:\\a\\b.json', '/c/a', '/cygdrive/d/a', '/c', '..\\a', '/cc/a', '\\\\srv\\share'].map(winSlash)).toEqual(['C:/a/b.json', 'c:/a', 'd:/a', 'c:', '../a', '/cc/a', '//srv/share'])
  expect([absDir('/a/../b/'), absDir('/'), absDir('a'), absDir(undefined)]).toEqual(['/b', undefined, undefined, undefined])
})

test('toolPath gives the file a tool opens for a path as it was typed', () => {
  const at = (win: boolean, cases: Record<string, string>) => {
    for (const [given, path] of Object.entries(cases)) expect([given, toolPath(given, win, win ? 'C:\\h' : '/h')]).toEqual([given, path])
  }
  at(false, { ' /a/b.json\n': '/a/b.json', '/a/b.json/': '/a/b.json', '//a//b.json/.': '/a/b.json', '/a/b.json/x/..': '/a/b.json', '/a/b. ': '/a/b.', '/a/b /': '/a/b ', '~/a': '/h/a', '~': '/h', '~x/a': '~x/a', 'a/./b/../c/': 'a/c', '../../a': '../../a', 'a/../../b': '../b', '/../a': '/a', '/': '/', '.': '', '': '', '/a/C:\\b': '/a/C:\\b' })
  at(true, { 'C:\\a.\\b.json. ': 'C:/a/b.json', 'C:\\a\\b.json\\x\\..\\': 'C:/a/b.json', 'C:/a /../b': 'C:/b', 'C:/a/x/.. /. /b': 'C:/a/b', './x': 'x', '../a.': '../a', 'C:/.a/...': 'C:/.a/...', '/c/a.': 'c:/a', 'C:\\..\\a': 'C:/a', 'C:\\': 'C:/', '\\\\srv\\share\\..\\a\\': '//srv/share/a', '~\\a': 'C:/h/a', 'C:a': 'C:a' })
  expect([toolPath('~/a/', false), toolPath('~\\a\\', true)]).toEqual(['~/a', '~/a'])
})

// Security review of #1373: once absDir took a C:\ clone, a write outside it was read as inside, with no warning.
test('an approval card for a Windows clone still warns of a write outside it', () => {
  for (const path of ['C:\\Users\\x\\.ssh\\config', 'C:/Users/x/.bashrc']) {
    expect([path, Boolean(destructive({ tool: 'Write', input: { file_path: path }, cwd: 'C:\\work\\clone' } as any, 'C:\\work\\clone', undefined))]).toEqual([path, true])
  }
})

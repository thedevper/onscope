// Where onscope data lives, as a mod reads it: the same rule as configDir()/dataDir() in
// scripts/lib/paths.mjs and docs/formats.md, so hooks, mods and scripts share one folder.
// Shared by every mod (the band, the master pane, safety-guard).
import type { EngineInterface } from 'claude-code'
import { absDir as abs } from '../../scripts/lib/posix.mjs'
import { isWin } from './win-path.mjs'

type Env = Pick<EngineInterface, 'env' | 'plugin'>

// An absolute path normalised by hand (a mod has no node:path), or undefined: scripts/lib/posix.mjs, one copy for
// the mods and for scripts/lib/live.mjs. No Windows path: with a C:\ clone, requests.ts would read C:\other as inside it,
// and an approval card would lose its warning.
export const absDir: (value: string | undefined, root?: boolean) => string | undefined = abs

// The same for a Windows path (C:\x, \\server\share\x), with / between its parts, which Windows opens too, so the rest
// of a mod cuts and joins the data folder's paths at /.
function winDir(value: string | undefined, root: boolean): string | undefined {
  const path = (value ?? '').replace(/\\/g, '/')
  const top = /^(?:[a-z]:(?=\/)|\/\/[^/]+\/[^/]+)/i.exec(path)?.[0]
  const rest = top && abs(path.slice(top.length) || '/', true)
  if (!rest || (rest === '/' && !root)) return undefined
  return top.toUpperCase().slice(0, 2) + top.slice(2) + (rest === '/' ? '' : rest)
}

// The config dir a data dir from dataDir() sits in (sessions/, projects/): the one place that undoes its `/onscope`.
const DATA = '/onscope'
export const configDir = (data: string) => data.slice(0, -DATA.length)

const parent = (dir: string) => dir.slice(0, dir.lastIndexOf('/')) || '/'
const name = (dir: string) => dir.slice(dir.lastIndexOf('/') + 1)

// <config dir>/onscope. The config dir is CLAUDE_CONFIG_DIR when set: a relative or root value
// gives no data dir at all (scripts refuse it too), since it names the profile the user chose.
// Else three levels above a CLAUDE_PLUGIN_DATA shaped <config>/plugins/data/<id>; else
// HOME/.claude, where HOME may be `/`. Empty values fall through. Scripts then ask the OS for the
// account's home (os.userInfo), which a mod cannot: here there is no data dir, and the band
// draws nothing rather than guess. On Windows a path must name its drive or share, as in
// scripts/lib/paths.mjs, and the home is USERPROFILE when HOME names none. Windows is told by the plugin's own folder,
// which the engine names: the user can set an OS variable anywhere, and with a wrong answer here no folder is found and
// the switch files are open to edits.
export async function dataDir($: Env): Promise<string | undefined> {
  const win = isWin($.plugin.root)
  const dir = (value: string | undefined, root = false) => (win ? winDir(value, root) : abs(value, root))
  const raw = await $.env.get('CLAUDE_CONFIG_DIR')
  if (raw) {
    const set = dir(raw)
    return set && `${set}${DATA}`
  }
  const data = dir(await $.env.get('CLAUDE_PLUGIN_DATA'))
  if (data && name(parent(data)) === 'data' && name(parent(parent(data))) === 'plugins') {
    const config = dir(parent(parent(parent(data))))
    if (config) return `${config}${DATA}`
  }
  const home = dir(await $.env.get('HOME'), true) ?? (win ? winDir(await $.env.get('USERPROFILE'), true) : undefined)
  return home && `${home === '/' ? '' : home}/.claude${DATA}`
}

// Sets `key` in `map`, a cache of at most `max` keys: a new key past it drops the oldest one; a key already there only
// takes the new value, so nothing else is dropped for it.
export function keepAt<K, V>(map: Map<K, V>, key: K, value: V, max: number): void {
  if (!map.has(key) && map.size >= max) map.delete(map.keys().next().value as K)
  map.set(key, value)
}

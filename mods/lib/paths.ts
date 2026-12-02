// Where onscope data lives, as a mod reads it: the same rule as configDir()/dataDir() in
// scripts/lib/paths.mjs and docs/formats.md, so hooks, mods and scripts share one folder.
// Shared by every mod (the band, the master pane, safety-guard).
import type { EngineInterface } from 'claude-code'
import { absDir as abs } from '../../scripts/lib/posix.mjs'

type Env = Pick<EngineInterface, 'env'>

// An absolute path normalised by hand (a mod has no node:path), or undefined: scripts/lib/posix.mjs, one copy for
// the mods and for scripts/lib/live.mjs.
export const absDir: (value: string | undefined, root?: boolean) => string | undefined = abs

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
// draws nothing rather than guess.
export async function dataDir($: Env): Promise<string | undefined> {
  const raw = await $.env.get('CLAUDE_CONFIG_DIR')
  if (raw) {
    const set = absDir(raw)
    return set && `${set}${DATA}`
  }
  const data = absDir(await $.env.get('CLAUDE_PLUGIN_DATA'))
  if (data && name(parent(data)) === 'data' && name(parent(parent(data))) === 'plugins') {
    const config = absDir(parent(parent(parent(data))))
    if (config) return `${config}${DATA}`
  }
  const home = absDir(await $.env.get('HOME'), true)
  return home && `${home === '/' ? '' : home}/.claude${DATA}`
}

// Sets `key` in `map`, a cache of at most `max` keys: a new key past it drops the oldest one; a key already there only
// takes the new value, so nothing else is dropped for it.
export function keepAt<K, V>(map: Map<K, V>, key: K, value: V, max: number): void {
  if (!map.has(key) && map.size >= max) map.delete(map.keys().next().value as K)
  map.set(key, value)
}

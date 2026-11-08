// Where onscope data lives, as a mod reads it: the same rule as configDir()/dataDir() in
// scripts/lib/paths.mjs and docs/formats.md, so hooks, mods and scripts share one folder.
// Shared by every mod (the band, the master pane, rm-trash).
import type { EngineInterface } from 'claude-code'

type Env = Pick<EngineInterface, 'env'>

// An absolute path with `.`, `..` and repeated or trailing slashes resolved, or undefined:
// absDir() in scripts/lib/paths.mjs. The root is refused unless `root` (a home may be `/`, a
// config dir may not). A mod has no node:path, so this normalises POSIX paths by hand.
// shortcut: POSIX paths only, upgrade if onscope mods must run on Windows.
export function absDir(value: string | undefined, root = false): string | undefined {
  if (!value?.startsWith('/')) return undefined
  const parts: string[] = []
  for (const part of value.split('/')) {
    if (part === '..') parts.pop()
    else if (part && part !== '.') parts.push(part)
  }
  const dir = `/${parts.join('/')}`
  return !root && dir === '/' ? undefined : dir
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

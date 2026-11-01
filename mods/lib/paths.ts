// Where onscope data lives, as a mod reads it: the same rule as configDir()/dataDir() in
// scripts/lib/paths.mjs and docs/formats.md, so hooks, mods and scripts share one folder.
// Shared by every mod (the band, the master pane, rm-trash).
import type { EngineInterface } from 'claude-code'

type Env = Pick<EngineInterface, 'env'>

// An absolute, normalised path that is not the filesystem root, or undefined: absDir() in
// scripts/lib/paths.mjs. A mod has no node:path, so this normalises POSIX paths by hand.
// shortcut: POSIX paths only, upgrade if onscope mods must run on Windows.
function absDir(value: string | undefined): string | undefined {
  if (!value?.startsWith('/')) return undefined
  const parts: string[] = []
  for (const part of value.split('/')) {
    if (part === '..') parts.pop()
    else if (part && part !== '.') parts.push(part)
  }
  return parts.length ? `/${parts.join('/')}` : undefined
}

const parent = (dir: string) => dir.slice(0, dir.lastIndexOf('/')) || '/'
const name = (dir: string) => dir.slice(dir.lastIndexOf('/') + 1)

// <config dir>/onscope. The config dir is CLAUDE_CONFIG_DIR; else three levels above a
// CLAUDE_PLUGIN_DATA shaped <config>/plugins/data/<id>; else HOME/.claude. Each must be absolute
// and not the root; an empty or bad value falls through. Scripts then fall back to the
// account's home (os.userInfo), which a mod cannot read: here there is no data dir, and the
// band draws nothing rather than guess.
export async function dataDir($: Env): Promise<string | undefined> {
  const set = absDir(await $.env.get('CLAUDE_CONFIG_DIR'))
  if (set) return `${set}/onscope`
  const data = absDir(await $.env.get('CLAUDE_PLUGIN_DATA'))
  if (data && name(parent(data)) === 'data' && name(parent(parent(data))) === 'plugins') {
    const config = absDir(parent(parent(parent(data))))
    if (config) return `${config}/onscope`
  }
  const home = absDir(await $.env.get('HOME'))
  return home ? `${home}/.claude/onscope` : undefined
}

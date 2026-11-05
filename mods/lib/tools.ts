// node, git and claude are found on PATH when used, never from a recorded full path (scripts/lib/tools.mjs,
// since 0.3.1): the pane runs them by bare name, and says what to install when one is not there.
import type { EngineInterface } from 'claude-code'
import { missingTool } from '../../scripts/lib/install.mjs'

export { missingTool }
type Tool = 'node' | 'git' | 'claude'

// cmux's per-window shim folder, skipped as scripts/lib/tools.mjs skips it (it adds cmux's own settings and hooks).
const SHIM_DIR = /(^|\/)cmux-cli-shims(\/|$)/

// The first file `name` in an absolute PATH folder (all folders asked at once), or undefined. The engine gives
// no execute bit, so a file counts.
export async function findTool($: Pick<EngineInterface, 'env' | 'fs'>, name: Tool): Promise<string | undefined> {
  const paths = ((await $.env.get('PATH')) ?? '').split(':').filter(d => d.startsWith('/') && !SHIM_DIR.test(d)).map(d => `${d}/${name}`)
  const hits = await Promise.all(paths.map(p => $.fs.stat(p).then(s => s.kind === 'file', () => false)))
  return paths[hits.indexOf(true)]
}
export async function onPath($: Pick<EngineInterface, 'env' | 'fs'>, name: Tool): Promise<boolean> {
  return (await findTool($, name)) !== undefined
}

// rm → Trash: a plain `rm` of user files becomes a move into the Trash, so a delete can always
// be undone. rm inside build, temp and cache folders runs as asked. The `rm-trash` safety switch
// at `off` (global, repo or domain scope in safety.json) turns the rewrite off.
//
// Fails closed for rm only: if this hook throws or overruns before passing the call on, an rm
// command is denied (nothing is lost; the model can retry or the owner can switch the line off),
// while every other Bash call goes ahead, so a broken mod never locks the session out of Bash.
import type { EngineInterface, Register } from 'claude-code'

const DISPOSABLE =
  /(^|\/)(node_modules|dist|build|out|target|coverage|\.next|\.nuxt|\.turbo|\.cache|cache|tmp|temp|__pycache__|\.pytest_cache)(\/|$)|^\/(private\/)?(tmp|var\/folders)\//
const FLAGS = /^-[rRfivdI]+$|^--(recursive|force|verbose|dir)$/
const LOOKS_LIKE_RM = /(^|[\s;&|(])rm(\s|$)/

const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
const unquote = (s: string) => s.replace(/^(["'])(.*)\1$/, '$2')

// The rewritten command, or undefined when the command is not a plain rm of user files.
// Only one simple `rm [flags] paths` is rewritten; anything with shell operators runs as written
// (the auto-mode rule against permanent deletes still applies to it).
export function trashCommand(command: string, trash: string, stamp: string): string | undefined {
  if (!/^\s*rm\s/.test(command) || /[;&|<>`$()\n\\]/.test(command)) return undefined
  const words = command.trim().match(/"[^"]*"|'[^']*'|\S+/g) ?? []
  const flags: string[] = []
  let k = 1
  for (let w = words[k]; w?.startsWith('-'); w = words[++k]) {
    if (w === '--') {
      k++
      break
    }
    if (!FLAGS.test(w)) return undefined
    flags.push(w)
  }
  const paths = words.slice(k)
  const keep = paths.filter(p => !DISPOSABLE.test(unquote(p)))
  if (!keep.length) return undefined
  const drop = paths.filter(p => DISPOSABLE.test(unquote(p)))
  const force = flags.some(f => /f/.test(f) || f === '--force')
  const recursive = flags.some(f => /[rR]/.test(f) || f === '--recursive')
  const dir = flags.some(f => /d/.test(f) || f === '--dir')
  const parts = [`T=${quote(trash)}`, 'mkdir -p "$T"', 'rc=0', 'i=0']
  if (drop.length) parts.push(`rm ${[...flags, '--', ...drop].join(' ')} || rc=1`)
  const checks = [
    force ? '[ -e "$f" ] || [ -L "$f" ] || continue' : '',
    recursive || dir ? '' : 'if [ -d "$f" ] && [ ! -L "$f" ]; then echo "rm: $f: is a directory" >&2; rc=1; continue; fi',
  ].filter(Boolean)
  parts.push(
    `for f in ${keep.join(' ')}; do ${checks.join('; ')}${checks.length ? '; ' : ''}i=$((i+1)); mv -- "$f" "$T/$(basename "$f") ${stamp}-$i" || rc=1; done`,
    `echo "onscope: moved $i item(s) to $T instead of deleting them" >&2`,
    '(exit $rc)',
  )
  return parts.join('; ')
}

// Domains bound to a folder, from the map's domain.md frontmatter `folders:` list.
async function domainsFor($: EngineInterface, data: string, cwd: string, home: string) {
  const root = `${data}/domains`
  if (!(await $.fs.exists(root))) return []
  const names: string[] = []
  for (const entry of await $.fs.list(root)) {
    const file = `${root}/${entry.name}/domain.md`
    if (!(await $.fs.exists(file))) continue
    const fm = /^---\n([\s\S]*?)\n---/.exec(String(await $.fs.read(file)))?.[1] ?? ''
    const block = /^folders:\s*\n((?:[ \t]+-.*\n?)*)/m.exec(fm)?.[1] ?? ''
    const folders = [...block.matchAll(/^[ \t]+-[ \t]*["']?(.+?)["']?[ \t]*$/gm)].map(m => (m[1] ?? '').replace(/^~(?=\/|$)/, home))
    if (folders.some(f => cwd === f || cwd.startsWith(f.endsWith('/') ? f : `${f}/`))) names.push(entry.name)
  }
  return names
}

// The rm-trash switch for the session's folder: repo (main repo and worktree names), domain, global.
async function switchValue($: EngineInterface, cwd: string): Promise<string> {
  const home = (await $.env.get('HOME')) ?? ''
  const config = (await $.env.get('CLAUDE_CONFIG_DIR')) ?? `${home}/.claude`
  const data = (await $.env.get('CLAUDE_PLUGIN_DATA')) ?? `${config}/plugins/data/onscope-onscope`
  const file = `${data}/safety.json`
  if (!(await $.fs.exists(file))) return 'ask'
  let switches: Record<string, Record<string, string>> = {}
  try {
    switches = JSON.parse(String(await $.fs.read(file))).switches ?? {}
  } catch {
    return 'ask'
  }
  const scopes: string[] = []
  for (let dir = cwd; dir && dir !== '/'; dir = dir.slice(0, dir.lastIndexOf('/')) || '/') {
    if (!(await $.fs.exists(`${dir}/.git`))) continue
    const gitFile = await $.fs.read(`${dir}/.git`).then(String).catch(() => '')
    const main = /^gitdir:\s*(.+?)\/\.git\/worktrees\//m.exec(gitFile)?.[1]
    if (main) scopes.push(`repo:${main.slice(main.lastIndexOf('/') + 1)}`)
    scopes.push(`repo:${dir.slice(dir.lastIndexOf('/') + 1)}`)
    break
  }
  for (const d of await domainsFor($, data, cwd, home)) scopes.push(`domain:${d}`)
  scopes.push('global')
  for (const s of scopes) {
    const v = switches[s]?.['rm-trash']
    if (v === 'ask' || v === 'auto' || v === 'off') return v
  }
  return 'ask'
}

export const register: Register = on => {
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    if (!LOOKS_LIKE_RM.test(e.command)) return next(e)
    if ((await switchValue($, await $.session.cwd())) === 'off') return next(e)
    const home = (await $.env.get('HOME')) ?? ''
    const trash =
      (await $.env.get('ONSCOPE_TRASH_DIR')) ??
      ((await $.fs.exists(`${home}/.Trash`)) ? `${home}/.Trash` : `${home}/.local/share/Trash/files`)
    const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, '.')
    const command = trashCommand(e.command, trash, stamp)
    return next(command ? { ...e, command } : e)
  }).catch(($, e, next) =>
    next.called || !LOOKS_LIKE_RM.test(e.command)
      ? next(e)
      : { deny: `${$.plugin.name}: the rm → Trash check failed, so this rm did not run and nothing was deleted. Retry it, or the owner can say "turn rm-trash off".` },
  )
}

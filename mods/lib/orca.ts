// The master pane's views in Orca (เปิด session, เปิดกลับมา): a master that runs in an Orca tab opens them as a new
// Orca terminal tab under the session folder's own project in Orca's sidebar, never as a cmux workspace in the
// background. Only on the press: nothing is opened or kept running beforehand. The calls and their argv are shared
// with worker.mjs (skills/master/scripts/lib/orca.mjs); here they run through the engine.
import type { EngineInterface } from 'claude-code'
import { answerOf, closeArgs, gitCommonDirArgs, inOrca as orcaTerm, isOpen, openInOrca as open, orcaArgv, showArgs, switchArgs } from '../../skills/master/scripts/lib/orca.mjs'

type Engine = Pick<EngineInterface, 'env' | 'process'>
type Answer = { ok: true; result: Record<string, any> } | { ok: false; code?: string; why: string; cut?: true }

export async function inOrca($: Pick<EngineInterface, 'env'>): Promise<boolean> {
  return orcaTerm(await $.env.get('TERM_PROGRAM'))
}

async function orca($: Engine, args: string[], timeoutMs = 15_000): Promise<Answer> {
  const [home, user] = await Promise.all([$.env.get('HOME'), $.env.get('USER')])
  const r = await $.process.run(orcaArgv(args, { home: home ?? '', user: user ?? '' }), { timeoutMs }).catch(() => undefined)
  return answerOf(args, r)
}

// handle: the new tab's terminal; why: Orca's refusal; cut: a call that did not answer in time, which may have
// opened the tab all the same (so nothing else is opened).
export async function openInOrca($: Engine, dir: string, line: string, close: boolean, title: string): Promise<{ handle?: string; why: string; cut?: true }> {
  const cfg = await $.env.get('CLAUDE_CONFIG_DIR')
  return open({
    call: (args: string[]) => orca($, args, args[0] === 'terminal' ? 20_000 : 15_000),
    commonDir: async (d: string) => {
      const r = await $.process.run(['git', ...gitCommonDirArgs(d)], { timeoutMs: 5_000 }).catch(() => undefined)
      return r?.exitCode === 0 ? r.stdout : ''
    },
    dir, line, cfg, close, title,
  })
}

// Switches the owner's view to a tab opened before: 'switched'; 'gone' when it no longer runs (or Orca cannot say);
// 'refused' when it still runs but Orca would not switch to it (a new tab would attach the session twice).
export async function switchToTab($: Engine, handle: string): Promise<'switched' | 'gone' | 'refused'> {
  if (!handle || !isOpen(await orca($, showArgs(handle)))) return 'gone'
  return (await orca($, switchArgs(handle))).ok ? 'switched' : 'refused'
}

// ปิด worker: the whole tab its เปิด session opened goes. One already closed only fails.
export async function closeTab($: Engine, handle: string): Promise<Answer> {
  return orca($, closeArgs(handle))
}

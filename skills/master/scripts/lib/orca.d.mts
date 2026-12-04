// Types for orca.mjs (claude plugin validate --strict, #786).
export type OrcaAnswer =
  | { ok: true; result: Record<string, any> }
  | { ok: false; code?: string; why: string; cut?: true }
export declare const ORCA_CLI: string
export declare const inOrca: (termProgram: string | undefined) => boolean
export declare const inOrcaSession: (env: Record<string, string | null | undefined>) => boolean
export declare const CLEAN: string
export declare const loginQuote: (s: unknown) => string
export declare const tabLine: (line: string, cfg?: string, close?: boolean, cd?: string) => string
export declare const orcaArgv: (args: string[], opts?: { cli?: string; home?: string; user?: string }) => string[]
export declare function answerOf(args: string[], r: { exitCode: number; stdout: string; stderr: string } | undefined): OrcaAnswer
export declare const projectOf: (commonDir: string | null | undefined, dir: string) => { path: string; kind: 'git' | 'folder' }
export declare const gitCommonDirArgs: (dir: string) => string[]
export declare function openInOrca(o: {
  call: (args: string[]) => OrcaAnswer | Promise<OrcaAnswer>
  commonDir: (dir: string) => string | Promise<string>
  dir: string
  at?: string
  line: string
  cfg?: string
  close?: boolean
  title: string
}): Promise<{ handle: string; why: string } | Extract<OrcaAnswer, { ok: false }>>
export declare const showArgs: (handle: string) => string[]
export declare const isOpen: (answer: OrcaAnswer) => boolean
export declare const switchArgs: (handle: string) => string[]
export declare const closeArgs: (handle: string) => string[]

// Types for delete-match.mjs (claude plugin validate --strict, #786). The shapes are shell-words.mjs's, as its header
// describes them.
export interface Word {
  t: string
  dyn: boolean
  sub?: boolean
  pre?: boolean
  glob?: boolean
  br?: boolean
  assign?: boolean
  split?: boolean
  src?: string
}
export interface Command {
  w: Word[]
  out: Word[]
  piped: boolean
  here: boolean
  hereQuoted?: boolean
  body: string
  raw: string
  start: number
  end: number
  depth: number
}
export interface Segment extends Command {
  line: string
  run: { up?: Segment }
  dashes?: number
}
export declare const INTERP: RegExp
export declare const base: (s: string) => string
export declare function commands(line: string): Command[]
export declare function bare(words: Word[], whole?: string, wrapped?: boolean): { w: Word[]; wrapped: boolean; inner?: string }
export declare function segments(command: string, depth?: number, n?: number, up?: Segment): Segment[]
export declare function readings(command: string): Segment[][]
export declare function inPlace(w: Word[]): Word[]
export declare function switchDeny(command: string): { deny: string } | undefined
export declare function interpDelete(command: string): { deny: string } | undefined

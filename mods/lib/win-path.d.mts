// Types for win-path.mjs, which the mods load as plain JS, for claude plugin validate --strict (#786).
export const isWin: (path: string) => boolean
export const winSlash: (path: string) => string
export const toolPath: (given: string, win: boolean, home?: string) => string

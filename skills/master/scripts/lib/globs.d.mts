// Types for globs.mjs (claude plugin validate --strict, #786).
export declare const pathy: (t: string) => boolean
export declare function ownsMatcher(owns: string): (f: string) => boolean
export declare const globsOf: (text: string | null | undefined) => string
export declare const scopeGlobs: (w: { owns?: string | null; shares?: string | null }) => string

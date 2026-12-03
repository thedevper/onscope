// Types for install-command.mjs (claude plugin validate --strict, #786).
export declare const quote: (s: string) => string
export declare const MARK: string
export declare function skillInstall(item: { source: string; ref: string; skills: string[]; names: string[] }, dest: string, clone: string): string

// Types for the parts of master.mjs that TypeScript code imports (the master pane), for claude plugin validate
// --strict (#786). Add a declaration here when a .ts or .tsx file imports another export.
export declare const quote: (s: unknown) => string;
export declare const desktopEntry: (v: unknown) => boolean;
export declare const SESSION_ID: RegExp;
export declare const desktopCwd: (record: unknown, sid: string | null | undefined) => string | undefined;

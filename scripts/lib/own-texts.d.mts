// Types for own-texts.mjs (claude plugin validate --strict, #786).
export declare const LIMIT_WAKE: string;
export declare const OPEN_WAKE: string;
export declare function missedDenied(call: string, why: string): string;
export declare function missedAllowed(call: string, why: string, minutes: number, done: string): string;
export declare function missedAskAgain(call: string, why: string): string;
export declare function messageNudge(id: string, master: string, inbox: string): string;
export declare function reportNudge(master: string, inbox: string, report: string, time: string): string;
export declare function wakeWith(master: string, nudge: string): string;
export declare function startWith(brief: string): string;
export declare const APPROVAL_FROM: string;
export declare const DENIAL_FROM: string;
export declare function relayOf(from: string, at: string, id: string, check: string, question: string, pick: string): string;
export declare function isOwnText(t: string): boolean;
export declare function pressedMark(clock: string): string;
export declare const PRESSED: RegExp;

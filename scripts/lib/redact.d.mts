// Types for redact.mjs, which the master pane's mods load as plain JS (claude plugin validate --strict, #786).
export declare const VENDOR_SHAPES: RegExp[];
export declare const AWS_SECRET: RegExp;
export declare const STRIPE_PUBLISHABLE: RegExp;
export declare const CREDENTIAL_SHAPES: RegExp[];
export declare function hasCredential(text: string): boolean;
export declare const PRIVATE_TAG: RegExp;
export declare function dropPrivateSpans(text: string): string;
export declare function stripPrivate(text: string): string;
export declare function clean(text: string): string;

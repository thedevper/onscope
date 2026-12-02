// Types for pane-delivery.mjs, which the master pane and worker.mjs both load (claude plugin validate --strict, #786).
export declare const PANE_DELIVERIES: string
export declare const deliveryLine: (d: { at: number; session: string; text: string; worker?: string | null }) => string
export declare const PANE_FROM: string
export declare const answerLine: (a: { id: string; at: number; text: string; question: string[] }) => string
export declare const readLine: (r: { id: string; at: number }) => string
export declare const answerNudge: (cmd: string, worker: string, id: string) => string
export declare function paneAnswers(text: string): { id: string; text: string; question: string[]; read: string | null; readBy: string | null }[]
export declare const PANE_PRESSES: string
export declare const pressLine: (p: { at: number; worker: string; what: string; choice?: string; text?: string }) => string

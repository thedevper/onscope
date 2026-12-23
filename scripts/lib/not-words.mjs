// The n't words, one list for every reader of the owner's typed no, stop or hold (#1310: each kept its own, so a no in
// another word or another apostrophe passed one of them and an older yes stood): safety-confirm.mjs isNo, approve.mjs
// STOP, HOLD and OWNER_STOP, merge-ask.mjs NO_ACT_BEFORE.
// Phones and macOS type a curly apostrophe, some keyboards an accent: a reader folds each kind to ' first, then matches.
export const foldQuotes = (text) => String(text ?? '').replace(/[’‘ʼʻ‛´`′‵＇]/g, "'");
// A regex source with no group and no boundary of its own: any word in n't, the usual ones typed without it, and cannot.
export const NT = String.raw`\w+n't|(?:do|ca|wo|should|is|does|did|could|would|are|was|were|has|have|had|must|need|ai)nt|cannot`;

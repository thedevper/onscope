// #545: the owner's open decisions, kept in one place the owner finds again in the master pane, so the master names one
// in its chat only when it is added or answered. The master writes D/owner-decisions.md (docs/formats.md), one
// `- <decision>` line each; any other line (a heading, a note) is not drawn. Hidden and control characters are removed
// (lib/requests.ts clean), a long one is cut, and at most MAX_DECISIONS are drawn, the rest counted.
import { clean } from './requests'

export const DECISIONS_FILE = 'owner-decisions.md'
export const MAX_DECISIONS = 20
export const MAX_DECISION = 300 // characters drawn of one decision

export const decisionsOf = (text: string): string[] =>
  text.split(/\r?\n/) // a CRLF file too: `.` never matches the \r, so its lines would all be dropped
    .map(l => /^\s*[-*] +(.*)$/.exec(clean(l))?.[1]?.trim() ?? '') // cleaned first: `.` stops at a U+2028 too
    .filter(Boolean)
    .map(d => [...d]) // by character, as band.tsx cut does, so an emoji is never split in half
    .map(c => (c.length > MAX_DECISION ? `${c.slice(0, MAX_DECISION - 1).join('')}…` : c.join('')))

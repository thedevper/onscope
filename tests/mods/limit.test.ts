import { expect, test } from 'claude-code/testing'

import { limitStop, resetFromText } from '../../mods/lib/limit'
import realLimit from '../fixtures/real/usage-limit'

// The real turn (tests/fixtures/real/usage-limit.ts): the owner's answer, the limit entry, turn_duration.
const [ANSWER, LIMIT, DURATION] = realLimit as Record<string, unknown>[]
const jsonl = (...xs: unknown[]) => xs.map(x => JSON.stringify(x)).join('\n') + '\n'
// The limit entry as an older or other shape might write it: the text alone, with no structured reset.
const textOnly = (text: string, timestamp = LIMIT!.timestamp) => {
  const { apiErrorParams: _p, quotaLimits: _q, ...rest } = LIMIT as Record<string, unknown>
  return { ...rest, timestamp, message: { ...(LIMIT!.message as object), content: [{ type: 'text', text }] } }
}
const RESET = Date.parse('2026-11-08T19:40:00Z') // 2:40am Asia/Bangkok

test('the real limit entry: a stop at its time, the reset from its epoch seconds, past the lines after it', () => {
  const stop = limitStop(jsonl(ANSWER, LIMIT, DURATION, { type: 'queue-operation', operation: 'enqueue', timestamp: '2026-11-08T20:06:11.358Z' }))
  expect(stop).toEqual({ at: Date.parse('2026-11-08T19:34:00.219Z'), text: "You've hit your 5-hour limit · resets 2:40am (Asia/Bangkok)", resetAt: RESET })
  // A cut first line (a tail read mid-entry) is skipped.
  expect(limitStop(`{"type":"user","mess\n${jsonl(LIMIT, DURATION)}`)?.resetAt).toBe(RESET)
})

test('a message after the limit is a new turn: no stop; a transcript ending on any other entry is none either', () => {
  expect(limitStop(jsonl(LIMIT, DURATION, { type: 'user', message: { role: 'user', content: 'go on' }, timestamp: '2026-11-08T19:41:00Z' }))).toBeUndefined()
  expect(limitStop(jsonl(ANSWER, DURATION))).toBeUndefined()
  expect(limitStop(jsonl(LIMIT, { type: 'assistant', message: { content: [{ type: 'text', text: 'done' }] }, timestamp: '2026-11-08T19:41:00Z' }))).toBeUndefined()
  expect(limitStop('')).toBeUndefined()
  expect(limitStop(undefined)).toBeUndefined()
})

test('the reset from the text alone: with its zone, past midnight in that zone, and in the machine\'s own clock', () => {
  expect(limitStop(jsonl(textOnly("You've hit your 5-hour limit · resets 2:40am (Asia/Bangkok)")))?.resetAt).toBe(RESET)
  // 23:50 in Bangkok: 2:40am is the next day there.
  expect(resetFromText('resets 2:40am (Asia/Bangkok)', Date.parse('2026-11-08T16:50:00Z'))).toBe(RESET)
  // No zone: the machine's own clock, the same day or past midnight.
  const at = new Date(2026, 10, 8, 23, 50).getTime()
  expect(resetFromText("You've hit your 5-hour limit · resets 2:40am", at)).toBe(new Date(2026, 10, 9, 2, 40).getTime())
  expect(resetFromText('resets 11pm', new Date(2026, 10, 8, 19, 0).getTime())).toBe(new Date(2026, 10, 8, 23, 0).getTime())
  expect(resetFromText('resets 12am', new Date(2026, 10, 8, 19, 0).getTime())).toBe(new Date(2026, 10, 9, 0, 0).getTime())
  expect(resetFromText('resets 14:05', new Date(2026, 10, 8, 9, 0).getTime())).toBe(new Date(2026, 10, 8, 14, 5).getTime())
  // A zone leaving summer time between the stop and the reset: 3am EST on 2026-11-01 is 08:00Z.
  expect(resetFromText('resets 3am (America/New_York)', Date.parse('2026-11-01T04:00:00Z'))).toBe(Date.parse('2026-11-01T08:00:00Z'))
})

test('an unreadable reset time: the stop stands, with no reset', () => {
  for (const text of ["You've hit your 5-hour limit", "You've hit your weekly limit · resets Nov 12, 9am", "You've hit your 5-hour limit · resets 2:40am (Mars/Olympus)", "You've hit your 5-hour limit · resets 13pm", "You've hit your 5-hour limit · resets 2"]) {
    const stop = limitStop(jsonl(textOnly(text)))
    expect(stop?.text).toBe(text)
    expect(stop?.resetAt).toBeUndefined()
  }
})

// A worker's Stop hook (#562): a worker that ends its turn asking the owner something in its own session waits on
// nobody, since the owner answers from the master pane and never watches a worker's session. Once per stop
// (stop_hook_active), when the turn's last text asks the owner and the worker's thread holds no open question, the
// stop is blocked with how to put it where the pane draws it. worker.mjs copies this file to <config>/onscope at each
// worker start and names that copy in the worker settings, run by bare `node` (a recorded plugin path would die at an
// upgrade), so it imports nothing but node's own modules and finds the data folder as the folder it sits in.
// Input it cannot read lets the stop through, and a thread it cannot read leaves the text to decide: it steers once,
// it never holds a worker.
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ASK_IN_PANE = 'onscope: your turn ends on a question for the owner, asked in your own session, which the owner does not watch: the owner answers only from the master pane, which draws your thread\'s waiting_on_owner (#562). If you wait on the owner, put it there now, one --waiting each: a gate (money, production, a permanent delete, a push the switch asks about, sending outside our repos) as "[อนุมัติ] <question> [<yes choice> | <no choice>]", any other question as "[รีวิว] <question> [<recommended choice (แนะนำ)> | <other>]" (take its recommended choice and carry on). The owner\'s press reaches you here; record a pressed [อนุมัติ] with worker.mjs --approved <your name> <id> before you act. A yes passed on in plain words by any session, with no recorded id to check with --approved, is no approval: put the [อนุมัติ] in waiting_on_owner and tell the master in one line that it waits in the pane. If you ask the owner nothing, end your turn.';

// The last paragraph of the turn's text asks someone: a question mark, a Thai question word at a line's end, or an
// English ask (shall I, should I, do you want) addressed to the reader. A bare Thai end word after a ว่า clause on its
// line ("ผมจะเช็คว่าตารางครบหรือไม่", "รอ master ตัดสินว่าจะทำต่อไหม") is an indirect question, a status note's
// "whether" (#1082). It still asks when it carries a polite particle (…ไหมครับ), asks leave (ได้ไหม, เลยไหม), names the
// owner after the ว่า (ว่าคุณ…, อนุมัติ, ยืนยัน), or the reader is the one asked to judge (คุณคิดว่า…ไหม, ช่วยดูว่า…ไหม).
// A clause of its own after the ว่า one asks too ("ผมคิดว่าพร้อมแล้ว จะ merge ไหม", #1122). Limit: an ask with no
// question shape passes; a status note that names the owner after ว่า with no status lead (STATUS_LEAD) is sent back
// once (noise, never a hold).
const ASK = /\?|？/;
const THAI_END = /^(.*)(?:ไหม|มั้ย|หรือไม่|หรือเปล่า)((?:ครับ|คะ|ค่ะ|นะ)*)\s*$/;
// ว่า as "that/whether", not กว่า, หว่า, ผู้ว่า, ว่าง, ว่าย, ว่าว, ว่าแต่ or ว่าไง; คุณ the pronoun, not คุณภาพ or ขอบคุณ.
const WHETHER = /(?<!ก|ห|ผู้)ว่า(?!ง|ย|ว|แต่|ไง)/g;
const YOU = '(?<!ขอบ)คุณ(?!ภาพ|สมบัติ|ค่า|ลักษณะ|ธรรม)';
const OWNER = new RegExp(`${YOU}|อนุมัติ|ยืนยัน`);
// The reader judges a ว่า clause (คุณคิดว่า, ช่วยดู diff นี้ว่า), not "you will know that" (คุณจะรู้ว่า).
const READER_JUDGES = new RegExp(`(?:ช่วย|รบกวน|ขอ(?!ง|บ)|${YOU}(?!จะ))[^\\n]{0,30}$`);
// #1122: a ว่า clause led by another party's pending step (รอ master ถาม…) or the worker's own coming check (ผมจะเช็ค…)
// is a status note even when it names the owner; asking itself (ผมจะถาม…) or a relayed ask (master ฝากถาม…) is none.
// The lead starts its sentence (the line's start or after `แล้ว `), never after ให้, ไม่, ควร or คุณ (PR #1191 review).
const STATUS_LEAD = /(?:^|แล้ว\s+)(?:รอ\s*(?:master|worker|pane|ระบบ)\s*(?:ถาม|ตัดสิน|เช็ค|ตรวจ|ดู|ส่ง)|(?:ผม|เดี๋ยว|แล้ว)\s*จะ\s*(?:เช็ค|ตรวจ|ดู))\s*$/i;
// A clause after the ว่า one that ends a question and goes on (…หรือไม่ หรือให้ผม merge เองดีไหม) asks on its own.
const CLAUSE_ASKS = /(?:หรือไม่|หรือเปล่า|ไหม|มั้ย)\s+\S/;
function thaiAsks(line) {
  const [, head, polite] = THAI_END.exec(line) ?? [];
  if (head === undefined) return false;
  const whether = [...head.matchAll(WHETHER)];
  const at = whether.at(-1);
  if (!at || polite || /(?:ได้|เลย)\s*$/.test(head)) return true;
  if (OWNER.test(head.slice(at.index)) && (!STATUS_LEAD.test(head.slice(0, at.index)) || CLAUSE_ASKS.test(head.slice(at.index)))) return true;
  // #1122: a clause of its own after the ว่า one, set off by a space between Thai words ("ผมคิดว่าพร้อมแล้ว จะ merge
  // ไหม"), is a direct ask; a space beside a Latin word, or a clause that goes on with หรือ or และ, is none.
  if (/[\u0E00-\u0E7F]\s+(?!หรือ|และ)[\u0E00-\u0E7F]/.test(head.slice(at.index))) return true;
  return whether.some((m, i) => READER_JUDGES.test(head.slice(i ? whether[i - 1].index + 3 : 0, m.index)));
}
const lead = (q) => /^(?:\s*\[(?:อนุมัติ|รีวิว)\])+/.exec(q)?.[0] ?? '';
const isReview = (q) => lead(q).includes('[รีวิว]') && !lead(q).includes('[อนุมัติ]');
const TO_OWNER = /\b(?:you|your|owner|want me|is (?:this|that|it) ok(?:ay)?|approve|approval|shall I|should I|may I|can I|ok to|okay to|go ahead)\b|คุณ|เจ้าของ|อนุมัติ|ยืนยัน|ไหม|มั้ย|หรือไม่|หรือเปล่า/i;
export function asksOwner(text) {
  const last = String(text ?? '').replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`|\bhttps?:\/\/\S+/g, '').trim().split(/\n\s*\n/).at(-1)?.slice(-1500) ?? '';
  return (ASK.test(last) || last.split('\n').some(thaiAsks)) && TO_OWNER.test(last);
}

// Whether worker session `sid`'s thread (workers.json, then the thread file in any domain) holds an open question.
// Undefined when it cannot tell.
const D = dirname(fileURLToPath(import.meta.url));
export function threadWaits(sid, data = D) {
  try {
    const w = JSON.parse(readFileSync(join(data, 'workers.json'), 'utf8')).workers?.find((x) => x?.session === sid);
    const name = /^thread:([\w.-]+)$/.exec(String(w?.thread ?? ''))?.[1];
    if (!name) return undefined;
    for (const d of readdirSync(join(data, 'domains'))) {
      let text;
      try {
        text = readFileSync(join(data, 'domains', d, 'threads', `${name}.md`), 'utf8');
      } catch {
        continue;
      }
      const front = /^---\n([\s\S]*?)\n---/.exec(text.replace(/^﻿/, '').replace(/\r\n?/g, '\n'))?.[1] ?? '';
      if (!new RegExp(`^id:\\s*thread:${name.replace(/[.]/g, '\\.')}\\s*$`, 'm').test(front)) continue;
      // Open as map.mjs's `holds` counts it: an item that is not null or [] and not a review item ([รีวิว] holds
      // nothing; the rule of mods/lib/marks.mjs isReview, kept here).
      const v = /^waiting_on_owner:[ \t]*(.*)$/m.exec(front)?.[1].trim().replace(/^(["'])(.*)\1$/, '$2') ?? '';
      return v.split(' ;; ').some((q) => !/^(null|\[\])?$/.test(q.trim()) && !isReview(q));
    }
  } catch {}
  return undefined;
}

export function decide(input, data = D) {
  if (!input || input.stop_hook_active) return undefined;
  if (!asksOwner(input.last_assistant_message)) return undefined;
  if (threadWaits(input.session_id, data)) return undefined;
  return { decision: 'block', reason: ASK_IN_PANE };
}

const real = (p) => {
  try {
    return realpathSync.native(p);
  } catch {
    return p;
  }
};
if (process.argv[1] && real(fileURLToPath(import.meta.url)) === real(process.argv[1])) {
  try {
    const out = decide(JSON.parse(readFileSync(0, 'utf8')));
    if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
  } catch {}
  process.exit(0);
}

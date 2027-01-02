// How an [อนุมัติ] question that asks for a merge is read, one copy for the master (approve.mjs: --ask, --go, --approved) and
// map.mjs --waiting: the core imports no master file (tests/core-imports.test.mjs). Words only: it reads no file and
// gives no yes by itself.
import { NT, foldQuotes } from './not-words.mjs';

export const APPROVAL = /^\s*\[อนุมัติ\]\s*/;
// The question as the owner reads it, without its [อนุมัติ] tag.
export const unTagged = (q) => q.replace(APPROVAL, '');
// The choices a question offers in its last `[a | b]`, first the one a plain yes picks; [] when it offers none.
// A choice's label without its (แนะนำ) mark, so the label as the question shows it is the same choice (#295).
// An AskUserQuestion label may carry "(Recommended)" instead, as Claude writes it in English (#352).
export const choiceLabel = (c) => String(c).replace(/\((?:แนะนำ|recommended)\)/gi, '').trim();
export const choicesOf = (q) => (/\[([^\]]*\|[^\]]*)\][^[]*$/.exec(unTagged(q))?.[1] ?? '').split('|').map(choiceLabel).filter(Boolean);

const MERGE = /\bmerge\b|\bsquash\b|เมิร์จ|เมิร์ส/i;
export const isMerge = (text) => MERGE.test(String(text));
// #1138, #1137: the owner's yes to a worker's [อนุมัติ] merge question, the one check --go and --approved both read: the
// question's words name a merge, in any language, and the choice pressed (undefined: a typed yes, no choice) is the merge
// word, with at most one approve word right before it (#1223: "อนุมัติ merge ขึ้น production", "yes, merge"), and after it
// nothing but a closed list, whole (TAIL). A window or an outside order the owner chose ("merge หลัง #11", "merge in
// window") is still a yes, as the question's first choice only (#1516): the master times the go; a typed earlier order is stricter (--approved adds isStop).
// #1201: the choice with no approve word is read by the same list. It was read by a list of refused words, which let "merge
// after you confirm", "merge หลังคุณยืนยัน", "merge none" and "merge tomorrow" through; a list of refused words leaked one
// each review round of PR #1247 too. A choice in any other words asks the owner again, the safe side.
const MERGE_HEAD = /^(?:(?<approved>(?:approve|yes)[\s,]+|(?:อนุมัติ|ใช่|ตกลง)[\s,]*))?(?:squash\s+and\s+merge|merge|squash|เมิร์จ|เมิร์ส)(?![A-Za-z])/i;
// What may follow the merge word, in any order: a plain go, the question's own PR (group 1 its number), where it goes, this
// or a numbered round, an outside order or a window.
const HHMM = String.raw`(?:24:00|(?:[01]?\d|2[0-3]):[0-5]\d)(?![\d:])`;
const TAIL_FORMS = [
  String.raw`[\s,()]+|[.!]+$`,
  String.raw`(?:(?:right\s+)?now|ok|today|it|please|this round|in window|(?:to|into)\s+(?:production|live|main|master|(?:the )?default branch)|(?:this\s+)?PR(?!\s*#))(?![A-Za-z])`,
  String.raw`(?:PR\s*)?#(\d+)(?![\w-])|(?:after|หลัง(?:จาก)?)\s*(?:PR\s*)?#\d+(?![\w-])`,
  // The windows mergeUntil reads from a question.
  String.raw`${HHMM}\s*(?:-|–|—|~|to(?![A-Za-z])|ถึง)\s*${HHMM}`,
  String.raw`(?:(?:at|until|before)\s+(?:(?:our|the)\s+)?|(?:ตอน|เวลา|ถึง|ก่อน|ภายใน)\s*)${HHMM}(?:\s+window ends(?![A-Za-z]))?`,
  String.raw`(?:ขึ้น|เข้า)\s*(?:production|live|main|master|default branch)(?![A-Za-z])`,
  String.raw`ได้เลย|ได้|เลย|ทันที|วันนี้|ในช่วงนั้น|นะ|ครับ|ค่ะ|รอบนี้|รอบแรก|รอบเดียว|อีกรอบ|รอบ(?:ที่)?\s*\d+(?!\d)`,
].join('|');
const TAIL = new RegExp(TAIL_FORMS, 'giy');
// Three more a plain choice may say, as before #1201; after an approve word they ask again (#1223).
const PLAIN_TAIL = new RegExp(String.raw`now, nothing else is open(?![A-Za-z])|ให้(?:ผม|ฉัน|ดิฉัน|เรา)(?:เลย|ด้วย)|เวอร์ชันใหม่|${TAIL_FORMS}`, 'giy');
const ownPr = (asked) => {
  const ids = new Set([...asked.replace(/(?:after|หลัง(?:จาก)?)\s*(?:PR\s*)?#\d+/gi, '').matchAll(/#(\d+)/g)].map((m) => m[1]));
  return ids.size === 1 ? [...ids][0] : undefined;
};
const mergeChoice = (label, asked) => {
  const head = MERGE_HEAD.exec(label);
  if (!head) return false;
  const tail = label.slice(head[0].length);
  let end = 0;
  for (const m of tail.matchAll(head.groups.approved ? TAIL : PLAIN_TAIL)) {
    if (m[1] && m[1] !== ownPr(asked)) return false;
    end = m.index + m[0].length;
  }
  return end === tail.length;
};
// The question's own words, without its tag and its trailing [a | b] choices: what it asks, not what it offers.
export const askedWords = (question) => unTagged(String(question ?? '')).replace(/\[[^\]]*\|[^\]]*\][^[]*$/, '');
export const mergeYes = (question, choice) => isMerge(askedWords(question))
  && (choice === undefined || mergeChoice(choiceLabel(choice), askedWords(question)));
// #1294: for --ask, before the owner sees it: when the question asks to merge a PR and mergeYes refuses its yes choice, a
// { label } that passes, with { ask }, the question's words to use, when it names no merge itself; else undefined. It
// only refuses an ask, and gives no yes: mergeYes alone does. A question asks to merge a PR when a merge word in it is the
// act asked for (not "before the merge", "merge conflict", "merge main into it", "merge #12 แล้ว", nor who, when or how)
// and it names a PR or the default branch as the target; or when its yes choice is the merge word, alone or with the PR.
const NAMES_PR = /#\d+|\bPR\b/i;
const INTO = /\b(?:into|to)\s+(?:main|master|production|live|the default branch)\b|(?:ขึ้น|เข้า)\s*(?:main|master|production|live)/i;
const NO_ACT_BEFORE = new RegExp(String.raw`(?:(?<!squash)[-./]|\b(?:before|after|until|once|on|at|auto|revert|undo|not|${NT})\s+(?:(?:we|you|I|the|a)\s+)?|(?:ก่อน|หลัง(?:จาก)?|เมื่อ|ตอน|ไม่(?:ต้อง)?|อย่า(?:เพิ่ง)?)\s*)$`, 'i');
// "the merge of #7 broke staging" tells of one; "the merge of #7 into main" asks for it.
const NO_ACT_AFTER = /^(?:[-/.]\w|\s+of\s+(?:PR\s*)?#\d+\s+(?!(?:to|into|now|today|at|in|on|until|before|after|and|or)\b)[a-z]|\s*(?:conflicts?|scripts?|guard|commit|base|queue|button|message|rules?|order|checks?|method|strategy)\b|\s+(?:origin\/)?(?:main|master|develop)\b|\s*(?:(?:PR\s*)?#\d+\s*)?แล้ว)/i;
const WHICH = String.raw`\b(?:who|when|which|how|what|where|why)\b`;
const WHICH_THAI = /ใคร|เมื่อไ(?:ร|หร่)|ยังไง|อย่างไร|(?:แบบ|อัน|ตัว)ไหน/;
const asksMerge = (asked) => !WHICH_THAI.test(asked) && [...asked.matchAll(new RegExp(MERGE, 'gi'))].some((m) => {
  const before = foldQuotes(asked.slice(0, m.index));
  const after = asked.slice(m.index + m[0].length);
  if (/squash/i.test(m[0]) && (/\bor\s+$/i.test(before) || /^\s+or\b/i.test(after))) return false; // which way, not whether
  return !NO_ACT_BEFORE.test(before) && !NO_ACT_AFTER.test(after) && !new RegExp(`${WHICH}[^,:;]*$`, 'i').test(before) && (NAMES_PR.test(asked) || INTO.test(after));
});
const choosesMerge = (asked, choice, others) => {
  const head = MERGE_HEAD.exec(choice);
  const rest = head && choice.slice(head[0].length);
  if (!head || !/^\s*(?:$|(?:PR\s*)?#\d|PR\b)/i.test(rest) || !NAMES_PR.test(`${asked} ${choice}`)) return false;
  // "squash or rebase?" picks a way, and so does a question of which or how.
  return !WHICH_THAI.test(asked) && !new RegExp(WHICH, 'i').test(asked) && !(rest.trim() === '' && others.some((c) => /^rebase$/i.test(c)));
};
export const mergeLabel = (question, choice) => {
  const asked = askedWords(question).trim();
  const yes = choiceLabel(choice);
  if (mergeYes(question, yes) || !(asksMerge(asked) || choosesMerge(asked, yes, choicesOf(question)))) return undefined;
  const pr = ownPr(asked) ?? (NAMES_PR.test(asked) ? undefined : ownPr(yes));
  const label = pr ? `merge #${pr}` : 'merge';
  return isMerge(asked) ? { label } : { label, ask: pr ? `merge PR #${pr}?` : 'merge these PRs?' };
};

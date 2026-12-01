import type { Answer, AnswerMap, AssessmentSummary, AttemptView, PublicQuestion } from "../../api/assessment";

/** Framework-free logic of the Lesson Assessment screens (JPN-032 FE). */

export const PASS_PERCENT = 80;
export const BLANK_SLOT = "［＿］";

/* ---- Answers ---- */

export function answersEqual(a: Answer | undefined, b: Answer | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The answer the server may store: complete, in the shape of the question kind; otherwise null (it stays a local draft). */
export function committable(question: PublicQuestion, answer: Answer | undefined): Answer | null {
  if (!answer) return null;
  switch (question.kind) {
    case "single_choice":
      return "optionKey" in answer && question.options.some((o) => o.key === answer.optionKey) ? answer : null;
    case "matching_pairs":
      return "pairs" in answer && answer.pairs.length === question.pairsLeft.length ? answer : null;
    case "ordering":
      return "order" in answer && answer.order.length === question.segments.length ? answer : null;
    case "fill_blank":
      if (question.options) return "optionKey" in answer && question.options.some((o) => o.key === answer.optionKey) ? answer : null;
      return "text" in answer && answer.text.trim() !== "" ? { text: answer.text } : null;
    case "typed_answer":
      return "text" in answer && answer.text.trim() !== "" ? { text: answer.text } : null;
  }
}
export const isAnswered = (question: PublicQuestion, answer: Answer | undefined) => committable(question, answer) !== null;

/* ---- Matching pairs: tap a left card, then a right card; tap a paired card to unpair ---- */

export interface MatchingState { pairs: { leftKey: string; rightKey: string }[]; selectedLeft: string | null }
export type MatchSide = "left" | "right";

export function matchTap(state: MatchingState, side: MatchSide, key: string): MatchingState {
  const pairedAt = state.pairs.findIndex((p) => (side === "left" ? p.leftKey : p.rightKey) === key);
  if (pairedAt >= 0) return { pairs: state.pairs.filter((_, i) => i !== pairedAt), selectedLeft: null };
  if (side === "left") return { pairs: state.pairs, selectedLeft: state.selectedLeft === key ? null : key };
  if (state.selectedLeft === null) return state;
  return { pairs: [...state.pairs, { leftKey: state.selectedLeft, rightKey: key }], selectedLeft: null };
}
/** 1-based number badge of a paired card (pair order = pairing order); null when unpaired. */
export function pairNumber(pairs: MatchingState["pairs"], side: MatchSide, key: string): number | null {
  const at = pairs.findIndex((p) => (side === "left" ? p.leftKey : p.rightKey) === key);
  return at >= 0 ? at + 1 : null;
}

/* ---- Ordering: tap a bank chip to append it, tap a chip on the answer line to return it ---- */

export const orderAdd = (order: string[], key: string): string[] => (order.includes(key) ? order : [...order, key]);
export const orderRemove = (order: string[], key: string): string[] => order.filter((k) => k !== key);

/* ---- Fill in the Blank text ---- */

export function splitBlank(textJa: string): { before: string; after: string; hasSlot: boolean } {
  const at = textJa.indexOf(BLANK_SLOT);
  if (at < 0) return { before: textJa, after: "", hasSlot: false };
  return { before: textJa.slice(0, at), after: textJa.slice(at + BLANK_SLOT.length), hasSlot: true };
}

/* ---- Session state (answers are local drafts; `synced` mirrors what the server confirmed) ---- */

export type SaveStatus = "saved" | "saving" | "offline" | "error";

export interface SessionState {
  attemptId: string;
  version: number;
  questions: PublicQuestion[];
  answers: AnswerMap;
  /** Committable answers not yet confirmed by the server. */
  pending: AnswerMap;
  current: number;
  save: SaveStatus;
}

export function sessionFromAttempt(attempt: AttemptView, pending: AnswerMap = {}, current = 0): SessionState {
  const answers: AnswerMap = { ...attempt.answers, ...pending };
  return { attemptId: attempt.attemptId, version: attempt.version, questions: attempt.questions, answers, pending: { ...pending }, current, save: Object.keys(pending).length ? "saving" : "saved" };
}

export type SessionAction =
  | { type: "answer"; questionId: string; answer: Answer }
  | { type: "goto"; index: number }
  | { type: "synced"; version: number; sent: AnswerMap }
  | { type: "status"; save: SaveStatus }
  | { type: "replace"; attempt: AttemptView };

export function sessionReducer(state: SessionState, action: SessionAction): SessionState {
  switch (action.type) {
    case "answer": {
      const question = state.questions.find((q) => q.questionId === action.questionId);
      if (!question) return state;
      const answers = { ...state.answers, [action.questionId]: action.answer };
      const pending = { ...state.pending };
      const ready = committable(question, action.answer);
      if (ready) pending[action.questionId] = ready; else delete pending[action.questionId];
      return { ...state, answers, pending, save: Object.keys(pending).length ? (state.save === "offline" ? "offline" : "saving") : state.save };
    }
    case "goto":
      return { ...state, current: Math.max(0, Math.min(state.questions.length - 1, action.index)) };
    case "synced": {
      const pending = { ...state.pending };
      for (const [id, sent] of Object.entries(action.sent)) if (answersEqual(pending[id], sent)) delete pending[id];
      return { ...state, version: action.version, pending, save: Object.keys(pending).length ? "saving" : "saved" };
    }
    case "status":
      return { ...state, save: action.save };
    case "replace":
      return sessionFromAttempt(action.attempt, {}, Math.min(state.current, Math.max(0, action.attempt.questions.length - 1)));
  }
}

export const answeredCount = (s: SessionState) => s.questions.filter((q) => isAnswered(q, s.answers[q.questionId])).length;
export const unansweredIndexes = (s: SessionState) => s.questions.flatMap((q, i) => (isAnswered(q, s.answers[q.questionId]) ? [] : [i]));
export type DotState = "answered" | "unanswered";
export const dotState = (s: SessionState, index: number): DotState => (isAnswered(s.questions[index], s.answers[s.questions[index].questionId]) ? "answered" : "unanswered");

/** Submit needs every question answered AND every answer confirmed by the server (no pending, no failed save). */
export function submitState(s: SessionState): { canSubmit: boolean; reason: "ok" | "unanswered" | "unsynced" } {
  if (unansweredIndexes(s).length > 0) return { canSubmit: false, reason: "unanswered" };
  if (Object.keys(s.pending).length > 0 || s.save !== "saved") return { canSubmit: false, reason: "unsynced" };
  return { canSubmit: true, reason: "ok" };
}

export const SAVE_LABEL: Record<SaveStatus, string> = {
  saving: "Đang lưu…", saved: "Đã lưu", offline: "Chưa có mạng – sẽ lưu khi có mạng", error: "Lưu lỗi – thử lại",
};

/* ---- Lesson reader entry card ---- */

export type EntryCardView =
  | { kind: "none" }
  | { kind: "start"; label: string }
  | { kind: "resume"; label: string; passedBest: number | null }
  | { kind: "passed"; label: string; best: number; action: string }
  | { kind: "failed"; label: string; score: number; action: string };

/** Deliberately says nothing about lesson completion (JPN-040). `questionCount` is only known once an attempt exists. */
export function entryCardView(summary: AssessmentSummary, questionCount: number | null = null): EntryCardView {
  if (!summary.hasAssessment) return { kind: "none" };
  if (summary.inProgressAttemptId) return { kind: "resume", label: "Tiếp tục bài kiểm tra", passedBest: summary.passed ? summary.best?.scorePercent ?? null : null };
  if (summary.passed) return { kind: "passed", label: "Đã đạt", best: summary.best?.scorePercent ?? summary.latest?.scorePercent ?? 0, action: "Làm lại" };
  if (summary.latest) return { kind: "failed", label: `Chưa đạt (${Math.round(summary.latest.scorePercent)}%)`, score: summary.latest.scorePercent, action: "Làm lại" };
  return { kind: "start", label: questionCount ? `Làm bài kiểm tra · ${questionCount} câu` : "Làm bài kiểm tra" };
}

export const assessmentHref = (pathSlug: string, placementId: string) =>
  `/learn/${encodeURIComponent(pathSlug)}/${encodeURIComponent(placementId)}/assessment`;

/* ---- Kana entry ---- */

export function applyKanaKey(value: string, selStart: number, selEnd: number, key: string | "backspace"): { value: string; caret: number } {
  const start = Math.max(0, Math.min(selStart, value.length));
  const end = Math.max(start, Math.min(selEnd, value.length));
  if (key === "backspace") {
    if (end > start) return { value: value.slice(0, start) + value.slice(end), caret: start };
    if (start === 0) return { value, caret: 0 };
    return { value: value.slice(0, start - 1) + value.slice(end), caret: start - 1 };
  }
  return { value: value.slice(0, start) + key + value.slice(end), caret: start + key.length };
}

const HIRAGANA_ROWS: string[][] = [
  ["あ", "い", "う", "え", "お"], ["か", "き", "く", "け", "こ"], ["さ", "し", "す", "せ", "そ"], ["た", "ち", "つ", "て", "と"],
  ["な", "に", "ぬ", "ね", "の"], ["は", "ひ", "ふ", "へ", "ほ"], ["ま", "み", "む", "め", "も"], ["や", "", "ゆ", "", "よ"],
  ["ら", "り", "る", "れ", "ろ"], ["わ", "", "を", "", "ん"],
  ["が", "ぎ", "ぐ", "げ", "ご"], ["ざ", "じ", "ず", "ぜ", "ぞ"], ["だ", "ぢ", "づ", "で", "ど"], ["ば", "び", "ぶ", "べ", "ぼ"], ["ぱ", "ぴ", "ぷ", "ぺ", "ぽ"],
  ["ゃ", "ゅ", "ょ", "っ", "ー"], ["ぁ", "ぃ", "ぅ", "ぇ", "ぉ"], ["、", "。", "", "", ""],
];
const toKatakana = (ch: string) => {
  const code = ch.charCodeAt(0);
  return code >= 0x3041 && code <= 0x3096 ? String.fromCharCode(code + 0x60) : ch;
};
export type KanaScript = "hiragana" | "katakana";
export const KANA_ROWS: Record<KanaScript, string[][]> = {
  hiragana: HIRAGANA_ROWS,
  katakana: HIRAGANA_ROWS.map((row) => row.map(toKatakana)),
};
export const KANA_HINT = "Gõ bằng kana (hiragana/katakana). Nếu bộ gõ đổi sang Kanji, hãy chọn lại dạng kana.";

/* ---- Result review: an Answer rendered as lines of text; null when the question snapshot is unavailable ---- */

export function describeAnswer(question: PublicQuestion | undefined, answer: Answer | null): string[] | null {
  if (!answer) return [];
  if ("text" in answer) return [answer.text];
  if (!question) return null;
  const find = (list: { key: string; text: string }[], key: string) => list.find((i) => i.key === key)?.text ?? null;
  if ("optionKey" in answer) {
    const list = question.kind === "single_choice" || question.kind === "fill_blank" ? question.options : null;
    const text = list ? find(list, answer.optionKey) : null;
    return text === null ? null : [text];
  }
  if ("pairs" in answer) {
    if (question.kind !== "matching_pairs") return null;
    const lines = answer.pairs.map((p) => {
      const l = find(question.pairsLeft, p.leftKey);
      const r = find(question.pairsRight, p.rightKey);
      return l !== null && r !== null ? `${l} ↔ ${r}` : null;
    });
    return lines.every((x): x is string => x !== null) ? lines : null;
  }
  if (question.kind !== "ordering") return null;
  const parts = answer.order.map((k) => find(question.segments, k));
  return parts.every((x): x is string => x !== null) ? [parts.join(" ")] : null;
}

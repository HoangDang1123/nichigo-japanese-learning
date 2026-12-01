import type { Answer, PublicQuestion } from "../../api/assessment";
import type { CheckResult } from "../../api/practice";
import { committable, describeAnswer } from "../assessment/assessment-model";

/**
 * Framework-free flow of one Practice round (JPN-032 FE). Nothing here is persisted: the state lives in memory
 * for the round and is dropped on restart or when the learner leaves.
 */

export type PracticePhase = "answering" | "checking" | "feedback" | "done";

export interface PracticeState {
  questions: PublicQuestion[];
  index: number;
  phase: PracticePhase;
  /** Draft answer of the current question. */
  answer: Answer | undefined;
  /** Feedback of the latest check of the current question. */
  feedback: CheckResult | null;
  /** Inline error of the latest failed check. */
  error: string | null;
  /** Bumps on every retry so the renderer remounts with an empty answer. */
  attempt: number;
  /** First-check outcome per question; a retry never changes it. */
  firstResults: Record<string, boolean>;
}

export const startPractice = (questions: PublicQuestion[]): PracticeState => ({
  questions, index: 0, phase: questions.length === 0 ? "done" : "answering", answer: undefined, feedback: null, error: null, attempt: 0, firstResults: {},
});

export type PracticeAction =
  | { type: "answer"; answer: Answer }
  | { type: "check-start" }
  | { type: "check-done"; questionId: string; result: CheckResult }
  | { type: "check-failed"; message: string }
  | { type: "retry" }
  | { type: "next" };

/** "Kiểm tra" is enabled only for a complete answer in the shape of the question kind. */
export const canCheck = (state: PracticeState): boolean => {
  const q = state.questions[state.index];
  return state.phase === "answering" && q !== undefined && committable(q, state.answer) !== null;
};

export function practiceReducer(state: PracticeState, action: PracticeAction): PracticeState {
  switch (action.type) {
    case "answer":
      return state.phase === "answering" ? { ...state, answer: action.answer, error: null } : state;
    case "check-start":
      return canCheck(state) ? { ...state, phase: "checking", error: null } : state;
    case "check-done": {
      if (state.phase !== "checking" || state.questions[state.index]?.questionId !== action.questionId) return state;
      const first = action.questionId in state.firstResults ? state.firstResults : { ...state.firstResults, [action.questionId]: action.result.correct };
      return { ...state, phase: "feedback", feedback: action.result, firstResults: first };
    }
    case "check-failed":
      return state.phase === "checking" ? { ...state, phase: "answering", error: action.message } : state;
    case "retry":
      return state.phase === "feedback" ? { ...state, phase: "answering", answer: undefined, feedback: null, error: null, attempt: state.attempt + 1 } : state;
    case "next": {
      if (state.phase !== "feedback") return state;
      const index = state.index + 1;
      return index >= state.questions.length
        ? { ...state, phase: "done", answer: undefined, feedback: null, error: null }
        : { ...state, index, phase: "answering", answer: undefined, feedback: null, error: null, attempt: 0 };
    }
  }
}

export interface PracticeSummary { correct: number; total: number }
/** Counts the first check of every question; a question never checked does not count as correct. */
export function summarize(state: PracticeState): PracticeSummary {
  return { total: state.questions.length, correct: state.questions.filter((q) => state.firstResults[q.questionId] === true).length };
}
export const summaryText = (s: PracticeSummary) => `Bạn trả lời đúng ${s.correct}/${s.total} câu trong lượt luyện tập này`;
export const SUMMARY_NOTE = "Đây là luyện tập: kết quả không được lưu và không tính vào điểm bài kiểm tra hay tiến độ.";
export const EMPTY_PRACTICE_MESSAGE = "Bài này chưa có phần luyện tập";

/** Correct answer as text lines; null when the question snapshot cannot render it. */
export const correctAnswerLines = (question: PublicQuestion, feedback: CheckResult): string[] | null => describeAnswer(question, feedback.correctAnswer);

export const practiceHref = (pathSlug: string, placementId: string) =>
  `/learn/${encodeURIComponent(pathSlug)}/${encodeURIComponent(placementId)}/practice`;

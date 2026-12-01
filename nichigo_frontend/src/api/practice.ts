import { apiRequest, ApiError } from "./index";
import { csrfMutate } from "./auth";
import { parseAnswer, parseQuestion, type Answer, type PublicQuestion } from "./assessment";

/**
 * Typed client for the JPN-032 Practice contract (docs/implementation/JPN-032-practice-contract.md, delegated, pending PO review).
 * Practice persists nothing: the GET returns the Lesson's assessment bank shuffled, the POST grades one answer.
 * Every body is validated; a mismatch throws a `PracticeError` of kind `invalid_response`.
 */

export interface PracticeSet { lessonSlug: string; questions: PublicQuestion[] }
export interface CheckResult { correct: boolean; correctAnswer: Answer | null; explanationVi: string | null }

export type PracticeErrorKind =
  | "unauthorized" | "lesson_not_unlocked" | "content_not_found" | "question_not_in_lesson" | "unavailable" | "invalid_answer"
  | "network" | "cancelled" | "invalid_response" | "unknown";

export class PracticeError extends Error {
  constructor(public readonly kind: PracticeErrorKind, public readonly status: number, message: string) {
    super(message);
    this.name = "PracticeError";
  }
}

const MESSAGES: Record<PracticeErrorKind, string> = {
  unauthorized: "Bạn cần mở bài học trước khi luyện tập.",
  lesson_not_unlocked: "Bạn chưa mở bài học này.",
  content_not_found: "Bài này chưa có phần luyện tập.",
  question_not_in_lesson: "Câu hỏi này không còn thuộc bài học. Hãy tải lại phần luyện tập.",
  unavailable: "Phần luyện tập tạm thời chưa dùng được.",
  invalid_answer: "Câu trả lời chưa hợp lệ.",
  network: "Không thể kết nối máy chủ. Vui lòng kiểm tra kết nối và thử lại.",
  cancelled: "Yêu cầu đã bị hủy.",
  invalid_response: "Máy chủ trả về dữ liệu luyện tập không hợp lệ.",
  unknown: "Yêu cầu chưa thể hoàn tất. Vui lòng thử lại.",
};
const invalid = () => new PracticeError("invalid_response", 200, MESSAGES.invalid_response);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const KIND_BY_CODE: Record<string, PracticeErrorKind> = {
  lesson_not_unlocked: "lesson_not_unlocked", content_not_found: "content_not_found", question_not_in_lesson: "question_not_in_lesson",
  assessment_unavailable: "unavailable", invalid_answer: "invalid_answer",
};

/** Maps any thrown value to a typed error. A known business code wins; otherwise the HTTP status decides. */
export function toPracticeError(error: unknown): PracticeError {
  if (error instanceof PracticeError) return error;
  if (!(error instanceof ApiError)) return new PracticeError("unknown", 0, MESSAGES.unknown);
  if (error.category === "cancelled") return new PracticeError("cancelled", 0, MESSAGES.cancelled);
  if (error.category === "network_error" || error.category === "configuration_error") return new PracticeError("network", 0, MESSAGES.network);
  let kind: PracticeErrorKind | undefined = KIND_BY_CODE[error.code];
  if (!kind) {
    if (error.status === 401) kind = "unauthorized";
    else if (error.status === 403) kind = "lesson_not_unlocked";
    else if (error.status === 400) kind = "invalid_answer";
    else if (error.status === 404) kind = "content_not_found";
    else if (error.status === 409) kind = "unavailable";
    else kind = "unknown";
  }
  return new PracticeError(kind, error.status, MESSAGES[kind]);
}

function asPractice<T>(parse: (body: unknown) => T, body: unknown): T {
  try { return parse(body); } catch (e) { throw e instanceof PracticeError ? e : invalid(); }
}

export function parsePracticeSet(body: unknown): PracticeSet {
  if (!isRecord(body) || typeof body.lessonSlug !== "string" || !Array.isArray(body.questions)) throw invalid();
  // The server order is the shuffle: it is kept as is (never re-sorted by `position`).
  return { lessonSlug: body.lessonSlug, questions: body.questions.map(parseQuestion) };
}

export function parseCheckResult(body: unknown): CheckResult {
  if (!isRecord(body) || typeof body.correct !== "boolean") throw invalid();
  const explanation = body.explanationVi;
  if (explanation !== undefined && explanation !== null && typeof explanation !== "string") throw invalid();
  const answer = body.correctAnswer === undefined || body.correctAnswer === null ? null : parseAnswer(body.correctAnswer);
  return { correct: body.correct, correctAnswer: answer, explanationVi: typeof explanation === "string" && explanation !== "" ? explanation : null };
}

/** Request check before sending; throws `invalid_answer` locally for a malformed request. */
export function validateCheckRequest(questionId: string, revision: number, answer: Answer): void {
  const bad = () => new PracticeError("invalid_answer", 400, MESSAGES.invalid_answer);
  if (typeof questionId !== "string" || questionId === "" || !Number.isInteger(revision)) throw bad();
  try { parseAnswer(answer); } catch { throw bad(); }
  if ("text" in answer && answer.text.trim() === "") throw bad();
}

const lessonUrl = (slug: string) => `/api/v1/lessons/${encodeURIComponent(slug)}/practice`;

export const practiceApi = {
  async get(lessonSlug: string, signal?: AbortSignal): Promise<PracticeSet> {
    let body: unknown;
    try { body = await apiRequest<unknown>({ url: lessonUrl(lessonSlug), method: "GET", signal }); } catch (e) { throw toPracticeError(e); }
    return asPractice(parsePracticeSet, body);
  },
  async check(lessonSlug: string, question: { questionId: string; revision: number }, answer: Answer, signal?: AbortSignal): Promise<CheckResult> {
    validateCheckRequest(question.questionId, question.revision, answer);
    let body: unknown;
    try {
      body = await csrfMutate<unknown>("POST", `${lessonUrl(lessonSlug)}/check`, { questionId: question.questionId, revision: question.revision, answer }, signal, { retryOnCsrfFailure: true });
    } catch (e) { throw toPracticeError(e); }
    return asPractice(parseCheckResult, body);
  },
};

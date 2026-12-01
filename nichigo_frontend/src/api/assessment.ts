import { apiRequest, ApiError } from "./index";
import { csrfMutate } from "./auth";

/**
 * Typed client for the JPN-032 Lesson Assessment contract (docs/implementation/JPN-032-assessment-contract.md).
 * Reads are plain GETs; every write carries the CSRF header through `csrfMutate` (one retry after a CSRF rejection).
 * Every body is validated; a mismatch throws an `AssessmentError` of kind `invalid_response`. Contract errors become
 * typed `AssessmentError`s (never raw strings): see `AssessmentErrorKind`.
 */

export type QuestionKind = "single_choice" | "matching_pairs" | "fill_blank" | "ordering" | "typed_answer";
export interface KeyedText { key: string; text: string }

interface QuestionBase { questionId: string; revision: number; position: number; promptVi: string; promptJa: string | null }
export type PublicQuestion = QuestionBase & (
  | { kind: "single_choice"; options: KeyedText[] }
  | { kind: "matching_pairs"; pairsLeft: KeyedText[]; pairsRight: KeyedText[] }
  /** `options` is null for the text variant (answered in kana), an array for the choice variant. */
  | { kind: "fill_blank"; textJa: string; options: KeyedText[] | null }
  | { kind: "ordering"; segments: KeyedText[] }
  | { kind: "typed_answer" }
);

export type Answer =
  | { optionKey: string }
  | { pairs: { leftKey: string; rightKey: string }[] }
  | { order: string[] }
  | { text: string };
export type AnswerMap = Record<string, Answer>;

export interface AttemptView {
  attemptId: string; lessonSlug: string; status: "in_progress"; version: number; startedAt: string; expiresAt: string;
  questions: PublicQuestion[]; answers: AnswerMap;
}
export interface ResultQuestion {
  questionId: string; correct: boolean; yourAnswer: Answer | null; correctAnswer: Answer | null; explanationVi: string | null;
  /** Not in the contract; read only when the server sends it. */
  promptVi: string | null;
}
export interface AttemptResult {
  attemptId: string; status: "submitted"; submittedAt: string; scorePercent: number; correctCount: number; total: number;
  passed: boolean; questions: ResultQuestion[];
}
export interface ResultSummary { attemptId: string; scorePercent: number; passed: boolean; submittedAt: string }
export interface AssessmentSummary {
  hasAssessment: boolean; passed: boolean; best: ResultSummary | null; latest: ResultSummary | null; inProgressAttemptId: string | null;
}
export interface SaveResult { version: number; savedAt: string }
export type AttemptOrResult = AttemptView | AttemptResult;

export type AssessmentErrorKind =
  | "unauthorized" | "lesson_not_unlocked" | "content_not_found" | "attempt_not_found" | "version_conflict" | "not_in_progress"
  | "expired" | "incomplete" | "invalid_answer" | "unavailable" | "network" | "cancelled" | "invalid_response" | "unknown";

export class AssessmentError extends Error {
  constructor(public readonly kind: AssessmentErrorKind, public readonly status: number, message: string, public readonly attempt: AttemptView | null = null) {
    super(message);
    this.name = "AssessmentError";
  }
}

const invalid = () => new AssessmentError("invalid_response", 200, "Máy chủ trả về dữ liệu bài kiểm tra không hợp lệ.");
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const arrayOf = <T,>(v: unknown, parse: (x: unknown) => T): T[] => {
  if (!Array.isArray(v)) throw invalid();
  return v.map(parse);
};
const strOrNull = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  if (!isStr(v)) throw invalid();
  return v;
};

/** Options, segments and pair sides are `{key, text}`; a pair side may also use the authoring names `left`/`right`. */
function parseKeyed(v: unknown): KeyedText {
  if (!isRecord(v) || !isStr(v.key)) throw invalid();
  const text = isStr(v.text) ? v.text : isStr(v.left) ? v.left : isStr(v.right) ? v.right : null;
  if (text === null) throw invalid();
  return { key: v.key, text };
}

export function parseAnswer(v: unknown): Answer {
  if (!isRecord(v)) throw invalid();
  if (isStr(v.optionKey)) return { optionKey: v.optionKey };
  if (Array.isArray(v.pairs)) {
    return { pairs: v.pairs.map((p) => {
      if (!isRecord(p) || !isStr(p.leftKey) || !isStr(p.rightKey)) throw invalid();
      return { leftKey: p.leftKey, rightKey: p.rightKey };
    }) };
  }
  if (Array.isArray(v.order) && v.order.every(isStr)) return { order: v.order as string[] };
  if (isStr(v.text)) return { text: v.text };
  throw invalid();
}
const answerOrNull = (v: unknown): Answer | null => (v === null || v === undefined ? null : parseAnswer(v));

export function parseQuestion(q: unknown): PublicQuestion {
  if (!isRecord(q) || !isStr(q.questionId) || !isInt(q.revision) || !isInt(q.position) || !isStr(q.promptVi) || !isStr(q.kind)) throw invalid();
  const base: QuestionBase = { questionId: q.questionId, revision: q.revision, position: q.position, promptVi: q.promptVi, promptJa: strOrNull(q.promptJa) };
  switch (q.kind) {
    case "single_choice": return { ...base, kind: "single_choice", options: arrayOf(q.options, parseKeyed) };
    case "matching_pairs": return { ...base, kind: "matching_pairs", pairsLeft: arrayOf(q.pairsLeft, parseKeyed), pairsRight: arrayOf(q.pairsRight, parseKeyed) };
    case "fill_blank":
      if (!isStr(q.textJa)) throw invalid();
      return { ...base, kind: "fill_blank", textJa: q.textJa, options: q.options === undefined || q.options === null ? null : arrayOf(q.options, parseKeyed) };
    case "ordering": return { ...base, kind: "ordering", segments: arrayOf(q.segments, parseKeyed) };
    case "typed_answer": return { ...base, kind: "typed_answer" };
    default: throw invalid();
  }
}

export function parseAttemptView(body: unknown): AttemptView {
  if (!isRecord(body) || body.status !== "in_progress" || !isStr(body.attemptId) || !isStr(body.lessonSlug) || !isInt(body.version)
    || !isStr(body.startedAt) || !isStr(body.expiresAt)) throw invalid();
  const answers: AnswerMap = {};
  if (body.answers !== undefined && body.answers !== null) {
    if (!isRecord(body.answers)) throw invalid();
    for (const [id, a] of Object.entries(body.answers)) answers[id] = parseAnswer(a);
  }
  const questions = arrayOf(body.questions, parseQuestion).sort((a, b) => a.position - b.position);
  return { attemptId: body.attemptId, lessonSlug: body.lessonSlug, status: "in_progress", version: body.version, startedAt: body.startedAt, expiresAt: body.expiresAt, questions, answers };
}

export function parseAttemptResult(body: unknown): AttemptResult {
  if (!isRecord(body) || body.status !== "submitted" || !isStr(body.attemptId) || !isStr(body.submittedAt) || !isNum(body.scorePercent)
    || !isInt(body.correctCount) || !isInt(body.total) || typeof body.passed !== "boolean") throw invalid();
  return {
    attemptId: body.attemptId, status: "submitted", submittedAt: body.submittedAt, scorePercent: body.scorePercent,
    correctCount: body.correctCount, total: body.total, passed: body.passed,
    questions: arrayOf(body.questions, (q): ResultQuestion => {
      if (!isRecord(q) || !isStr(q.questionId) || typeof q.correct !== "boolean") throw invalid();
      return { questionId: q.questionId, correct: q.correct, yourAnswer: answerOrNull(q.yourAnswer), correctAnswer: answerOrNull(q.correctAnswer),
        explanationVi: strOrNull(q.explanationVi), promptVi: strOrNull(q.promptVi) };
    }),
  };
}

export function parseAttemptOrResult(body: unknown): AttemptOrResult {
  if (isRecord(body) && body.status === "submitted") return parseAttemptResult(body);
  return parseAttemptView(body);
}

function parseResultSummary(v: unknown): ResultSummary | null {
  if (v === null || v === undefined) return null;
  if (!isRecord(v) || !isStr(v.attemptId) || !isNum(v.scorePercent) || typeof v.passed !== "boolean" || !isStr(v.submittedAt)) throw invalid();
  return { attemptId: v.attemptId, scorePercent: v.scorePercent, passed: v.passed, submittedAt: v.submittedAt };
}
export function parseSummary(body: unknown): AssessmentSummary {
  if (!isRecord(body) || typeof body.hasAssessment !== "boolean") throw invalid();
  return {
    hasAssessment: body.hasAssessment, passed: body.passed === true, best: parseResultSummary(body.best), latest: parseResultSummary(body.latest),
    inProgressAttemptId: strOrNull(body.inProgressAttemptId),
  };
}
export function parseSaveResult(body: unknown): SaveResult {
  if (!isRecord(body) || !isInt(body.version) || !isStr(body.savedAt)) throw invalid();
  return { version: body.version, savedAt: body.savedAt };
}

const KIND_BY_CODE: Record<string, AssessmentErrorKind> = {
  lesson_not_unlocked: "lesson_not_unlocked", content_not_found: "content_not_found", attempt_not_found: "attempt_not_found",
  attempt_version_conflict: "version_conflict", attempt_not_in_progress: "not_in_progress", attempt_expired: "expired",
  attempt_incomplete: "incomplete", invalid_answer: "invalid_answer", assessment_unavailable: "unavailable",
};
const MESSAGES: Record<AssessmentErrorKind, string> = {
  unauthorized: "Bạn cần mở bài học trước khi làm bài kiểm tra.",
  lesson_not_unlocked: "Bạn chưa mở bài học này.",
  content_not_found: "Bài học này chưa có bài kiểm tra.",
  attempt_not_found: "Không tìm thấy bài làm này.",
  version_conflict: "Bài đã được cập nhật ở nơi khác",
  not_in_progress: "Bài làm này không còn ở trạng thái đang làm.",
  expired: "Bài làm đã hết hạn",
  incomplete: "Bạn cần trả lời tất cả các câu trước khi nộp bài.",
  invalid_answer: "Câu trả lời chưa hợp lệ.",
  unavailable: "Bài kiểm tra tạm thời chưa dùng được. Tiến độ của bạn được giữ nguyên.",
  network: "Không thể kết nối máy chủ. Vui lòng kiểm tra kết nối và thử lại.",
  cancelled: "Yêu cầu đã bị hủy.",
  invalid_response: "Máy chủ trả về dữ liệu bài kiểm tra không hợp lệ.",
  unknown: "Yêu cầu chưa thể hoàn tất. Vui lòng thử lại.",
};

function conflictAttempt(body: unknown): AttemptView | null {
  const candidates = isRecord(body) ? [body, body.attempt, body.attemptView, body.current] : [];
  for (const c of candidates) {
    if (!isRecord(c)) continue;
    try { return parseAttemptView(c); } catch { /* try next shape */ }
  }
  return null;
}

/** Maps any thrown value to a typed error. Status wins over code when the code is missing (a 409 body that is an AttemptView is a conflict). */
export function toAssessmentError(error: unknown): AssessmentError {
  if (error instanceof AssessmentError) return error;
  if (!(error instanceof ApiError)) return new AssessmentError("unknown", 0, MESSAGES.unknown);
  if (error.category === "cancelled") return new AssessmentError("cancelled", 0, MESSAGES.cancelled);
  if (error.category === "network_error" || error.category === "configuration_error") return new AssessmentError("network", 0, MESSAGES.network);
  const status = error.status;
  let kind: AssessmentErrorKind | undefined = KIND_BY_CODE[error.code];
  if (!kind) {
    if (status === 401) kind = "unauthorized";
    else if (status === 403) kind = "lesson_not_unlocked";
    else if (status === 410) kind = "expired";
    else if (status === 422) kind = "incomplete";
    else if (status === 400) kind = "invalid_answer";
    else if (status === 409 && conflictAttempt(error.body)) kind = "version_conflict";
    else kind = "unknown";
  }
  if (kind === "version_conflict") return new AssessmentError(kind, status, MESSAGES[kind], conflictAttempt(error.body));
  return new AssessmentError(kind, status, MESSAGES[kind]);
}

async function wrap<T>(run: () => Promise<unknown>, parse: (body: unknown) => T): Promise<T> {
  let body: unknown;
  try { body = await run(); } catch (error) { throw toAssessmentError(error); }
  return parse(body);
}

const lessonUrl = (slug: string) => `/api/v1/lessons/${encodeURIComponent(slug)}/assessment`;
const attemptUrl = (id: string) => `/api/v1/assessment-attempts/${encodeURIComponent(id)}`;
const write = (url: string, data: unknown, signal?: AbortSignal) => csrfMutate<unknown>("POST", url, data, signal, { retryOnCsrfFailure: true });

export const assessmentApi = {
  /** 201 new attempt or 200 resume of the in-progress one; a resumed attempt carries its saved `answers`. */
  start(lessonSlug: string, signal?: AbortSignal): Promise<AttemptView> {
    return wrap(() => write(`${lessonUrl(lessonSlug)}/attempts`, undefined, signal), parseAttemptView);
  },
  get(attemptId: string, signal?: AbortSignal): Promise<AttemptOrResult> {
    return wrap(() => apiRequest<unknown>({ url: attemptUrl(attemptId), method: "GET", signal }), parseAttemptOrResult);
  },
  save(attemptId: string, version: number, answers: AnswerMap, signal?: AbortSignal): Promise<SaveResult> {
    return wrap(() => csrfMutate<unknown>("PUT", `${attemptUrl(attemptId)}/answers`, { version, answers }, signal, { retryOnCsrfFailure: true }), parseSaveResult);
  },
  submit(attemptId: string, version: number, signal?: AbortSignal): Promise<AttemptResult> {
    return wrap(() => write(`${attemptUrl(attemptId)}/submit`, { version }, signal), parseAttemptResult);
  },
  restart(attemptId: string, version: number, signal?: AbortSignal): Promise<AttemptView> {
    return wrap(() => write(`${attemptUrl(attemptId)}/restart`, { version }, signal), parseAttemptView);
  },
  summary(lessonSlug: string, signal?: AbortSignal): Promise<AssessmentSummary> {
    return wrap(() => apiRequest<unknown>({ url: `${lessonUrl(lessonSlug)}/summary`, method: "GET", signal }), parseSummary);
  },
};

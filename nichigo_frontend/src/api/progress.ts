import { apiRequest, ApiError } from "./index";
import { csrfMutate } from "./auth";

/**
 * Typed client for the JPN-040 completion and progress contract (docs/implementation/JPN-040-progress-contract.md,
 * DELEGATED, pending PO review). Reads are plain GETs with credentials; the explicit completion is a POST with the CSRF
 * header through `csrfMutate` (idempotent, so one retry after a CSRF rejection). Every body is validated; a mismatch
 * throws a `ProgressError` of kind `invalid_response`. Contract errors become typed `ProgressError`s.
 */

export type CompletionSource = "assessment" | "explicit";

export interface LessonCompletion {
  lessonSlug: string; completed: boolean; completedAt: string | null; source: CompletionSource | null; hasAssessment: boolean;
}
export interface CompletedLesson { lessonSlug: string; completedAt: string; source: CompletionSource; bestScorePercent: number | null }
export interface RecentLesson { lessonSlug: string; lastOpenedAt: string; completed: boolean }
export interface InProgressAssessment { lessonSlug: string; attemptId: string; answeredCount: number; total: number; expiresAt: string }
export interface ProgressSnapshot {
  completedLessons: CompletedLesson[]; recentLessons: RecentLesson[]; inProgressAssessments: InProgressAssessment[];
}

export type ProgressErrorKind =
  | "unauthorized" | "lesson_not_unlocked" | "content_not_found" | "requires_assessment"
  | "network" | "cancelled" | "invalid_response" | "unknown";

export class ProgressError extends Error {
  constructor(public readonly kind: ProgressErrorKind, public readonly status: number, message: string) {
    super(message);
    this.name = "ProgressError";
  }
}

const MESSAGES: Record<ProgressErrorKind, string> = {
  unauthorized: "Bạn cần mở bài học trước.",
  lesson_not_unlocked: "Bạn chưa mở bài học này.",
  content_not_found: "Không tìm thấy bài học này.",
  requires_assessment: "Bài này cần đạt bài kiểm tra để hoàn thành.",
  network: "Không thể kết nối máy chủ. Vui lòng kiểm tra kết nối và thử lại.",
  cancelled: "Yêu cầu đã bị hủy.",
  invalid_response: "Máy chủ trả về dữ liệu tiến độ không hợp lệ.",
  unknown: "Yêu cầu chưa thể hoàn tất. Vui lòng thử lại.",
};

const invalid = () => new ProgressError("invalid_response", 200, MESSAGES.invalid_response);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string" && v !== "";
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const arrayOf = <T,>(v: unknown, parse: (x: unknown) => T): T[] => {
  if (!Array.isArray(v)) throw invalid();
  return v.map(parse);
};
const source = (v: unknown): CompletionSource => {
  if (v !== "assessment" && v !== "explicit") throw invalid();
  return v;
};

export function parseLessonCompletion(body: unknown): LessonCompletion {
  if (!isRecord(body) || !isStr(body.lessonSlug) || typeof body.completed !== "boolean" || typeof body.hasAssessment !== "boolean") throw invalid();
  if (body.completed) {
    if (!isStr(body.completedAt)) throw invalid();
    return { lessonSlug: body.lessonSlug, completed: true, completedAt: body.completedAt, source: source(body.source), hasAssessment: body.hasAssessment };
  }
  return { lessonSlug: body.lessonSlug, completed: false, completedAt: null, source: null, hasAssessment: body.hasAssessment };
}

/** The POST body carries no `hasAssessment`: an explicit completion only exists for a Lesson without one. */
export function parseCompletionResult(body: unknown): LessonCompletion {
  if (!isRecord(body) || !isStr(body.lessonSlug) || body.completed !== true || !isStr(body.completedAt) || body.source !== "explicit") throw invalid();
  return { lessonSlug: body.lessonSlug, completed: true, completedAt: body.completedAt, source: "explicit", hasAssessment: false };
}

export function parseProgress(body: unknown): ProgressSnapshot {
  if (!isRecord(body)) throw invalid();
  return {
    completedLessons: arrayOf(body.completedLessons, (c): CompletedLesson => {
      if (!isRecord(c) || !isStr(c.lessonSlug) || !isStr(c.completedAt)) throw invalid();
      const best = c.bestScorePercent;
      if (best !== null && best !== undefined && !isNum(best)) throw invalid();
      return { lessonSlug: c.lessonSlug, completedAt: c.completedAt, source: source(c.source), bestScorePercent: best ?? null };
    }),
    recentLessons: arrayOf(body.recentLessons, (r): RecentLesson => {
      if (!isRecord(r) || !isStr(r.lessonSlug) || !isStr(r.lastOpenedAt) || typeof r.completed !== "boolean") throw invalid();
      return { lessonSlug: r.lessonSlug, lastOpenedAt: r.lastOpenedAt, completed: r.completed };
    }),
    inProgressAssessments: arrayOf(body.inProgressAssessments, (a): InProgressAssessment => {
      if (!isRecord(a) || !isStr(a.lessonSlug) || !isStr(a.attemptId) || !isInt(a.answeredCount) || !isInt(a.total) || !isStr(a.expiresAt)) throw invalid();
      return { lessonSlug: a.lessonSlug, attemptId: a.attemptId, answeredCount: a.answeredCount, total: a.total, expiresAt: a.expiresAt };
    }),
  };
}

const KIND_BY_CODE: Record<string, ProgressErrorKind> = {
  completion_requires_assessment: "requires_assessment", lesson_not_unlocked: "lesson_not_unlocked", content_not_found: "content_not_found",
};

/** Maps any thrown value to a typed error; the contract error code wins over the HTTP status. */
export function toProgressError(error: unknown): ProgressError {
  if (error instanceof ProgressError) return error;
  if (!(error instanceof ApiError)) return new ProgressError("unknown", 0, MESSAGES.unknown);
  if (error.category === "cancelled") return new ProgressError("cancelled", 0, MESSAGES.cancelled);
  if (error.category === "network_error" || error.category === "configuration_error") return new ProgressError("network", 0, MESSAGES.network);
  let kind: ProgressErrorKind | undefined = KIND_BY_CODE[error.code];
  if (!kind) {
    if (error.status === 401) kind = "unauthorized";
    else if (error.status === 403) kind = "lesson_not_unlocked";
    else if (error.status === 404) kind = "content_not_found";
    else kind = "unknown";
  }
  return new ProgressError(kind, error.status, MESSAGES[kind]);
}

async function wrap<T>(run: () => Promise<unknown>, parse: (body: unknown) => T): Promise<T> {
  let body: unknown;
  try { body = await run(); } catch (error) { throw toProgressError(error); }
  return parse(body);
}

const completionUrl = (slug: string) => `/api/v1/lessons/${encodeURIComponent(slug)}/completion`;

export const progressApi = {
  /** Explicit "Hoàn thành bài"; repeating returns the original row. `409 completion_requires_assessment` for a Lesson with an Assessment. */
  complete(lessonSlug: string, signal?: AbortSignal): Promise<LessonCompletion> {
    return wrap(() => csrfMutate<unknown>("POST", completionUrl(lessonSlug), undefined, signal, { retryOnCsrfFailure: true }), parseCompletionResult);
  },
  completion(lessonSlug: string, signal?: AbortSignal): Promise<LessonCompletion> {
    return wrap(() => apiRequest<unknown>({ url: completionUrl(lessonSlug), method: "GET", signal }), parseLessonCompletion);
  },
  /** `401` (`unauthorized`) when there is neither a User nor a Guest. */
  progress(signal?: AbortSignal): Promise<ProgressSnapshot> {
    return wrap(() => apiRequest<unknown>({ url: "/api/v1/progress", method: "GET", signal }), parseProgress);
  },
};

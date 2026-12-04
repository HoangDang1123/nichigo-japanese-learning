import { ApiError } from "../../api";
import type { PathDto } from "../../api/learning-path";
import { AssessmentError, toAssessmentError, type AttemptOrResult, type AttemptResult, type AttemptView, type PublicQuestion } from "../../api/assessment";
import { LOAD_ERROR_MESSAGE } from "../learning-path/learning-path-data";
import { findNav, type LessonNav } from "../learning-path/lesson-reader-data";

/** Load states of the Assessment route (JPN-032 FE). Framework-free so the transitions are testable. */
export type ScreenState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "not-found"; message: string }
  | { status: "locked"; nav: LessonNav }
  | { status: "unavailable"; nav: LessonNav }
  | { status: "expired"; nav: LessonNav }
  | { status: "attempt"; nav: LessonNav; attempt: AttemptView; resumePrompt: boolean }
  | { status: "result"; nav: LessonNav; result: AttemptResult; questions: PublicQuestion[] | null };

export const SCREEN_LOADING: ScreenState = { status: "loading" };
export const NO_ASSESSMENT_MESSAGE = "Bài học này chưa có bài kiểm tra hoặc bài học không tồn tại.";

export interface ScreenDeps {
  path: (slug: string, signal?: AbortSignal) => Promise<PathDto>;
  start: (lessonSlug: string, signal?: AbortSignal) => Promise<AttemptView>;
  get: (attemptId: string, signal?: AbortSignal) => Promise<AttemptOrResult>;
  /** Question snapshot stored on this device for a submitted attempt, if any. */
  questionsFor: (attemptId: string) => PublicQuestion[] | null;
}

const isCancelled = (e: unknown) => (e instanceof ApiError && e.category === "cancelled") || (e instanceof AssessmentError && e.kind === "cancelled");

/** Maps an assessment error to a screen state; cancelled requests are rethrown so a stale load never writes state. */
export function stateForError(error: AssessmentError, nav: LessonNav): ScreenState {
  switch (error.kind) {
    case "unauthorized": case "lesson_not_unlocked": return { status: "locked", nav };
    case "content_not_found": return { status: "not-found", message: NO_ASSESSMENT_MESSAGE };
    case "unavailable": return { status: "unavailable", nav };
    case "expired": return { status: "expired", nav };
    case "cancelled": throw error;
    default: return { status: "error", message: error.kind === "network" ? error.message : "Không thể tải bài kiểm tra. Vui lòng thử lại." };
  }
}

export async function loadScreen(deps: ScreenDeps, pathSlug: string, placementId: string, attemptId: string | null, signal?: AbortSignal): Promise<ScreenState> {
  let path: PathDto;
  try { path = await deps.path(pathSlug, signal); } catch (e) {
    if (isCancelled(e)) throw e;
    if (e instanceof ApiError && e.status === 404) return { status: "not-found", message: "Không tìm thấy bài học." };
    return { status: "error", message: LOAD_ERROR_MESSAGE };
  }
  const nav = findNav(path, placementId);
  if (!nav) return { status: "not-found", message: "Không tìm thấy bài học." };
  try {
    if (attemptId) {
      try {
        const found = await deps.get(attemptId, signal);
        if (found.status === "submitted") return { status: "result", nav, result: found, questions: deps.questionsFor(found.attemptId) };
        return { status: "attempt", nav, attempt: found, resumePrompt: false };
      } catch (e) {
        // Unknown (or another actor's) attempt: fall through to a normal start.
        if (!(toAssessmentError(e).kind === "attempt_not_found")) throw e;
      }
    }
    const attempt = await deps.start(nav.lesson.slug, signal);
    return { status: "attempt", nav, attempt, resumePrompt: Object.keys(attempt.answers).length > 0 };
  } catch (e) {
    return stateForError(toAssessmentError(e), nav);
  }
}

import { ApiError } from "../../api";
import type { PathDto } from "../../api/learning-path";
import { PracticeError, toPracticeError, type PracticeSet } from "../../api/practice";
import { LOAD_ERROR_MESSAGE } from "../learning-path/learning-path-data";
import { findNav, type LessonNav } from "../learning-path/lesson-reader-data";

/** Load states of the Practice route. Framework-free so the transitions are testable. */
export type PracticeScreenState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "not-found"; message: string }
  /** The Lesson exists but has no Practice (404 content_not_found or an empty bank). */
  | { status: "empty"; nav: LessonNav }
  | { status: "locked"; nav: LessonNav }
  | { status: "unavailable"; nav: LessonNav }
  | { status: "ready"; nav: LessonNav; set: PracticeSet };

export const PRACTICE_LOADING: PracticeScreenState = { status: "loading" };

export interface PracticeDeps {
  path: (slug: string, signal?: AbortSignal) => Promise<PathDto>;
  practice: (lessonSlug: string, signal?: AbortSignal) => Promise<PracticeSet>;
}

const isCancelled = (e: unknown) => (e instanceof ApiError && e.category === "cancelled") || (e instanceof PracticeError && e.kind === "cancelled");

export async function loadPractice(deps: PracticeDeps, pathSlug: string, placementId: string, signal?: AbortSignal): Promise<PracticeScreenState> {
  let path: PathDto;
  try { path = await deps.path(pathSlug, signal); } catch (e) {
    if (isCancelled(e)) throw e;
    if (e instanceof ApiError && e.status === 404) return { status: "not-found", message: "Không tìm thấy bài học." };
    return { status: "error", message: LOAD_ERROR_MESSAGE };
  }
  const nav = findNav(path, placementId);
  if (!nav) return { status: "not-found", message: "Không tìm thấy bài học." };
  try {
    const set = await deps.practice(nav.lesson.slug, signal);
    return set.questions.length === 0 ? { status: "empty", nav } : { status: "ready", nav, set };
  } catch (raw) {
    const error = toPracticeError(raw);
    switch (error.kind) {
      case "cancelled": throw error;
      case "unauthorized": case "lesson_not_unlocked": return { status: "locked", nav };
      case "content_not_found": return { status: "empty", nav };
      case "unavailable": return { status: "unavailable", nav };
      default: return { status: "error", message: error.kind === "network" ? error.message : "Không thể tải phần luyện tập. Vui lòng thử lại." };
    }
  }
}

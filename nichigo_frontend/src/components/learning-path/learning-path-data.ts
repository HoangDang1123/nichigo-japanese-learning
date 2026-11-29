import { ApiError } from "../../api";
import type {
  LessonAccessDto, LessonSummaryDto, LessonUnlockDto, PathDto, PathListDto,
} from "../../api/learning-path";
import type { GuestQuotaDto } from "../../api/guest";

/**
 * Framework-free logic of the Learning Path screens (JPN-030) and the Lesson reader (JPN-031 basic). Stations are
 * published Chapters: no progress backend exists, so nothing here is "completed", "current" or otherwise inferred.
 */

export const FALLBACK_DAILY_LIMIT = 2;
export const NO_GUEST_QUOTA_TEXT = `Mỗi ngày mở được ${FALLBACK_DAILY_LIMIT} bài mới`;
export const MORE_CHAPTERS_NOTE = "Các chương sau sẽ có dần";
export const START_LABEL = "Bắt đầu học";
export const CONTINUE_LABEL = "Đã mở · Học tiếp";
export const LOAD_ERROR_MESSAGE = "Không thể tải lộ trình học. Vui lòng kiểm tra kết nối và thử lại.";
export const UNLOCK_ERROR_MESSAGE = "Chưa mở được bài học. Vui lòng thử lại.";

export const quotaLeftText = (remaining: number) => `Còn ${remaining} lượt mở bài mới hôm nay`;
export const quotaExceededMessage = (dailyLimit: number = FALLBACK_DAILY_LIMIT) =>
  `Hôm nay bạn đã mở ${dailyLimit} bài mới. Quay lại sau 0:00 hoặc đăng ký để học không giới hạn.`;

export interface Station {
  id: string;
  number: number;
  title: string;
  description: string | null;
  stageTitle: string;
  lessons: LessonSummaryDto[];
}

const byPosition = <T extends { position: number }>(a: T, b: T) => a.position - b.position;

/** One station per published Chapter, in Stage then Chapter order; lessons in placement order. */
export function stationsOf(path: PathDto): Station[] {
  const stations: Station[] = [];
  for (const stage of [...path.stages].sort(byPosition)) {
    for (const chapter of [...stage.chapters].sort(byPosition)) {
      stations.push({
        id: chapter.id, number: stations.length + 1, title: chapter.title, description: chapter.description,
        stageTitle: stage.title, lessons: [...chapter.lessons].sort(byPosition),
      });
    }
  }
  return stations;
}

export type PathLoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "empty" }
  | { status: "success"; path: PathDto; stations: Station[] };

export const PATH_LOADING: PathLoadState = { status: "loading" };

export interface PathLoadDeps {
  list: (signal?: AbortSignal) => Promise<PathListDto>;
  path: (slug: string, signal?: AbortSignal) => Promise<PathDto>;
}

/** GET /learning-paths, then the first path's detail. No published path is an honest empty state, never a fake path. */
export async function loadPath(deps: PathLoadDeps, signal?: AbortSignal): Promise<PathLoadState> {
  try {
    const list = await deps.list(signal);
    if (list.paths.length === 0) return { status: "empty" };
    const path = await deps.path(list.paths[0].slug, signal);
    return { status: "success", path, stations: stationsOf(path) };
  } catch (error) {
    if (error instanceof ApiError && error.category === "cancelled") throw error;
    if (error instanceof ApiError && error.status === 404) return { status: "empty" };
    return { status: "error", message: LOAD_ERROR_MESSAGE };
  }
}

/** `unknown`: not requested yet (no actor to ask). Both `locked` and `unknown` offer "Bắt đầu học". */
export type LessonAccessView = "unlocked" | "locked" | "unknown";
export type AccessMap = Readonly<Record<string, LessonAccessView>>;

export interface AccessLoadResult { access: AccessMap; failed: boolean }

export interface AccessDeps {
  access: (pathSlug: string, placementId: string, signal?: AbortSignal) => Promise<LessonAccessDto>;
}

/**
 * Reads the access of each lesson of one chapter. A 401 means "no usable actor": that lesson is locked. Any other
 * failure also shows the safe "Bắt đầu học" (unlock is idempotent, an unlocked lesson costs nothing) and sets `failed`.
 */
export async function loadAccess(deps: AccessDeps, pathSlug: string, lessons: readonly Pick<LessonSummaryDto, "placementId">[], signal?: AbortSignal): Promise<AccessLoadResult> {
  const settled = await Promise.allSettled(lessons.map((lesson) => deps.access(pathSlug, lesson.placementId, signal)));
  const access: Record<string, LessonAccessView> = {};
  let failed = false;
  settled.forEach((result, index) => {
    const id = lessons[index].placementId;
    if (result.status === "fulfilled") { access[id] = result.value.accessStatus; return; }
    access[id] = "locked";
    const reason: unknown = result.reason;
    if (reason instanceof ApiError && reason.category === "cancelled") throw reason;
    if (!(reason instanceof ApiError && reason.status === 401)) failed = true;
  });
  return { access, failed };
}

export type StartOutcome =
  | { status: "unlocked"; result: LessonUnlockDto | null }
  | { status: "quota-exceeded" }
  | { status: "error"; message: string };

export interface StartDeps {
  /** Signed-in user: calls directly. Anonymous visitor: creates the Guest lazily first (once), then runs. */
  run: <T>(operation: () => Promise<T>) => Promise<T>;
  unlock: (pathSlug: string, placementId: string) => Promise<LessonUnlockDto>;
  isUser: boolean;
}

/** "Bắt đầu học": signed-in users have no unlock step; a Guest unlock spends at most one daily allowance. */
export async function startLesson(deps: StartDeps, pathSlug: string, placementId: string): Promise<StartOutcome> {
  if (deps.isUser) return { status: "unlocked", result: null };
  try {
    const result = await deps.run(() => deps.unlock(pathSlug, placementId));
    return { status: "unlocked", result };
  } catch (error) {
    if (error instanceof ApiError && error.status === 403 && error.code === "guest_unlock_quota_exceeded") return { status: "quota-exceeded" };
    if (error instanceof ApiError && error.status === 409 && error.code === "actor_conflict") return { status: "unlocked", result: null };
    return { status: "error", message: UNLOCK_ERROR_MESSAGE };
  }
}

export function readerHref(pathSlug: string, placementId: string): string {
  return `/learn/${encodeURIComponent(pathSlug)}/${encodeURIComponent(placementId)}`;
}

/** Unlock numbers: only a real quota is ever shown. */
export function quotaLine(quota: GuestQuotaDto | null, isUser: boolean): string | null {
  if (isUser) return null;
  return quota ? quotaLeftText(quota.remaining) : NO_GUEST_QUOTA_TEXT;
}

/** Quota exhausted AND something still locked: already unlocked lessons stay open. */
export function showQuotaExceeded(quota: GuestQuotaDto | null, anyLocked: boolean, isUser: boolean): boolean {
  return !isUser && quota !== null && quota.remaining === 0 && anyLocked;
}

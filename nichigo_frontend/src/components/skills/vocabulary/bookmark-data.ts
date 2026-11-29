/**
 * bookmark-data.ts: Vocabulary bookmark logic (JPN-011 FE integration), framework-free so it can be tested without a DOM.
 *
 * Saved state lives on the server (`/skills/bookmarks`); the browser only mirrors it. Saving is optimistic and always rolls
 * back on error. The Guest is created lazily by `deps.run` (right before the first save), never while only viewing.
 */
import { ApiError } from "../../../api";
import type { BookmarkMutationDto, BookmarkStatusDto, BookmarkSummaryDto } from "../../../api/guest";
import { isGuestIdentityLost } from "../../../api/guest";

export const BOOKMARK_LIMIT_MESSAGE = "Bạn đã lưu tối đa 20 từ. Bỏ lưu bớt hoặc đăng ký để lưu không giới hạn.";

export interface BookmarkDeps {
  api: {
    status(itemId: string, signal?: AbortSignal): Promise<BookmarkStatusDto>;
    save(itemId: string, signal?: AbortSignal): Promise<BookmarkMutationDto>;
    remove(itemId: string, signal?: AbortSignal): Promise<BookmarkMutationDto>;
  };
  /** Signed-in user: calls `operation` directly. Anonymous: creates the Guest first (once) and retries once on a lost identity. */
  run: <T>(operation: () => Promise<T>) => Promise<T>;
  setSummary: (summary: BookmarkSummaryDto) => void;
  markLost: () => void;
}

export interface BookmarkNotice { kind: "status" | "error"; text: string }
export interface BookmarkState { phase: "loading" | "ready"; saved: boolean; busy: boolean; notice: BookmarkNotice | null }
export const INITIAL_BOOKMARK_STATE: BookmarkState = { phase: "loading", saved: false, busy: false, notice: null };

export type BookmarkAction =
  | { type: "reset" }
  | { type: "loaded"; saved: boolean }
  | { type: "toggling" }
  | { type: "toggled"; saved: boolean; text: string }
  | { type: "failed"; saved: boolean; text: string };

export function bookmarkReducer(state: BookmarkState, action: BookmarkAction): BookmarkState {
  switch (action.type) {
    case "reset": return INITIAL_BOOKMARK_STATE;
    case "loaded": return { phase: "ready", saved: action.saved, busy: false, notice: null };
    case "toggling": return state.busy ? state : { ...state, saved: !state.saved, busy: true, notice: null };
    case "toggled": return { phase: "ready", saved: action.saved, busy: false, notice: { kind: "status", text: action.text } };
    case "failed": return { phase: "ready", saved: action.saved, busy: false, notice: { kind: "error", text: action.text } };
  }
}

export function bookmarkErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "guest_bookmark_limit_reached") return BOOKMARK_LIMIT_MESSAGE;
    if (error.code === "content_not_found") return "Từ này không còn khả dụng để lưu.";
    if (error.category === "network_error" || error.category === "configuration_error") return "Không thể kết nối máy chủ. Vui lòng kiểm tra kết nối và thử lại.";
    if (error.status === 403) return "Phiên bảo mật đã thay đổi. Vui lòng thử lại thao tác.";
    if (error.status === 503) return "Chưa thể cập nhật từ đã lưu lúc này. Vui lòng thử lại sau.";
  }
  return "Không thể cập nhật từ đã lưu. Vui lòng thử lại.";
}

/** Initial saved state of one Item. A lost Guest is "not saved" (no error UI). Only call when a Guest exists or the user is signed in. */
export async function loadBookmarked(deps: BookmarkDeps, itemId: string, signal?: AbortSignal): Promise<boolean> {
  try {
    const status = await deps.api.status(itemId, signal);
    deps.setSummary(status.summary);
    return status.saved;
  } catch (error) {
    if (isGuestIdentityLost(error)) { deps.markLost(); return false; }
    throw error;
  }
}

/** Optimistic toggle with rollback. `current` is the saved state before the click. */
export async function toggleBookmark(
  deps: BookmarkDeps, itemId: string, surface: string, current: boolean, dispatch: (action: BookmarkAction) => void,
): Promise<void> {
  dispatch({ type: "toggling" });
  try {
    const result = await deps.run(() => (current ? deps.api.remove(itemId) : deps.api.save(itemId)));
    deps.setSummary(result.summary);
    dispatch({ type: "toggled", saved: result.saved, text: result.saved ? `Đã lưu từ ${surface}.` : `Đã bỏ lưu từ ${surface}.` });
  } catch (error) {
    dispatch({ type: "failed", saved: current, text: bookmarkErrorMessage(error) });
  }
}

/** Text for a count header: users have no limit. */
export function savedCountText(summary: BookmarkSummaryDto): string {
  return summary.maxSaved === null ? `${summary.savedCount} từ` : `${summary.savedCount} / ${summary.maxSaved} từ`;
}

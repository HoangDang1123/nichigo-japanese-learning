/**
 * saved-data.ts: state machine and loaders of the real Saved page (JPN-011 FE integration), framework-free.
 *
 * Source: GET /skills/bookmarks (keyset `after`). Unavailable entries are kept and can still be unsaved. The header count
 * comes from the server `summary` (whole saved set), never from the loaded rows.
 */
import { ApiError } from "../../../api";
import { isGuestIdentityLost, type BookmarkSummaryDto, type SavedEntryDto, type SavedPageDto } from "../../../api/guest";
import { bookmarkErrorMessage, type BookmarkDeps } from "./bookmark-data";

export const SAVED_PAGE_SIZE = 20;
export const UNAVAILABLE_TEXT = "Nội dung không còn khả dụng";

export interface SavedRow {
  itemId: string;
  available: boolean;
  /** Canonical kind of an available Item (vocabulary, kanji, ...); null for an unavailable entry. */
  kind: string | null;
  surface: string | null;
  meaningVi: string | null;
}

export interface SavedNotice { kind: "status" | "error"; text: string }
export interface SavedListState {
  status: "loading" | "ready" | "error";
  rows: SavedRow[];
  nextCursor: string | null;
  summary: BookmarkSummaryDto | null;
  loadingMore: boolean;
  moreError: string | null;
  error: string | null;
  /** Item ids with an unsave request in flight. */
  pending: string[];
  notice: SavedNotice | null;
}
export const INITIAL_SAVED_STATE: SavedListState = {
  status: "loading", rows: [], nextCursor: null, summary: null, loadingMore: false, moreError: null, error: null, pending: [], notice: null,
};

export type SavedAction =
  | { type: "reload" }
  | { type: "noGuest" }
  | { type: "more" }
  | { type: "loaded"; append: boolean; page: SavedPageDto }
  | { type: "failed"; append: boolean; message: string }
  | { type: "removing"; itemId: string }
  | { type: "removed"; itemId: string; summary: BookmarkSummaryDto; text: string }
  | { type: "removeFailed"; itemId: string; text: string };

const text = (value: string): string | null => (value.trim() !== "" ? value : null);

export function toSavedRow(entry: SavedEntryDto): SavedRow {
  if (entry.availability === "unavailable") return { itemId: entry.itemId, available: false, kind: null, surface: null, meaningVi: null };
  return {
    itemId: entry.itemId, available: true, kind: entry.item.kind,
    surface: text(entry.item.displayTextJa), meaningVi: text(entry.item.displayTextVi),
  };
}

function mergeRows(existing: SavedRow[], incoming: SavedRow[]): SavedRow[] {
  const seen = new Set(existing.map((r) => r.itemId));
  return [...existing, ...incoming.filter((r) => !seen.has(r.itemId) && seen.add(r.itemId))];
}

export function savedReducer(state: SavedListState, action: SavedAction): SavedListState {
  switch (action.type) {
    case "reload": return INITIAL_SAVED_STATE;
    // No Guest exists yet: an honest empty list, nothing was requested.
    case "noGuest": return { ...INITIAL_SAVED_STATE, status: "ready" };
    case "more":
      if (state.status !== "ready" || state.loadingMore || state.nextCursor === null) return state;
      return { ...state, loadingMore: true, moreError: null };
    case "loaded": {
      const incoming = action.page.items.map(toSavedRow);
      return {
        ...state, status: "ready", rows: action.append ? mergeRows(state.rows, incoming) : mergeRows([], incoming),
        nextCursor: action.page.nextCursor, summary: action.page.summary, loadingMore: false, moreError: null, error: null,
      };
    }
    case "failed":
      return action.append
        ? { ...state, loadingMore: false, moreError: action.message }
        : { ...state, status: "error", rows: [], nextCursor: null, loadingMore: false, error: action.message };
    case "removing":
      return state.pending.includes(action.itemId) ? state : { ...state, pending: [...state.pending, action.itemId], notice: null };
    case "removed":
      return {
        ...state, rows: state.rows.filter((r) => r.itemId !== action.itemId), summary: action.summary,
        pending: state.pending.filter((id) => id !== action.itemId), notice: { kind: "status", text: action.text },
      };
    case "removeFailed":
      return { ...state, pending: state.pending.filter((id) => id !== action.itemId), notice: { kind: "error", text: action.text } };
  }
}

export function savedErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.category === "configuration_error") return "Chưa cấu hình kết nối tới máy chủ NichiGo.";
    if (error.category === "network_error") return "Không thể kết nối máy chủ. Vui lòng kiểm tra kết nối và thử lại.";
    if (error.code === "content_unavailable") return "Chưa thể tải danh sách từ đã lưu lúc này. Vui lòng thử lại sau.";
  }
  return "Không thể tải danh sách từ đã lưu. Vui lòng thử lại.";
}

/**
 * Loads one page. A lost Guest (401) is "nothing saved yet", not an error. Only call when a Guest exists or the user is signed in.
 */
export async function loadSavedPage(
  deps: BookmarkDeps & { list: (after: string | null, limit: number, signal?: AbortSignal) => Promise<SavedPageDto> },
  after: string | null, append: boolean, dispatch: (action: SavedAction) => void, signal?: AbortSignal,
): Promise<void> {
  try {
    const page = await deps.list(after, SAVED_PAGE_SIZE, signal);
    deps.setSummary(page.summary);
    dispatch({ type: "loaded", append, page });
  } catch (error) {
    if (signal?.aborted) return;
    if (isGuestIdentityLost(error)) { deps.markLost(); dispatch({ type: "noGuest" }); return; }
    dispatch({ type: "failed", append, message: savedErrorMessage(error) });
  }
}

/** Unsave by id. Does not create a Guest; the slot is freed on success and the row leaves the list. */
export async function unsaveRow(deps: BookmarkDeps, itemId: string, label: string, dispatch: (action: SavedAction) => void): Promise<void> {
  dispatch({ type: "removing", itemId });
  try {
    const result = await deps.api.remove(itemId);
    deps.setSummary(result.summary);
    dispatch({ type: "removed", itemId, summary: result.summary, text: `Đã bỏ lưu ${label}.` });
  } catch (error) {
    if (isGuestIdentityLost(error)) { deps.markLost(); dispatch({ type: "noGuest" }); return; }
    dispatch({ type: "removeFailed", itemId, text: bookmarkErrorMessage(error) });
  }
}

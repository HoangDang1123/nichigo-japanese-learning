/**
 * explore-data.ts: Vocabulary Explore (JPN-036 on JPN-033) mapping, list state machine and query builder.
 *
 * Source of truth is the public Skills Content API (GET /skills/items?type=vocabulary). The contract has no romaji,
 * topic, part of speech, examples, relations or total count, so none of those are modelled or shown for real items.
 * Pure TypeScript (no React) so the state machine can be tested without a DOM.
 */
import { ApiError } from "../../../api";
import type { SkillContentDto, SkillContentPageDto, SkillItemsQuery } from "../../../api/skills";

export const EXPLORE_PAGE_SIZE = 20;

export interface ExploreEntry {
  /** Canonical Item UUID for real items; `demo-vocab-...` for the dev-only demo fallback. */
  id: string;
  surface: string;
  /** Null when absent or identical to the surface (nothing to add). */
  reading: string | null;
  meaningVi: string | null;
  /** Public `usageNoteVi`; null hides the "Cách dùng" section. */
  usageNoteVi: string | null;
}

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value : null);

/**
 * Maps one API Item. Returns null for another kind or when no surface exists, so a foreign or malformed Item is never
 * rendered. Meaning falls back from `glossVi` to `displayTextVi`; surface from `surface` to `displayTextJa`.
 */
export function toExploreEntry(dto: SkillContentDto): ExploreEntry | null {
  if (dto.kind !== "vocabulary") return null;
  const surface = text(dto.payload?.surface) ?? text(dto.displayTextJa);
  if (!surface) return null;
  const reading = text(dto.payload?.reading);
  return {
    id: dto.id,
    surface,
    reading: reading !== null && reading !== surface ? reading : null,
    meaningVi: text(dto.payload?.glossVi) ?? text(dto.displayTextVi),
    usageNoteVi: text(dto.payload?.usageNoteVi),
  };
}

export interface ExploreListState {
  /** Increments with every new search; results with another seq belong to a superseded request and are ignored. */
  seq: number;
  /** Submitted search text sent to the API ("" = no search). */
  query: string;
  status: "loading" | "ready" | "error";
  items: ExploreEntry[];
  /** Opaque cursor for the next page; valid only for `query`. */
  nextCursor: string | null;
  loadingMore: boolean;
  /** Error while appending a page; loaded items stay visible. */
  moreError: string | null;
  /** Error of the initial page for the current query. */
  error: string | null;
}

export type ExploreListAction =
  | { type: "search"; seq: number; query: string }
  | { type: "more"; seq: number }
  | { type: "loaded"; seq: number; append: boolean; page: SkillContentPageDto }
  | { type: "failed"; seq: number; append: boolean; message: string };

export const INITIAL_EXPLORE_STATE: ExploreListState = {
  seq: 0, query: "", status: "loading", items: [], nextCursor: null, loadingMore: false, moreError: null, error: null,
};

/** Appends entries, skipping ids already present (a cursor boundary must never show the same word twice). */
export function mergeEntries(existing: ExploreEntry[], incoming: ExploreEntry[]): ExploreEntry[] {
  const seen = new Set(existing.map((e) => e.id));
  const merged = existing.slice();
  for (const entry of incoming) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    merged.push(entry);
  }
  return merged;
}

export function pageEntries(page: SkillContentPageDto): ExploreEntry[] {
  return (page.items ?? []).map(toExploreEntry).filter((e): e is ExploreEntry => e !== null);
}

export function exploreReducer(state: ExploreListState, action: ExploreListAction): ExploreListState {
  if (action.type === "search") return { ...INITIAL_EXPLORE_STATE, seq: action.seq, query: action.query };
  if (action.seq !== state.seq) return state; // out-of-order or cancelled request
  switch (action.type) {
    case "more":
      if (state.status !== "ready" || state.loadingMore || state.nextCursor === null) return state;
      return { ...state, loadingMore: true, moreError: null };
    case "loaded": {
      const incoming = pageEntries(action.page);
      return {
        ...state,
        status: "ready",
        items: action.append ? mergeEntries(state.items, incoming) : mergeEntries([], incoming),
        nextCursor: action.page.nextCursor ?? null,
        loadingMore: false, moreError: null, error: null,
      };
    }
    case "failed":
      return action.append
        ? { ...state, loadingMore: false, moreError: action.message }
        : { ...state, status: "error", items: [], nextCursor: null, loadingMore: false, error: action.message };
  }
}

/** Query for one page. `q` is sent exactly as submitted (only a blank search is omitted); the cursor is untouched. */
export function exploreQuery(search: string, after: string | null): SkillItemsQuery {
  return { type: "vocabulary", ...(search !== "" ? { q: search } : {}), limit: EXPLORE_PAGE_SIZE, ...(after !== null ? { after } : {}) };
}

/**
 * Honest result count: the API has no total, so a complete list (no next cursor) is stated as the published count
 * and a partial one only as "loaded so far".
 */
export function summaryText(count: number, hasMore: boolean, searching: boolean): string {
  const noun = searching ? "từ phù hợp" : "từ đã xuất bản";
  return hasMore ? `Đã tải ${count} ${noun} · còn nội dung khác` : `${count} ${noun}`;
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.category === "configuration_error") return "Chưa cấu hình kết nối tới máy chủ NichiGo.";
    return error.message;
  }
  return "Không thể tải từ vựng. Vui lòng thử lại.";
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** `?item=` value to open in Explore: only a canonical Item UUID is accepted; anything else is ignored. */
export function parseFocusId(value: string | null): string | null {
  return value !== null && UUID_PATTERN.test(value) ? value : null;
}
/** Explore with one word's detail opened (used by Saved rows). */
export function exploreItemHref(itemId: string): string {
  return `/skills/vocabulary/explore?item=${encodeURIComponent(itemId)}`;
}

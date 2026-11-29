import { apiRequest, ApiError } from "./index";
import { csrfMutate } from "./auth";

/**
 * Typed clients for the JPN-011 Guest foundation (approved contract: docs/implementation/JPN-011-guest-foundation-contract.md).
 * Identity is the HttpOnly `NICHIGO_GUEST` cookie only: no Guest ID is ever read, stored or sent. Every state-changing
 * call carries the session-bound CSRF header through `csrfMutate`. Response bodies are validated; a body that does not
 * match the contract throws `ApiError` with code `invalid_response`.
 */

/** These calls are idempotent: after a CSRF rejection the client fetches a fresh token and retries exactly once. */
const RETRY_CSRF = { retryOnCsrfFailure: true } as const;

export interface GuestQuotaDto {
  localDate: string;
  timeZone: string;
  dailyLimit: number;
  used: number;
  remaining: number;
  resetsAt: string;
}
/** `maxSaved`/`remaining` are null for a signed-in user (no product limit), never a fabricated number. */
export interface BookmarkSummaryDto { savedCount: number; maxSaved: number | null; remaining: number | null }
export interface BookmarkMutationDto { itemId: string; saved: boolean; summary: BookmarkSummaryDto }
export type BookmarkAvailability = "available" | "unavailable";
export interface BookmarkStatusDto { itemId: string; saved: boolean; availability: BookmarkAvailability | null; summary: BookmarkSummaryDto }
export interface SavedItemDto { id: string; key: string; revision: number; kind: string; displayTextJa: string; displayTextVi: string }
export type SavedEntryDto =
  | { itemId: string; saved: true; availability: "available"; item: SavedItemDto }
  | { itemId: string; saved: true; availability: "unavailable" };
export interface SavedPageDto { items: SavedEntryDto[]; nextCursor: string | null; summary: BookmarkSummaryDto }

const invalid = () => new ApiError("http_error", 200, "invalid_response", "Máy chủ trả về dữ liệu không hợp lệ.");
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const numOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined) return null;
  if (!isNum(v)) throw invalid();
  return v;
};

export function parseQuota(body: unknown): GuestQuotaDto {
  if (!isRecord(body) || !isStr(body.localDate) || !isStr(body.timeZone) || !isNum(body.dailyLimit)
    || !isNum(body.used) || !isNum(body.remaining) || !isStr(body.resetsAt)) throw invalid();
  return { localDate: body.localDate, timeZone: body.timeZone, dailyLimit: body.dailyLimit, used: body.used, remaining: body.remaining, resetsAt: body.resetsAt };
}
export function parseSummary(body: unknown): BookmarkSummaryDto {
  if (!isRecord(body) || !isNum(body.savedCount)) throw invalid();
  return { savedCount: body.savedCount, maxSaved: numOrNull(body.maxSaved), remaining: numOrNull(body.remaining) };
}
export function parseMutation(body: unknown): BookmarkMutationDto {
  if (!isRecord(body) || !isStr(body.itemId) || typeof body.saved !== "boolean") throw invalid();
  return { itemId: body.itemId, saved: body.saved, summary: parseSummary(body.summary) };
}
export function parseStatus(body: unknown): BookmarkStatusDto {
  if (!isRecord(body) || !isStr(body.itemId) || typeof body.saved !== "boolean") throw invalid();
  const availability = body.availability ?? null;
  if (availability !== null && availability !== "available" && availability !== "unavailable") throw invalid();
  return { itemId: body.itemId, saved: body.saved, availability, summary: parseSummary(body.summary) };
}
function parseSavedEntry(body: unknown): SavedEntryDto {
  if (!isRecord(body) || !isStr(body.itemId)) throw invalid();
  if (body.availability === "unavailable") return { itemId: body.itemId, saved: true, availability: "unavailable" };
  const item = body.item;
  if (body.availability !== "available" || !isRecord(item) || !isStr(item.id) || !isStr(item.key) || !isNum(item.revision)
    || !isStr(item.kind) || !isStr(item.displayTextJa) || !isStr(item.displayTextVi)) throw invalid();
  return {
    itemId: body.itemId, saved: true, availability: "available",
    item: { id: item.id, key: item.key, revision: item.revision, kind: item.kind, displayTextJa: item.displayTextJa, displayTextVi: item.displayTextVi },
  };
}
export function parseSavedPage(body: unknown): SavedPageDto {
  if (!isRecord(body) || !Array.isArray(body.items)) throw invalid();
  const next = body.nextCursor;
  if (next !== null && next !== undefined && !isStr(next)) throw invalid();
  return { items: body.items.map(parseSavedEntry), nextCursor: next ?? null, summary: parseSummary(body.summary) };
}

/**
 * The server no longer recognises the Guest: `401 guest_identity_invalid` (cookie present but unknown/expired) or the
 * Actor-route `401 unauthorized` (no cookie at all). Both mean "no usable Guest"; neither is shown as an error.
 */
export function isGuestIdentityLost(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401 && (error.code === "guest_identity_invalid" || error.code === "unauthorized");
}

export const guestApi = {
  /** Detects an existing Guest without creating one. `false` = no Guest yet (401), not an error. */
  async session(signal?: AbortSignal): Promise<boolean> {
    try {
      await apiRequest<unknown>({ url: "/api/v1/guest/session", method: "GET", signal });
      return true;
    } catch (error) {
      if (isGuestIdentityLost(error)) return false;
      throw error;
    }
  },
  /** Creates the Guest (201) or restores the valid one (200). Called only right before the first stateful action. */
  async create(signal?: AbortSignal): Promise<void> {
    await csrfMutate<unknown>("POST", "/api/v1/guest/session", undefined, signal, RETRY_CSRF);
  },
  async activity(signal?: AbortSignal): Promise<void> {
    await csrfMutate<unknown>("POST", "/api/v1/guest/activity", {}, signal, RETRY_CSRF);
  },
  async quota(signal?: AbortSignal): Promise<GuestQuotaDto> {
    return parseQuota(await apiRequest<unknown>({ url: "/api/v1/guest/quota", method: "GET", signal }));
  },
};

export const bookmarksApi = {
  async summary(signal?: AbortSignal): Promise<BookmarkSummaryDto> {
    return parseSummary(await apiRequest<unknown>({ url: "/api/v1/skills/bookmarks/summary", method: "GET", signal }));
  },
  async status(itemId: string, signal?: AbortSignal): Promise<BookmarkStatusDto> {
    return parseStatus(await apiRequest<unknown>({ url: `/api/v1/skills/bookmarks/${encodeURIComponent(itemId)}`, method: "GET", signal }));
  },
  async list(after?: string | null, limit = 20, signal?: AbortSignal): Promise<SavedPageDto> {
    const params: Record<string, string | number> = { limit };
    if (after) params.after = after;
    return parseSavedPage(await apiRequest<unknown>({ url: "/api/v1/skills/bookmarks", method: "GET", params, signal }));
  },
  async save(itemId: string, signal?: AbortSignal): Promise<BookmarkMutationDto> {
    return parseMutation(await csrfMutate<unknown>("PUT", `/api/v1/skills/bookmarks/${encodeURIComponent(itemId)}`, undefined, signal, RETRY_CSRF));
  },
  async remove(itemId: string, signal?: AbortSignal): Promise<BookmarkMutationDto> {
    return parseMutation(await csrfMutate<unknown>("DELETE", `/api/v1/skills/bookmarks/${encodeURIComponent(itemId)}`, undefined, signal, RETRY_CSRF));
  },
};

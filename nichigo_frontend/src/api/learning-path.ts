import { apiRequest, ApiError } from "./index";
import { csrfMutate } from "./auth";
import { parseQuota, type GuestQuotaDto } from "./guest";

/**
 * Typed client for the public Learning Path catalog (JPN-020 `PublicContentController`) and Lesson access
 * (JPN-011 `LessonAccessController`). Path reads are anonymous GETs. The full Lesson read and the access read need an
 * actor (Guest cookie or signed-in user). `unlock` is the only write: it carries the CSRF header and, because it is
 * idempotent (an already unlocked Lesson returns `newlyUnlocked: false`), retries once after a CSRF rejection.
 * Every body is validated; a mismatch throws `ApiError` with code `invalid_response`.
 */

export interface PathSummaryDto { id: string; slug: string; title: string; revision: number }
export interface PathListDto { paths: PathSummaryDto[]; nextCursor: string | null }
export interface LessonSummaryDto {
  id: string; placementId: string; slug: string; position: number; revision: number; title: string; summary: string | null;
}
export interface ChapterDto { id: string; position: number; title: string; description: string | null; lessons: LessonSummaryDto[] }
export interface StageDto { id: string; position: number; title: string; description: string | null; chapters: ChapterDto[] }
export interface PathDto {
  id: string; slug: string; title: string; description: string | null; revision: number; stages: StageDto[];
}

export type LessonAccessStatus = "unlocked" | "locked";
/** `guestQuota` is null for a signed-in user (no product limit). */
export interface LessonAccessDto { lessonId: string; slug: string; accessStatus: LessonAccessStatus; canStart: boolean; guestQuota: GuestQuotaDto | null }
export interface LessonUnlockDto { lessonId: string; slug: string; accessStatus: LessonAccessStatus; newlyUnlocked: boolean; guestQuota: GuestQuotaDto | null }

export interface ObjectiveDto { position: number; kind: string; text: string }
export interface MediaDto { id: string; revision: number; kind: string; role: string; mimeType: string; altTextVi: string | null; transcriptVi: string | null }
export interface LessonItemContentDto {
  id: string; key: string; revision: number; kind: string;
  displayTextJa: string; displayTextVi: string;
  /** Canonical payload; only fields the reader knows are read from it, each after a type check. */
  payload: Record<string, unknown>;
  media: MediaDto[];
}
export interface LessonItemDto { id: string; position: number; content: LessonItemContentDto }
export interface SectionDto { id: string; position: number; title: string; items: LessonItemDto[] }
export interface LessonDto {
  id: string; slug: string; revision: number; title: string; summary: string | null;
  objectives: ObjectiveDto[]; sections: SectionDto[];
}

const invalid = () => new ApiError("http_error", 200, "invalid_response", "Máy chủ trả về dữ liệu lộ trình không hợp lệ.");
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
const strOrNull = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  if (!isStr(v)) throw invalid();
  return v;
};
const arrayOf = <T,>(v: unknown, parse: (x: unknown) => T): T[] => {
  if (!Array.isArray(v)) throw invalid();
  return v.map(parse);
};

export function parsePathList(body: unknown): PathListDto {
  if (!isRecord(body)) throw invalid();
  return {
    paths: arrayOf(body.paths, (p): PathSummaryDto => {
      if (!isRecord(p) || !isStr(p.id) || !isStr(p.slug) || !isStr(p.title) || !isInt(p.revision)) throw invalid();
      return { id: p.id, slug: p.slug, title: p.title, revision: p.revision };
    }),
    nextCursor: strOrNull(body.nextCursor),
  };
}

function parseLessonSummary(l: unknown): LessonSummaryDto {
  if (!isRecord(l) || !isStr(l.id) || !isStr(l.placementId) || !isStr(l.slug) || !isInt(l.position) || !isInt(l.revision) || !isStr(l.title)) throw invalid();
  return { id: l.id, placementId: l.placementId, slug: l.slug, position: l.position, revision: l.revision, title: l.title, summary: strOrNull(l.summary) };
}
function parseChapter(c: unknown): ChapterDto {
  if (!isRecord(c) || !isStr(c.id) || !isInt(c.position) || !isStr(c.title)) throw invalid();
  return { id: c.id, position: c.position, title: c.title, description: strOrNull(c.description), lessons: arrayOf(c.lessons, parseLessonSummary) };
}
function parseStage(s: unknown): StageDto {
  if (!isRecord(s) || !isStr(s.id) || !isInt(s.position) || !isStr(s.title)) throw invalid();
  return { id: s.id, position: s.position, title: s.title, description: strOrNull(s.description), chapters: arrayOf(s.chapters, parseChapter) };
}
export function parsePath(body: unknown): PathDto {
  if (!isRecord(body) || !isStr(body.id) || !isStr(body.slug) || !isStr(body.title) || !isInt(body.revision)) throw invalid();
  return { id: body.id, slug: body.slug, title: body.title, description: strOrNull(body.description), revision: body.revision, stages: arrayOf(body.stages, parseStage) };
}

function quotaOrNull(v: unknown): GuestQuotaDto | null {
  return v === null || v === undefined ? null : parseQuota(v);
}
function accessStatus(v: unknown): LessonAccessStatus {
  if (v !== "unlocked" && v !== "locked") throw invalid();
  return v;
}
export function parseAccess(body: unknown): LessonAccessDto {
  if (!isRecord(body) || !isStr(body.lessonId) || !isStr(body.slug) || typeof body.canStart !== "boolean") throw invalid();
  return { lessonId: body.lessonId, slug: body.slug, accessStatus: accessStatus(body.accessStatus), canStart: body.canStart, guestQuota: quotaOrNull(body.guestQuota) };
}
export function parseUnlock(body: unknown): LessonUnlockDto {
  if (!isRecord(body) || !isStr(body.lessonId) || !isStr(body.slug) || typeof body.newlyUnlocked !== "boolean") throw invalid();
  return { lessonId: body.lessonId, slug: body.slug, accessStatus: accessStatus(body.accessStatus), newlyUnlocked: body.newlyUnlocked, guestQuota: quotaOrNull(body.guestQuota) };
}

function parseMedia(m: unknown): MediaDto {
  if (!isRecord(m) || !isStr(m.id) || !isInt(m.revision) || !isStr(m.kind) || !isStr(m.role) || !isStr(m.mimeType)) throw invalid();
  return { id: m.id, revision: m.revision, kind: m.kind, role: m.role, mimeType: m.mimeType, altTextVi: strOrNull(m.altTextVi), transcriptVi: strOrNull(m.transcriptVi) };
}
function parseContent(c: unknown): LessonItemContentDto {
  if (!isRecord(c) || !isStr(c.id) || !isStr(c.key) || !isInt(c.revision) || !isStr(c.kind) || !isRecord(c.payload)) throw invalid();
  return {
    id: c.id, key: c.key, revision: c.revision, kind: c.kind,
    displayTextJa: strOrNull(c.displayTextJa) ?? "", displayTextVi: strOrNull(c.displayTextVi) ?? "",
    payload: c.payload, media: c.media === undefined || c.media === null ? [] : arrayOf(c.media, parseMedia),
  };
}
export function parseLesson(body: unknown): LessonDto {
  if (!isRecord(body) || !isStr(body.id) || !isStr(body.slug) || !isInt(body.revision) || !isStr(body.title)) throw invalid();
  return {
    id: body.id, slug: body.slug, revision: body.revision, title: body.title, summary: strOrNull(body.summary),
    objectives: arrayOf(body.objectives, (o): ObjectiveDto => {
      if (!isRecord(o) || !isInt(o.position) || !isStr(o.kind) || !isStr(o.text)) throw invalid();
      return { position: o.position, kind: o.kind, text: o.text };
    }),
    sections: arrayOf(body.sections, (s): SectionDto => {
      if (!isRecord(s) || !isStr(s.id) || !isInt(s.position)) throw invalid();
      return {
        id: s.id, position: s.position, title: strOrNull(s.title) ?? "",
        items: arrayOf(s.items, (i): LessonItemDto => {
          if (!isRecord(i) || !isStr(i.id) || !isInt(i.position)) throw invalid();
          return { id: i.id, position: i.position, content: parseContent(i.content) };
        }),
      };
    }),
  };
}

const placementUrl = (pathSlug: string, placementId: string) =>
  `/api/v1/learning-paths/${encodeURIComponent(pathSlug)}/placements/${encodeURIComponent(placementId)}/lesson`;

export const learningPathApi = {
  async list(signal?: AbortSignal): Promise<PathListDto> {
    return parsePathList(await apiRequest<unknown>({ url: "/api/v1/learning-paths", method: "GET", signal }));
  },
  async path(slug: string, signal?: AbortSignal): Promise<PathDto> {
    return parsePath(await apiRequest<unknown>({ url: `/api/v1/learning-paths/${encodeURIComponent(slug)}`, method: "GET", signal }));
  },
  /** Needs an actor: `401` for a visitor without Guest or session (callers treat that as "locked"). */
  async access(pathSlug: string, placementId: string, signal?: AbortSignal): Promise<LessonAccessDto> {
    return parseAccess(await apiRequest<unknown>({ url: `${placementUrl(pathSlug, placementId)}/access`, method: "GET", signal }));
  },
  async unlock(pathSlug: string, placementId: string, signal?: AbortSignal): Promise<LessonUnlockDto> {
    return parseUnlock(await csrfMutate<unknown>("POST", `${placementUrl(pathSlug, placementId)}/unlock`, undefined, signal, { retryOnCsrfFailure: true }));
  },
  /** The pinned revision. `403 lesson_not_unlocked` / `401` mean "not unlocked"; `404 content_not_found` means unavailable. */
  async lesson(pathSlug: string, placementId: string, signal?: AbortSignal): Promise<LessonDto> {
    return parseLesson(await apiRequest<unknown>({ url: placementUrl(pathSlug, placementId), method: "GET", signal }));
  },
};

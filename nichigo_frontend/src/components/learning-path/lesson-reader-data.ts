import { ApiError } from "../../api";
import type { LessonDto, LessonItemContentDto, LessonSummaryDto, PathDto } from "../../api/learning-path";
import { LOAD_ERROR_MESSAGE, stationsOf, type Station } from "./learning-path-data";

/** Framework-free logic of the basic Lesson reader (JPN-031 basic): navigation, load states and item view models. */

export const READER_ERROR_MESSAGE = "Không thể tải bài học. Vui lòng kiểm tra kết nối và thử lại.";
export const LOCKED_MESSAGE = "Bạn chưa mở bài học này. Bấm “Bắt đầu học” để mở bài.";

export interface LessonNav {
  station: Station;
  lesson: LessonSummaryDto;
  /** 1-based position inside the chapter ("Bài i/n"). */
  index: number;
  total: number;
  prev: LessonSummaryDto | null;
  next: LessonSummaryDto | null;
}

/** Locates a placement in the path (the reader only ever shows lessons of the published path). */
export function findNav(path: PathDto, placementId: string): LessonNav | null {
  for (const station of stationsOf(path)) {
    const at = station.lessons.findIndex((lesson) => lesson.placementId === placementId);
    if (at >= 0) {
      return {
        station, lesson: station.lessons[at], index: at + 1, total: station.lessons.length,
        prev: station.lessons[at - 1] ?? null, next: station.lessons[at + 1] ?? null,
      };
    }
  }
  return null;
}

export type ReaderState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "not-found" }
  | { status: "locked"; nav: LessonNav }
  | { status: "success"; nav: LessonNav; lesson: LessonDto };

export const READER_LOADING: ReaderState = { status: "loading" };

export interface ReaderDeps {
  path: (slug: string, signal?: AbortSignal) => Promise<PathDto>;
  lesson: (pathSlug: string, placementId: string, signal?: AbortSignal) => Promise<LessonDto>;
}

const isCancelled = (e: unknown) => e instanceof ApiError && e.category === "cancelled";

/**
 * Path and pinned Lesson are read together. A visitor without access gets `locked` (403 lesson_not_unlocked or 401)
 * and never any content; an unknown path or placement is `not-found`.
 */
export async function loadReader(deps: ReaderDeps, pathSlug: string, placementId: string, signal?: AbortSignal): Promise<ReaderState> {
  const [pathResult, lessonResult] = await Promise.allSettled([deps.path(pathSlug, signal), deps.lesson(pathSlug, placementId, signal)]);
  if (pathResult.status === "rejected") {
    if (isCancelled(pathResult.reason)) throw pathResult.reason;
    if (pathResult.reason instanceof ApiError && pathResult.reason.status === 404) return { status: "not-found" };
    return { status: "error", message: LOAD_ERROR_MESSAGE };
  }
  const nav = findNav(pathResult.value, placementId);
  if (!nav) return { status: "not-found" };
  if (lessonResult.status === "fulfilled") return { status: "success", nav, lesson: lessonResult.value };
  const reason: unknown = lessonResult.reason;
  if (isCancelled(reason)) throw reason;
  if (reason instanceof ApiError) {
    if (reason.status === 401 || (reason.status === 403 && reason.code === "lesson_not_unlocked")) return { status: "locked", nav };
    if (reason.status === 404) return { status: "not-found" };
  }
  return { status: "error", message: READER_ERROR_MESSAGE };
}

/* ---- Item view models: only known payload fields, each type-checked; nothing is invented. ---- */

export interface DialogueTurn { speaker: string; textJa: string; translationVi: string | null }
export type ItemView =
  | { type: "vocabulary"; surface: string; reading: string | null; meaning: string; usage: string | null }
  | { type: "dialogue"; turns: DialogueTurn[] }
  | { type: "example"; textJa: string; translationVi: string | null; note: string | null }
  | { type: "grammar"; pattern: string; explanation: string | null; usage: string | null }
  | { type: "kana"; glyph: string; reading: string | null }
  | { type: "kanji"; glyph: string; meaning: string | null; readings: string[] }
  | { type: "plain"; textJa: string; textVi: string };

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : null);
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x !== "") : []);

function plain(c: LessonItemContentDto): ItemView {
  return { type: "plain", textJa: c.displayTextJa, textVi: c.displayTextVi };
}

export function itemView(c: LessonItemContentDto): ItemView {
  const p = c.payload;
  switch (c.kind) {
    case "vocabulary": {
      const surface = str(p.surface) ?? str(c.displayTextJa);
      if (!surface) return plain(c);
      const reading = str(p.reading);
      return { type: "vocabulary", surface, reading: reading && reading !== surface ? reading : null, meaning: str(p.glossVi) ?? c.displayTextVi, usage: str(p.usageNoteVi) };
    }
    case "dialogue": {
      const turns: DialogueTurn[] = [];
      if (Array.isArray(p.turns)) {
        for (const turn of p.turns) {
          if (typeof turn !== "object" || turn === null) continue;
          const t = turn as Record<string, unknown>;
          const speaker = str(t.speaker);
          const textJa = str(t.textJa);
          if (speaker && textJa) turns.push({ speaker, textJa, translationVi: str(t.translationVi) });
        }
      }
      return turns.length ? { type: "dialogue", turns } : plain(c);
    }
    case "example": {
      const textJa = str(p.textJa) ?? str(c.displayTextJa);
      return textJa ? { type: "example", textJa, translationVi: str(p.translationVi) ?? str(c.displayTextVi), note: str(p.annotationVi) } : plain(c);
    }
    case "grammar": {
      const pattern = str(p.pattern) ?? str(c.displayTextJa);
      return pattern ? { type: "grammar", pattern, explanation: str(p.explanationVi) ?? str(c.displayTextVi), usage: str(p.usageNoteVi) } : plain(c);
    }
    case "kana": {
      const glyph = str(p.glyph) ?? str(c.displayTextJa);
      return glyph ? { type: "kana", glyph, reading: str(p.reading) } : plain(c);
    }
    case "kanji": {
      const glyph = str(p.glyph) ?? str(c.displayTextJa);
      return glyph ? { type: "kanji", glyph, meaning: str(p.meaningVi) ?? str(c.displayTextVi), readings: [...strList(p.onReadings), ...strList(p.kunReadings)] } : plain(c);
    }
    default:
      return plain(c);
  }
}

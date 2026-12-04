import type { CompletedLesson, InProgressAssessment, LessonCompletion, ProgressSnapshot, RecentLesson } from "../../api/progress";
import { ProgressError, toProgressError } from "../../api/progress";
import type { LessonSummaryDto } from "../../api/learning-path";
import { readerHref, type Station } from "../learning-path/learning-path-data";
import { assessmentHref } from "../assessment/assessment-model";

/**
 * Framework-free logic of the JPN-040 frontend: per-Chapter counts, the "Tiếp tục học" selection, the grouping of the
 * /progress page, the Home view model and the Lesson reader completion rules. Progress is only ever derived from a real
 * `GET /progress` response matched against the published Learning Path; nothing is inferred or invented here.
 */

export const stationLabel = (number: number) => `Chặng ${String(number).padStart(2, "0")}`;

/* ---- Dates ---- */

/** dd/mm/yyyy in the viewer's time zone; empty when the value is not a date. */
export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric" });
}

/* ---- Path index ---- */

export interface PathLesson { station: Station; lesson: LessonSummaryDto; index: number; indexInStation: number }

/** Every published Lesson in path order (Stage, Chapter, placement). */
export function flatLessons(stations: readonly Station[]): PathLesson[] {
  const flat: PathLesson[] = [];
  for (const station of stations) {
    station.lessons.forEach((lesson, at) => flat.push({ station, lesson, index: flat.length, indexInStation: at + 1 }));
  }
  return flat;
}

/** Slugs the server reports as completed (completion list plus the `completed` flag of recent entries). */
export function completedSlugs(progress: ProgressSnapshot): Set<string> {
  const slugs = new Set(progress.completedLessons.map((c) => c.lessonSlug));
  for (const recent of progress.recentLessons) if (recent.completed) slugs.add(recent.lessonSlug);
  return slugs;
}

/* ---- Chapter counts (Railway) ---- */

export interface ChapterCount { done: number; total: number }

export function chapterCount(station: Pick<Station, "lessons">, completed: ReadonlySet<string>): ChapterCount {
  return { done: station.lessons.filter((lesson) => completed.has(lesson.slug)).length, total: station.lessons.length };
}
export function chapterCounts(stations: readonly Station[], completed: ReadonlySet<string>): Record<string, ChapterCount> {
  const counts: Record<string, ChapterCount> = {};
  for (const station of stations) counts[station.id] = chapterCount(station, completed);
  return counts;
}
export const chapterCountText = (count: ChapterCount) => `${count.done}/${count.total} bài đã hoàn thành`;

/* ---- Next Lesson ("Tiếp tục học") ---- */

export type NextLesson =
  | { kind: "continue" | "start"; item: PathLesson }
  | { kind: "all-done" }
  | { kind: "none" };

/**
 * 1. The most recent recentLesson that is not completed (and is in the published path);
 * 2. else the first Lesson in path order after the most recently opened one that is not completed;
 * 3. else the first Lesson of the path that is not completed ("start" when nothing was opened or completed yet).
 * `all-done` when every published Lesson is completed; `none` for an empty path.
 */
export function nextLesson(stations: readonly Station[], progress: ProgressSnapshot): NextLesson {
  const flat = flatLessons(stations);
  if (flat.length === 0) return { kind: "none" };
  const done = completedSlugs(progress);
  const bySlug = new Map(flat.map((item) => [item.lesson.slug, item]));
  const recent = progress.recentLessons.filter((r) => bySlug.has(r.lessonSlug));

  for (const r of recent) {
    if (!done.has(r.lessonSlug)) return { kind: "continue", item: bySlug.get(r.lessonSlug)! };
  }
  if (recent.length > 0) {
    const after = flat.slice(bySlug.get(recent[0].lessonSlug)!.index + 1).find((item) => !done.has(item.lesson.slug));
    if (after) return { kind: "continue", item: after };
  }
  const first = flat.find((item) => !done.has(item.lesson.slug));
  if (!first) return { kind: "all-done" };
  const anyActivity = recent.length > 0 || flat.some((item) => done.has(item.lesson.slug));
  return { kind: anyActivity ? "continue" : "start", item: first };
}

/* ---- Grouping for /progress ---- */

export interface CompletedEntry { lesson: LessonSummaryDto; completedAt: string; source: CompletedLesson["source"]; bestScorePercent: number | null }
export interface CompletedGroup { station: Station; entries: CompletedEntry[]; count: ChapterCount }

/** Completed Lessons grouped by Chapter in path order; Lessons that are not in the published path are not listed. */
export function groupCompleted(stations: readonly Station[], progress: ProgressSnapshot): CompletedGroup[] {
  const completedBySlug = new Map(progress.completedLessons.map((c) => [c.lessonSlug, c]));
  const completed = new Set(completedBySlug.keys());
  const groups: CompletedGroup[] = [];
  for (const station of stations) {
    const entries: CompletedEntry[] = [];
    for (const lesson of station.lessons) {
      const c = completedBySlug.get(lesson.slug);
      if (c) entries.push({ lesson, completedAt: c.completedAt, source: c.source, bestScorePercent: c.bestScorePercent });
    }
    if (entries.length) groups.push({ station, entries, count: chapterCount(station, completed) });
  }
  return groups;
}

export interface RecentEntry { item: PathLesson; lastOpenedAt: string; completed: boolean }
/** Recently opened Lessons, newest first, only those in the published path. */
export function recentEntries(stations: readonly Station[], progress: ProgressSnapshot): RecentEntry[] {
  const bySlug = new Map(flatLessons(stations).map((item) => [item.lesson.slug, item]));
  const done = completedSlugs(progress);
  return progress.recentLessons.flatMap((r: RecentLesson) => {
    const item = bySlug.get(r.lessonSlug);
    return item ? [{ item, lastOpenedAt: r.lastOpenedAt, completed: done.has(r.lessonSlug) }] : [];
  });
}

export interface AssessmentEntryView { key: string; item: PathLesson; answered: number; total: number; href: string }
/** In-progress Assessments whose Lesson is in the published path (the route needs the placement id). */
export function inProgressEntries(stations: readonly Station[], progress: ProgressSnapshot, pathSlug: string): AssessmentEntryView[] {
  const bySlug = new Map(flatLessons(stations).map((item) => [item.lesson.slug, item]));
  return progress.inProgressAssessments.flatMap((a: InProgressAssessment) => {
    const item = bySlug.get(a.lessonSlug);
    return item ? [{ key: a.attemptId, item, answered: a.answeredCount, total: a.total, href: assessmentHref(pathSlug, item.lesson.placementId) }] : [];
  });
}
export const assessmentProgressText = (answered: number, total: number) => `Bài kiểm tra đang làm dở · ${answered}/${total} câu`;

/* ---- Home view model ---- */

export interface HomeResume {
  kind: "continue" | "start" | "done";
  title: string;
  context: string;
  href: string;
  /** Progress inside the Chapter of the resumed Lesson; null for `done`. */
  chapter: ChapterCount | null;
}
export interface HomeAssessment { key: string; title: string; context: string; answered: number; total: number; href: string }
export interface HomeProgress {
  resume: HomeResume | null;
  assessments: HomeAssessment[];
  /** Completed published Lessons out of all published Lessons; null when the path has none. */
  completed: ChapterCount | null;
}

export const RESUME_LABEL = { continue: "Tiếp tục bài học", start: "Bắt đầu học", done: "Xem lộ trình" } as const;
export const ALL_DONE_TITLE = "Bạn đã hoàn thành tất cả bài hiện có";

export function buildHomeProgress(pathSlug: string, stations: readonly Station[], progress: ProgressSnapshot): HomeProgress {
  const flat = flatLessons(stations);
  const done = completedSlugs(progress);
  const next = nextLesson(stations, progress);
  let resume: HomeResume | null = null;
  if (next.kind === "all-done") {
    resume = { kind: "done", title: ALL_DONE_TITLE, context: "Các bài mới sẽ xuất hiện khi được xuất bản.", href: "/learn", chapter: null };
  } else if (next.kind !== "none") {
    const { station, lesson, indexInStation } = next.item;
    resume = {
      kind: next.kind, title: lesson.title,
      context: `${stationLabel(station.number)} · ${station.title} · Bài ${indexInStation}/${station.lessons.length}`,
      href: readerHref(pathSlug, lesson.placementId), chapter: chapterCount(station, done),
    };
  }
  const assessments = inProgressEntries(stations, progress, pathSlug).map((a): HomeAssessment => ({
    key: a.key, title: a.item.lesson.title, context: `${stationLabel(a.item.station.number)} · ${a.item.station.title}`,
    answered: a.answered, total: a.total, href: a.href,
  }));
  return { resume, assessments, completed: flat.length ? { done: flat.filter((item) => done.has(item.lesson.slug)).length, total: flat.length } : null };
}

/* ---- Lesson reader completion ---- */

export type CompletionControl = { kind: "none" } | { kind: "button" } | { kind: "done"; completedAt: string };

/** "Hoàn thành bài" only for a Lesson without an Assessment (ADR-016, ADR-029); completed shows the date, never a button. */
export function completionControl(completion: LessonCompletion | null): CompletionControl {
  if (!completion || completion.hasAssessment) return { kind: "none" };
  if (completion.completed && completion.completedAt) return { kind: "done", completedAt: completion.completedAt };
  return { kind: "button" };
}

/** The Assessment entry card may add "Bài đã hoàn thành" only when the server says the Lesson is completed. */
export const entryCompletedAt = (completion: LessonCompletion | null): string | null =>
  completion && completion.hasAssessment && completion.completed ? completion.completedAt : null;

export const COMPLETE_LABEL = "Hoàn thành bài";
export const COMPLETED_LABEL = "Đã hoàn thành";
export const NEEDS_ASSESSMENT_MESSAGE = "Bài này cần đạt bài kiểm tra để hoàn thành.";
export const COMPLETE_ERROR_MESSAGE = "Chưa lưu được. Vui lòng thử lại.";

export type CompleteOutcome =
  | { status: "done"; completion: LessonCompletion }
  | { status: "requires-assessment" }
  | { status: "error"; message: string };

/** Runs the explicit completion. `409 completion_requires_assessment` falls back to the Assessment card. */
export async function runComplete(complete: (slug: string) => Promise<LessonCompletion>, lessonSlug: string): Promise<CompleteOutcome> {
  try {
    return { status: "done", completion: await complete(lessonSlug) };
  } catch (raw) {
    const error = raw instanceof ProgressError ? raw : toProgressError(raw);
    if (error.kind === "requires_assessment") return { status: "requires-assessment" };
    if (error.kind === "lesson_not_unlocked" || error.kind === "unauthorized") return { status: "error", message: "Bạn cần mở bài học trước khi hoàn thành." };
    if (error.kind === "network") return { status: "error", message: error.message };
    return { status: "error", message: COMPLETE_ERROR_MESSAGE };
  }
}

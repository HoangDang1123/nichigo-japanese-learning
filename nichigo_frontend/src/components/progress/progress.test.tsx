import assert from "node:assert/strict";
import Module from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ApiError } from "../../api";
import { parsePath, type PathDto } from "../../api/learning-path";
import { ProgressError, type LessonCompletion, type ProgressSnapshot } from "../../api/progress";
import { stationsOf } from "../learning-path/learning-path-data";
import { entryCardView } from "../assessment/assessment-model";
import { homeDataEnabled, resolveHomeData } from "../home/home-loading";
import { loadBundle, loadProgress, type BundleDeps } from "./progress-data";
import {
  ALL_DONE_TITLE, buildHomeProgress, chapterCountText, chapterCounts, completedSlugs, completionControl, entryCompletedAt, formatDate,
  groupCompleted, nextLesson, recentEntries, runComplete,
} from "./progress-model";
import { buildProgressView } from "./progress-view";

// The Node test runner resolves neither "@/..." aliases nor CSS Modules (same approach as learning-path.test.tsx).
const ROOT = join(__dirname, "..", "..");
type ModuleInternals = { _resolveFilename: (...a: unknown[]) => string; _load: (...a: unknown[]) => unknown };
const internals = Module as unknown as ModuleInternals;
const originalResolve = internals._resolveFilename;
const originalLoad = internals._load;
const classNameProxy = new Proxy({}, { get: (_t, key) => (key === "__esModule" ? false : String(key)) });
internals._resolveFilename = function (request: unknown, ...rest: unknown[]) {
  const req = String(request);
  return originalResolve.call(this, req.startsWith("@/") ? join(ROOT, req.slice(2)) : req, ...rest);
};
internals._load = function (request: unknown, ...rest: unknown[]) {
  if (String(request).endsWith(".css")) return classNameProxy;
  return originalLoad.call(this, request, ...rest);
};
/* eslint-disable @typescript-eslint/no-require-imports */
const completionModule = () => require("./lesson-completion") as typeof import("./lesson-completion");
const screenModule = () => require("./progress-screen") as typeof import("./progress-screen");
const skeletonModule = () => require("./progress-skeleton") as typeof import("./progress-skeleton");
const journeyModule = () => require("../learning-path/learning-path-journey") as typeof import("../learning-path/learning-path-journey");
const entryModule = () => require("../assessment/assessment-entry") as typeof import("../assessment/assessment-entry");
const deskModule = () => require("../home/home-study-desk") as typeof import("../home/home-study-desk");
/* eslint-enable @typescript-eslint/no-require-imports */

// ---- FIXTURES (test data only: mocked responses, not backend data and not published content) ----
const PL = (n: number) => `aaaaaaaa-0000-4000-8000-00000000000${n}`;
const lesson = (n: number) => ({ id: `bbbbbbbb-0000-4000-8000-00000000000${n}`, placementId: PL(n), slug: `l${n}`, position: n, revision: 1, title: `Bài mẫu ${n}`, summary: null });
const pathBody = {
  id: "cccccccc-0000-4000-8000-000000000001", slug: "fixture-path", title: "Lộ trình mẫu (test)", description: null, revision: 1,
  stages: [{
    id: "dddddddd-0000-4000-8000-000000000001", position: 1, title: "Giai đoạn mẫu", description: null,
    chapters: [
      { id: "eeeeeeee-0000-4000-8000-000000000002", position: 2, title: "Chương mẫu 2", description: null, lessons: [lesson(4), lesson(5)] },
      { id: "eeeeeeee-0000-4000-8000-000000000001", position: 1, title: "Chương mẫu 1", description: null, lessons: [lesson(2), lesson(1), lesson(3)] },
    ],
  }],
};
const path: PathDto = parsePath(pathBody);
const stations = stationsOf(path);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const snap = (over: Partial<ProgressSnapshot> = {}): ProgressSnapshot => ({ completedLessons: [], recentLessons: [], inProgressAssessments: [], ...over });
const done = (slug: string, best: number | null = null, at = "2026-12-01T10:00:00Z"): ProgressSnapshot["completedLessons"][number] => ({ lessonSlug: slug, completedAt: at, source: best === null ? "explicit" : "assessment", bestScorePercent: best });
const recent = (slug: string, completed = false, at = "2026-12-02T10:00:00Z") => ({ lessonSlug: slug, lastOpenedAt: at, completed });
const apiError = (status: number, code: string, category: ApiError["category"] = "http_error") => new ApiError(category, status, code, "x");
const completion = (over: Partial<LessonCompletion> = {}): LessonCompletion => ({ lessonSlug: "l1", completed: false, completedAt: null, source: null, hasAssessment: false, ...over });

test("Chapter counts: derived only from completed slugs matched to the published path", () => {
  const completed = completedSlugs(snap({ completedLessons: [done("l1"), done("l3", 90), done("unknown-slug")], recentLessons: [recent("l4", true)] }));
  const counts = chapterCounts(stations, completed);
  assert.deepEqual(Object.values(counts), [{ done: 2, total: 3 }, { done: 1, total: 2 }], "recent completed flag counts; slugs outside the path are ignored");
  assert.equal(chapterCountText(counts[stations[0].id]), "2/3 bài đã hoàn thành");
  assert.deepEqual(Object.values(chapterCounts(stations, new Set())), [{ done: 0, total: 3 }, { done: 0, total: 2 }]);
});

test("Next Lesson: recent not completed, else after the latest opened, else first not completed, else all done", () => {
  const slugOf = (n: ReturnType<typeof nextLesson>) => (n.kind === "continue" || n.kind === "start" ? `${n.kind}:${n.item.lesson.slug}` : n.kind);
  // 1. newest recent that is not completed (skips completed recents).
  assert.equal(slugOf(nextLesson(stations, snap({ recentLessons: [recent("l2", true), recent("l4"), recent("l1")], completedLessons: [done("l2", 90)] }))), "continue:l4");
  // 2. latest opened is completed: first not-completed Lesson after it in path order (skips completed ones).
  assert.equal(slugOf(nextLesson(stations, snap({ recentLessons: [recent("l2", true)], completedLessons: [done("l1"), done("l2", 85), done("l3")] }))), "continue:l4");
  assert.equal(slugOf(nextLesson(stations, snap({ recentLessons: [recent("l1", true)], completedLessons: [done("l1"), done("l2")] }))), "continue:l3");
  // 3. nothing after it: first not-completed of the path.
  assert.equal(slugOf(nextLesson(stations, snap({ recentLessons: [recent("l5", true)], completedLessons: [done("l5"), done("l2")] }))), "continue:l1");
  // 3. nothing opened, nothing completed: first Lesson, labelled "start".
  assert.equal(slugOf(nextLesson(stations, snap())), "start:l1");
  // completed without a recent entry: continue with the first not-completed.
  assert.equal(slugOf(nextLesson(stations, snap({ completedLessons: [done("l1")] }))), "continue:l2");
  // Recent entries outside the published path are ignored.
  assert.equal(slugOf(nextLesson(stations, snap({ recentLessons: [recent("withdrawn")] }))), "start:l1");
  // Everything completed, and an empty path.
  assert.equal(slugOf(nextLesson(stations, snap({ completedLessons: ["l1", "l2", "l3", "l4", "l5"].map((s) => done(s)) }))), "all-done");
  assert.equal(nextLesson([], snap()).kind, "none");
});

test("Grouping for /progress: Chapters in path order, Lessons in placement order, best score kept, unknown slugs dropped", () => {
  const progress = snap({ completedLessons: [done("l5", 100), done("l3", 80), done("l1"), done("gone", 90)], recentLessons: [recent("l3", true), recent("gone"), recent("l5")] });
  const groups = groupCompleted(stations, progress);
  assert.deepEqual(groups.map((g) => [g.station.title, g.entries.map((e) => e.lesson.slug), g.count]), [
    ["Chương mẫu 1", ["l1", "l3"], { done: 2, total: 3 }], ["Chương mẫu 2", ["l5"], { done: 1, total: 2 }],
  ]);
  assert.deepEqual(groups[0].entries.map((e) => e.bestScorePercent), [null, 80]);
  assert.deepEqual(recentEntries(stations, progress).map((r) => [r.item.lesson.slug, r.completed]), [["l3", true], ["l5", true]], "unknown slugs dropped; completed also from the completion list");
  const view = buildProgressView(stations, progress, "fixture-path");
  assert.equal(view.completedTotal, 3);
  assert.equal(view.lessonTotal, 5);
  assert.equal(view.isEmpty, false);
  assert.equal(buildProgressView(stations, snap(), "fixture-path").isEmpty, true);
  assert.equal(buildProgressView(stations, snap({ completedLessons: [done("gone")] }), "fixture-path").isEmpty, true, "nothing listable means the empty state");
});

test("Home view model: resume card, labels, in-progress Assessments, overall count", () => {
  const start = buildHomeProgress("fixture-path", stations, snap());
  assert.equal(start.resume?.kind, "start");
  assert.equal(start.resume?.title, "Bài mẫu 1");
  assert.equal(start.resume?.href, `/learn/fixture-path/${PL(1)}`);
  assert.equal(start.resume?.context, "Chặng 01 · Chương mẫu 1 · Bài 1/3");
  assert.deepEqual(start.completed, { done: 0, total: 5 });

  const cont = buildHomeProgress("fixture-path", stations, snap({
    recentLessons: [recent("l2", true)], completedLessons: [done("l1"), done("l2", 90), done("l3")],
    inProgressAssessments: [{ lessonSlug: "l4", attemptId: "att-9", answeredCount: 2, total: 5, expiresAt: "t" }, { lessonSlug: "gone", attemptId: "att-x", answeredCount: 1, total: 5, expiresAt: "t" }],
  }));
  assert.equal(cont.resume?.kind, "continue");
  assert.equal(cont.resume?.title, "Bài mẫu 4");
  assert.deepEqual(cont.resume?.chapter, { done: 0, total: 2 });
  assert.deepEqual(cont.completed, { done: 3, total: 5 });
  assert.deepEqual(cont.assessments.map((a) => [a.key, a.href, a.answered, a.total]), [["att-9", `/learn/fixture-path/${PL(4)}/assessment`, 2, 5]], "an Assessment outside the path cannot be linked");

  const all = buildHomeProgress("fixture-path", stations, snap({ completedLessons: ["l1", "l2", "l3", "l4", "l5"].map((s) => done(s)) }));
  assert.equal(all.resume?.kind, "done");
  assert.equal(all.resume?.title, ALL_DONE_TITLE);
  assert.equal(all.resume?.href, "/learn");
  const none = buildHomeProgress("p", [], snap());
  assert.deepEqual([none.resume, none.completed], [null, null]);
});

test("loadProgress and loadBundle: no actor is none, failures are errors, cancel propagates, empty path is ready without a path", async () => {
  const ok = snap({ completedLessons: [done("l1")] });
  assert.deepEqual(await loadProgress(async () => ok), { status: "ready", progress: ok });
  assert.equal((await loadProgress(async () => { throw new ProgressError("unauthorized", 401, "x"); })).status, "none");
  assert.equal((await loadProgress(async () => { throw new ProgressError("network", 0, "x"); })).status, "error");
  assert.equal((await loadProgress(async () => { throw new ProgressError("invalid_response", 200, "x"); })).status, "error");
  await assert.rejects(loadProgress(async () => { throw new ProgressError("cancelled", 0, "x"); }));

  const deps = (over: Partial<BundleDeps> = {}): BundleDeps => ({
    list: async () => ({ paths: [{ id: "1", slug: "fixture-path", title: "t", revision: 1 }], nextCursor: null }),
    path: async () => path, progress: async () => ok, ...over,
  });
  const ready = await loadBundle(deps());
  assert.ok(ready.status === "ready" && ready.path?.slug === "fixture-path" && ready.stations.length === 2 && ready.progress === ok);
  assert.equal((await loadBundle(deps({ progress: async () => { throw new ProgressError("unauthorized", 401, "x"); } }))).status, "none");
  assert.equal((await loadBundle(deps({ progress: async () => { throw new ProgressError("unknown", 500, "x"); } }))).status, "error");
  assert.equal((await loadBundle(deps({ list: async () => { throw apiError(503, "content_unavailable"); } }))).status, "error");
  const empty = await loadBundle(deps({ list: async () => ({ paths: [], nextCursor: null }) }));
  assert.ok(empty.status === "ready" && empty.path === null && empty.stations.length === 0);
  await assert.rejects(loadBundle(deps({ list: async () => { throw apiError(0, "cancelled", "cancelled"); } })));
});

test("Home data: requested only for a signed-in User or a possible Guest; none and empty path keep the existing empty states", () => {
  assert.deepEqual((["checking", "authenticated", "guest", "unavailable"] as const).map(homeDataEnabled), [false, true, true, false]);
  assert.deepEqual(resolveHomeData({ status: "loading" }), { dataStatus: "loading", progress: null });
  assert.deepEqual(resolveHomeData({ status: "error", message: "x" }), { dataStatus: "error", progress: null });
  assert.deepEqual(resolveHomeData({ status: "none" }), { dataStatus: "ready", progress: null });
  assert.deepEqual(resolveHomeData({ status: "ready", path: null, stations: [], progress: snap() }), { dataStatus: "ready", progress: null });
  const view = resolveHomeData({ status: "ready", path, stations, progress: snap() });
  assert.equal(view.dataStatus, "ready");
  assert.equal(view.progress?.resume?.kind, "start");
});

test("Reader rules: the button exists only without an Assessment; completed shows the date; the card says completed only when the server does", () => {
  assert.deepEqual(completionControl(null), { kind: "none" });
  assert.deepEqual(completionControl(completion()), { kind: "button" });
  assert.deepEqual(completionControl(completion({ completed: true, completedAt: "2026-12-02T08:00:00Z", source: "explicit" })), { kind: "done", completedAt: "2026-12-02T08:00:00Z" });
  assert.deepEqual(completionControl(completion({ hasAssessment: true })), { kind: "none" }, "never a button with an Assessment");
  assert.deepEqual(completionControl(completion({ hasAssessment: true, completed: true, completedAt: "t", source: "assessment" })), { kind: "none" });
  assert.equal(entryCompletedAt(completion({ hasAssessment: true, completed: true, completedAt: "2026-12-02T08:00:00Z", source: "assessment" })), "2026-12-02T08:00:00Z");
  assert.equal(entryCompletedAt(completion({ hasAssessment: true })), null);
  assert.equal(entryCompletedAt(completion({ completed: true, completedAt: "t", source: "explicit" })), null, "no Assessment: the card does not exist");
  assert.equal(entryCompletedAt(null), null);
});

test("runComplete: success is idempotent, 409 falls back to the Assessment card, errors keep the button", async () => {
  const row = completion({ completed: true, completedAt: "2026-12-02T08:00:00Z", source: "explicit" });
  let calls = 0;
  const complete = async (slug: string) => { calls += 1; assert.equal(slug, "l1"); return row; };
  const a = await runComplete(complete, "l1");
  const b = await runComplete(complete, "l1");
  assert.deepEqual([a, b], [{ status: "done", completion: row }, { status: "done", completion: row }]);
  assert.equal(calls, 2);
  assert.deepEqual(await runComplete(async () => { throw new ProgressError("requires_assessment", 409, "x"); }, "l1"), { status: "requires-assessment" });
  assert.deepEqual(await runComplete(async () => { throw apiError(409, "completion_requires_assessment"); }, "l1"), { status: "requires-assessment" }, "raw ApiError is mapped too");
  const locked = await runComplete(async () => { throw apiError(403, "lesson_not_unlocked"); }, "l1");
  assert.ok(locked.status === "error" && locked.message.includes("mở bài học"));
  const net = await runComplete(async () => { throw apiError(0, "network_error", "network_error"); }, "l1");
  assert.ok(net.status === "error" && net.message.includes("kết nối"));
  const boom = await runComplete(async () => { throw apiError(500, "boom"); }, "l1");
  assert.ok(boom.status === "error" && boom.message === "Chưa lưu được. Vui lòng thử lại.");
});

test("formatDate: dd/mm/yyyy, empty for garbage", () => {
  assert.match(formatDate("2026-12-02T08:00:00Z"), /^\d{2}\/\d{2}\/2026$/);
  assert.equal(formatDate("not a date"), "");
});

test("Completion block: button, pending, completed with date, error with retry, nothing while loading or with an Assessment", () => {
  const block = (props: Partial<Parameters<ReturnType<typeof completionModule>["LessonCompletionBlock"]>[0]>) => renderToStaticMarkup(createElement(completionModule().LessonCompletionBlock, {
    load: "ready", control: { kind: "button" }, pending: false, message: null, onComplete: () => undefined, onRetry: () => undefined, ...props,
  }));
  const button = block({});
  assert.match(button, /<button[^>]*>Hoàn thành bài<\/button>/);
  assert.doesNotMatch(button, /disabled/);
  const pending = block({ pending: true });
  assert.ok(/disabled/.test(pending) && /aria-busy="true"/.test(pending) && text(pending).includes("Đang lưu"));
  const completed = text(block({ control: { kind: "done", completedAt: "2026-12-02T08:00:00Z" } }));
  assert.ok(completed.includes("Đã hoàn thành") && /\d{2}\/\d{2}\/2026/.test(completed));
  assert.doesNotMatch(block({ control: { kind: "done", completedAt: "2026-12-02T08:00:00Z" } }), /<button/);
  assert.ok(text(block({ message: "Chưa lưu được. Vui lòng thử lại." })).includes("Chưa lưu được"));
  const error = block({ load: "error", control: { kind: "none" } });
  assert.ok(text(error).includes("Không tải được trạng thái hoàn thành bài") && /Thử lại/.test(error));
  assert.equal(block({ load: "loading", control: { kind: "none" } }), "", "quiet while loading (no skeleton for a control that may not exist)");
  assert.equal(block({ load: "hidden", control: { kind: "none" } }), "");
  assert.equal(block({ control: { kind: "none" } }), "", "Lesson with an Assessment: no button");
  assert.ok(text(block({ control: { kind: "none" }, message: "Bài này cần đạt bài kiểm tra để hoàn thành." })).includes("cần đạt bài kiểm tra"));
});

test("Assessment entry card: 'Bài đã hoàn thành' only when completedAt comes from GET completion", () => {
  const passed = entryCardView({ hasAssessment: true, passed: true, best: { attemptId: "a", scorePercent: 90, passed: true, submittedAt: "t" }, latest: null, inProgressAttemptId: null });
  const without = renderToStaticMarkup(createElement(entryModule().AssessmentEntryCard, { view: passed, href: "/x" }));
  const withDate = renderToStaticMarkup(createElement(entryModule().AssessmentEntryCard, { view: passed, href: "/x", completedAt: "2026-12-02T08:00:00Z" }));
  assert.ok(text(without).includes("Đã đạt") && !/hoàn thành/i.test(without));
  assert.ok(text(withDate).includes("Đã đạt") && text(withDate).includes("Bài đã hoàn thành") && /\d{2}\/\d{2}\/2026/.test(text(withDate)));
});

test("Railway: per-Chapter counts and per-Lesson mark only from real progress; no progress shows nothing, not zeros", () => {
  const base = {
    path, stations, selectedId: stations[0].id, onSelect: () => undefined, access: {}, accessLoading: false, accessFailed: false,
    isUser: false, quota: null, pendingId: null, statusMessage: null, onStart: () => undefined,
  };
  const render = (completed: ReadonlySet<string> | null | undefined) => renderToStaticMarkup(createElement(journeyModule().LearningPathJourney, { ...base, completed }));
  const withProgress = render(new Set(["l1", "l3", "l4"]));
  assert.ok(text(withProgress).includes("2/3 bài đã hoàn thành") && text(withProgress).includes("1/2 bài đã hoàn thành"));
  assert.match(withProgress, /aria-label="Chặng 01: Chương mẫu 1\. 2\/3 bài đã hoàn thành"/);
  assert.equal((withProgress.match(/Đã hoàn thành/g) ?? []).length, 2, "selected Chapter 1: l1 and l3 are marked");
  const zero = render(new Set());
  assert.ok(text(zero).includes("0/3 bài đã hoàn thành"), "a successful read with nothing completed is an honest zero");
  for (const missing of [null, undefined]) {
    const html = render(missing);
    assert.ok(!/bài đã hoàn thành/.test(text(html)) && !/Đã hoàn thành/.test(html), "failed or absent progress: nothing shown");
  }
});

test("Home Study Desk: skeleton while loading, error with retry, resume card, assessments, overall count, existing empty states", () => {
  const { HomeStudyDesk } = deskModule();
  const desk = (props: Partial<Parameters<typeof HomeStudyDesk>[0]>) => renderToStaticMarkup(createElement(HomeStudyDesk, { status: "authenticated", authenticated: true, progress: null, ...props }));
  const loading = desk({ dataStatus: "loading" });
  assert.equal((loading.match(/aria-busy="true"/g) ?? []).length, 2);
  assert.ok(text(loading).includes("Đang tải bài học gần đây") && !text(loading).includes("Chưa có bài học để tiếp tục"));
  const error = desk({ dataStatus: "error", onRetry: () => undefined });
  assert.ok(/role="alert"/.test(error) && text(error).includes("Chưa tải được tiến độ học tập") && /Thử lại/.test(error));
  assert.doesNotMatch(error, /aria-busy/);
  assert.ok(!/ 0 \/ /.test(text(error)), "an error never shows zeros");

  const progress = buildHomeProgress("fixture-path", stations, snap({
    recentLessons: [recent("l2")], completedLessons: [done("l1", 90)],
    inProgressAssessments: [{ lessonSlug: "l4", attemptId: "att-9", answeredCount: 2, total: 5, expiresAt: "t" }],
  }));
  const ready = desk({ progress, dataStatus: "ready" });
  const t = text(ready);
  assert.ok(t.includes("Bài mẫu 2") && t.includes("Chặng 01 · Chương mẫu 1 · Bài 2/3") && t.includes("Tiếp tục bài học") && t.includes("1 / 3 bài trong chặng"));
  assert.ok(ready.includes(`href="/learn/fixture-path/${PL(2)}"`));
  assert.ok(t.includes("Bài kiểm tra đang làm dở · 2/5 câu") && ready.includes(`href="/learn/fixture-path/${PL(4)}/assessment"`));
  assert.ok(t.includes("1 / 5 bài đã hoàn thành") && ready.includes('href="/progress"'));
  assert.ok(!t.includes("7 ngày gần đây"), "no weekly-activity label next to real counts");

  const fresh = text(desk({ progress: buildHomeProgress("fixture-path", stations, snap()) }));
  assert.ok(fresh.includes("Bài mẫu 1") && fresh.includes("Bắt đầu học") && fresh.includes("0 / 5 bài đã hoàn thành"));
  const finished = text(desk({ progress: buildHomeProgress("fixture-path", stations, snap({ completedLessons: ["l1", "l2", "l3", "l4", "l5"].map((s) => done(s)) })) }));
  assert.ok(finished.includes(ALL_DONE_TITLE) && finished.includes("Xem lộ trình"));

  // Visitors and signed-in users with no data keep the existing empty states.
  assert.ok(text(desk({ status: "guest", authenticated: false })).includes("Bắt đầu hành trình của bạn"));
  assert.ok(text(desk({})).includes("Chưa có bài học để tiếp tục"));
  assert.ok(text(desk({ status: "unavailable", authenticated: false })).includes("Chưa thể xem bài học gần đây"));
  // A Guest with Guest progress sees it.
  assert.ok(text(desk({ status: "guest", authenticated: false, progress })).includes("Tiếp tục bài học"));
});

test("/progress: skeleton, empty, grouped real lists with dates and best scores", () => {
  const { ProgressContent, ProgressEmpty } = screenModule();
  const skeleton = renderToStaticMarkup(createElement(skeletonModule().ProgressSkeleton));
  assert.ok(/aria-busy="true"/.test(skeleton) && text(skeleton).includes("Đang tải tiến độ học tập"));
  const empty = text(renderToStaticMarkup(createElement(ProgressEmpty)));
  assert.ok(empty.includes("Chưa có tiến độ học tập") && empty.includes("Xem lộ trình học"));

  const progress = snap({
    completedLessons: [done("l4", 100, "2026-12-02T10:00:00Z"), done("l1", null, "2026-12-01T10:00:00Z"), done("l3", 85, "2026-12-01T12:00:00Z")],
    recentLessons: [recent("l4", true), recent("l2")],
    inProgressAssessments: [{ lessonSlug: "l2", attemptId: "att-2", answeredCount: 3, total: 5, expiresAt: "t" }],
  });
  const html = renderToStaticMarkup(createElement(ProgressContent, { view: buildProgressView(stations, progress, "fixture-path"), pathSlug: "fixture-path" }));
  const t = text(html);
  assert.ok(t.includes("Đã hoàn thành 3/5 bài"));
  assert.ok(t.indexOf("Chặng 01 · Chương mẫu 1") < t.indexOf("Chặng 02 · Chương mẫu 2"), "Chapters in path order");
  assert.ok(t.includes("2/3 bài") && t.includes("1/2 bài"));
  assert.ok(t.includes("Điểm cao nhất: 100%") && t.includes("Điểm cao nhất: 85%"));
  assert.equal((t.match(/Điểm cao nhất/g) ?? []).length, 2, "no score for an explicit completion");
  assert.ok(/\d{2}\/\d{2}\/2026/.test(t));
  assert.ok(t.includes("Mở gần đây") && t.includes("Bài kiểm tra đang làm dở · 3/5 câu"));
  assert.ok(html.includes(`href="/learn/fixture-path/${PL(2)}/assessment"`) && html.includes(`href="/learn/fixture-path/${PL(1)}"`));
  assert.ok(!/XP|chuỗi|streak/i.test(t), "no streaks or XP in the MVP");
  // Sections without data are absent, not empty shells.
  const onlyRecent = text(renderToStaticMarkup(createElement(ProgressContent, { view: buildProgressView(stations, snap({ recentLessons: [recent("l2")] }), "fixture-path"), pathSlug: "fixture-path" })));
  assert.ok(onlyRecent.includes("Mở gần đây") && !onlyRecent.includes("Bài đã hoàn thành") && !onlyRecent.includes("đang làm dở"));
});

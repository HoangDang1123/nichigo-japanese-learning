import assert from "node:assert/strict";
import Module from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ApiError } from "../../api";
import { isGuestIdentityLost, type GuestQuotaDto } from "../../api/guest";
import {
  parseAccess, parseLesson, parsePath, type LessonAccessDto, type LessonDto, type LessonUnlockDto, type PathDto,
} from "../../api/learning-path";
import { createGuestSession } from "../../lib/guest/guest-session";
import {
  MORE_CHAPTERS_NOTE, NO_GUEST_QUOTA_TEXT, loadAccess, loadPath, quotaExceededMessage, quotaLine, startLesson, stationsOf,
  type AccessMap,
} from "./learning-path-data";
import { findNav, itemView, loadReader } from "./lesson-reader-data";
import type { LearningPathJourneyProps } from "./learning-path-journey";

// The Node test runner resolves neither "@/..." aliases nor CSS Modules (same approach as bookmark.test.tsx).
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
const journeyModule = () => require("./learning-path-journey") as typeof import("./learning-path-journey");
const readerModule = () => require("./lesson-reader") as typeof import("./lesson-reader");
const skeletonModule = () => require("./learning-path-skeleton") as typeof import("./learning-path-skeleton");
const readerSkeletonModule = () => require("./lesson-reader-skeleton") as typeof import("./lesson-reader-skeleton");
/* eslint-enable @typescript-eslint/no-require-imports */

// ---- Controlled FIXTURES. Test data only: not backend data and not published content. ----
const P1 = "aaaaaaaa-0000-4000-8000-000000000001";
const P2 = "aaaaaaaa-0000-4000-8000-000000000002";
const P3 = "aaaaaaaa-0000-4000-8000-000000000003";
const lessonSummary = (n: number, placementId: string) => ({
  id: `bbbbbbbb-0000-4000-8000-00000000000${n}`, placementId, slug: `fixture-lesson-${n}`, position: n, revision: 1,
  title: `Bài mẫu ${n}`, summary: n === 3 ? null : `Tóm tắt mẫu ${n}`,
});
const pathBody = {
  id: "cccccccc-0000-4000-8000-000000000001", slug: "fixture-path", title: "Lộ trình mẫu (test)", description: null, revision: 1,
  stages: [{
    id: "dddddddd-0000-4000-8000-000000000001", position: 1, title: "Giai đoạn mẫu", description: null,
    chapters: [
      { id: "eeeeeeee-0000-4000-8000-000000000002", position: 2, title: "Chương mẫu 2", description: null, lessons: [] },
      { id: "eeeeeeee-0000-4000-8000-000000000001", position: 1, title: "Chương mẫu 1", description: null,
        lessons: [lessonSummary(2, P2), lessonSummary(1, P1), lessonSummary(3, P3)] },
    ],
  }],
};
const path: PathDto = parsePath(pathBody);
const apiError = (status: number, code: string, category: ApiError["category"] = "http_error") => new ApiError(category, status, code, "x");
const quota = (remaining: number): GuestQuotaDto => ({ localDate: "2026-11-29", timeZone: "Asia/Ho_Chi_Minh", dailyLimit: 2, used: 2 - remaining, remaining, resetsAt: "2026-11-30T00:00:00+07:00" });
const unlockResult = (remaining: number): LessonUnlockDto => ({ lessonId: "x", slug: "s", accessStatus: "unlocked", newlyUnlocked: true, guestQuota: quota(remaining) });
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

const lessonBody = {
  id: "bbbbbbbb-0000-4000-8000-000000000001", slug: "fixture-lesson-1", revision: 1, title: "Bài mẫu 1", summary: "Tóm tắt mẫu 1",
  objectives: [{ position: 1, kind: "can-do", text: "Mục tiêu mẫu" }],
  sections: [{
    id: "s1", position: 1, title: "Từ vựng mẫu",
    items: [
      { id: "i1", position: 1, content: { id: "c1", key: "k1", revision: 1, kind: "vocabulary", displayTextJa: "テスト", displayTextVi: "thử", media: [],
        payload: { surface: "テスト", reading: "てすと", glossVi: "bài thử", usageNoteVi: "Dùng khi kiểm thử." } } },
      { id: "i2", position: 2, content: { id: "c2", key: "k2", revision: 1, kind: "dialogue", displayTextJa: "", displayTextVi: "", media: [],
        payload: { turns: [{ speaker: "An", textJa: "こんにちは。", translationVi: "Xin chào." }, { speaker: "Binh", textJa: "どうも。" }] } } },
    ],
  }],
};
const lesson: LessonDto = parseLesson(lessonBody);

test("API validation: malformed bodies are invalid_response, never rendered", () => {
  const isInvalid = (e: unknown) => e instanceof ApiError && e.code === "invalid_response";
  assert.throws(() => parsePath({ ...pathBody, stages: "x" }), isInvalid);
  assert.throws(() => parseAccess({ lessonId: "a", slug: "b", accessStatus: "maybe", canStart: true }), isInvalid);
  assert.throws(() => parseLesson({ ...lessonBody, sections: [{ id: "s", position: 1, items: [{ id: "i", position: 1, content: { id: "c" } }] }] }), isInvalid);
  assert.equal(parseAccess({ lessonId: "a", slug: "b", accessStatus: "unlocked", canStart: true, guestQuota: null }).guestQuota, null);
});

test("loadPath: first path detail, stations are chapters in order; empty and error are honest states", async () => {
  const state = await loadPath({
    list: async () => ({ paths: [{ id: "1", slug: "fixture-path", title: "t", revision: 1 }, { id: "2", slug: "other", title: "o", revision: 1 }], nextCursor: null }),
    path: async (slug) => { assert.equal(slug, "fixture-path"); return path; },
  });
  assert.equal(state.status, "success");
  if (state.status !== "success") return;
  assert.deepEqual(state.stations.map((s) => [s.number, s.title]), [[1, "Chương mẫu 1"], [2, "Chương mẫu 2"]]);
  assert.deepEqual(stationsOf(path)[0].lessons.map((l) => l.position), [1, 2, 3], "lessons in placement order");
  assert.equal((await loadPath({ list: async () => ({ paths: [], nextCursor: null }), path: async () => path })).status, "empty");
  assert.equal((await loadPath({ list: async () => { throw apiError(503, "content_unavailable"); }, path: async () => path })).status, "error");
  await assert.rejects(loadPath({ list: async () => { throw apiError(0, "cancelled", "cancelled"); }, path: async () => path }));
});

test("loadAccess: unlocked, locked, 401 without failure, other failures flagged", async () => {
  const lessons = stationsOf(path)[0].lessons;
  const result = await loadAccess({
    access: async (_s, id): Promise<LessonAccessDto> => {
      if (id === P1) return { lessonId: "a", slug: "a", accessStatus: "unlocked", canStart: true, guestQuota: quota(0) };
      if (id === P2) return { lessonId: "b", slug: "b", accessStatus: "locked", canStart: false, guestQuota: quota(0) };
      throw apiError(401, "unauthorized");
    },
  }, "fixture-path", lessons);
  assert.deepEqual(result.access, { [P1]: "unlocked", [P2]: "locked", [P3]: "locked" });
  assert.equal(result.failed, false);
  const failed = await loadAccess({ access: async () => { throw apiError(503, "content_unavailable"); } }, "fixture-path", lessons);
  assert.equal(failed.failed, true);
  assert.equal(failed.access[P1], "locked");
});

function guestHarness(options: { user?: boolean; unlockFails?: unknown[] } = {}) {
  const calls: string[] = [];
  const session = createGuestSession({
    async session() { calls.push("GET /guest/session"); return false; },
    async create() { calls.push("POST /guest/session"); },
    async activity() { calls.push("POST /guest/activity"); },
  }, { isIdentityLost: isGuestIdentityLost });
  session.setSignedIn(options.user === true);
  const deps = {
    isUser: options.user === true,
    run: <T,>(op: () => Promise<T>) => (options.user ? op() : session.run(op)),
    unlock: async (slug: string, id: string) => {
      calls.push(`POST unlock ${slug}/${id}`);
      const failure = options.unlockFails?.shift();
      if (failure) throw failure;
      return unlockResult(1);
    },
  };
  return { calls, deps };
}

test("Bắt đầu học: Guest is created lazily, then the lesson is unlocked", async () => {
  const { calls, deps } = guestHarness();
  assert.deepEqual(calls, [], "viewing creates nothing");
  const outcome = await startLesson(deps, "fixture-path", P1);
  assert.equal(outcome.status, "unlocked");
  assert.deepEqual(calls, ["POST /guest/session", `POST unlock fixture-path/${P1}`]);
});

test("Bắt đầu học: spent allowance gives the quota outcome; signed-in users never unlock or touch Guest endpoints", async () => {
  const exceeded = guestHarness({ unlockFails: [apiError(403, "guest_unlock_quota_exceeded")] });
  assert.deepEqual(await startLesson(exceeded.deps, "fixture-path", P1), { status: "quota-exceeded" });
  assert.equal(quotaExceededMessage(2), "Hôm nay bạn đã mở 2 bài mới. Quay lại sau 0:00 hoặc đăng ký để học không giới hạn.");
  const failing = guestHarness({ unlockFails: [apiError(500, "http_500")] });
  assert.equal((await startLesson(failing.deps, "fixture-path", P1)).status, "error");
  const user = guestHarness({ user: true });
  assert.deepEqual(await startLesson(user.deps, "fixture-path", P1), { status: "unlocked", result: null });
  assert.deepEqual(user.calls, []);
});

const baseProps = (over: Partial<LearningPathJourneyProps> = {}): LearningPathJourneyProps => {
  const stations = stationsOf(path);
  return {
    path, stations, selectedId: stations[0].id, onSelect: () => undefined, access: {} as AccessMap, accessLoading: false, accessFailed: false,
    isUser: false, quota: null, pendingId: null, statusMessage: null, onStart: () => undefined, ...over,
  };
};
const renderJourney = (over: Partial<LearningPathJourneyProps> = {}) => renderToStaticMarkup(createElement(journeyModule().LearningPathJourney, baseProps(over)));

test("Journey view: stations are chapters, real titles, note after the last station, no preview banner or selector", () => {
  const html = renderJourney();
  const t = text(html);
  assert.ok(t.includes("Lộ trình mẫu (test)") && t.includes("Giai đoạn mẫu"));
  assert.ok(t.includes("Chặng 01") && t.includes("Chặng 02") && t.includes("Chương mẫu 2"));
  assert.ok(t.includes(MORE_CHAPTERS_NOTE));
  assert.ok(!t.includes("Bản xem trước") && !t.includes("Irodori") && !t.includes("Mẫu 01"));
  assert.ok(t.includes("Chuỗi học tập") && t.includes("Chưa có dữ liệu chuỗi học tập") && t.includes("Chưa có nội dung ôn tập được xác nhận"));
  assert.ok(/aria-pressed="true"/.test(html.split("Chặng 02")[0]), "first chapter selected by default");
  assert.ok(t.indexOf("Bài mẫu 1") < t.indexOf("Bài mẫu 2") && t.indexOf("Bài mẫu 2") < t.indexOf("Bài mẫu 3"));
});

test("Journey view: access states, quota lines and spent-allowance message", () => {
  const render = (over: Partial<LearningPathJourneyProps>) => text(renderJourney(over));
  const noGuest = render({});
  assert.ok(noGuest.includes(NO_GUEST_QUOTA_TEXT));
  assert.equal((noGuest.match(/Bắt đầu học/g) ?? []).length, 3, "no Guest: every lesson offers Bắt đầu học");
  const mixed = render({ access: { [P1]: "unlocked", [P2]: "locked", [P3]: "locked" }, quota: quota(1) });
  assert.ok(mixed.includes("Còn 1 lượt mở bài mới hôm nay"));
  assert.ok(mixed.includes("Đã mở · Học tiếp") && (mixed.match(/Bắt đầu học/g) ?? []).length === 2);
  assert.ok(!mixed.includes("Quay lại sau 0:00"));
  const spent = render({ access: { [P1]: "unlocked", [P2]: "locked", [P3]: "locked" }, quota: quota(0) });
  assert.ok(spent.includes("Còn 0 lượt") && spent.includes("Hôm nay bạn đã mở 2 bài mới. Quay lại sau 0:00 hoặc đăng ký để học không giới hạn."));
  assert.ok(spent.includes("Đã mở · Học tiếp"), "already unlocked lessons stay accessible at 0 remaining");
  const allOpen = render({ access: { [P1]: "unlocked", [P2]: "unlocked", [P3]: "unlocked" }, quota: quota(0) });
  assert.ok(!allOpen.includes("Quay lại sau 0:00"), "nothing locked: no spent-allowance message");
  const user = render({ isUser: true, quota: quota(1), access: { [P1]: "unlocked", [P2]: "unlocked", [P3]: "unlocked" } });
  assert.ok(!user.includes("lượt mở bài") && !user.includes(NO_GUEST_QUOTA_TEXT), "signed-in user: no quota line");
  const live = renderJourney({ statusMessage: "Đang mở bài học…", pendingId: P1 });
  assert.ok(/role="status"[^>]*aria-live="polite"[^>]*>Đang mở bài học…/.test(live));
  assert.equal(quotaLine(null, true), null);
});

test("Skeletons: loading regions are announced and the loaded states replace them", () => {
  const list = renderToStaticMarkup(createElement(skeletonModule().LearningPathSkeleton));
  assert.ok(list.includes('aria-busy="true"') && list.includes("Đang tải lộ trình học…"));
  const reader = renderToStaticMarkup(createElement(readerSkeletonModule().LessonReaderSkeleton));
  assert.ok(reader.includes('aria-busy="true"') && reader.includes("Đang tải bài học…"));
  assert.ok(!renderJourney().includes('aria-busy="true"'), "loaded journey has no busy region");
});

test("loadReader: success with navigation; 403/401 = locked without content; 404 = not found", async () => {
  const deps = (lessonResult: () => Promise<LessonDto>) => ({ path: async () => path, lesson: async () => lessonResult() });
  const ok = await loadReader(deps(async () => lesson), "fixture-path", P2);
  assert.equal(ok.status, "success");
  if (ok.status === "success") {
    assert.equal(ok.nav.index, 2);
    assert.equal(ok.nav.total, 3);
    assert.equal(ok.nav.prev?.placementId, P1);
    assert.equal(ok.nav.next?.placementId, P3);
  }
  const forbidden = await loadReader(deps(async () => { throw apiError(403, "lesson_not_unlocked"); }), "fixture-path", P1);
  assert.equal(forbidden.status, "locked");
  assert.ok(!JSON.stringify(forbidden).includes("Từ vựng mẫu"), "no content leaks in the locked state");
  assert.equal((await loadReader(deps(async () => { throw apiError(401, "unauthorized"); }), "fixture-path", P1)).status, "locked");
  assert.equal((await loadReader(deps(async () => { throw apiError(404, "content_not_found"); }), "fixture-path", P1)).status, "not-found");
  assert.equal((await loadReader(deps(async () => lesson), "fixture-path", "unknown")).status, "not-found");
  assert.equal((await loadReader(deps(async () => { throw apiError(503, "content_unavailable"); }), "fixture-path", P1)).status, "error");
  assert.equal(findNav(path, P1)?.prev, null);
});

test("itemView: known fields only, safe fallbacks", () => {
  const vocab = itemView(lesson.sections[0].items[0].content);
  assert.deepEqual(vocab, { type: "vocabulary", surface: "テスト", reading: "てすと", meaning: "bài thử", usage: "Dùng khi kiểm thử." });
  const noUsage = itemView({ ...lesson.sections[0].items[0].content, payload: { surface: "テスト", reading: "テスト", glossVi: "bài thử" } });
  assert.deepEqual(noUsage, { type: "vocabulary", surface: "テスト", reading: null, meaning: "bài thử", usage: null });
  const badDialogue = itemView({ ...lesson.sections[0].items[1].content, payload: { turns: "oops" }, displayTextJa: "x", displayTextVi: "y" });
  assert.equal(badDialogue.type, "plain");
});

const idle = { pendingId: null, message: null, quotaExceeded: false, start: () => undefined };
const renderArticle = (nav: ReturnType<typeof findNav>, nextUnlocked: boolean, start = idle) =>
  renderToStaticMarkup(createElement(readerModule().LessonArticle, { lesson, nav: nav!, pathSlug: "fixture-path", nextUnlocked, start }));

test("Reader view: header, objectives, vocabulary Cách dùng, dialogue turns with translations, lang=ja", () => {
  const html = renderArticle(findNav(path, P1), false);
  const t = text(html);
  assert.ok(t.includes("Bài 1/3") && t.includes("Bài mẫu 1") && t.includes("Mục tiêu mẫu") && t.includes("Quay lại chặng: Chương mẫu 1"));
  assert.ok(t.includes("Cách dùng: Dùng khi kiểm thử.") && t.includes("bài thử"));
  assert.ok(t.includes("An: ") && t.includes("— Xin chào.") && t.includes("Binh: ") && t.includes("どうも。"));
  assert.ok(html.includes('lang="ja"'));
  assert.ok(html.includes("/learn?chapter=eeeeeeee-0000-4000-8000-000000000001"), "back link targets the chapter");
});

test("Reader view: next lesson locked offers the unlock flow; unlocked is a link; last lesson has no next", () => {
  const locked = renderArticle(findNav(path, P1), false);
  assert.ok(text(locked).includes("Bắt đầu học: Bài mẫu 2") && locked.includes("<button"));
  const open = renderArticle(findNav(path, P1), true);
  assert.ok(text(open).includes("Học tiếp: Bài mẫu 2") && open.includes(`/learn/fixture-path/${P2}`));
  const last = renderArticle(findNav(path, P3), false);
  assert.ok(text(last).includes("Bài trước: Bài mẫu 2") && !last.includes("Bắt đầu học"));
  const spent = renderArticle(findNav(path, P1), false, { ...idle, message: quotaExceededMessage(2), quotaExceeded: true } as unknown as typeof idle);
  assert.ok(text(spent).includes("Quay lại sau 0:00") && spent.includes('aria-live="polite"'));
});

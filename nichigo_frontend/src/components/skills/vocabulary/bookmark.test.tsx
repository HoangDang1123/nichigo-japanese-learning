import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module, { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ApiError } from "../../../api";
import {
  isGuestIdentityLost,
  type BookmarkMutationDto,
  type BookmarkStatusDto,
  type BookmarkSummaryDto,
  type SavedPageDto,
} from "../../../api/guest";
import { createGuestSession } from "../../../lib/guest/guest-session";
import {
  BOOKMARK_LIMIT_MESSAGE,
  INITIAL_BOOKMARK_STATE,
  bookmarkReducer,
  loadBookmarked,
  savedCountText,
  toggleBookmark,
  type BookmarkAction,
  type BookmarkDeps,
  type BookmarkState,
} from "./bookmark-data";
import { exploreItemHref, parseFocusId, type ExploreListState } from "./explore-data";
import {
  INITIAL_SAVED_STATE,
  UNAVAILABLE_TEXT,
  loadSavedPage,
  savedReducer,
  unsaveRow,
  type SavedAction,
  type SavedListState,
} from "./saved-data";

// The Node test runner resolves neither "@/..." aliases nor CSS Modules (same approach as explore.test.tsx).
const ROOT = join(__dirname, "..", "..", "..");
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
const testRequire = createRequire(__filename);

// ---- Controlled FIXTURES. Test data only: not backend data and not published content. ----
const ID_A = "11111111-1111-4111-8111-111111111111";
const ID_B = "22222222-2222-4222-8222-222222222222";
const ID_GONE = "33333333-3333-4333-8333-333333333333";
const summary = (savedCount: number, maxSaved: number | null = 20): BookmarkSummaryDto => ({ savedCount, maxSaved, remaining: maxSaved === null ? null : maxSaved - savedCount });
const apiError = (status: number, code: string) => new ApiError("http_error", status, code, "x");

/** Fake transport with a real Guest controller so lazy creation is exercised end to end. */
function setup(options: { guestExists?: boolean; user?: boolean } = {}) {
  const calls: string[] = [];
  const failures: { save: unknown[]; remove: unknown[]; status: unknown[]; create: unknown[] } = { save: [], remove: [], status: [], create: [] };
  let count = 4;
  const session = createGuestSession({
    async session() { calls.push("GET /guest/session"); return options.guestExists === true; },
    async create() { calls.push("POST /guest/session"); const f = failures.create.shift(); if (f) throw f; },
    async activity() { calls.push("POST /guest/activity"); },
  }, { isIdentityLost: isGuestIdentityLost });
  session.setSignedIn(options.user === true);
  const summaries: BookmarkSummaryDto[] = [];
  const deps: BookmarkDeps = {
    api: {
      async status(id): Promise<BookmarkStatusDto> { calls.push(`GET bookmark ${id}`); const f = failures.status.shift(); if (f) throw f; return { itemId: id, saved: true, availability: "available", summary: summary(count) }; },
      async save(id): Promise<BookmarkMutationDto> { calls.push(`PUT bookmark ${id}`); const f = failures.save.shift(); if (f) throw f; count += 1; return { itemId: id, saved: true, summary: summary(count, options.user ? null : 20) }; },
      async remove(id): Promise<BookmarkMutationDto> { calls.push(`DELETE bookmark ${id}`); const f = failures.remove.shift(); if (f) throw f; count -= 1; return { itemId: id, saved: false, summary: summary(count) }; },
    },
    run: (operation) => (options.user ? operation() : session.run(operation)),
    setSummary: (s) => { summaries.push(s); },
    markLost: () => session.markLost(),
  };
  return { deps, calls, failures, session, summaries };
}
function drive(initial: BookmarkState = INITIAL_BOOKMARK_STATE) {
  let state = initial;
  const actions: BookmarkAction[] = [];
  return { get state() { return state; }, actions, dispatch: (a: BookmarkAction) => { actions.push(a); state = bookmarkReducer(state, a); } };
}

test("viewing a word only reads: no Guest is created, no call at all when there is no Guest", async () => {
  const { calls, session } = setup();
  await session.detect(); // anonymous, no cookie
  assert.equal(session.getSnapshot().identity, "none");
  assert.deepEqual(calls, ["GET /guest/session"], "view = detect only; the bookmark status is not even requested without a Guest");
});

test("viewing with an existing Guest reads the saved state and the server summary, still no POST", async () => {
  const { deps, calls, summaries } = setup({ guestExists: true });
  assert.equal(await loadBookmarked(deps, ID_A), true);
  assert.deepEqual(calls, [`GET bookmark ${ID_A}`]);
  assert.deepEqual(summaries, [summary(4)]);
});

test("first save creates the Guest right before the PUT, then saves and announces", async () => {
  const { deps, calls, session, summaries } = setup();
  await session.detect();
  const d = drive({ ...INITIAL_BOOKMARK_STATE, phase: "ready" });
  await toggleBookmark(deps, ID_A, "水", d.state.saved, d.dispatch);
  assert.deepEqual(calls, ["GET /guest/session", "POST /guest/session", `PUT bookmark ${ID_A}`]);
  assert.deepEqual(d.actions.map((a) => a.type), ["toggling", "toggled"]);
  assert.equal(d.state.saved, true);
  assert.equal(d.state.busy, false);
  assert.deepEqual(d.state.notice, { kind: "status", text: "Đã lưu từ 水." });
  assert.deepEqual(summaries, [summary(5)]);
  // second save of another word does not POST /guest/session again
  const d2 = drive({ ...INITIAL_BOOKMARK_STATE, phase: "ready" });
  await toggleBookmark(deps, ID_B, "火", d2.state.saved, d2.dispatch);
  assert.equal(calls.filter((c) => c === "POST /guest/session").length, 1);
});

test("optimistic save shows saved immediately and unsave announces and uses DELETE", async () => {
  const { deps, calls, session } = setup({ guestExists: true });
  await session.detect();
  const d = drive({ phase: "ready", saved: true, busy: false, notice: null });
  const pending = toggleBookmark(deps, ID_A, "水", true, d.dispatch);
  assert.equal(d.state.saved, false, "flipped optimistically before the response");
  assert.equal(d.state.busy, true);
  await pending;
  assert.deepEqual(calls.slice(-1), [`DELETE bookmark ${ID_A}`]);
  assert.deepEqual(d.state.notice, { kind: "status", text: "Đã bỏ lưu từ 水." });
});

test("a failed save rolls back and shows an error; a failed unsave restores the saved state", async () => {
  const save = setup({ guestExists: true });
  await save.session.detect();
  save.failures.save.push(apiError(503, "content_unavailable"));
  const a = drive({ ...INITIAL_BOOKMARK_STATE, phase: "ready" });
  await toggleBookmark(save.deps, ID_A, "水", false, a.dispatch);
  assert.equal(a.state.saved, false, "rolled back");
  assert.equal(a.state.busy, false);
  assert.equal(a.state.notice?.kind, "error");
  assert.deepEqual(save.summaries, [], "summary untouched by a failed write");

  const unsave = setup({ guestExists: true });
  await unsave.session.detect();
  unsave.failures.remove.push(new ApiError("network_error", 0, "network_error", "offline"));
  const b = drive({ phase: "ready", saved: true, busy: false, notice: null });
  await toggleBookmark(unsave.deps, ID_A, "水", true, b.dispatch);
  assert.equal(b.state.saved, true, "unsave failure keeps the word saved");
  assert.match(b.state.notice?.text ?? "", /kết nối/);
});

test("limit reached: exact message, nothing saved, and a further click is not blocked", async () => {
  const { deps, failures, session } = setup({ guestExists: true });
  await session.detect();
  failures.save.push(apiError(403, "guest_bookmark_limit_reached"));
  const d = drive({ ...INITIAL_BOOKMARK_STATE, phase: "ready" });
  await toggleBookmark(deps, ID_A, "水", false, d.dispatch);
  assert.equal(BOOKMARK_LIMIT_MESSAGE, "Bạn đã lưu tối đa 20 từ. Bỏ lưu bớt hoặc đăng ký để lưu không giới hạn.");
  assert.deepEqual(d.state.notice, { kind: "error", text: BOOKMARK_LIMIT_MESSAGE });
  assert.equal(d.state.saved, false);
  const html = renderToStaticMarkup(renderToggle(d.state));
  assert.match(html, /role="alert"/);
  assert.ok(html.includes(BOOKMARK_LIMIT_MESSAGE));
});

test("a lost Guest during save silently re-creates once and retries once", async () => {
  const { deps, calls, failures, session } = setup({ guestExists: true });
  await session.detect();
  failures.save.push(apiError(401, "guest_identity_invalid"));
  const d = drive({ ...INITIAL_BOOKMARK_STATE, phase: "ready" });
  await toggleBookmark(deps, ID_A, "水", false, d.dispatch);
  assert.deepEqual(calls.slice(1), [`PUT bookmark ${ID_A}`, "POST /guest/session", `PUT bookmark ${ID_A}`]);
  assert.equal(d.state.saved, true);
  assert.equal(d.state.notice?.kind, "status");
});

test("signed-in user: bookmark calls go straight through, no Guest call, no limit", async () => {
  const { deps, calls, summaries } = setup({ user: true });
  const d = drive({ ...INITIAL_BOOKMARK_STATE, phase: "ready" });
  await toggleBookmark(deps, ID_A, "水", false, d.dispatch);
  assert.deepEqual(calls, [`PUT bookmark ${ID_A}`]);
  assert.deepEqual(summaries[0], { savedCount: 5, maxSaved: null, remaining: null });
  assert.equal(savedCountText(summaries[0]), "5 từ");
  assert.equal(savedCountText(summary(3)), "3 / 20 từ");
});

test("reducer ignores a second toggle while one is in flight", () => {
  const busy = bookmarkReducer({ phase: "ready", saved: false, busy: false, notice: null }, { type: "toggling" });
  assert.equal(bookmarkReducer(busy, { type: "toggling" }), busy);
});

function renderToggle(state: BookmarkState) {
  const { BookmarkToggleView } = testRequire("./bookmark-control") as typeof import("./bookmark-control");
  return <BookmarkToggleView surface="水" state={state} onToggle={() => {}} />;
}

test("toggle button: labels, loading and busy states are accessible", () => {
  const loading = renderToStaticMarkup(renderToggle(INITIAL_BOOKMARK_STATE));
  assert.match(loading, /disabled/);
  assert.match(loading, /aria-busy="true"/);
  const unsaved = renderToStaticMarkup(renderToggle({ phase: "ready", saved: false, busy: false, notice: null }));
  assert.match(unsaved, /aria-label="Lưu từ 水"/);
  assert.match(unsaved, />Lưu từ</);
  assert.doesNotMatch(unsaved, /disabled/);
  const saved = renderToStaticMarkup(renderToggle({ phase: "ready", saved: true, busy: false, notice: { kind: "status", text: "Đã lưu từ 水." } }));
  assert.match(saved, />Đã lưu</);
  assert.match(saved, /role="status"[^>]*>Đã lưu từ 水\./, "save is announced in a live region");
});

// ---------------------------------------------------------------- Saved

const page = (entries: SavedPageDto["items"], nextCursor: string | null, count = entries.length, max: number | null = 20): SavedPageDto => ({ items: entries, nextCursor, summary: summary(count, max) });
const available = (id: string, ja: string, vi: string, kind = "vocabulary") =>
  ({ itemId: id, saved: true as const, availability: "available" as const, item: { id, key: `k-${id.slice(0, 2)}`, revision: 1, kind, displayTextJa: ja, displayTextVi: vi } });
const gone = (id: string) => ({ itemId: id, saved: true as const, availability: "unavailable" as const });
const reduce = (state: SavedListState, ...actions: SavedAction[]) => actions.reduce(savedReducer, state);

function renderSaved(state: SavedListState) {
  const { SavedBrowserView } = testRequire("./saved-browser") as typeof import("./saved-browser");
  return renderToStaticMarkup(<SavedBrowserView state={state} onRetry={() => {}} onLoadMore={() => {}} onUnsave={() => {}} />);
}

test("Saved: loading shows a busy skeleton, never fake rows", () => {
  const html = renderSaved(INITIAL_SAVED_STATE);
  assert.match(html, /Đang tải từ đã lưu/);
  assert.doesNotMatch(html, /Bỏ lưu/);
});

test("Saved: no Guest yet is an honest empty state with a way to explore (nothing requested)", () => {
  const html = renderSaved(reduce(INITIAL_SAVED_STATE, { type: "noGuest" }));
  assert.match(html, /Chưa có từ nào được lưu/);
  assert.match(html, /href="\/skills\/vocabulary\/explore"/);
  assert.doesNotMatch(html, /Dữ liệu minh họa/);
});

test("Saved: list, count header, unavailable entry still unsavable, links to Explore with the word", () => {
  const html = renderSaved(reduce(INITIAL_SAVED_STATE, { type: "loaded", append: false, page: page([available(ID_A, "水", "nước"), gone(ID_GONE)], null, 2) }));
  assert.match(html, /2 \/ 20 từ/);
  assert.match(html, /水/);
  assert.match(html, /nước/);
  assert.ok(html.includes(UNAVAILABLE_TEXT));
  assert.match(html, new RegExp(`href="/skills/vocabulary/explore\\?item=${ID_A}"`));
  assert.equal((html.match(/>Bỏ lưu</g) ?? []).length, 2, "both rows have Bỏ lưu");
  assert.match(html, /aria-label="Bỏ lưu nội dung không còn khả dụng"/);
  assert.doesNotMatch(html, new RegExp(`explore\\?item=${ID_GONE}`), "an unavailable entry is not a link");
  assert.doesNotMatch(html, /Dữ liệu minh họa/);
});

test("Saved: a signed-in user sees a plain count without a limit", () => {
  const html = renderSaved(reduce(INITIAL_SAVED_STATE, { type: "loaded", append: false, page: page([available(ID_A, "水", "nước")], null, 41, null) }));
  assert.match(html, />41 từ</);
  assert.doesNotMatch(html, /\/ 20/);
});

test("Saved: Tải thêm appends the next keyset page without duplicates and keeps rows on a load-more error", () => {
  const first = reduce(INITIAL_SAVED_STATE, { type: "loaded", append: false, page: page([available(ID_A, "水", "nước")], "cur", 2) });
  assert.match(renderSaved(first), />Tải thêm</);
  const more = reduce(first, { type: "more" }, { type: "loaded", append: true, page: page([available(ID_A, "水", "nước"), available(ID_B, "火", "lửa")], null, 2) });
  assert.deepEqual(more.rows.map((r) => r.itemId), [ID_A, ID_B]);
  assert.equal(more.nextCursor, null);
  assert.doesNotMatch(renderSaved(more), />Tải thêm</);
  const failed = reduce(first, { type: "more" }, { type: "failed", append: true, message: "Lỗi tải" });
  assert.equal(failed.rows.length, 1);
  assert.match(renderSaved(failed), /Lỗi tải/);
  assert.match(renderSaved(failed), />Thử tải lại</);
});

test("Saved: loading to error and to empty transitions", () => {
  const error = reduce(INITIAL_SAVED_STATE, { type: "failed", append: false, message: "Không thể tải danh sách từ đã lưu. Vui lòng thử lại." });
  assert.equal(error.status, "error");
  assert.match(renderSaved(error), /Không thể tải từ đã lưu/);
  const empty = reduce(INITIAL_SAVED_STATE, { type: "loaded", append: false, page: page([], null, 0) });
  assert.match(renderSaved(empty), /Chưa có từ nào được lưu/);
});

test("Saved: loadSavedPage requests the cursor, mirrors the summary and treats a lost Guest as empty", async () => {
  const { deps, session } = setup({ guestExists: true });
  const requested: Array<[string | null, number]> = [];
  const summaries: BookmarkSummaryDto[] = [];
  const base = { ...deps, setSummary: (s: BookmarkSummaryDto) => { summaries.push(s); } };
  let state = INITIAL_SAVED_STATE;
  const dispatch = (a: SavedAction) => { state = savedReducer(state, a); };
  await loadSavedPage({ ...base, list: async (after, limit) => { requested.push([after, limit]); return page([available(ID_A, "水", "nước")], "next", 3); } }, null, false, dispatch);
  assert.deepEqual(requested, [[null, 20]]);
  assert.deepEqual(summaries, [summary(3)]);
  assert.equal(state.nextCursor, "next");
  await session.detect();
  await loadSavedPage({ ...base, list: async () => { throw apiError(401, "unauthorized"); } }, null, false, dispatch);
  assert.deepEqual([state.status, state.rows.length], ["ready", 0], "lost Guest = nothing saved yet, no error");
  assert.equal(session.getSnapshot().identity, "none");
  await loadSavedPage({ ...base, list: async () => { throw apiError(503, "content_unavailable"); } }, null, false, dispatch);
  assert.equal(state.status, "error");
});

test("Saved: unsave frees the slot, removes the row and updates the count; failures keep the row", async () => {
  const { deps, calls, failures, session } = setup({ guestExists: true });
  await session.detect();
  let state = reduce(INITIAL_SAVED_STATE, { type: "loaded", append: false, page: page([available(ID_A, "水", "nước"), gone(ID_GONE)], null, 5) });
  const dispatch = (a: SavedAction) => { state = savedReducer(state, a); };
  const pending = unsaveRow(deps, ID_GONE, "nội dung không còn khả dụng", dispatch);
  assert.deepEqual(state.pending, [ID_GONE]);
  await pending;
  assert.deepEqual(calls.slice(-1), [`DELETE bookmark ${ID_GONE}`]);
  assert.deepEqual(state.rows.map((r) => r.itemId), [ID_A], "an unavailable entry can be unsaved");
  assert.equal(state.summary?.savedCount, 3);
  assert.deepEqual(state.pending, []);
  assert.equal(state.notice?.kind, "status");
  failures.remove.push(apiError(503, "content_unavailable"));
  await unsaveRow(deps, ID_A, "từ 水", dispatch);
  assert.deepEqual(state.rows.map((r) => r.itemId), [ID_A], "failed unsave keeps the row");
  assert.equal(state.notice?.kind, "error");
  assert.ok(!calls.includes("POST /guest/session"), "unsave never creates a Guest");
});

// ---------------------------------------------------------------- Explore + Account

test("Explore link helpers accept only a canonical UUID", () => {
  assert.equal(exploreItemHref(ID_A), `/skills/vocabulary/explore?item=${ID_A}`);
  assert.equal(parseFocusId(ID_A), ID_A);
  assert.equal(parseFocusId("../etc"), null);
  assert.equal(parseFocusId(null), null);
});

function renderExplore(extra: Record<string, unknown>) {
  const { ExploreBrowserView } = testRequire("./explore-browser") as typeof import("./explore-browser");
  const base: ExploreListState = {
    seq: 1, query: "", status: "ready", nextCursor: null, loadingMore: false, moreError: null, error: null,
    items: [{ id: ID_A, surface: "水", reading: "みず", meaningVi: "nước", usageNoteVi: null }],
  };
  return renderToStaticMarkup(<ExploreBrowserView state={base} searchValue="" onSearchChange={() => {}} onRetry={() => {}} onLoadMore={() => {}} {...extra} />);
}

test("Explore detail: bookmark control appears for real words and is absent for demo words", () => {
  const withButton = renderExplore({ renderBookmark: (entry: { surface: string }) => <button type="button">Lưu từ {entry.surface}</button> });
  assert.match(withButton, /Lưu từ 水/);
  const demo = renderExplore({ demo: true });
  assert.doesNotMatch(demo, /Lưu từ/);
  assert.match(demo, /Dữ liệu minh họa/);
});

test("Explore detail opens the word chosen in Saved, even when it is not on the loaded page", () => {
  const pinned = { id: ID_B, surface: "火", reading: "ひ", meaningVi: "lửa", usageNoteVi: null };
  const html = renderExplore({ initialSelectedId: ID_B, pinned });
  assert.match(html, /aria-label="Chi tiết từ 火"/);
  const failed = renderExplore({ initialSelectedId: ID_B, pinnedNote: "Không mở được từ đã chọn." });
  assert.match(failed, /Không mở được từ đã chọn\./);
  assert.match(failed, /aria-label="Chi tiết từ 水"/, "falls back to the first loaded word");
});

function renderUsage(props: Record<string, unknown>) {
  const { GuestUsageView } = testRequire("../../account/guest-usage") as typeof import("../../account/guest-usage");
  return renderToStaticMarkup(<GuestUsageView identity="present" quota={null} summary={null} failed={false} {...props} />);
}

test("Account menu Guest rows: numbers from the server, 'chưa dùng' without a Guest, reset note always", () => {
  const withGuest = renderUsage({
    quota: { localDate: "2026-11-29", timeZone: "Asia/Ho_Chi_Minh", dailyLimit: 2, used: 1, remaining: 1, resetsAt: "x" },
    summary: summary(7),
  });
  assert.match(withGuest, /Mở bài mới hôm nay: <strong>1 \/ 2<\/strong>/);
  assert.match(withGuest, /Từ đã lưu: <strong>7 \/ 20<\/strong>/);
  assert.ok(withGuest.includes("Lượt mở bài làm mới lúc 0:00 (giờ Việt Nam)"));
  const none = renderUsage({ identity: "none" });
  assert.match(none, /Mở bài mới hôm nay: <strong>chưa dùng<\/strong>/);
  assert.match(none, /Từ đã lưu: <strong>chưa dùng<\/strong>/);
  assert.ok(none.includes("Lượt mở bài làm mới lúc 0:00 (giờ Việt Nam)"));
  assert.doesNotMatch(none, /\d \/ \d/, "no invented numbers");
  assert.match(renderUsage({}), /<strong>…<\/strong>/, "loading placeholder, not a number");
  assert.match(renderUsage({ failed: true }), /chưa tải được/);
});

test("Account menu: Guest rows exist only in the anonymous state, never for users", () => {
  const source = readFileSync(join(__dirname, "..", "..", "..", "..", "src", "components", "account", "account-menu.tsx"), "utf8");
  assert.match(source, /status === "guest" && <GuestUsage \/>/);
  assert.equal((source.match(/<GuestUsage/g) ?? []).length, 1);
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module, { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { SkillContentDto, SkillContentPageDto } from "../../../api/skills";
import {
  EXPLORE_PAGE_SIZE,
  INITIAL_EXPLORE_STATE,
  exploreQuery,
  exploreReducer,
  mergeEntries,
  summaryText,
  toExploreEntry,
  type ExploreListState,
} from "./explore-data";
import { DEMO_LABEL, DEMO_VOCAB_ID_PREFIX, demoExploreEntries, demoFallbackEnabled, withDemoFallback } from "./explore-demo";

// The Node test runner resolves neither "@/..." aliases nor CSS Modules (same approach as kanji.test.tsx).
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
const ID_C = "33333333-3333-4333-8333-333333333333";
const vocab = (id: string, payload: Record<string, unknown>, extra: Partial<SkillContentDto> = {}): SkillContentDto =>
  ({ id, key: `vo-${id.slice(0, 2)}`, revision: 1, kind: "vocabulary", displayTextJa: "", displayTextVi: "", payload, ...extra }) as SkillContentDto;
const withUsage = vocab(ID_A, { surface: "ありがとう", reading: "ありがとう", glossVi: "Cảm ơn", usageNoteVi: "Dùng với bạn bè và người thân." });
const kanjiReading = vocab(ID_B, { surface: "学校", reading: "がっこう", glossVi: "Trường học" });
const bare = vocab(ID_C, {}, { displayTextJa: "こんにちは", displayTextVi: "Xin chào" });
const page = (items: SkillContentDto[], nextCursor: string | null = null): SkillContentPageDto => ({ items, nextCursor });

const startSearch = (seq: number, query = ""): ExploreListState => exploreReducer(INITIAL_EXPLORE_STATE, { type: "search", seq, query });
const ready = (items: SkillContentDto[], nextCursor: string | null = null, query = ""): ExploreListState =>
  exploreReducer(startSearch(1, query), { type: "loaded", seq: 1, append: false, page: page(items, nextCursor) });

function render(state: ExploreListState, demo = false, searchValue = "") {
  const { ExploreBrowserView } = testRequire("./explore-browser") as typeof import("./explore-browser");
  return renderToStaticMarkup(<ExploreBrowserView state={state} demo={demo} searchValue={searchValue} onSearchChange={() => {}} onRetry={() => {}} onLoadMore={() => {}} />);
}

test("mapping: surface, reading, gloss and usage note come from the payload; falls back to display text", () => {
  assert.deepEqual(toExploreEntry(withUsage), { id: ID_A, surface: "ありがとう", reading: null, meaningVi: "Cảm ơn", usageNoteVi: "Dùng với bạn bè và người thân." });
  assert.deepEqual(toExploreEntry(kanjiReading), { id: ID_B, surface: "学校", reading: "がっこう", meaningVi: "Trường học", usageNoteVi: null });
  assert.deepEqual(toExploreEntry(bare), { id: ID_C, surface: "こんにちは", reading: null, meaningVi: "Xin chào", usageNoteVi: null });
  // A foreign kind or an Item with no surface at all is never rendered.
  assert.equal(toExploreEntry({ ...withUsage, kind: "kanji" } as unknown as SkillContentDto), null);
  assert.equal(toExploreEntry(vocab(ID_C, {})), null);
});

test("query: type vocabulary, q passed through unmodified, blank omitted, cursor untouched", () => {
  assert.deepEqual(exploreQuery("", null), { type: "vocabulary", limit: EXPLORE_PAGE_SIZE });
  assert.deepEqual(exploreQuery("ありがとう", null), { type: "vocabulary", q: "ありがとう", limit: EXPLORE_PAGE_SIZE });
  assert.deepEqual(exploreQuery("cảm ơn", "opaque+cursor=="), { type: "vocabulary", q: "cảm ơn", limit: EXPLORE_PAGE_SIZE, after: "opaque+cursor==" });
});

test("reducer: loading -> content, loading -> empty, loading -> error -> retry", () => {
  const loading = startSearch(1);
  assert.equal(loading.status, "loading");
  assert.equal(ready([withUsage, kanjiReading]).items.length, 2);
  const empty = ready([]);
  assert.deepEqual([empty.status, empty.items.length], ["ready", 0]);
  const failed = exploreReducer(loading, { type: "failed", seq: 1, append: false, message: "Lỗi" });
  assert.deepEqual([failed.status, failed.error], ["error", "Lỗi"]);
  const retry = exploreReducer(failed, { type: "search", seq: 2, query: "" }); // retry re-issues the search
  assert.equal(retry.status, "loading");
  assert.equal(exploreReducer(retry, { type: "loaded", seq: 2, append: false, page: page([withUsage]) }).status, "ready");
});

test("reducer: superseded results are ignored; load-more appends, dedupes and keeps items on error", () => {
  const first = ready([withUsage], "c1");
  const searching = exploreReducer(first, { type: "search", seq: 2, query: "x" });
  assert.equal(exploreReducer(searching, { type: "loaded", seq: 1, append: false, page: page([withUsage]) }), searching);
  const more = exploreReducer(first, { type: "more", seq: 1 });
  assert.equal(more.loadingMore, true);
  const failedMore = exploreReducer(more, { type: "failed", seq: 1, append: true, message: "Lỗi mạng" });
  assert.deepEqual([failedMore.status, failedMore.items.length, failedMore.moreError, failedMore.nextCursor], ["ready", 1, "Lỗi mạng", "c1"]);
  const retried = exploreReducer(exploreReducer(failedMore, { type: "more", seq: 1 }), { type: "loaded", seq: 1, append: true, page: page([withUsage, kanjiReading]) });
  assert.deepEqual(retried.items.map((e) => e.id), [ID_A, ID_B]);
  assert.equal(retried.nextCursor, null);
  assert.equal(mergeEntries([], []).length, 0);
});

test("summary: no invented totals", () => {
  assert.equal(summaryText(14, false, false), "14 từ đã xuất bản");
  assert.equal(summaryText(20, true, false), "Đã tải 20 từ đã xuất bản · còn nội dung khác");
  assert.equal(summaryText(3, false, true), "3 từ phù hợp");
});

test("view: loading shows a busy skeleton, never content or empty", () => {
  const html = render(startSearch(1));
  assert.match(html, /Đang tải từ vựng/);
  assert.doesNotMatch(html, /Chưa có từ vựng đã xuất bản/);
});

test("view: error shows a retry; empty shows the honest message; searched-empty has its own hint", () => {
  const failed = exploreReducer(startSearch(1), { type: "failed", seq: 1, append: false, message: "Không kết nối được" });
  const errorHtml = render(failed);
  assert.match(errorHtml, /Không thể tải từ vựng/);
  assert.match(errorHtml, /Thử lại/);
  assert.match(render(ready([])), /Chưa có từ vựng đã xuất bản/);
  const searched = render(ready([], null, "zzz"), false, "zzz");
  assert.match(searched, /Không tìm thấy từ phù hợp/);
  assert.match(searched, /Thử chữ Nhật hoặc nghĩa tiếng Việt khác/);
});

test("view: copy says Japanese text or Vietnamese meaning, not romaji", () => {
  const html = render(ready([withUsage]));
  assert.match(html, /Tìm theo chữ Nhật hoặc nghĩa tiếng Việt\./);
  assert.doesNotMatch(html, /romaji|kana,/i);
});

test("view: row shows surface and meaning; reading only when it differs from the surface", () => {
  const html = render(ready([withUsage, kanjiReading]));
  const rows = [...html.matchAll(/<li><button[\s\S]*?<\/button><\/li>/g)].map((m) => m[0]);
  assert.equal(rows.length, 2);
  assert.match(rows[0], /ありがとう/);
  assert.match(rows[0], /Cảm ơn/);
  assert.doesNotMatch(rows[0], /resultReading/); // reading equals surface
  assert.match(rows[1], /resultReading[^>]*>がっこう/);
});

test("view: count line and Tải thêm follow the cursor; a load-more error keeps items and offers retry", () => {
  const more = render(ready([withUsage], "c1"));
  assert.match(more, /Đã tải 1 từ đã xuất bản · còn nội dung khác/);
  assert.match(more, /Tải thêm/);
  const complete = render(ready([withUsage]));
  assert.match(complete, /1 từ đã xuất bản/);
  assert.doesNotMatch(complete, /Tải thêm/);
  const failedMore = exploreReducer(exploreReducer(ready([withUsage], "c1"), { type: "more", seq: 1 }), { type: "failed", seq: 1, append: true, message: "Lỗi mạng" });
  const html = render(failedMore);
  assert.match(html, /Lỗi mạng/);
  assert.match(html, /Thử tải lại/);
  assert.match(html, /ありがとう/);
});

test("view: detail shows 'Cách dùng' only when usageNoteVi exists", () => {
  assert.match(render(ready([withUsage])), /Cách dùng[\s\S]*Dùng với bạn bè và người thân\./);
  assert.doesNotMatch(render(ready([kanjiReading])), /Cách dùng/);
});

test("view: detail hides fields the backend does not provide; pronunciation is a labelled disabled placeholder", () => {
  const html = render(ready([withUsage]));
  for (const hidden of [/Tiến độ học/, /Đánh dấu/, /Chủ đề/, /Từ liên quan/, /aria-label="Ví dụ"/, /Lưu từ/, /Bỏ lưu/, /aria-pressed/]) assert.doesNotMatch(html, hidden);
  assert.match(html, /<button[^>]*disabled=""[^>]*aria-label="Phát âm từ ありがとう: chưa có âm thanh"/);
  assert.match(html, /Chưa có âm thanh/);
  // Reading equal to surface is not repeated in the detail either.
  assert.doesNotMatch(html, /kanaReading/);
  assert.match(render(ready([kanjiReading])), /kanaReading[^>]*>がっこう/);
});

test("view: loaded real items never carry the demo label", () => {
  assert.doesNotMatch(render(ready([withUsage])), new RegExp(DEMO_LABEL));
});

test("demo flag: off by default, on only for the exact string; demo only replaces a confirmed unsearched empty", () => {
  assert.equal(demoFallbackEnabled(undefined), false);
  assert.equal(demoFallbackEnabled("1"), false);
  assert.equal(demoFallbackEnabled("TRUE"), false);
  assert.equal(demoFallbackEnabled("true"), true);
  const empty = ready([]);
  assert.equal(withDemoFallback(empty, false).demo, false);
  assert.equal(withDemoFallback(empty, false).state.items.length, 0);
  const on = withDemoFallback(empty, true);
  assert.equal(on.demo, true);
  assert.ok(on.state.items.length > 0);
  assert.ok(on.state.items.every((e) => e.id.startsWith(DEMO_VOCAB_ID_PREFIX)));
  // Never replaces loading, errors, searched-empty, a partial page or real content.
  assert.equal(withDemoFallback(startSearch(1), true).demo, false);
  assert.equal(withDemoFallback(exploreReducer(startSearch(1), { type: "failed", seq: 1, append: false, message: "x" }), true).demo, false);
  assert.equal(withDemoFallback(ready([], null, "zzz"), true).demo, false);
  assert.equal(withDemoFallback(ready([withUsage]), true).demo, false);
  assert.ok(demoExploreEntries().every((e) => e.usageNoteVi === null));
});

test("demo flag on: the view is labelled 'Dữ liệu minh họa' and hides the count line", () => {
  const shown = withDemoFallback(ready([]), true);
  const html = render(shown.state, shown.demo);
  assert.match(html, /Dữ liệu minh họa/);
  assert.doesNotMatch(html, /resultCount/);
});

test("demo screens are labelled: Home, Saved and study sessions carry 'Dữ liệu minh họa'", () => {
  const src = (f: string) => readFileSync(join(__dirname, "..", "..", "..", "..", "src", "components", "skills", "vocabulary", f), "utf8");
  for (const file of ["vocabulary-home.tsx", "word-browser.tsx", "study-session.tsx"]) assert.match(src(file), /Dữ liệu minh họa/, file);
  assert.doesNotMatch(src("word-browser.tsx"), /mode/);
});

test("Explore no longer imports the demo catalogue except through the labelled demo fallback", () => {
  const src = readFileSync(join(__dirname, "..", "..", "..", "..", "src", "components", "skills", "vocabulary", "explore-browser.tsx"), "utf8");
  assert.doesNotMatch(src, /vocabulary-data|VOCABULARY_WORDS/);
});

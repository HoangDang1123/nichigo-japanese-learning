import assert from "node:assert/strict";
import Module from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ApiError } from "../../api";
import { AssessmentError, type Answer, type AttemptResult, type AttemptView, type PublicQuestion } from "../../api/assessment";
import type { PathDto } from "../../api/learning-path";
import {
  KANA_ROWS, answeredCount, applyKanaKey, committable, describeAnswer, entryCardView, matchTap, orderAdd, orderRemove, pairNumber, sessionFromAttempt,
  sessionReducer, splitBlank, submitState, unansweredIndexes, type MatchingState,
} from "./assessment-model";
import { AutosaveController, createDraftStore, restoreDraft, type DraftStorage } from "./autosave";
import { SCREEN_LOADING, loadScreen, type ScreenDeps } from "./assessment-data";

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
const renderers = () => require("./question-renderers") as typeof import("./question-renderers");
const kana = () => require("./kana-input") as typeof import("./kana-input");
const resultView = () => require("./result-view") as typeof import("./result-view");
const entry = () => require("./assessment-entry") as typeof import("./assessment-entry");
const skeleton = () => require("./assessment-skeleton") as typeof import("./assessment-skeleton");
/* eslint-enable @typescript-eslint/no-require-imports */

// ---- FIXTURES (test data only; not backend data and not learning content) ----
const base = { revision: 1, promptJa: null };
const qChoice: PublicQuestion = { ...base, questionId: "q1", position: 1, promptVi: "Chọn", kind: "single_choice", options: [{ key: "a", text: "A" }, { key: "b", text: "B" }] };
const qMatch: PublicQuestion = { ...base, questionId: "q2", position: 2, promptVi: "Ghép", kind: "matching_pairs",
  pairsLeft: [{ key: "l1", text: "L1" }, { key: "l2", text: "L2" }], pairsRight: [{ key: "r2", text: "R2" }, { key: "r1", text: "R1" }] };
const qFillText: PublicQuestion = { ...base, questionId: "q3", position: 3, promptVi: "Điền", kind: "fill_blank", textJa: "これは［＿］です", options: null };
const qFillChoice: PublicQuestion = { ...base, questionId: "q3c", position: 3, promptVi: "Điền", kind: "fill_blank", textJa: "これは［＿］です", options: [{ key: "o1", text: "O1" }, { key: "o2", text: "O2" }] };
const qOrder: PublicQuestion = { ...base, questionId: "q4", position: 4, promptVi: "Sắp xếp", kind: "ordering", segments: [{ key: "s2", text: "S2" }, { key: "s1", text: "S1" }] };
const qTyped: PublicQuestion = { ...base, questionId: "q5", position: 5, promptVi: "Gõ", kind: "typed_answer" };
const attemptOf = (answers: Record<string, Answer> = {}, version = 1): AttemptView => ({
  attemptId: "att-1", lessonSlug: "fixture", status: "in_progress", version, startedAt: "t", expiresAt: "t2", questions: [qChoice, qMatch, qFillText, qOrder, qTyped], answers,
});
const FULL: Record<string, Answer> = {
  q1: { optionKey: "a" }, q2: { pairs: [{ leftKey: "l1", rightKey: "r1" }, { leftKey: "l2", rightKey: "r2" }] }, q3: { text: "か" }, q4: { order: ["s1", "s2"] }, q5: { text: "あ" },
};

test("question kinds produce the contract Answer shape (committable)", () => {
  assert.deepEqual(committable(qChoice, { optionKey: "a" }), { optionKey: "a" });
  assert.equal(committable(qChoice, { optionKey: "zzz" }), null);
  assert.equal(committable(qMatch, { pairs: [{ leftKey: "l1", rightKey: "r1" }] }), null, "partial pairing is only a draft");
  assert.deepEqual(committable(qMatch, FULL.q2), FULL.q2);
  assert.equal(committable(qOrder, { order: ["s1"] }), null);
  assert.deepEqual(committable(qOrder, FULL.q4), FULL.q4);
  assert.deepEqual(committable(qFillText, { text: "か" }), { text: "か" });
  assert.equal(committable(qFillText, { text: "  " }), null);
  assert.deepEqual(committable(qFillChoice, { optionKey: "o2" }), { optionKey: "o2" });
  assert.equal(committable(qFillChoice, { text: "x" }), null);
  assert.deepEqual(committable(qTyped, { text: "あ" }), { text: "あ" });
  assert.equal(committable(qTyped, undefined), null);
});

test("matching and ordering tap logic", () => {
  let s: MatchingState = { pairs: [], selectedLeft: null };
  s = matchTap(s, "right", "r1");
  assert.deepEqual(s, { pairs: [], selectedLeft: null }, "a right card without a selected left does nothing");
  s = matchTap(s, "left", "l1");
  assert.equal(s.selectedLeft, "l1");
  s = matchTap(s, "left", "l1");
  assert.equal(s.selectedLeft, null, "tapping the selected left card again deselects it");
  s = matchTap(matchTap(s, "left", "l2"), "right", "r1");
  assert.deepEqual(s, { pairs: [{ leftKey: "l2", rightKey: "r1" }], selectedLeft: null });
  s = matchTap(matchTap(s, "left", "l1"), "right", "r2");
  assert.equal(pairNumber(s.pairs, "left", "l2"), 1);
  assert.equal(pairNumber(s.pairs, "right", "r2"), 2);
  assert.equal(pairNumber(s.pairs, "left", "nope"), null);
  s = matchTap(s, "right", "r1");
  assert.deepEqual(s.pairs, [{ leftKey: "l1", rightKey: "r2" }], "tapping a paired card unpairs it");
  assert.deepEqual(orderAdd(orderAdd([], "a"), "b"), ["a", "b"]);
  assert.deepEqual(orderAdd(["a"], "a"), ["a"]);
  assert.deepEqual(orderRemove(["a", "b", "c"], "b"), ["a", "c"]);
  assert.deepEqual(splitBlank("これは［＿］です"), { before: "これは", after: "です", hasSlot: true });
});

test("renderers render each kind with Japanese language markup and accessible semantics", () => {
  const r = renderers();
  const noop = () => undefined;
  const choice = renderToStaticMarkup(createElement(r.QuestionBody, { question: qChoice, answer: { optionKey: "b" }, onChange: noop }));
  assert.match(choice, /role="radiogroup"/);
  assert.equal((choice.match(/role="radio"/g) ?? []).length, 2);
  assert.match(choice, /lang="ja"/);
  const match = renderToStaticMarkup(createElement(r.QuestionBody, { question: qMatch, answer: { pairs: [{ leftKey: "l1", rightKey: "r1" }] }, onChange: noop }));
  assert.match(match, /aria-pressed="true"/);
  assert.match(match, /đã ghép số 1 với R1/);
  assert.match(match, /pairBadge/);
  const fillText = renderToStaticMarkup(createElement(r.QuestionBody, { question: qFillText, answer: { text: "か" }, onChange: noop }));
  assert.match(fillText, /これは/); assert.match(fillText, /Chỗ trống đã điền: か/);
  const fillChoice = renderToStaticMarkup(createElement(r.QuestionBody, { question: qFillChoice, answer: undefined, onChange: noop }));
  assert.match(fillChoice, /role="radiogroup"/); assert.match(fillChoice, /Chỗ trống/);
  const order = renderToStaticMarkup(createElement(r.QuestionBody, { question: qOrder, answer: { order: ["s1"] }, onChange: noop }));
  assert.match(order, /Vị trí 1: S1/); assert.match(order, /S2/);
  const typed = renderToStaticMarkup(createElement(r.QuestionBody, { question: qTyped, answer: undefined, onChange: noop }));
  assert.match(typed, /lang="ja"/);
});

test("kana pad: layout, characters, backspace, hint and input attributes", () => {
  assert.ok(KANA_ROWS.hiragana.flat().includes("を") && KANA_ROWS.hiragana.flat().includes("ん"));
  for (const ch of ["が", "ぱ", "ゃ", "ゅ", "ょ", "っ", "ぁ", "ぉ", "ー", "、", "。"]) assert.ok(KANA_ROWS.hiragana.flat().includes(ch), ch);
  assert.ok(KANA_ROWS.katakana.flat().includes("ヲ") && KANA_ROWS.katakana.flat().includes("ン") && KANA_ROWS.katakana.flat().includes("ー") && KANA_ROWS.katakana.flat().includes("ッ"));
  assert.equal(KANA_ROWS.katakana.flat().filter(Boolean).length, KANA_ROWS.hiragana.flat().filter(Boolean).length);
  assert.deepEqual(applyKanaKey("あい", 2, 2, "う"), { value: "あいう", caret: 3 });
  assert.deepEqual(applyKanaKey("あう", 1, 1, "い"), { value: "あいう", caret: 2 }, "inserts at the caret");
  assert.deepEqual(applyKanaKey("あいう", 1, 3, "え"), { value: "あえ", caret: 2 }, "replaces the selection");
  assert.deepEqual(applyKanaKey("あい", 2, 2, "backspace"), { value: "あ", caret: 1 });
  assert.deepEqual(applyKanaKey("あい", 0, 0, "backspace"), { value: "あい", caret: 0 });
  assert.deepEqual(applyKanaKey("あいう", 0, 2, "backspace"), { value: "う", caret: 0 });
  assert.deepEqual(applyKanaKey("あ", 1, 1, " "), { value: "あ ", caret: 2 });
  const html = renderToStaticMarkup(createElement(kana().KanaInput, { id: "k", label: "Nhập", value: "", onChange: () => undefined }));
  assert.match(html, /Gõ bằng kana \(hiragana\/katakana\)/);
  assert.match(html, /Nếu bộ gõ đổi sang Kanji, hãy chọn lại dạng kana/);
  assert.match(html, /Ẩn bàn phím kana/, "open by default");
  assert.match(html, /autoComplete="off"|autocomplete="off"/i); assert.match(html, /autoCorrect="off"|autocorrect="off"/i);
  assert.match(html, /autoCapitalize="off"|autocapitalize="off"/i); assert.match(html, /spellCheck="false"|spellcheck="false"/i);
  assert.match(html, /aria-expanded="true"/); assert.match(html, />Hiragana</); assert.match(html, />Katakana</);
  assert.match(html, /aria-label="Dấu cách"/); assert.match(html, /aria-label="Xóa ký tự trước"/);
});

test("session reducer, submit gating and question dots", () => {
  let s = sessionFromAttempt(attemptOf());
  assert.equal(answeredCount(s), 0);
  assert.deepEqual(unansweredIndexes(s), [0, 1, 2, 3, 4]);
  assert.deepEqual(submitState(s), { canSubmit: false, reason: "unanswered" });
  for (const [id, a] of Object.entries(FULL)) s = sessionReducer(s, { type: "answer", questionId: id, answer: a });
  assert.equal(answeredCount(s), 5);
  assert.deepEqual(submitState(s), { canSubmit: false, reason: "unsynced" }, "answered but not yet saved on the server");
  assert.equal(Object.keys(s.pending).length, 5);
  s = sessionReducer(s, { type: "synced", version: 2, sent: s.pending });
  assert.equal(s.version, 2);
  assert.deepEqual(submitState(s), { canSubmit: true, reason: "ok" });
  s = sessionReducer(s, { type: "status", save: "error" });
  assert.equal(submitState(s).canSubmit, false, "a failed save blocks submit");
  s = sessionReducer({ ...s, save: "saved" }, { type: "answer", questionId: "q2", answer: { pairs: [{ leftKey: "l1", rightKey: "r1" }] } });
  assert.deepEqual(unansweredIndexes(s), [1], "unpairing makes the question unanswered");
  assert.equal(s.pending.q2, undefined);
  s = sessionReducer(sessionFromAttempt(attemptOf()), { type: "answer", questionId: "q1", answer: { optionKey: "a" } });
  const sent = { ...s.pending };
  s = sessionReducer(s, { type: "answer", questionId: "q1", answer: { optionKey: "b" } });
  s = sessionReducer(s, { type: "synced", version: 2, sent });
  assert.deepEqual(s.pending, { q1: { optionKey: "b" } }, "an answer changed during a save stays pending");
  s = sessionReducer(s, { type: "replace", attempt: attemptOf({ q1: { optionKey: "a" } }, 9) });
  assert.equal(s.version, 9); assert.deepEqual(s.pending, {}); assert.deepEqual(s.answers, { q1: { optionKey: "a" } });
  assert.equal(sessionReducer(s, { type: "goto", index: 99 }).current, 4);
});

// ---- Autosave ----
const memoryStorage = (): DraftStorage & { map: Map<string, string> } => {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
};
const flushMicrotasks = () => new Promise<void>((resolve) => setImmediate(resolve));
type SaveFn = (id: string, version: number, answers: Record<string, Answer>) => Promise<{ version: number; savedAt: string }>;
function harness(opts: { save: SaveFn; online?: () => boolean; version?: number; pending?: Record<string, Answer> }) {
  const timers: Array<{ fn: () => void; ms: number; id: number; live: boolean }> = [];
  const log = { status: [] as string[], synced: [] as number[], conflict: [] as Array<AttemptView | null>, expired: 0, unavailable: 0 };
  const storage = memoryStorage();
  const store = createDraftStore(storage);
  const controller = new AutosaveController({
    attemptId: "att-1", version: opts.version ?? 1, pending: opts.pending, store, save: opts.save, isOnline: opts.online,
    onStatus: (s) => log.status.push(s), onSynced: (v) => log.synced.push(v), onConflict: (a) => log.conflict.push(a),
    onExpired: () => { log.expired += 1; }, onUnavailable: () => { log.unavailable += 1; }, onNotInProgress: () => undefined,
    setTimer: (fn, ms) => { const t = { fn, ms, id: timers.length, live: true }; timers.push(t); return t.id; },
    clearTimer: (h) => { timers[h as number].live = false; },
  });
  const fire = () => { for (const t of timers) if (t.live) { t.live = false; t.fn(); } };
  return { controller, timers, log, storage, fire };
}

test("autosave: debounce ~600 ms, only changed answers, version taken from the response", async () => {
  const calls: Array<{ version: number; answers: Record<string, Answer> }> = [];
  const h = harness({ save: async (_id, version, answers) => { calls.push({ version, answers }); return { version: version + 1, savedAt: "t" }; } });
  h.controller.queue("q1", { optionKey: "a" });
  h.controller.queue("q1", { optionKey: "b" });
  h.controller.queue("q2", { text: "あ" });
  assert.equal(h.timers.filter((t) => t.live).length, 1, "debounced to one timer");
  assert.equal(h.timers.find((t) => t.live)?.ms, 600);
  assert.equal(calls.length, 0);
  h.fire(); await flushMicrotasks();
  assert.deepEqual(calls, [{ version: 1, answers: { q1: { optionKey: "b" }, q2: { text: "あ" } } }]);
  assert.equal(h.controller.currentVersion, 2);
  assert.deepEqual(h.log.synced, [2]);
  assert.equal(h.log.status.at(-1), "saved");
  assert.equal(h.storage.map.size, 0, "draft storage cleared once synced");
  h.controller.queue("q3", { order: ["s1"] });
  h.fire(); await flushMicrotasks();
  assert.deepEqual(calls[1], { version: 2, answers: { q3: { order: ["s1"] } } }, "second save sends only the new answer with the new version");
});

test("autosave: offline queue kept in storage and resent on reconnect with the last known version", async () => {
  let online = false;
  const calls: number[] = [];
  const h = harness({ online: () => online, version: 5, save: async (_id, version) => { calls.push(version); return { version: version + 1, savedAt: "t" }; } });
  h.controller.queue("q1", { optionKey: "a" });
  h.fire(); await flushMicrotasks();
  assert.equal(h.log.status.at(-1), "offline");
  assert.equal(calls.length, 0);
  assert.deepEqual(createDraftStore(h.storage).load("att-1"), { baseVersion: 5, pending: { q1: { optionKey: "a" } } });
  online = true;
  await h.controller.flush();
  assert.deepEqual(calls, [5]);
  assert.equal(h.log.status.at(-1), "saved");
  assert.equal(h.storage.map.size, 0);
  const h2 = harness({ save: async () => { throw new AssessmentError("network", 0, "x"); } });
  h2.controller.queue("q1", { optionKey: "a" }); h2.fire(); await flushMicrotasks();
  assert.equal(h2.log.status.at(-1), "offline"); assert.equal(h2.controller.pendingCount, 1);
  const h3 = harness({ save: async () => { throw new AssessmentError("unknown", 500, "x"); } });
  h3.controller.queue("q1", { optionKey: "a" }); h3.fire(); await flushMicrotasks();
  assert.equal(h3.log.status.at(-1), "error"); assert.equal(h3.controller.pendingCount, 1);
});

test("autosave: conflict replaces local state, expiry and unavailability are reported; stale drafts are dropped", async () => {
  const server = attemptOf({ q1: { optionKey: "b" } }, 7);
  const h = harness({ save: async () => { throw new AssessmentError("version_conflict", 409, "x", server); } });
  h.controller.queue("q1", { optionKey: "a" }); h.fire(); await flushMicrotasks();
  assert.deepEqual(h.log.conflict, [server]);
  assert.equal(h.controller.pendingCount, 0); assert.equal(h.storage.map.size, 0);
  const expired = harness({ save: async () => { throw new AssessmentError("expired", 410, "x"); } });
  expired.controller.queue("q1", { optionKey: "a" }); expired.fire(); await flushMicrotasks();
  assert.equal(expired.log.expired, 1);
  const unavailable = harness({ save: async () => { throw new AssessmentError("unavailable", 409, "x"); } });
  unavailable.controller.queue("q1", { optionKey: "a" }); unavailable.fire(); await flushMicrotasks();
  assert.equal(unavailable.log.unavailable, 1);
  assert.deepEqual(restoreDraft(attemptOf({}, 4), { baseVersion: 4, pending: { q1: { optionKey: "a" }, ghost: { text: "x" } } }), { pending: { q1: { optionKey: "a" } }, stale: false });
  assert.deepEqual(restoreDraft(attemptOf({}, 5), { baseVersion: 4, pending: { q1: { optionKey: "a" } } }), { pending: {}, stale: true });
  assert.deepEqual(restoreDraft(attemptOf(), null), { pending: {}, stale: false });
  const broken = createDraftStore({ getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("full"); }, removeItem: () => { throw new Error("denied"); } });
  assert.equal(broken.load("x"), null); broken.save("x", { baseVersion: 1, pending: { q: { text: "a" } } }); broken.clear("x");
  assert.equal(createDraftStore(null).load("x"), null);
});

// ---- Entry card ----
const sum = (over: Partial<Parameters<typeof entryCardView>[0]>) => ({ hasAssessment: true, passed: false, best: null, latest: null, inProgressAttemptId: null, ...over });
const rs = (score: number, passed: boolean) => ({ attemptId: "a", scorePercent: score, passed, submittedAt: "t" });

test("entry card states", () => {
  assert.deepEqual(entryCardView(sum({ hasAssessment: false })), { kind: "none" });
  assert.deepEqual(entryCardView(sum({})), { kind: "start", label: "Làm bài kiểm tra" });
  assert.equal((entryCardView(sum({}), 5) as { label: string }).label, "Làm bài kiểm tra · 5 câu");
  assert.equal((entryCardView(sum({ inProgressAttemptId: "x" })) as { label: string }).label, "Tiếp tục bài kiểm tra");
  assert.deepEqual(entryCardView(sum({ passed: true, best: rs(100, true), latest: rs(60, false) })), { kind: "passed", label: "Đã đạt", best: 100, action: "Làm lại" });
  assert.deepEqual(entryCardView(sum({ latest: rs(60, false) })), { kind: "failed", label: "Chưa đạt (60%)", score: 60, action: "Làm lại" });
  const e = entry();
  assert.equal(renderToStaticMarkup(createElement(e.AssessmentEntryCard, { view: { kind: "none" }, href: "/x" })), "");
  const passed = renderToStaticMarkup(createElement(e.AssessmentEntryCard, { view: entryCardView(sum({ passed: true, best: rs(90, true) })), href: "/x/assessment" }));
  assert.match(passed, /Đã đạt/); assert.match(passed, /90%/); assert.match(passed, /Làm lại/); assert.match(passed, /href="\/x\/assessment"/);
  for (const view of [entryCardView(sum({})), entryCardView(sum({ latest: rs(60, false) })), entryCardView(sum({ passed: true, best: rs(90, true) }))]) {
    assert.doesNotMatch(renderToStaticMarkup(createElement(e.AssessmentEntryCard, { view, href: "/x" })), /hoàn thành/i, "no completion wording before JPN-040");
  }
});

// ---- Result ----
const resultQuestions: PublicQuestion[] = [qChoice, qMatch];
const result = (over: Partial<AttemptResult> = {}): AttemptResult => ({
  attemptId: "att-1", status: "submitted", submittedAt: "t", scorePercent: 50, correctCount: 1, total: 2, passed: false,
  questions: [
    { questionId: "q1", correct: true, yourAnswer: { optionKey: "a" }, correctAnswer: { optionKey: "a" }, explanationVi: "Giải thích 1", promptVi: null },
    { questionId: "q2", correct: false, yourAnswer: { pairs: [{ leftKey: "l1", rightKey: "r2" }, { leftKey: "l2", rightKey: "r1" }] }, correctAnswer: FULL.q2, explanationVi: null, promptVi: null },
  ], ...over,
});

test("result rendering: score, pass/fail, per-question review and actions", () => {
  const r = resultView();
  const props = { lessonTitle: "Bài mẫu", lessonHref: "/learn/p/x", nextHref: null, nextTitle: null, busy: false, onRetry: () => undefined };
  const failed = renderToStaticMarkup(createElement(r.ResultView, { ...props, result: result(), questions: resultQuestions }));
  assert.match(failed, />50%</); assert.match(failed, /Chưa đạt – cần 80%/); assert.match(failed, /Làm lại \(bộ câu mới\)/); assert.match(failed, /Về bài học/);
  assert.doesNotMatch(failed, /Bài tiếp theo/);
  assert.match(failed, /Giải thích 1/); assert.match(failed, /L1 ↔ R2/); assert.match(failed, /L1 ↔ R1/); assert.match(failed, /Câu trả lời của bạn/); assert.match(failed, /Đáp án đúng/);
  assert.match(failed, /Câu 1: Chọn/);
  const passed = renderToStaticMarkup(createElement(r.ResultView, { ...props, result: result({ passed: true, scorePercent: 100 }), questions: resultQuestions, nextHref: "/learn/p/y", nextTitle: "Bài 2" }));
  assert.match(passed, />Đạt</); assert.match(passed, /Bài tiếp theo: Bài 2/); assert.match(passed, /href="\/learn\/p\/y"/);
  const noSnapshot = renderToStaticMarkup(createElement(r.ResultView, { ...props, result: result(), questions: null }));
  assert.match(noSnapshot, /Không hiển thị được trên thiết bị này/, "key-only answers are not invented when the question snapshot is missing");
  assert.deepEqual(describeAnswer(qTyped, { text: "あ" }), ["あ"]);
  assert.deepEqual(describeAnswer(qOrder, { order: ["s1", "s2"] }), ["S1 S2"]);
  assert.deepEqual(describeAnswer(qChoice, null), []);
});

// ---- Loading transitions ----
const pathBody: PathDto = { id: "p", slug: "fixture-path", title: "P", description: null, revision: 1, stages: [{ id: "s", position: 1, title: "S", description: null, chapters: [{ id: "c", position: 1, title: "C", description: null,
  lessons: [{ id: "l1", placementId: "pl1", slug: "fixture-lesson", position: 1, revision: 1, title: "Bài mẫu 1", summary: null }, { id: "l2", placementId: "pl2", slug: "fixture-lesson-2", position: 2, revision: 1, title: "Bài mẫu 2", summary: null }] }] }] };
const deps = (over: Partial<ScreenDeps> = {}): ScreenDeps => ({
  path: async () => pathBody, start: async () => attemptOf(), get: async () => attemptOf(), questionsFor: () => null, ...over,
});

test("loading to content, resume prompt, result, locked, expired, unavailable and error transitions", async () => {
  assert.equal(SCREEN_LOADING.status, "loading");
  const fresh = await loadScreen(deps(), "fixture-path", "pl1", null);
  assert.ok(fresh.status === "attempt" && !fresh.resumePrompt && fresh.nav.lesson.slug === "fixture-lesson" && fresh.nav.next?.placementId === "pl2");
  const resumed = await loadScreen(deps({ start: async () => attemptOf({ q1: { optionKey: "a" } }) }), "fixture-path", "pl1", null);
  assert.ok(resumed.status === "attempt" && resumed.resumePrompt, "saved answers trigger the resume dialog");
  const submitted = await loadScreen(deps({ get: async () => result(), questionsFor: () => resultQuestions }), "fixture-path", "pl1", "att-1");
  assert.ok(submitted.status === "result" && submitted.questions?.length === 2);
  assert.equal((await loadScreen(deps({ get: async () => attemptOf() }), "fixture-path", "pl1", "att-1")).status, "attempt");
  const fallback = await loadScreen(deps({ get: async () => { throw new AssessmentError("attempt_not_found", 404, "x"); } }), "fixture-path", "pl1", "att-1");
  assert.equal(fallback.status, "attempt", "an unknown attempt falls back to a normal start");
  const kinds: Array<[AssessmentError["kind"], string]> = [["lesson_not_unlocked", "locked"], ["unauthorized", "locked"], ["expired", "expired"], ["unavailable", "unavailable"],
    ["content_not_found", "not-found"], ["network", "error"], ["unknown", "error"]];
  for (const [kind, status] of kinds) {
    const state = await loadScreen(deps({ start: async () => { throw new AssessmentError(kind, 0, "m"); } }), "fixture-path", "pl1", null);
    assert.equal(state.status, status, kind);
  }
  assert.equal((await loadScreen(deps({ path: async () => { throw new ApiError("http_error", 404, "http_404", "x"); } }), "fixture-path", "pl1", null)).status, "not-found");
  assert.equal((await loadScreen(deps({ path: async () => { throw new ApiError("network_error", 0, "network_error", "x"); } }), "fixture-path", "pl1", null)).status, "error");
  assert.equal((await loadScreen(deps(), "fixture-path", "missing", null)).status, "not-found");
  await assert.rejects(loadScreen(deps({ start: async () => { throw new AssessmentError("cancelled", 0, "x"); } }), "fixture-path", "pl1", null));
  const html = renderToStaticMarkup(createElement(skeleton().AssessmentSkeleton));
  assert.match(html, /aria-busy="true"/); assert.match(html, /Đang tải bài kiểm tra…/);
});

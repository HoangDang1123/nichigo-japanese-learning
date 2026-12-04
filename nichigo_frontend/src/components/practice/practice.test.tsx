import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import Module from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ApiError } from "../../api";
import type { Answer, PublicQuestion } from "../../api/assessment";
import type { PathDto } from "../../api/learning-path";
import { PracticeError, type CheckResult, type PracticeSet } from "../../api/practice";
import { entryCardView } from "../assessment/assessment-model";
import { PRACTICE_LOADING, loadPractice, type PracticeDeps } from "./practice-data";
import {
  EMPTY_PRACTICE_MESSAGE, SUMMARY_NOTE, canCheck, practiceHref, practiceReducer, startPractice, summarize, summaryText, type PracticeAction, type PracticeState,
} from "./practice-model";

// The Node test runner resolves neither "@/..." aliases nor CSS Modules (same approach as assessment.test.tsx).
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
const runner = () => require("./practice-runner") as typeof import("./practice-runner");
const entry = () => require("../assessment/assessment-entry") as typeof import("../assessment/assessment-entry");
/* eslint-enable @typescript-eslint/no-require-imports */

// ---- FIXTURES (test data only; not backend data and not learning content) ----
const base = { revision: 1, promptJa: null };
const qChoice: PublicQuestion = { ...base, questionId: "q1", position: 1, promptVi: "Chọn", kind: "single_choice", options: [{ key: "a", text: "A" }, { key: "b", text: "B" }] };
const qTyped: PublicQuestion = { ...base, questionId: "q2", position: 2, promptVi: "Gõ", kind: "typed_answer" };
const qOrder: PublicQuestion = { ...base, questionId: "q3", position: 3, promptVi: "Sắp xếp", kind: "ordering", segments: [{ key: "s1", text: "S1" }, { key: "s2", text: "S2" }] };
const questions = [qChoice, qTyped, qOrder];
const wrong: CheckResult = { correct: false, correctAnswer: { optionKey: "b" }, explanationVi: "Vì sao" };
const right: CheckResult = { correct: true, correctAnswer: { text: "ねこ" }, explanationVi: null };

const run = (state: PracticeState, ...actions: PracticeAction[]) => actions.reduce(practiceReducer, state);
const answerAndCheck = (s: PracticeState, answer: Answer, result: CheckResult) =>
  run(s, { type: "answer", answer }, { type: "check-start" }, { type: "check-done", questionId: s.questions[s.index].questionId, result });

test("flow: answer, check gating, feedback, next and end summary (first check counts)", () => {
  let s = startPractice(questions);
  assert.equal(s.phase, "answering");
  assert.equal(canCheck(s), false, "no answer yet");
  assert.equal(run(s, { type: "check-start" }).phase, "answering", "an empty answer cannot be checked");
  s = run(s, { type: "answer", answer: { optionKey: "zzz" } });
  assert.equal(canCheck(s), false, "an option that is not in the question is not a complete answer");
  s = run(s, { type: "answer", answer: { optionKey: "a" } });
  assert.equal(canCheck(s), true);
  s = run(s, { type: "check-start" });
  assert.equal(s.phase, "checking");
  assert.deepEqual(run(s, { type: "answer", answer: { optionKey: "b" } }).answer, { optionKey: "a" }, "answers are locked while checking");
  assert.equal(run(s, { type: "check-done", questionId: "other", result: wrong }).phase, "checking", "a stale result for another question is ignored");
  s = run(s, { type: "check-done", questionId: "q1", result: wrong });
  assert.equal(s.phase, "feedback");
  assert.deepEqual(s.feedback, wrong);
  assert.deepEqual(run(s, { type: "answer", answer: { optionKey: "b" } }).answer, { optionKey: "a" }, "answer is frozen in feedback");

  // Retry: back to an empty answer, same question; the first (wrong) result stays the counted one.
  s = run(s, { type: "retry" });
  assert.ok(s.phase === "answering" && s.index === 0 && s.answer === undefined && s.feedback === null && s.attempt === 1);
  s = answerAndCheck(s, { optionKey: "b" }, { correct: true, correctAnswer: { optionKey: "b" }, explanationVi: null });
  assert.equal(s.firstResults.q1, false, "a retry never changes the counted result");
  s = run(s, { type: "next" });
  assert.ok(s.phase === "answering" && s.index === 1 && s.answer === undefined && s.feedback === null && s.attempt === 0);
  assert.equal(run(s, { type: "next" }).index, 1, "next is only valid from feedback");

  s = answerAndCheck(s, { text: "ねこ" }, right);
  s = run(s, { type: "next" });
  s = answerAndCheck(s, { order: ["s1", "s2"] }, right);
  s = run(s, { type: "next" });
  assert.equal(s.phase, "done");
  assert.deepEqual(summarize(s), { correct: 2, total: 3 });
  assert.equal(summaryText(summarize(s)), "Bạn trả lời đúng 2/3 câu trong lượt luyện tập này");
});

test("flow: a failed check returns to answering with the answer kept; restart is a fresh state", () => {
  let s = run(startPractice(questions), { type: "answer", answer: { optionKey: "a" } }, { type: "check-start" });
  s = run(s, { type: "check-failed", message: "Lỗi mạng" });
  assert.ok(s.phase === "answering" && s.error === "Lỗi mạng" && canCheck(s), "the learner can check again without re-answering");
  assert.equal(run(s, { type: "answer", answer: { optionKey: "b" } }).error, null, "editing clears the error");
  const again = startPractice([qOrder, qChoice]);
  assert.ok(again.index === 0 && again.phase === "answering" && Object.keys(again.firstResults).length === 0 && again.questions[0].questionId === "q3");
  assert.equal(startPractice([]).phase, "done");
  assert.deepEqual(summarize(startPractice(questions)), { correct: 0, total: 3 });
});

test("feedback and summary rendering: wording, per-kind correct answer, explanation, labels", () => {
  const { FeedbackPanel, PracticeSummaryView, PracticeRunner, PRACTICE_BADGE } = runner();
  const bad = answerAndCheck(startPractice(questions), { optionKey: "a" }, wrong);
  const badHtml = renderToStaticMarkup(createElement(FeedbackPanel, { state: bad }));
  assert.match(badHtml, /Chưa đúng/); assert.match(badHtml, /aria-live="polite"/); assert.match(badHtml, /role="status"/);
  assert.match(badHtml, /Đáp án đúng/); assert.match(badHtml, />B</); assert.match(badHtml, /Vì sao/); assert.match(badHtml, /lang="ja"/);
  const good = answerAndCheck(run(answerAndCheck(startPractice(questions), { optionKey: "a" }, wrong), { type: "next" }), { text: "ねこ" }, right);
  const goodHtml = renderToStaticMarkup(createElement(FeedbackPanel, { state: good }));
  assert.match(goodHtml, /Đúng rồi!/); assert.match(goodHtml, /ねこ/); assert.doesNotMatch(goodHtml, /Giải thích/);
  const ordering = answerAndCheck({ ...startPractice(questions), index: 2 }, { order: ["s2", "s1"] }, { correct: false, correctAnswer: { order: ["s1", "s2"] }, explanationVi: null });
  assert.match(renderToStaticMarkup(createElement(FeedbackPanel, { state: ordering })), /S1 S2/);
  assert.equal(renderToStaticMarkup(createElement(FeedbackPanel, { state: startPractice(questions) })), "", "no feedback before a check");

  const done = run(good, { type: "next" });
  const summary = renderToStaticMarkup(createElement(PracticeSummaryView, { state: done, lessonTitle: "Bài mẫu", lessonHref: "/l", assessmentHref: "/a", busy: false, onAgain: () => undefined }));
  assert.match(summary, /Bạn trả lời đúng 1\/3 câu trong lượt luyện tập này/);
  assert.ok(summary.includes(SUMMARY_NOTE)); assert.ok(summary.includes(PRACTICE_BADGE));
  assert.match(summary, /Luyện tập lại/); assert.match(summary, /Làm bài kiểm tra/); assert.match(summary, /Về bài học/);
  assert.match(summary, /href="\/a"/); assert.match(summary, /href="\/l"/);
  assert.doesNotMatch(summary, /Điểm|Đạt|hoàn thành|%/, "practice never claims a score, pass or completion");

  const first = renderToStaticMarkup(createElement(PracticeRunner, {
    set: { lessonSlug: "fixture-lesson", questions }, lessonTitle: "Bài mẫu", lessonHref: "/l", assessmentHref: "/a", busy: false, onAgain: () => undefined, onLocked: () => undefined, onUnavailable: () => undefined,
  }));
  assert.match(first, /Câu 1\/3/); assert.match(first, /Luyện tập · không lưu kết quả/); assert.match(first, /role="radiogroup"/);
  assert.match(first, /<button[^>]*disabled=""[^>]*>Kiểm tra<\/button>/, "Kiểm tra is disabled until the answer is complete");
  assert.doesNotMatch(first, /Câu tiếp theo|Thử lại câu này/);
});

// ---- Loading transitions ----
const pathBody: PathDto = { id: "p", slug: "fixture-path", title: "P", description: null, revision: 1, stages: [{ id: "s", position: 1, title: "S", description: null, chapters: [{ id: "c", position: 1, title: "C", description: null,
  lessons: [{ id: "l1", placementId: "pl1", slug: "fixture-lesson", position: 1, revision: 1, title: "Bài mẫu 1", summary: null }] }] }] };
const set: PracticeSet = { lessonSlug: "fixture-lesson", questions };
const deps = (over: Partial<PracticeDeps> = {}): PracticeDeps => ({ path: async () => pathBody, practice: async () => set, ...over });

test("loading to content, empty (404), locked, unavailable, not-found and error transitions", async () => {
  assert.equal(PRACTICE_LOADING.status, "loading");
  const ready = await loadPractice(deps(), "fixture-path", "pl1");
  assert.ok(ready.status === "ready" && ready.set.questions.length === 3 && ready.nav.lesson.slug === "fixture-lesson");
  assert.equal((await loadPractice(deps({ practice: async () => ({ lessonSlug: "x", questions: [] }) }), "fixture-path", "pl1")).status, "empty");
  const kinds: Array<[PracticeError["kind"], string]> = [["content_not_found", "empty"], ["lesson_not_unlocked", "locked"], ["unauthorized", "locked"], ["unavailable", "unavailable"],
    ["network", "error"], ["invalid_response", "error"], ["unknown", "error"]];
  for (const [kind, status] of kinds) {
    assert.equal((await loadPractice(deps({ practice: async () => { throw new PracticeError(kind, 0, "m"); } }), "fixture-path", "pl1")).status, status, kind);
  }
  assert.equal((await loadPractice(deps({ path: async () => { throw new ApiError("http_error", 404, "http_404", "x"); } }), "fixture-path", "pl1")).status, "not-found");
  assert.equal((await loadPractice(deps({ path: async () => { throw new ApiError("network_error", 0, "network_error", "x"); } }), "fixture-path", "pl1")).status, "error");
  assert.equal((await loadPractice(deps(), "fixture-path", "missing")).status, "not-found");
  await assert.rejects(loadPractice(deps({ practice: async () => { throw new PracticeError("cancelled", 0, "x"); } }), "fixture-path", "pl1"));
  assert.equal(EMPTY_PRACTICE_MESSAGE, "Bài này chưa có phần luyện tập");
});

// ---- Entry visibility ----
const sum = (over: Partial<Parameters<typeof entryCardView>[0]>) => ({ hasAssessment: true, passed: false, best: null, latest: null, inProgressAttemptId: null, ...over });

test("reader entry: Luyện tập shows only with an Assessment and never claims a score", () => {
  const { AssessmentEntryCard } = entry();
  const href = practiceHref("fixture-path", "pl 1");
  assert.equal(href, "/learn/fixture-path/pl%201/practice");
  const views = [entryCardView(sum({})), entryCardView(sum({ inProgressAttemptId: "x" })), entryCardView(sum({ latest: { attemptId: "a", scorePercent: 60, passed: false, submittedAt: "t" } }))];
  for (const view of views) {
    const html = renderToStaticMarkup(createElement(AssessmentEntryCard, { view, href: "/a", practiceLink: href }));
    assert.match(html, /Luyện tập<\/a>/); assert.ok(html.includes(`href="${href}"`));
  }
  assert.equal(renderToStaticMarkup(createElement(AssessmentEntryCard, { view: entryCardView(sum({ hasAssessment: false })), href: "/a", practiceLink: href })), "", "no Assessment, no card, no Practice");
  assert.doesNotMatch(renderToStaticMarkup(createElement(AssessmentEntryCard, { view: views[0], href: "/a" })), /Luyện tập/, "no link without a practice target");
});

test("no persistence: the Practice sources never touch browser storage or the attempt API", () => {
  const SRC = join(process.cwd(), "src");
  const files = [join(SRC, "api", "practice.ts"), ...readdirSync(join(SRC, "components", "practice")).filter((f) => /\.(ts|tsx)$/.test(f) && !f.includes(".test.")).map((f) => join(SRC, "components", "practice", f))];
  for (const file of files) {
    const text = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    assert.doesNotMatch(text, /localStorage|sessionStorage|indexedDB|document\.cookie|assessmentApi|createDraftStore|autosave/i, file);
  }
});

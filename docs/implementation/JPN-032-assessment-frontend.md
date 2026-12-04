# JPN-032 — Lesson Assessment frontend

**Status (2026-12-05): MERGED** to `main` via PR #74 (squash `a5bca00`, both CI checks SUCCESS). E2E-verified locally on 2026-12-05 against the real backend (main incl. #73–#76) in a disposable PostgreSQL schema with chapter 1 published only there; Light desktop and Dark mobile checked; screenshots in `H:\Code\Projects\_nichigo-artifacts\screenshots\JPN-032-e2e\`. Not reviewed by the Product Owner, not released. API contract (single home): [JPN-032 Assessment contract](JPN-032-assessment-contract.md).

## What exists

- **API client** `src/api/assessment.ts`: the six contract routes, runtime validation of every body, credentials included, CSRF via the existing `csrfMutate` (one retry after a CSRF rejection). Typed `AssessmentError` kinds: `unauthorized` (401), `lesson_not_unlocked` (403), `content_not_found`, `attempt_not_found` (404), `version_conflict` (409, carries the current `AttemptView`), `not_in_progress` (409), `expired` (410), `incomplete` (422), `invalid_answer` (400), `unavailable` (409 `assessment_unavailable`), plus `network`, `cancelled`, `invalid_response`, `unknown`. `ApiError` gained an optional `body` so the conflict body is not lost (additive change in `src/api/index.ts`).
- **Route** `/learn/[pathSlug]/[placementId]/assessment` (optional `?attempt=<uuid>`). The lesson slug comes from the published path (same lookup as the reader). Start is `POST .../attempts` (resumes an in-progress attempt). Saved answers in the response trigger the dialog "Bạn đang làm dở (k/N câu)" with "Tiếp tục" / "Làm lại từ đầu" (restart route). After submit the URL becomes `?attempt=<id>`; opening a submitted attempt via GET shows the result.
- **Question screen**: lesson title, "Câu i/N", save-status chip (Đang lưu… / Đã lưu / Chưa có mạng – sẽ lưu khi có mạng / Lưu lỗi – thử lại, the last one is a retry button), question dots (tap to jump), Back/Next, one question per screen, focus moves to the question heading on change. Renderers: `single_choice` (radiogroup cards, arrow keys), `matching_pairs` (tap left then right, number badge and shared colour token per pair, tap to unpair, `aria-pressed` and descriptive labels), `fill_blank` (visible blank, choice chips or kana input), `ordering` (tap bank chip to append, tap placed chip to return, assembled order shown), `typed_answer` (kana input). Japanese text uses the Japanese font token and `lang="ja"`.
- **Review before submit**: lists unanswered questions (tap to jump). "Nộp bài" is enabled only when every question is answered and no answer is pending or failed on the server. A `422 attempt_incomplete` jumps to the first unanswered question.
- **Results**: score %, "Đạt" or "Chưa đạt – cần 80%", encouraging copy, expandable per-question review (prompt, your answer, correct answer, explanation), actions "Làm lại (bộ câu mới)", "Về bài học", and "Bài tiếp theo" when the path already lists the next placement.
- **Lesson reader entry card** (`assessment-entry.tsx`, driven by the summary route): no assessment renders nothing (the "Hoàn thành bài" button belongs to the Lesson reader, see JPN-040 frontend); never started "Làm bài kiểm tra"; in progress "Tiếp tục bài kiểm tra"; passed "Đã đạt" with best score and "Làm lại"; failed and never passed "Chưa đạt (x%)" with "Làm lại". It says "Bài đã hoàn thành" only when the reader passes a `completedAt` from `GET completion` ([JPN-040 frontend](JPN-040-progress-frontend.md)). While loading, hidden (401/403/404) it renders nothing; a network error shows a small retry note.
- **Autosave** (`autosave.ts`): debounce 600 ms, PUT only changed (complete) answers with the last known version, version updated from the response; unsynced answers kept per attempt in `localStorage` (all access wrapped in try/catch) and resent on the `online` event, the next interaction or the retry button. Conflict: local state replaced by the server `AttemptView`, toast "Bài đã được cập nhật ở nơi khác". `410`: "Bài làm đã hết hạn" with "Bắt đầu bài mới". `409 assessment_unavailable`: temporary-unavailable message, no failure wording. A stored draft is applied only if the server is still at the version it was made against.
- **States**: skeleton for initial attempt load (`AssessmentSkeleton`), error and empty states reuse `ErrorState`/`EmptyState`, semantic tokens only (Light/Dark/System), reduced-motion handling, mobile layout down to 360 px.

## DELEGATED — PENDING PO REVIEW (ADR-031)

These were chosen by the frontend under the Orchestrator's delegation; they are not approved decisions.

1. **Kana entry**: on-screen kana pad under the input for Typed Answer and text Fill in the Blank; open by default, collapsible ("Ẩn bàn phím kana" / "Hiện bàn phím kana"); hiragana and katakana tabs (gojūon incl. を ん, dakuten/handakuten rows, small ゃゅょっぁぃぅぇぉ, ー 、 。), space and backspace keys, real buttons with accessible names; the input still accepts the device IME and normal typing; hint "Gõ bằng kana (hiragana/katakana)".
2. **IME-to-Kanji hint and input attributes** (Orchestrator addition): the hint also says "Nếu bộ gõ đổi sang Kanji, hãy chọn lại dạng kana" (the backend does not treat Kanji and kana as equivalent), and the input sets `autoComplete="off"`, `autoCorrect="off"`, `autoCapitalize="off"`, `spellCheck={false}`.
3. Pad presses by pointer keep focus on the input (no mobile keyboard pop-up); the kana grid scrolls inside a limited height on small screens.
4. Only **complete** answers are sent to the server: a partial matching or ordering is a local draft, and an empty text answer is not sent. A saved answer cannot be cleared (the contract has no delete), so unpairing leaves the old server answer until a new complete one is made; submit stays blocked while the local state is incomplete.
5. A resumed attempt is detected from the response (non-empty `answers`), not from the 200/201 status code, because the client layer returns bodies only.
6. Pair colours (six semantic-token colours plus number badge), the question-dot style, the save chip, toast placement and the "Xem lại danh sách câu hỏi" shortcut are presentation choices.
7. The assessment route uses `AppShell` with `hideSidebar` (focused experience).
8. A question snapshot of each loaded attempt is kept in `localStorage` so a submitted attempt can be reviewed on the same device (see the contract gap below).

## Contract gaps and assumptions to confirm with the backend

- **Result carries no prompts or option texts.** `AttemptResult.questions[]` has only ids and answers keyed by option/segment/pair keys, so the review needs the questions. Right after submit they are in memory; on the same device they come from the stored snapshot; otherwise key-only answers show "Không hiển thị được trên thiết bị này" (text answers always show). Decision needed: let the result include a public question view (or readable answers).
- `PublicQuestion` shapes beyond the contract text are assumed: options, segments and pair sides are `{key, text}` (a pair side may also use `left`/`right`); `fill_blank` is the choice variant when `options` is present, the text variant otherwise; `pairsLeft` and `pairsRight` keys are distinct opaque keys per side (the Answer is `{leftKey, rightKey}`).
- `correctAnswer` is assumed to use the same shapes as `Answer` (typed answers: `{text}`); the shape is detected from its fields.
- A `409 attempt_version_conflict` body is read as the `AttemptView` itself or nested under `attempt`; a 409 whose body is a bare `AttemptView` counts as a conflict.
- Summary route is called for every opened lesson; a `401/403/404` hides the card silently.

## Tests (run in `nichigo_frontend`, 2026-12-02)

`npm run lint` PASS; `npm run type-check` PASS; `npm test` PASS, 217 tests, 0 failed, 0 skipped (12 new: client and error mapping, answer shapes, matching/ordering taps, renderers, kana pad and attributes, reducer and submit gating, autosave debounce/version/offline/conflict/expired/unavailable, draft restore, entry card, result rendering, loading to attempt/result/locked/expired/unavailable/error); `npm run build` PASS. New test files are listed in `tsconfig.test.json` and the `test` script. Tests use the repo's Node test runner with server rendering, so DOM interaction (focus, real taps, dialog, `online` event) is covered through the framework-free logic, not a browser.

## Not done / limitations

- No visual verification: no screenshots (Light/Dark/System, 360 px and desktop) because there is no running backend and no mock mode. Needs a manual pass once the backend routes exist.
- No end-to-end run against the backend; error bodies and the 200/201 resume behaviour are assumed from the contract text.
- "Hoàn thành bài" and the completion state are in [JPN-040 frontend](JPN-040-progress-frontend.md), not here. No Practice mode. Guest lazy creation is not triggered here (the Lesson must already be unlocked).
- Offline support is minimal as approved (ADR-029): drafts survive refresh and reconnect, nothing more.
- Keyboard use of the matching and ordering renderers relies on standard buttons; no custom shortcuts.

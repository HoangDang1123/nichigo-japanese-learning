# JPN-032 — Practice frontend

**Status (2026-12-05): MERGED** to `main` via PR #76 (squash `bd216ab`, both CI checks SUCCESS). E2E-verified locally on 2026-12-05 against the real backend (main incl. #73–#76) in a disposable PostgreSQL schema with chapter 1 published only there; Light desktop and Dark mobile checked; screenshots in `H:\Code\Projects\_nichigo-artifacts\screenshots\JPN-032-e2e\`. Not reviewed by the Product Owner, not released. API contract (DELEGATED — PENDING PO REVIEW): [JPN-032 Practice contract](JPN-032-practice-contract.md).

## What exists

- **API client** `src/api/practice.ts`: `GET /api/v1/lessons/{slug}/practice` returns `{ lessonSlug, questions }` (the server order is the shuffle and is never re-sorted; questions reuse `parseQuestion` of the Assessment client) and `POST .../practice/check` with `{ questionId, revision, answer }` returns `{ correct, correctAnswer, explanationVi }`. Every body is validated (`invalid_response`); the request is validated before sending (`invalid_answer`: empty `questionId`, non-integer `revision`, malformed or blank-text answer). CSRF through `csrfMutate` with one retry after a CSRF rejection (the check is idempotent). Typed `PracticeError` kinds: `unauthorized` (401), `lesson_not_unlocked` (403), `content_not_found` (404), `question_not_in_lesson` (404), `unavailable` (409 `assessment_unavailable`), `invalid_answer` (400), `network`, `cancelled`, `invalid_response`, `unknown`.
- **Route** `/learn/[pathSlug]/[placementId]/practice` (`AppShell` with `hideSidebar`). The lesson slug comes from the published path, like the reader and the Assessment.
- **Flow** (`practice-model.ts`, framework-free reducer): one question per screen with the existing renderers (`QuestionBody`) and kana pad; "Kiểm tra" is enabled only for a complete answer (same `committable` rule as the Assessment); the answer area is locked (`<fieldset disabled>`) while checking and in feedback; feedback shows "Đúng rồi!" or "Chưa đúng", the correct answer rendered per kind (`describeAnswer`), and `explanationVi` when present; then "Câu tiếp theo" or "Thử lại câu này" (clears the answer, remounts the renderer, no persistence). A failed check returns to answering with the answer kept and an inline alert.
- **End screen**: "Bạn trả lời đúng k/N câu trong lượt luyện tập này", the badge "Luyện tập · không lưu kết quả" and the note that nothing is saved or counted in the Assessment score or progress; actions "Luyện tập lại" (refetches the set, new shuffle, skeleton while loading), "Làm bài kiểm tra", "Về bài học". No score percentage, pass or completion wording anywhere.
- **Reader entry**: `AssessmentEntryCard` gets an optional `practiceLink`; the container passes it, so the secondary "Luyện tập" action appears next to the Assessment action in the same card only when the summary says `hasAssessment` (no Assessment, no card). It is also hidden while the summary is loading, hidden (401/403/404) or in error.
- **States**: skeleton (reuses `AssessmentSkeleton`, same layout), error with retry, empty "Bài này chưa có phần luyện tập" (404 `content_not_found` or an empty list), locked, temporarily unavailable, lesson not found. Semantic tokens only (Light/Dark/System), mobile layout inherited from the Assessment styles.
- **Accessibility**: the feedback block is a polite live region (`role="status"`) and receives focus; focus returns to the question prompt on the next question or retry and to the summary heading at the end; the disabled fieldset has a screen-reader legend.
- **No persistence**: no `localStorage`, no draft store, no autosave and no Assessment API call (enforced by a source test). State lives in memory for one round.

## DELEGATED — PENDING PO REVIEW (ADR-031)

1. **Counting rule**: the end-screen count uses the **first check of each question**; "Thử lại câu này" never changes it.
2. **"Câu tiếp theo"** is also the button on the last question (it opens the end screen).
3. The "Luyện tập · không lưu kết quả" badge on every screen and the wording of the end-screen note, the empty/locked/unavailable texts.
4. "Luyện tập lại" refetches the set (new shuffle) and shows the skeleton; `404 question_not_in_lesson` during a check shows an error with "Tải lại phần luyện tập".
5. Answer area locked after a check (the learner uses "Thử lại câu này" to change it).
6. Practice link lives inside the Assessment entry card, so it follows that card's visibility.

## Verification (2026-12-02)

`npm run lint`, `npm run type-check`, `npm test` (259 pass, 0 fail, 0 skipped) and `npm run build` (route `/learn/[pathSlug]/[placementId]/practice` present). New tests: `src/api/practice.test.ts` (endpoints, CSRF, validation, typed errors, only GET and check calls), `src/components/practice/practice.test.tsx` (flow reducer, feedback and summary rendering, loading/empty/locked/unavailable/error transitions, entry visibility, no-persistence source check). Not done: running against a real backend, a browser or screenshot pass (Light/Dark, mobile), PO visual review.

## Open items

- Backend Practice (routes in the contract) is not implemented; response shapes are assumed from the contract (`correctAnswer` uses the `Answer` shape as in the Assessment result; `explanationVi` may be null).
- Visual review in Light/Dark/System and mobile is still to do once a backend or a preview fixture is available.

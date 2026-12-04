# JPN-040 — Lesson completion and progress frontend

**Status (2026-12-05): MERGED** to `main` via PR #75 (squash `4b46190`, both CI checks SUCCESS). E2E-verified locally on 2026-12-05 against the real backend (main incl. #73–#76) in a disposable PostgreSQL schema with chapter 1 published only there; Light desktop and Dark mobile checked; screenshots in `H:\Code\Projects\_nichigo-artifacts\screenshots\JPN-032-e2e\`. Not reviewed by the Product Owner, not released. API contract (DELEGATED — PENDING PO REVIEW): [JPN-040 progress contract](JPN-040-progress-contract.md).

## What exists

- **API client** `src/api/progress.ts`: `POST /api/v1/lessons/{slug}/completion` (CSRF through `csrfMutate`, credentials, one retry after a CSRF rejection because the call is idempotent), `GET .../completion`, `GET /api/v1/progress`. Every body is validated; a mismatch is a `ProgressError` of kind `invalid_response`. Typed kinds: `unauthorized` (401), `lesson_not_unlocked` (403), `content_not_found` (404), `requires_assessment` (409 `completion_requires_assessment`), `network`, `cancelled`, `invalid_response`, `unknown`.
- **Logic** `src/components/progress/progress-model.ts` (pure): per-Chapter counts, next-Lesson selection, grouping for `/progress`, Home view model, reader button rules, `runComplete`. `progress-data.ts`: `loadProgress` (401 is `none`, not an error) and `loadBundle` (published path plus progress). `use-progress.ts`: the two hooks.
- **Lesson reader** (`lesson-completion.tsx`, mounted in `LessonArticle` after the Assessment card): reads `GET completion`.
  - `hasAssessment: false` and not completed: button "Hoàn thành bài". After success: "Đã hoàn thành · dd/mm/yyyy" (no button). Repeat calls are harmless (the server returns the original row). Errors keep the button with a polite status line.
  - `hasAssessment: true`: never a button. When the server says the Lesson is completed, the Assessment card adds "Bài đã hoàn thành · date" under "Đã đạt" (`AssessmentEntryCard` takes a `completedAt` prop; without it the card says nothing about completion).
  - `409 completion_requires_assessment`: the button disappears, the message "Bài này cần đạt bài kiểm tra để hoàn thành." is shown and the Assessment card is read again.
  - `401/403/404` on the read: nothing is shown. Other read failures: a small "Không tải được trạng thái hoàn thành bài." with "Thử lại". While loading: nothing (see delegated choice 4).
- **Learning Path (Railway)**: progress is read only once an actor exists (viewing never creates a Guest). Each station shows "k/n bài đã hoàn thành" (also in its accessible name); each Lesson row of the selected Chapter gets a small "Đã hoàn thành" mark. Counts are derived by matching `completedLessons[].lessonSlug` (and `recentLessons[].completed`) to the published path's Lesson slugs. If progress is absent (no actor) or fails, nothing is shown, never zeros; a successful read with nothing completed shows an honest "0/n".
- **Home Study Desk**: after the auth check, `GET /progress` and the published path are read together (`useProgressBundle`). "Tiếp tục học" shows the real next Lesson (rules below) with Chapter context and "k / n bài trong chặng"; link "Tiếp tục bài học" (or "Bắt đầu học" for a brand-new learner, "Xem lộ trình" when every published Lesson is completed). In-progress Assessments appear under it as "Bài kiểm tra đang làm dở · k/N câu" linking to the assessment route. The "Tiến độ học tập" panel shows "k / n bài đã hoàn thành" with a bar and a link to `/progress`. Initial loading uses inline skeletons in those two panels; a failed read shows an alert with "Thử lại" in the resume panel. Visitors with no actor (401), auth unavailable, or an empty published path keep the existing empty states.
- **`/progress`** (`progress-screen.tsx`): skeleton, empty state ("Chưa có tiến độ học tập" with a link to the path), error with retry, or real lists: "Bài kiểm tra đang làm dở", "Bài đã hoàn thành" grouped by Chapter in path order (Lessons in placement order, date, "Điểm cao nhất: x%" only when the server sends one), "Mở gần đây". Sections without data are not rendered. No streak, XP or mastery.

### Next-Lesson rule (Home)

1. The newest `recentLessons` entry that is not completed and is in the published path.
2. Else the first Lesson in path order after the most recently opened one that is not completed.
3. Else the first not-completed Lesson of the path ("Bắt đầu học" only when nothing was opened or completed; otherwise "Tiếp tục bài học").
4. Every published Lesson completed: "Bạn đã hoàn thành tất cả bài hiện có", link to `/learn`.

Entries whose slug is not in the published path (withdrawn, other path) are ignored everywhere; an in-progress Assessment of such a Lesson is not listed because its route needs the placement id.

## DELEGATED — PENDING PO REVIEW (ADR-031)

Chosen by the frontend under the Orchestrator's delegation; not approved decisions.

1. Home "Tiến độ học tập" panel now shows the overall completed count; the "7 ngày gần đây" label is hidden when it does (there is no weekly-activity data). The old weekly-activity, goal and recommendation placeholders were removed from `HomeProgress`; the Goal panel keeps its empty state, recommendations stay the two generic links.
2. In-progress Assessments are listed inside the "Tiếp tục học" panel under the resume card.
3. Step 4 of the next-Lesson rule ("all done" card) and the "Bắt đầu học" versus "Tiếp tục bài học" labels.
4. The reader's completion control renders nothing while `GET completion` is loading (no skeleton, because for a Lesson with an Assessment there is no control and a skeleton would appear and vanish).
5. Chapter count text "k/n bài đã hoàn thành" and the per-Lesson "Đã hoàn thành" mark styles; date format dd/mm/yyyy (viewer's locale `vi-VN`).
6. `/progress` layout and section order (in-progress Assessments, completed by Chapter, recently opened) and the heading "Tiến độ học tập" inside the page.
7. A 401 from `GET /progress` is treated as "nothing to show", never as an error; no Guest is created to read progress.

## Contract gaps and assumptions to confirm with the backend

- `POST` completion returns no `hasAssessment`; the client sets it to `false` (an explicit completion only exists for a Lesson without an Assessment).
- `bestScorePercent` is read as a number or `null`; `answeredCount`/`total` as non-negative integers.
- The Home and `/progress` matching needs the progress list to use the same Lesson `slug` as the path's `LessonSummary.slug`.
- `lastOpenedAt` is recorded by the server on the full Lesson read (contract); the frontend sends nothing for it, and `GET completion` records nothing.

## Tests (run in `nichigo_frontend`, 2026-12-02)

`npm run lint` PASS; `npm run type-check` PASS (after `next build` regenerated `.next/types`); `npm test` PASS, 252 tests, 0 failed, 0 skipped (236 before, 16 new: client endpoints, CSRF, credentials, validation, error mapping and CSRF retry; chapter counts; next-Lesson rules; grouping; Home view model; `loadProgress`/`loadBundle` states; Home data gating; reader button visibility and `runComplete` (idempotent, 409 fallback, errors); date format; completion block states; Assessment card completed text; Railway counts and marks, absent progress shows nothing; Home desk loading, error, resume, assessments, count, empty states; `/progress` skeleton, empty and grouped lists). `npm run build` PASS. New test files are in `tsconfig.test.json` and the `test` script; the existing Home test in `skeleton.test.tsx` was updated to the new `HomeProgress` shape. Tests use the Node runner with server rendering, so clicks, focus and the effect-driven transitions run through the pure functions, not a browser.

## Not done / limitations

- No integration with a backend and no visual verification: no screenshots (Light/Dark/System, mobile) because the endpoints do not exist and the app has no mock mode (mock data must never reach the UI). Needs a manual pass once JPN-040 backend is available.
- The loading-to-content and loading-to-error transitions inside the React effects are not exercised in a browser; the states and the loaders behind them are tested separately.
- `.next/types` of a stale build can make `type-check` fail before a build; not related to this work.
- Chapter completion is derived only (not stored); no Chapter-level badge beyond the count.

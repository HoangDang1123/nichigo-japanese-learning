# JPN-040 backend — Lesson completion and progress

**Status (2026-12-05): MERGED** to `main` via PR #72 (squash `2ae387c`, both CI checks SUCCESS); the frontend consumes it since PR #75. E2E-verified locally on 2026-12-05 against the real backend (main incl. #73–#76) in a disposable PostgreSQL schema with chapter 1 published only there; Light desktop and Dark mobile checked; screenshots in `H:\Code\Projects\_nichigo-artifacts\screenshots\JPN-032-e2e\`. Not reviewed by the Product Owner, not released. The contract is [DELEGATED — PENDING PO REVIEW](JPN-040-progress-contract.md) (ADR-031).

## Scope delivered

| Area | What exists |
| --- | --- |
| Migration | `V13__lesson_progress.sql`: `lesson_completions` (user XOR guest, cascading FKs, stable `lesson_id`, `completed_at`, `source` `assessment`/`explicit`, nullable `assessment_attempt_id`, partial unique indexes per actor and Lesson), `lesson_activity` (user XOR guest, `last_opened_at`, partial unique indexes); backfill of the earliest passing submission per actor and Lesson as source `assessment` |
| Completion by Assessment | `AssessmentCompletionListener` implements `AssessmentPassListener`: `INSERT ... ON CONFLICT DO NOTHING` inside the submission transaction, so the first pass keeps its `completed_at` and a later pass or failure changes nothing |
| Endpoints | `POST /api/v1/lessons/{slug}/completion`, `GET /api/v1/lessons/{slug}/completion`, `GET /api/v1/progress` in `com.nichigo.api.progress` (`ProgressController`, `ProgressService`); actor resolution through `GuestService.actor`, Guest unlock through `LessonAccessService.requireFullLesson`; the two Lesson routes and `GET /progress` are `permitAll` at the filter chain and the service answers `401` without a User or Guest; CSRF stays enforced on the POST |
| Last opened | `PublicContentController` calls `ProgressService.recordOpened` after a successful full Lesson read (independent and Path placement routes); upsert in its own transaction; any failure is logged and ignored |

## Behaviour notes

- Completion is never removed by the application. `GET /progress` lists only Lessons whose current published revision is public (`lesson_revision_public`), so withdrawal or Rights loss hides them while the rows stay.
- `completedLessons[].bestScorePercent` is the highest submitted `score_percent` for the actor and Lesson (null for explicit completions without attempts); `recentLessons` is the five newest opened eligible Lessons with a `completed` flag; `inProgressAssessments` lists unexpired in-progress attempts of eligible Lessons whose drawn Questions are still eligible, with `answeredCount`, `total` and `expiresAt`.
- A Guest needs the Lesson unlock for the completion routes and the read that records `lastOpenedAt`; completion does not consume or grant an unlock.

## Verification (local, 2026-12-02)

Environment: Java 25, PostgreSQL 17.4 on localhost, isolated schemas `jpn021_p40_run1` and `jpn021_p40_full1` plus a per-test schema of the migration test, all created and dropped by this task. No production or user data.

- Full suite `./mvnw test` on a fresh schema: **164 tests, 0 failures, 1 error, 1 skipped**. The error is the pre-existing Windows CRLF failure in `KanjiContentPilotIntegrationTest`; the skip is the pre-existing Linux-only symlink assertion. Before JPN-040 the suite had 153 tests.
- New: `ProgressIntegrationTest` (10) and `ProgressMigrationV13Test` (1). Covered: one completion on the first pass, no change on later passes or failures, a failure writes nothing, Guest and User isolation, explicit completion for a Lesson without an assessment and its idempotency, `409 completion_requires_assessment`, `403 lesson_not_unlocked`, CSRF, `401`, `404`, Guest removal cascades completions and activity, last-opened upsert and `403` without writing, a Lesson read surviving a failing activity write, `/progress` shape with best score, recent limit of five newest first, in-progress counts, expiry and ineligibility (Rights loss, withdrawal) hiding Lessons while the rows remain; migration backfill from a populated V12 database (earliest pass wins, failures and unfinished attempts ignored, Guest rows included, constraints, cascade).
- Not verified: CI, Linux, load, frontend integration, real content.

## Decisions delegated to the implementer — PENDING PO REVIEW

See the clarifications in the [contract note](JPN-040-progress-contract.md#clarifications-from-the-backend-implementation--delegated-pending-po-review). Additionally: `lesson_completions.assessment_attempt_id` is `ON DELETE SET NULL`; `/progress` caps completed Lessons at 1000 and in-progress attempts at 100.

## Open items

- JPN-012 sign-up claim must move or merge `lesson_completions` (keep the earliest `completed_at`) and `lesson_activity` (keep the latest `last_opened_at`) from the Guest to the new User.
- Per-Chapter counts and the next Lesson are derived by the frontend from this response and the published Path; no server-side Path progress exists.
- Retention of completions follows the actor's data; no separate retention rule is defined.

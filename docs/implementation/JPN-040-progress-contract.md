# JPN-040 — Lesson completion and learner progress contract (MVP)

**Status: DELEGATED — PENDING PO REVIEW (ADR-031, 2026-12-02). Product rules from ADR-016, ADR-018, ADR-027, ADR-029, ADR-030; this note does not change them.** Single home for the completion/progress API and storage contract.

## Rules

- Completion is per actor (User or Guest) and Lesson stable identity, not per revision. At most one completion row per actor and Lesson.
- A Lesson with an Assessment is completed by its first passing submission, written in the same transaction as the submission (ADR-030). Earlier passes are backfilled once by the migration (earliest passing `submittedAt`).
- A Lesson without an Assessment is completed only by the explicit "Hoàn thành bài" action (ADR-016, ADR-029).
- Completion is never revoked: a later failure, a Lesson republish or a Rights withdrawal keeps the row; a withdrawn Lesson is simply not listed in public progress reads while it is ineligible.
- Completion does not depend on, consume or grant a Guest unlock, bookmark or Item mastery. The explicit action and progress reads require the same actor rules as Lesson reads (Guest needs the Lesson unlock).
- Last-opened tracking: a successful full Lesson read records `lastOpenedAt` for (actor, Lesson). It is used only for "continue where you left off".
- Guest rows are deleted with the Guest's data (ADR-018) and moved to the new account by the sign-up claim (ADR-027, JPN-012).

## Endpoints

| Method and path | Request | Success | Errors |
|---|---|---|---|
| `POST /api/v1/lessons/{slug}/completion` | empty body, CSRF | `200 { lessonSlug, completed: true, completedAt, source: "explicit" }`; repeating returns the original row | `409 completion_requires_assessment` (Lesson has an Assessment), `403 lesson_not_unlocked`, `404 content_not_found`, `401` |
| `GET /api/v1/lessons/{slug}/completion` | — | `200 { lessonSlug, completed, completedAt\|null, source: "assessment"\|"explicit"\|null, hasAssessment }` | `403 lesson_not_unlocked`, `404 content_not_found`, `401` |
| `GET /api/v1/progress` | — | `200 { completedLessons: [{ lessonSlug, completedAt, source, bestScorePercent\|null }], recentLessons: [{ lessonSlug, lastOpenedAt, completed }] (max 5, newest first), inProgressAssessments: [{ lessonSlug, attemptId, answeredCount, total, expiresAt }] }` | `401` when there is neither a User nor a Guest |

Only eligible published Lessons appear in `GET /api/v1/progress`. The frontend combines it with the published Learning Path to show per-Chapter counts and the next Lesson (first Lesson in path order that is not completed, after the most recently opened one).

## Storage

- `lesson_completions(id, user_id | guest_id (exactly one), lesson_id, completed_at, source, assessment_attempt_id null)`, unique per (actor, lesson).
- `lesson_activity(user_id | guest_id, lesson_id, last_opened_at)`, unique per (actor, lesson).

## Clarifications from the backend implementation — DELEGATED, PENDING PO REVIEW

- Table names are plural (`lesson_completions`, `lesson_activity`); the migration is Flyway V13. Details and verification: [JPN-040 progress backend](JPN-040-progress-backend.md).
- Explicit completion returns an existing completion unchanged (any source) before it checks for an Assessment; `409 completion_requires_assessment` applies only when no completion exists yet and the current published Lesson revision pins an assessment (whether or not it is currently available).
- `lastOpenedAt` is written after a successful full Lesson read by a separate transaction; a write failure is logged and the read still succeeds.
- `GET /progress` also hides an in-progress attempt whose Lesson revision or drawn Question revisions are no longer eligible, and one whose `expiresAt` has passed.

## Not in this contract

Item mastery and review scheduling, streaks, XP, Chapter completion as stored state (derived only), merge on login to an existing account.

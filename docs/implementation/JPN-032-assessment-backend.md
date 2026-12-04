# JPN-032 BE-1 to BE-3 — Assessment backend

**Status: IMPLEMENTED and LOCALLY VERIFIED for BE-1 only** (branch `jpn-032/features/backend-assessment-content`; not pushed, no PR, no CI evidence, not merged, not released). Product rules are in the approved [Assessment contract](JPN-032-assessment-contract.md) and ADR-015, 020, 024, 029, 030, 031; this note records only what BE-1 built. Attempts, grading, public Assessment endpoints, Practice and learner progress (BE-2/BE-3, JPN-040) are **not implemented**.

## Scope delivered

| Area | What exists |
| --- | --- |
| Canonical entity | `questions` (stable key, kind, JSONB payload, `rights_id`, editorial status, `edit_version`, `published_revision`, `withdrawn_at`) and sealed `question_revisions`, same lifecycle as Items |
| Lesson assessment | Editable `lesson_assessments` + ordered `lesson_assessment_questions`; frozen `lesson_revision_assessments` + `lesson_revision_assessment_questions` with exact Question revision pins |
| Package schema 1.2 | `content/schemas/v1_2/` (copy of 1.1 plus `question*.schema.json` and the Lesson `assessment` block); `1.0`/`1.1` untouched |
| Import | `questions.json` imported as drafts before Lessons; ownership and edit-version rules as for Items; Lesson assessment reconciled |
| Review / publish | `language review question`, `publish question`; Lesson publish pins Questions as `question:<key>=<revision>` |
| Operator CLI | No new command: `language`, `publish`, `preview`, `inspect publication` accept kind `question` |
| Examples | `content/examples/v1_2/valid` and five fixtures in `content/examples/v1_2/invalid` |

Main files: `db/migration/V11__assessment_questions.sql`; in `com.nichigo.api.contentimport`: `CanonicalContentValidator`, `ContentPackageValidator`, `ContentSchemaValidator`, `ContentImportService`, `ContentPublicationService`, `ContentReviewService`, `ContentReferenceResolver`, `JdbcContentReferenceResolver`, `ContentOperatorCli` (table name only). Contract text: [package contract §1.2](../../contracts/02-CONTENT-PACKAGE-CONTRACT.md), [runbook](JPN-022-operator-runbook.md).

## Behaviour

- **Validation** (offline and DB-aware): closed schemas per kind, bounds 2–6 options/pairs, 2–8 segments, unique inner keys, `correctOptionKey` exists, exactly one `［＿］` slot, fill-blank either text answers or choice options (never both), `explanationVi` required, `itemRefs` must resolve, ADR-030 kana-only `acceptedAnswers`, `passPercent` exactly 80, `size` and bank bounds, bank keys resolve to declared or existing Questions, kind change of an existing key rejected.
- **Publish gate:** a Lesson with an assessment cannot be published unless every bank Question has a sealed revision at or below its published pointer, is not withdrawn and has cleared Rights at that moment; the same checks run again in the sealing trigger. A Question can only be published after language review of its current `edit_version`; any re-import bumps the version and expires the review.
- **No leak:** no existing public DTO or query reads the new tables. `AssessmentContentIntegrationTest.publicReadsNeverExposeAnswersExplanationsOrQuestionKeys` asserts that Lesson, Path, placement, Path list, Skills directory and Skills kana responses contain none of the Question fields or keys. No public Assessment endpoint was added.
- **Schema functions for BE-2:** `question_revision_public(question, revision)` and `lesson_assessment_available(lesson, revision)` (assessment exists and every pinned Question revision is still eligible).

## Verification (local, 2026-12-02)

Environment: Java 25 (`JAVA_HOME` repointed because the configured JDK 20 path no longer exists; the project targets 21), PostgreSQL 17.4 on localhost, isolated schema `jpn021_be1_run1` created and dropped by this task, plus per-test schemas created and dropped by the migration test. No production or user data.

- `./mvnw test` (full suite): 109 tests, 0 failures, 1 error, 1 skipped.
  - The one error is `KanjiContentPilotIntegrationTest` ("Invalid stroke asset"): it is environmental and unrelated to this change. In this Windows working tree the stroke fixtures under `content/pilots/jpn-033-kanji-v2b/stroke-fixtures` are checked out with CRLF line endings, so their SHA-256 no longer matches the checksums in `package/media.csv`; the LF-normalised hashes match. CI (Linux) is expected to be unaffected; this was not verified on the unmodified branch because Git write operations were not allowed.
  - The one skip is the pre-existing Linux-only symlink assertion in `StrokeAssetSecurityTest`.
- New tests, all passing: `AssessmentQuestionValidatorTest` (15, no DB), `AssessmentContentIntegrationTest` (11), `AssessmentMigrationV11Test` (1; populated V10 database upgraded to V11, then sealing, immutability, pass-percent, empty-bank, revoked-Rights and entity-kind rules). Existing Item pipeline, 1.0/1.1 Kanji and Guest tests still pass, which covers 1.0/1.1 backward compatibility together with the 1.0/1.1/1.2-relabel assertions in the new validator test.
- `git diff --check`: clean (see report).
- Not verified: CI, Linux, performance at scale, concurrent publication of Lessons with assessments (existing concurrency tests cover Items only), real Vietnamese/Japanese language quality, Rights of the example content (NichiGo-original illustrative text, no clearance claimed).

## Decisions delegated to the implementer — PENDING PO REVIEW

1. **Pin names.** Lesson publication pins Questions as `question:<question-key>=<revision>`; Item pins stay bare keys (mirrors the existing `item:` edge prefix).
2. **Question Rights loss does not hide the Lesson.** `lesson_revision_public` and `path_revision_public` are unchanged, so a Lesson stays readable when a pinned Question loses Rights; only `lesson_assessment_available` turns false. This follows the contract text (Rights loss stops attempts; historical results remain) but differs from Items, where Rights loss hides the whole Lesson.
3. **Stale pins.** A pin may be older than the Question's published pointer as long as that revision is still eligible (same as Item edge pins).
4. **`itemRefs` are validated only at import** (must resolve, no duplicates); they are not pinned and do not gate Question or Lesson publication.
5. **Kana character set (ADR-030):** hiragana U+3041–3096 and U+309D–309E, katakana U+30A1–30FA and U+30FD–30FE, `ー`, `、`, `。`, `・`, ASCII space and U+3000; at least one kana letter required; half-width kana, combining marks and the double hyphen U+30A0 are rejected; duplicate entries rejected.
6. **Limits** not fixed by the contract: bank 1–100, `size` 1–100, `acceptedAnswers` 1–20 entries of at most 100 characters, prompts 500, explanation 1000, option/pair/segment text 300 characters, `itemRefs` at most 20, choice-based fill-blank options 2–6.
7. **Reimport semantics:** a 1.2 Lesson record replaces or removes its draft assessment; a 1.0/1.1 Lesson record leaves it untouched (same precedent as Item edges). Questions are never deleted by import.
8. **Draft question keys** share one global namespace (`questions.stable_key`), ownership kind `question`.
9. **`pass_percent = 80` is a database CHECK** because the contract fixes it for v1; changing it later needs a migration.

## Limitations and open items

- No attempt tables, grading, normalization of answers, public endpoints, retention job or Guest/User ownership (BE-2/BE-3, JPN-040).
- Withdrawal of a Question is possible only through the existing `withdrawn_at` column; there is still no operator withdrawal command (same limitation as other kinds).
- No Question content has been reviewed by a human; the example package is illustrative and must not be published to learners. Rights clearance and language review remain human actions.
- Frontend and API contract (`contracts/01-API-CONTRACT.md`) need no change in BE-1 because no endpoint was added.

# BE-2 — Assessment attempts

**Status: IMPLEMENTED and LOCALLY VERIFIED for BE-2** (branch `jpn-032/features/backend-assessment-attempts`, uncommitted when written; no PR, no CI evidence, not merged, not released). Contract: [JPN-032 Assessment contract](JPN-032-assessment-contract.md). Grading, `submit` and `AttemptResult` are BE-3 (below); Practice and learner progress (JPN-040) are **not implemented**.

## Scope delivered

| Area | What exists |
| --- | --- |
| Migration | `V12__assessment_attempts.sql`: `assessment_attempts` (User xor Guest owner with cascading FKs, pinned Lesson revision FK to `lesson_revision_assessments`, status, version, `started_at`, `last_saved_at`, `expires_at`, `ended_at`, nullable BE-3 score columns), `assessment_attempt_questions` (attempt-scoped id, position, pinned Question revision FK, JSONB `layout`), `assessment_attempt_answers` (JSONB answer, `saved_at`, nullable `correct` for BE-3); partial unique indexes allow one `in_progress` attempt per actor and Lesson; triggers freeze finished attempts, identity columns, drawn questions and (outside `in_progress`) answers; cascade removal still works |
| Endpoints | `POST /api/v1/lessons/{slug}/assessment/attempts` (201/200), `GET /api/v1/assessment-attempts/{id}`, `PUT .../answers`, `POST .../restart`, `GET /api/v1/lessons/{slug}/assessment/summary`; package `com.nichigo.api.assessment` |
| Security | Routes are `permitAll` at the filter chain (a Guest has no session) and the service resolves the actor with `GuestService.actor` (User session first, otherwise the Guest credential, otherwise `401`); CSRF stays enforced on POST/PUT. Guests need the stable Lesson unlock (`LessonAccessService.requireFullLesson`) |
| Selection | `size` questions from the pinned bank, a shuffled pass per bank round (repeats only when the bank is smaller than `size`), random order, option/segment/pair-side shuffles with opaque keys; the `RandomGenerator` bean is replaceable in tests |
| Expiry | `AssessmentAttemptService.expireStale()` scheduled (`nichigo.assessment.sweep.initial-delay-ms` default 10 min, `interval-ms` default 1 h) plus lazy checks on every access |
| Rights stop | On every access the attempt checks `lesson_revision_public` for its Lesson revision and `question_revision_public` for each drawn Question revision; failure writes `stopped` (committed even though the request fails) |

## Behaviour notes

- Locking: start locks the actor row (`guest.lock`), every other operation locks the attempt row (`FOR UPDATE`), so concurrent saves, restarts and starts serialize; the partial unique index is the backstop.
- Responses never contain authored keys, answer keys, accepted answers, explanations or canonical Question ids; all responses are `no-store`.
- A saved answer is always complete for its kind; the stored shape is canonical (only the known fields, opaque keys). BE-3 maps opaque keys back through `layout.source` for grading.
- Not implemented here: submission, grading, normalization of typed text, `passed`/`best`/`latest` in the summary (always `false`/`null`), physical deletion of expired attempts.

## Verification (local, 2026-12-02)

Environment: Java 25 (`JAVA_HOME` repointed because the configured JDK 20 path no longer exists), PostgreSQL 17.4 on localhost, isolated schemas `jpn021_be2_run1` and `jpn021_be2_full1` created and dropped by this task. No production or user data.

- Full suite `./mvnw test` on a fresh schema: **138 tests, 0 failures, 1 error, 1 skipped**. The error is the pre-existing `KanjiContentPilotIntegrationTest` ("Invalid stroke asset", Windows CRLF checkout of the stroke fixtures); the skip is the pre-existing Linux-only symlink assertion. Before BE-2 the suite had 109 tests.
- New: `AssessmentAttemptsIntegrationTest` (24, PostgreSQL, MockMvc, injected clock and seeded random) and `AttemptQuestionsTest` (5, no database). They cover 201 vs 200, concurrent starts (6 threads, one attempt), Guest without unlock `403`, User, missing/no-assessment/unavailable `404`, `401`, another actor `404`, autosave merge, version bump and sliding expiry, stale `409` with `attempt`, invalid answers per kind (20 variants plus malformed bodies, atomic rejection), restart, lazy expiry (from start and from last save), sweep, Rights loss of the Lesson and of a drawn Question (read, write, restart), a non-drawn bank Question, summary, no-leak assertions on every response, CSRF, database guards, and Guest and User cascade removal.
- Not verified: CI, Linux, load, upgrade of a populated V11 database to V12 (V12 only adds tables and functions; the fresh-schema Flyway run in the suite exercised it), real content.

## Decisions delegated to the implementer — PENDING PO REVIEW (ADR-031)

Contract clarifications a to g are listed in the [contract note](JPN-032-assessment-contract.md#clarifications-delegated-under-adr-031-be-2--delegated-pending-po-review). Further implementation choices:

1. Opaque keys also for choice options and ordering segments (not only Matching Pairs), so authored key names cannot hint at the answer; ordering is never handed out in the authored order when it has two or more segments.
2. An attempt stops only for its own Lesson revision and the Questions it drew; the whole bank must still be available to start a new attempt.
3. `start` after an expired or stopped attempt creates a new one; an attempt pinned to an older but still eligible Lesson revision is resumed.
4. Limits: answer text at most 200 characters, no control characters.
5. Expired, abandoned and stopped attempts are kept (only Guest/User removal deletes them). A retention period for them is a privacy/data-lifecycle decision for the Product Owner.
6. `summary` returns `hasAssessment: false` when the assessment is currently unavailable, even though the Lesson has one configured.

## Handover to BE-3 (done in BE-3, kept for history)

Submit needs: `assessment_attempts` score columns and `status='submitted'` (CHECKed together with `submitted_at`), `assessment_attempt_answers.correct`, `layout.source` mapping and the sealed Question payload (`question_revisions`). `GET` of a submitted attempt currently falls into the `attempt_not_in_progress` branch of `AssessmentAttemptService.requireInProgress` and carries a TODO; `summary` carries a TODO for `passed`/`best`/`latest`.

# BE-3 — Grading, submission and results

**Status: IMPLEMENTED and LOCALLY VERIFIED for BE-3** (branch `jpn-032/features/backend-assessment-grading`, created from BE-2 and uncommitted when written; no PR, no CI evidence, not merged, not released). No migration was needed: V12 already held the score columns and `assessment_attempt_answers.correct`. Practice and learner progress (JPN-040) remain **not implemented**; the frontend is not integrated.

## Scope delivered

| Area | What exists |
| --- | --- |
| Grader | `AssessmentGrader` (public, pure, no database): `isCorrect(kind, payload, layout, answer)`, `correctAnswer(...)` and static `normalize(text)`. Works on the attempt's opaque keys through `layout.source`, so Practice can reuse it. Registered as a bean in `AssessmentConfig` |
| Submit | `POST /api/v1/assessment-attempts/{id}/submit` with `{ "version": n }` in `AssessmentAttemptService.submit`: one transaction under the attempt row lock; writes `correct` per answer, `status='submitted'`, `submitted_at`, `ended_at`, `score_percent`, `correct_count`, `total_count`, `passed` |
| Result | `AttemptResult` with every PublicQuestion field plus `correct`, `yourAnswer`, `correctAnswer`, `explanationVi`; returned by submit and by `GET` of a submitted attempt |
| Summary | `passed`, `best`, `latest` from submitted attempts of the actor and Lesson |
| Hook | `AssessmentPassListener.onPassed(PassedAssessment(actor, lessonId, attemptId, submittedAt))`, called inside the submit transaction once per passing attempt; any listener exception rolls the submission back. No bean implements it yet (JPN-040 will) |

Errors: `409 attempt_version_conflict` (with `attempt`), `422 attempt_incomplete`, `410 attempt_expired`, `409 assessment_unavailable` (Rights or publication loss, status written as `stopped`, no score), `409 attempt_not_in_progress` for restart and save on a submitted attempt. A new `POST .../attempts` after submission creates a new attempt (`201`).

## Behaviour notes

- Concurrent submits serialize on the attempt row lock; the later ones read the stored result, so exactly one result and one listener call exist.
- Equal weight, full-or-zero per question; `scorePercent = floor(correct*100/total)`, pass when it is at least the pinned `pass_percent` (80).
- Authored keys, `correctOptionKey` and `acceptedAnswers` never appear in any response; the only authored text returned is `explanationVi` and, for text questions, the first accepted answer (inside `correctAnswer`), both only after submission.

## Verification (local, 2026-12-02)

Environment: Java 25, PostgreSQL 17.4 on localhost, isolated schemas `jpn021_be3_run1` and `jpn021_be3_full1` created and dropped by this task. No production or user data.

- Full suite `./mvnw test` on a fresh schema: **153 tests, 0 failures, 1 error, 1 skipped**. The error is the pre-existing Windows CRLF failure in `KanjiContentPilotIntegrationTest` ("Invalid stroke asset"), unchanged; the skip is the pre-existing Linux-only symlink assertion.
- New or extended: `AssessmentGraderTest` (5, no database: normalization, NFKC half-width kana, kana versus Kanji, katakana versus hiragana, romaji, every kind right and wrong, authored keys never match) and 10 new tests in `AssessmentAttemptsIntegrationTest` (now 34): pass, fail, 80 percent boundary, 422, 409 stale with `attempt`, 410, other actor 404, CSRF, idempotent repeat with an old version, writes and restart after submission, new attempt after submission, 5 concurrent submits, Rights loss before submit, result withheld after Rights loss with the score kept, summary over four attempts (fail, pass, pass again, fail: `passed` stays true, `best` is the earliest top score, `latest` the last), listener called exactly once on a pass and never on a failure, and a failing listener rolling the submission back.
- Not verified: CI, Linux, load, real content, Practice (not built).

## Decisions delegated to the implementer — PENDING PO REVIEW

Contract clarifications h to k are in the [contract note](JPN-032-assessment-contract.md#clarifications-delegated-under-adr-031-be-3--delegated-pending-po-review). Also: an attempt must have an answer for every drawn question to be submitted (no partial credit, no skipped questions); listener failures abort the submission (so JPN-040 completion cannot silently diverge from a recorded pass).

## Open items

- Retention of old submitted and non-submitted attempts is undecided (privacy/data lifecycle, PO).
- JPN-040 must register an `AssessmentPassListener` and backfill earlier passes (ADR-030); Lessons without an assessment need the explicit completion action.
- Frontend integration of all Assessment routes.

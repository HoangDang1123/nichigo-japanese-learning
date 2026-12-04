# JPN-032 Practice — backend

**Status (2026-12-05): MERGED** to `main` via PR #73 (squash `20144de`, both CI checks SUCCESS). E2E-verified locally on 2026-12-05 against the real backend (main incl. #73–#76) in a disposable PostgreSQL schema with chapter 1 published only there; Light desktop and Dark mobile checked; screenshots in `H:\Code\Projects\_nichigo-artifacts\screenshots\JPN-032-e2e\`. Not reviewed by the Product Owner, not released. Requires `PRACTICE_TOKEN_SECRET` at deploy. Contract: [Practice contract](JPN-032-practice-contract.md), DELEGATED — PENDING PO REVIEW (ADR-031).

## Scope delivered

| Area | What exists |
| --- | --- |
| Endpoints | `GET /api/v1/lessons/{slug}/practice` and `POST /api/v1/lessons/{slug}/practice/check` (CSRF) in `PracticeController` and `PracticeService` (package `com.nichigo.api.assessment`) |
| Tokens | `PracticeTokens`: stateless HMAC-SHA256 tokens (UUID = 64-bit nonce + 64-bit tag over Lesson, Question, revision, nonce) and an HMAC counter-mode `RandomGenerator` that derives the layout; configured by `nichigo.assessment.practice-secret` / `PRACTICE_TOKEN_SECRET` (documented in `.env.example`) |
| Reuse | `AttemptQuestions` for layout, public projection and answer validation; `AssessmentGrader` for grading and `correctAnswer`; `AssessmentException` and its handler (extended to `PracticeController`) for errors |
| Security | `GET` is covered by the existing public `GET /lessons/**`; `POST /lessons/*/practice/check` added to the `permitAll` list (the service resolves a User or Guest, `401` otherwise, CSRF still enforced) |

## Behaviour

- Guest needs the Lesson unlock (`403 lesson_not_unlocked`); Practice never spends one and writes nothing: no attempt, answer, completion, activity or unlock row (asserted by comparing table row counts before and after).
- Every request to `GET` reshuffles the order and reissues all tokens. `check` verifies the token by recomputing the tag for each Question of the Lesson's pinned bank (at most 100), so no identity is stored or exposed; unknown, tampered, other-Lesson or other-revision tokens are `404 question_not_in_lesson`.
- Rights or publication loss: `GET` and a Lesson without assessment are `404 content_not_found`; `check` returns `409 assessment_unavailable` when the Lesson has an assessment that is not currently available. Practice and Assessment share the same availability rule (every pinned Question revision eligible).

## Verification (local, 2026-12-02)

Environment: Java 25, PostgreSQL 17.4 on localhost, isolated schemas `jpn021_prac_run1` and `jpn021_prac_full1` created and dropped by this task. No production or user data.

- Full suite `./mvnw test` on a fresh schema: **163 tests, 0 failures, 1 error, 1 skipped**. The error is the pre-existing Windows CRLF failure in `KanjiContentPilotIntegrationTest`; the skip is the pre-existing Linux-only symlink assertion. This branch does not contain JPN-040 (PR #72), so the base is 153 tests.
- New: `PracticeIntegrationTest` (8) and `PracticeTokensTest` (2). Covered: whole bank once, shape, shuffling and reissued tokens, no authored keys, answers, explanations or canonical ids in `GET`; right and wrong answers for all five kinds (six variants) with `correctAnswer` in the token's opaque keys and the explanation only after `check`; normalization of typed text; `400 invalid_answer` and `400 invalid_request`; forged, modified, random, canonical-id, other-Lesson and wrong-revision tokens all `404`; Rights loss `409`; Guest without unlock `403` and no unlock spent; `401`; CSRF; no row written; token binding to Lesson, Question, revision and secret.
- Not verified: CI, Linux, load, a rate limit (not built), frontend integration.

## Decisions delegated to the implementer — PENDING PO REVIEW

1. Stateless HMAC token instead of a database table (no storage, nothing to clean up; tokens are per request and reusable until the Lesson revision or bank changes). Trade-off: a configured secret is needed for multi-instance deployments and restarts; without it tokens are per process.
2. 64-bit tag, 64-bit public nonce, packed in a UUID so `PublicQuestion.questionId` keeps its shape.
3. `check` is repeatable and not tied to the actor.
4. No rate limit; each `check` is a bounded in-memory comparison plus one bank read.

## Open items

- Production must set `PRACTICE_TOKEN_SECRET` (a random value of at least 32 characters; secret management is an operations decision).
- Frontend integration and the content that makes Practice meaningful (reviewed Question banks) are outside this task.

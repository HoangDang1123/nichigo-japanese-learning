# JPN-032 — Lesson Assessment contract (MVP)

**Status: APPROVED CONTRACT (Product Owner, 2026-11-29). Content model (BE-1, merged) and attempts (BE-2: start/resume, read, autosave, restart, summary, expiry, Rights stop; implemented on a feature branch) are described in [JPN-032-assessment-backend.md](JPN-032-assessment-backend.md); grading, `submit`, `AttemptResult` and summary history (BE-3) are implemented on a feature branch; Practice and the frontend are NOT implemented.** This is the single home for the Assessment API, content and lifecycle contract. Product rules come from [ADR-016, ADR-020, ADR-021, ADR-025, ADR-029 and ADR-030](../02-DECISIONS.md); this note does not change them. Practice (immediate-feedback exercises without a score) is approved by ADR-020 but is delivered after Assessment in a separate contract (ADR-029).

## Scope

- One official Assessment per Lesson that is configured to have one. No Chapter Review in the MVP (ADR-025).
- Five Activity types: `single_choice`, `matching_pairs`, `fill_blank`, `ordering`, `typed_answer`.
- Server-side grading, equal weight, full-or-zero per question, pass at 80% or higher, unlimited retries; a later failure never revokes an earlier pass.
- Lesson completion and learner progress are stored by JPN-040. This contract records attempt results; JPN-040 derives completion from "has passed" (or an explicit completion action for Lessons without an Assessment, ADR-016).

## Content model (package schema 1.2)

- New canonical entity **Question**, with stable key, kind (one of the five types), `rightsKey`, editorial edit version, language review, sealed published revisions and live Rights eligibility, following the same rules as Items (ADR-015, ADR-024).
- Question payload per kind (all text fields Vietnamese unless Japanese is the point):
  - common: `promptVi`, optional `promptJa`, `explanationVi` (required, ADR-030), optional `itemRefs` (canonical Items the question practises).
  - Typed Answer and text Fill in the Blank are authored and answered in kana (ADR-030); `acceptedAnswers` hold kana variants only.
  - `single_choice`: `options[{key, text}]` (2–6), `correctOptionKey`.
  - `matching_pairs`: `pairs[{key, left, right}]` (2–6); the client receives the two sides shuffled separately.
  - `fill_blank`: `textJa` with exactly one `［＿］` slot, `acceptedAnswers[]` (or `options[]` + `correctOptionKey` for a choice-based blank).
  - `ordering`: `segments[{key, text}]` (2–8) in the correct order; the client receives them shuffled.
  - `typed_answer`: `acceptedAnswers[]` (authored variants).
- Lesson gains an optional `assessment` block: `questionKeys[]` (the bank), `size` (questions per attempt), `passPercent` fixed at 80 for v1. Default for introductory Lessons: bank of 8–10 questions, `size` 5 (ADR-029).
- Package schema `1.2` adds `questions.json` and the Lesson `assessment` block; `1.0` and `1.1` stay accepted unchanged. Publishing a Lesson with an `assessment` block pins exact Question revisions like Item pins; every pinned Question must be published, reviewed and Rights-eligible.
- Answer keys, accepted answers and explanations are never returned by any public read before submission.

## Normalization for typed and fill-in answers

Unicode NFKC, trim, collapse internal whitespace, ignore a trailing `。` or `.`. Kana, Kanji and Romaji are **not** treated as equivalent; only authored `acceptedAnswers` count. Case-insensitive for Latin letters.

## Actor and access

Actor = an authenticated User, or a Guest whose stable Lesson unlock exists (JPN-011). Requests without an unlock return `403 lesson_not_unlocked`; missing actor `401`. All state-changing requests need the existing `X-CSRF-TOKEN`. Rights or publication loss of the Lesson or a pinned Question stops an in-progress attempt (`status: "stopped"`), records no failure and returns `409 assessment_unavailable` on further writes; historical results remain.

## Endpoints

| Method and path | Request | Success | Errors |
|---|---|---|---|
| `POST /api/v1/lessons/{slug}/assessment/attempts` | empty body | `201` new attempt, or `200` the existing `in_progress` attempt (resume). `AttemptView` | `403 lesson_not_unlocked`, `404 content_not_found` (Lesson missing or has no Assessment), `401` |
| `GET /api/v1/assessment-attempts/{attemptId}` | — | `200 AttemptView` (in progress) or `AttemptResult` (submitted) | `404 attempt_not_found` (also for another actor's attempt), `410 attempt_expired` |
| `PUT /api/v1/assessment-attempts/{attemptId}/answers` | `{ "version": n, "answers": { questionId: Answer } }` (partial; merges) | `200 { "version": n+1, "savedAt": instant }` | `409 attempt_version_conflict` with the current `AttemptView` (server wins, ADR-029), `409 attempt_not_in_progress`, `410 attempt_expired`, `400 invalid_answer` |
| `POST /api/v1/assessment-attempts/{attemptId}/submit` | `{ "version": n }` | `200 AttemptResult`. Repeating the call returns the same result (idempotent). | `409 attempt_version_conflict`, `422 attempt_incomplete` (unanswered questions), `410 attempt_expired` |
| `POST /api/v1/assessment-attempts/{attemptId}/restart` | `{ "version": n }` | `201 AttemptView` of a new attempt; the old one becomes `abandoned` | `409 attempt_not_in_progress` |
| `GET /api/v1/lessons/{slug}/assessment/summary` | — | `200 { "hasAssessment": bool, "passed": bool, "best": ResultSummary\|null, "latest": ResultSummary\|null, "inProgressAttemptId": uuid\|null }`; a Lesson without Assessment returns `hasAssessment: false` (ADR-030) | `403 lesson_not_unlocked`, `404 content_not_found` (Lesson does not exist) |

**DTOs**
- `AttemptView = { attemptId, lessonSlug, status: "in_progress", version, startedAt, expiresAt, questions: [PublicQuestion], answers: { questionId: Answer } }`.
- `PublicQuestion = { questionId, revision, kind, position, promptVi, promptJa?, options?/pairsLeft?/pairsRight?/segments?/textJa? }` — shuffled where relevant, no keys or explanations. `options`, `pairsLeft`, `pairsRight` and `segments` are arrays of `{ key, text }` with opaque per-attempt keys; `fill_blank` carries `textJa` and, for the choice variant only, `options` (clarifications a and e below).
- `Answer` per kind: `single_choice {optionKey}`, `matching_pairs {pairs: [{leftKey, rightKey}]}`, `fill_blank {text}` or `{optionKey}`, `ordering {order: [segmentKey]}`, `typed_answer {text}`.
- `AttemptResult = { attemptId, status: "submitted", submittedAt, scorePercent, correctCount, total, passed, questions: [{ ...every PublicQuestion field, correct, yourAnswer, correctAnswer, explanationVi }] }` (BE-3; clarification c below).
- `ResultSummary = { attemptId, scorePercent, passed, submittedAt }`.

## Attempt lifecycle

- States: `in_progress` → `submitted` | `abandoned` (restart) | `expired` | `stopped` (Rights loss).
- At most one `in_progress` attempt per actor and Lesson; starting again resumes it.
- Question selection: `size` questions drawn at random from the bank at start (reuse allowed when the bank is small), random order; exact Question revisions and the selection are stored on the attempt and never change afterwards.
- **Retention of unfinished attempts: 7 days** after the last saved answer (ADR-029), or after `startedAt` when no answer was saved (ADR-030), then `expired`. Guest attempts are also removed with the Guest's data under ADR-018.
- `version` increases on every accepted save; stale versions are rejected (server wins).
- Submitted results (latest and best) are kept for the life of the actor's data.

## Client behaviour (minimal offline, ADR-025/029)

- Autosave after each answer (debounced). While offline, keep unsynced answers in browser storage for that attempt and resend on reconnect with the last known `version`.
- On `409 attempt_version_conflict`, replace local state with the server's `AttemptView` and tell the learner "Bài đã được cập nhật ở nơi khác".
- Submit is allowed only when every answer is saved on the server.
- After submission show score, pass/fail, and per-question correct answer and explanation.

## Clarifications delegated under ADR-031 (BE-2) — DELEGATED, PENDING PO REVIEW

These refine the approved text without changing a product rule. They are implemented in BE-2 and not approved until the Product Owner accepts them.

- **a. Question shapes and opaque keys.** `options`, `segments`, `pairsLeft` and `pairsRight` are arrays of `{ key, text }`. Every `key` a client sees or sends is generated per attempt at start (format `k` plus 8 hex digits) and never equals an authored key; the mapping to authored keys is stored on the attempt (`assessment_attempt_questions.layout`). Matching Pairs uses independent opaque keys for the two sides; its Answer is `{ pairs: [{ leftKey, rightKey }] }` over those keys. `fill_blank` carries `textJa` and, for the choice variant, `options`; no `options` means the text variant (`{ text }`). Ordering and choice questions use opaque keys as well, so authored key names cannot reveal the answer.
- **b. Version conflict body.** `409 attempt_version_conflict` returns `{ "code": "attempt_version_conflict", "message": "...", "attempt": AttemptView }` (also for `restart` and, in BE-3, `submit`).
- **c. Result shape (BE-3).** `AttemptResult.questions[]` repeats every PublicQuestion field plus `correct`, `yourAnswer`, `correctAnswer` (same shape as Answer, in the attempt's opaque keys) and `explanationVi`, so the result screen can render prompts and option text on any device. BE-2 only prepares the storage (`assessment_attempts` score columns, `assessment_attempt_answers.correct`).
- **d. Expiry.** `expiresAt` is 7 days after the last accepted save, or after `startedAt` when nothing was saved (ADR-029/030). It is enforced lazily on every access (`410 attempt_expired`, status written as `expired`) and by a scheduled sweep that marks stale attempts expired.
- **e. Attempt-scoped `questionId`.** `questionId` identifies a slot in the attempt (not the canonical Question), because the same Question can be drawn twice when the bank is smaller than `size`. The canonical Question id and key are never returned. `revision` is the pinned Question revision.
- **f. Answers are complete.** A saved answer must be complete for its kind (every segment ordered, every pair matched, a non-blank text of at most 200 characters without control characters); `PUT answers` with an empty `answers` object is `400 invalid_request`; one invalid answer rejects the whole batch with `400 invalid_answer` and writes nothing.
- **g. Stop and restart rules.** A `stopped` attempt (Rights or publication loss of the Lesson revision or of a Question the attempt drew) answers `409 assessment_unavailable` on read and write; a Question that is in the bank but was not drawn does not stop the attempt, but it makes new attempts unavailable (`404 content_not_found`). `restart` on a non-`in_progress` attempt follows the same status rules as `PUT` (`409 attempt_not_in_progress`, `409 assessment_unavailable`, `410 attempt_expired`) and a stale `version` returns `409 attempt_version_conflict`. `GET` of an `abandoned` attempt is `409 attempt_not_in_progress`; of a `submitted` attempt it will return the `AttemptResult` in BE-3. `summary` returns `hasAssessment: false` when the current published Lesson revision has no available assessment.

## Clarifications delegated under ADR-031 (BE-3) — DELEGATED, PENDING PO REVIEW

- **h. Scoring and pass.** `scorePercent` is `floor(correctCount * 100 / total)`, so a score of 80 or more is exactly "at least 80% correct". Typed and text fill-in answers are compared after the normalization above against the authored `acceptedAnswers` only; half-width kana therefore equals full-width kana (NFKC), while hiragana, katakana, Kanji and romaji stay different. `correctAnswer` for text questions is `{ text: acceptedAnswers[0] }`.
- **i. Submit.** `POST .../submit` checks, in order: ownership (`404`), already submitted (returns the stored result whatever `version` is sent), status rules (`410`, `409 assessment_unavailable`, `409 attempt_not_in_progress`), `version` (`400` if missing, `409` conflict), completeness (`422 attempt_incomplete` unless every drawn question has a saved answer). Rights are rechecked at submission; a loss writes `stopped` and records no score. A passing submission calls the in-transaction `AssessmentPassListener` hook for JPN-040 (none registered yet).
- **j. Result visibility.** `GET` of a submitted attempt and a repeated `submit` return the `AttemptResult` only while the Lesson revision and the drawn Question revisions are still eligible; after Rights or publication loss they return `409 assessment_unavailable` and the scores stay available through `summary`.
- **k. Summary history.** `passed` is true once any submission passed and never reverts; `best` is the highest score (earliest submission on a tie) and `latest` the most recent submission; both are returned even when the assessment is currently unavailable (`hasAssessment: false`).

## Not in this contract

Practice mode, Chapter Review, per-item mastery and review scheduling, audio, Kanji stroke exercises, merge of Guest attempts into an account (JPN-012 / ADR-027 handles claim).

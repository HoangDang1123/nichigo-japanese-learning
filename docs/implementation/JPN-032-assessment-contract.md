# JPN-032 — Lesson Assessment contract (MVP)

**Status: APPROVED CONTRACT (Product Owner, 2026-11-29). Content model (BE-1) implemented on a feature branch, see [JPN-032-assessment-backend.md](JPN-032-assessment-backend.md); attempts, grading and the endpoints below are NOT implemented.** This is the single home for the Assessment API, content and lifecycle contract. Product rules come from [ADR-016, ADR-020, ADR-021, ADR-025, ADR-029 and ADR-030](../02-DECISIONS.md); this note does not change them. Practice (immediate-feedback exercises without a score) is approved by ADR-020 but is delivered after Assessment in a separate contract (ADR-029).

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
- `PublicQuestion = { questionId, revision, kind, position, promptVi, promptJa?, options?/pairsLeft?/pairsRight?/segments?/textJa? }` — shuffled where relevant, no keys or explanations.
- `Answer` per kind: `single_choice {optionKey}`, `matching_pairs {pairs: [{leftKey, rightKey}]}`, `fill_blank {text}` or `{optionKey}`, `ordering {order: [segmentKey]}`, `typed_answer {text}`.
- `AttemptResult = { attemptId, status: "submitted", submittedAt, scorePercent, correctCount, total, passed, questions: [{ questionId, correct, yourAnswer, correctAnswer, explanationVi? }] }`.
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

## Not in this contract

Practice mode, Chapter Review, per-item mastery and review scheduling, audio, Kanji stroke exercises, merge of Guest attempts into an account (JPN-012 / ADR-027 handles claim).

# JPN-032 Practice contract (MVP)

**Status: DELEGATED — PENDING PO REVIEW (ADR-031). Rules from ADR-020 and ADR-029: immediate feedback, no official score, delivered after Assessment.**

- Practice uses the published Question revisions pinned to the Lesson's assessment block (same bank). No other Question source in the MVP. Lessons without an assessment block have no Practice.
- Nothing is persisted: no attempt, no score, no completion, no mastery. Practice never affects Assessment results.
- Access: same actor rules as Lesson reads (Guest needs the Lesson unlock; Practice never spends an unlock).

| Method and path | Request | Success | Errors |
|---|---|---|---|
| `GET /api/v1/lessons/{slug}/practice` | — | `200 { lessonSlug, questions: [PublicQuestion] }` all bank Questions, shuffled, same `PublicQuestion` shape as Assessment (no keys) | `403 lesson_not_unlocked`, `404 content_not_found` (no Lesson or no assessment block), `401` |
| `POST /api/v1/lessons/{slug}/practice/check` | `{ questionId, revision, answer: Answer }`, CSRF | `200 { correct, correctAnswer, explanationVi }` graded with the Assessment grader and normalization | `400 invalid_answer`, `404 question_not_in_lesson`, `409 assessment_unavailable` (Rights/publication loss), `403`, `401` |

## Token and layout details from the backend implementation — DELEGATED, PENDING PO REVIEW

- Practice has no attempt, so `questionId` in `GET /practice` is a stateless token: a UUID made of a random 64-bit nonce and a 64-bit HMAC-SHA256 tag over (Lesson id, Question id, pinned revision, nonce). It carries no Question identity or layout and is bound to one Lesson, Question and revision; it cannot be forged without the server secret and cannot be used on another Lesson (`404 question_not_in_lesson`). It is not tied to the actor, and it is reissued on every `GET`.
- The opaque option, segment and pair keys and the shuffles are derived from the secret and the nonce (HMAC counter-mode generator), so `check` rebuilds exactly the layout the client saw. `correctAnswer` is in those opaque keys, same shape as `Answer`; for text questions it is `{ text: acceptedAnswers[0] }`.
- `GET` returns every Question of the pinned bank once, in random order (not a sample of `size`); `404 content_not_found` for a Lesson without an assessment block or with an unavailable assessment; `check` answers `409 assessment_unavailable` in the latter case, `404 content_not_found` when the Lesson or its assessment block is missing, and `400 invalid_request` for a malformed body.
- The secret is `nichigo.assessment.practice-secret` (`PRACTICE_TOKEN_SECRET`). When empty, a random per-process secret is used, so tokens stop working after a restart and across instances; production should set it. No rate limit was added (optional in the brief).
- Nothing is written (no attempt, completion, activity, unlock); a repeat `check` of the same token is allowed and returns the same grading.

UI: entry "Luyện tập" next to the Assessment card; one question per screen with the same renderers and kana pad; after "Kiểm tra" show correct/incorrect with the explanation and "Câu tiếp theo"; a final "Xong" screen shows how many were right this round, labelled as practice (not saved).

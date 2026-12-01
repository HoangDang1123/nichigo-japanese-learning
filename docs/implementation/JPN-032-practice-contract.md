# JPN-032 Practice contract (MVP)

**Status: DELEGATED — PENDING PO REVIEW (ADR-031). Rules from ADR-020 and ADR-029: immediate feedback, no official score, delivered after Assessment.**

- Practice uses the published Question revisions pinned to the Lesson's assessment block (same bank). No other Question source in the MVP. Lessons without an assessment block have no Practice.
- Nothing is persisted: no attempt, no score, no completion, no mastery. Practice never affects Assessment results.
- Access: same actor rules as Lesson reads (Guest needs the Lesson unlock; Practice never spends an unlock).

| Method and path | Request | Success | Errors |
|---|---|---|---|
| `GET /api/v1/lessons/{slug}/practice` | — | `200 { lessonSlug, questions: [PublicQuestion] }` all bank Questions, shuffled, same `PublicQuestion` shape as Assessment (no keys) | `403 lesson_not_unlocked`, `404 content_not_found` (no Lesson or no assessment block), `401` |
| `POST /api/v1/lessons/{slug}/practice/check` | `{ questionId, revision, answer: Answer }`, CSRF | `200 { correct, correctAnswer, explanationVi }` graded with the Assessment grader and normalization | `400 invalid_answer`, `404 question_not_in_lesson`, `409 assessment_unavailable` (Rights/publication loss), `403`, `401` |

UI: entry "Luyện tập" next to the Assessment card; one question per screen with the same renderers and kana pad; after "Kiểm tra" show correct/incorrect with the explanation and "Câu tiếp theo"; a final "Xong" screen shows how many were right this round, labelled as practice (not saved).

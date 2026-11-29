# JPN-031 (basic) — Lesson reader

**Status (2026-11-29):** basic frontend reader implemented and locally tested on the local branch `jpn-030/features/frontend-learning-path-api`; not pushed, merged or released. Approved by the Product Owner on 2026-11-29 together with the JPN-030 path screen ([JPN-030-learning-path.md](JPN-030-learning-path.md)); contract in [the API contract](../../contracts/01-API-CONTRACT.md) and [the Guest foundation contract](JPN-011-guest-foundation-contract.md).

## Behaviour

Route `/learn/[pathSlug]/[placementId]` (dynamic route, `params` read as a Promise). It loads the path (for "Bài i/n" and previous/next) and `GET /api/v1/learning-paths/{pathSlug}/placements/{placementId}/lesson` (the pinned revision) together.

- **Success:** back link to the chapter (`/learn?chapter=<id>`), "Bài i/n", title, summary, objectives, then sections and items in content order. Vocabulary items are cards (Japanese surface, reading only when different, Vietnamese meaning, "Cách dùng" from `usageNoteVi`); dialogue items are turns "Speaker: Japanese" with the Vietnamese translation shown by default; example, grammar, kana, kanji and unknown kinds use a simple fallback that reads only known payload fields after a type check (nothing is invented). Japanese text carries `lang="ja"`.
- **Footer:** previous lesson link; next lesson is "Học tiếp" when its access is unlocked, otherwise "Bắt đầu học" with the same unlock flow as `/learn` (lazy Guest, CSRF unlock, quota-exceeded message in a polite live region, then navigate). No Guest and no session means no access request: the next button offers "Bắt đầu học".
- **Locked:** `403 lesson_not_unlocked` or `401` shows a short message and "Bắt đầu học", never content; after a successful unlock the lesson reloads in place.
- **Not found:** `404` or a placement outside the published path shows an empty state with a link to `/learn`. Failures show an error state with retry; initial load uses `LessonReaderSkeleton`.
- `app/learn/layout.tsx` sends the throttled Guest activity signal.

## Not done

Completion button and progress, exercises/assessment, audio and media playback (media fields are validated but not rendered), furigana segments, notebook-style extras, and a Product Owner visual review. Dialogue and example payload shapes follow the content package schemas (`turns` with `speaker`, `textJa`, optional `translationVi`); the reader has been tested against fixtures only, not against a Guest-unlocked real lesson response.

## Verification

Same commands and results as JPN-030 (`lint`, `type-check`, `npm test` 205 passing; reader tests cover load states, locked state without content, vocabulary "Cách dùng", dialogue turns, next-lesson unlock flow and the skeleton region). No production build, screenshots or CI.

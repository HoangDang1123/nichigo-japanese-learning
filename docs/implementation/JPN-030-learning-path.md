# JPN-030 — Learning Path

**Status (2026-11-29):** frontend integration implemented and locally tested on a local branch (`jpn-030/features/frontend-learning-path-api`); not pushed, merged or released. The Product Owner approved this exact UI and behaviour on 2026-11-29 (ADR-023; stations = Chapters per ADR-026; Guest unlock allowance per ADR-002). Earlier history: the Railway visual style was approved as a presentation preview on 2026-11-06 (polish iteration 2); that style is kept. The contract is in [the API contract](../../contracts/01-API-CONTRACT.md) and [the Guest foundation contract](JPN-011-guest-foundation-contract.md); the reader is in [JPN-031-lesson-reader.md](JPN-031-lesson-reader.md).

## What `/learn` does now

- **Data:** `GET /api/v1/learning-paths` (first path), then `GET /api/v1/learning-paths/{slug}` via `src/api/learning-path.ts`; every body is validated (`invalid_response` on a malformed body). No published path is an honest `EmptyState`; a failure is an `ErrorState` with retry; initial load uses `LearningPathSkeleton`. No demo or preview stations remain.
- **Header:** "Lộ trình học", the real path title and the stage name. The course selector and the preview banner were removed.
- **Stations = published Chapters** in Stage then Chapter order, labelled "Chặng 01…". There is no progress backend, so no station is "completed" or "current": all are neutral/open and the first is selected by default (`?chapter=<id>` preselects one; the reader's back link uses it). A muted note "Các chương sau sẽ có dần" follows the last station.
- **Lessons of the selected chapter:** title, one-line summary and one action per lesson from `GET .../placements/{placementId}/lesson/access`: unlocked is "Đã mở · Học tiếp" (link to the reader), locked is "Bắt đầu học". With neither a Guest nor a session no access request is made, nothing is created, and every lesson offers "Bắt đầu học". While access is being read the action area shows a skeleton. A failed access read falls back to the safe "Bắt đầu học" with a short note (unlock is idempotent: an unlocked lesson costs nothing).
- **Quota line (Guests only):** "Còn N lượt mở bài mới hôm nay" from `GET /guest/quota`; with no Guest yet the static copy "Mỗi ngày mở được 2 bài mới"; hidden for signed-in users. When remaining is 0 and a lesson is still locked, the message "Hôm nay bạn đã mở 2 bài mới. Quay lại sau 0:00 hoặc đăng ký để học không giới hạn." appears; already unlocked lessons stay accessible.
- **Bắt đầu học:** `useStartLesson` creates the Guest lazily (existing Guest slice helpers), then `POST .../placements/{placementId}/lesson/unlock` (CSRF, one retry after a CSRF rejection in the client), then navigates to the reader. `403 guest_unlock_quota_exceeded` shows the message above (quota refreshed, no navigation). Signed-in users have no unlock step: the backend reports their lessons as unlocked and `409 actor_conflict` is treated as unlocked. Progress and results are announced in one polite live region. The account menu reads quota when opened, so it shows the new numbers after an unlock.
- **Unchanged honest empty states:** "Chuỗi học tập" and "Ôn tập hôm nay".
- **Guest activity:** `app/learn/layout.tsx` mounts `GuestActivity` (same throttled signal as `/skills`).

## Not done

Learner progress and completed/current station states (JPN-040), streak and review data, a path selector (only the first path is used), a Chapter or Stage description beyond the optional chapter description, Courses, and visual review by the Product Owner of the final screens. No backend, contract or CI change.

## Verification

Local, on the branch: `npm run lint`, `npm run type-check` and `npm test` (205 tests, 12 new in `learning-path.test.tsx`: validation, path to stations, access states, lazy Guest creation then unlock, quota exceeded, already-unlocked at 0 remaining, signed-in user without quota line, skeleton regions, Journey rendering). A production build was not run (the Product Owner's dev server uses the working tree) and no CI result is recorded. No screenshots or Light/Dark/responsive visual check were taken in this task.

# JPN-012 backend — Guest data claim at sign-up

**Status: IMPLEMENTED and LOCALLY VERIFIED for the backend** (branch `jpn-012/features/backend-guest-claim`, created from `main` at `bd216ab`, uncommitted when written; no PR, no CI evidence, not merged, not released). The contract is [DELEGATED — PENDING PO REVIEW](JPN-012-guest-claim-contract.md) (ADR-031); product rules come from ADR-018 and ADR-027. The frontend does not use the new response field yet. Merge on login to an existing account stays post-MVP and is **not implemented**.

## Scope delivered

| Area | What exists |
| --- | --- |
| Transaction | `RegistrationService.register` (`@Transactional`) creates the User through `AuthService` and then calls `GuestClaimService.claim` in the same transaction; any exception rolls the account back |
| Claim | `GuestClaimService.claim` (`Propagation.MANDATORY`): resolves the Guest by credential hash, rejects expired or already-claimed Guests (returns `null`), marks it claimed, then moves the data (below) |
| Endpoint | `POST /api/v1/auth/register` returns `201` with the existing fields (`id`, `email`, `createdAt`, `updatedAt`) plus `claimedGuestData: {bookmarks, completedLessons, attempts}` or `null` (`RegisterResponse`); when the request carried a Guest cookie, the response also sends a clearing `Set-Cookie` for `NICHIGO_GUEST` (same attributes as the Guest controller, via the new `GuestCookies`). CSRF is unchanged (`403` without a token) |
| Guest retirement | `GuestService.requireGuest` and `lock` only accept `claimed_at IS NULL`, so a claimed Guest behaves like an unknown credential (`401 guest_identity_invalid`; `POST /guest/session` also clears the cookie, as for any invalid credential) |
| Migration | `V14__guest_claim.sql` (below) |

## Migration V14

- `guest_identities.claimed_at TIMESTAMPTZ` and `claimed_by_user_id UUID REFERENCES users(id) ON DELETE CASCADE`, with `CHECK ((claimed_at IS NULL) = (claimed_by_user_id IS NULL))` and a partial index on `claimed_by_user_id`.
- `CREATE OR REPLACE FUNCTION guard_assessment_attempt()`: the V12 guard freezes finished attempts and forbids actor changes. V14 adds exactly one exception: an `UPDATE` that changes only `guest_id` -> `user_id` (all other columns equal, compared through `to_jsonb`) and only to the User recorded in `guest_identities.claimed_by_user_id` for that Guest. Everything else behaves as in V12. Moving a submitted attempt is otherwise impossible, and this keeps results and history intact.
- No change to `skill_bookmarks`, `lesson_completions`, `lesson_activity` or `guest_lesson_unlocks`; their existing XOR checks and partial unique indexes are respected by the move.
- Rollback is not scripted (Flyway forward-only, like V1–V13).

## What moves

| Data | Rule implemented |
| --- | --- |
| Skills bookmarks | Insert for the User with `ON CONFLICT DO NOTHING`, then delete the Guest rows; duplicates collapse and the User's existing row wins. `bookmarks` = rows added. The Guest limit of 20 is irrelevant for a User |
| Lesson unlock history | Stays in `guest_lesson_unlocks` on the claimed Guest shell, reachable through `claimed_by_user_id` (see delegated choice 1) |
| Lesson completions | Earliest `completed_at` per Lesson wins (with its `source` and `assessment_attempt_id`); other Guest rows move. `completedLessons` = the Guest's completion rows |
| Lesson activity | Latest `last_opened_at` per Lesson wins |
| Assessment attempts | All attempts move with their results; best and latest are computed from attempts, so nothing is recomputed or stored. An `in_progress` attempt moves unless the User already has an `in_progress` attempt for the same Lesson, in which case the Guest's one is set to `abandoned` first (contract case; unreachable for a new account, covered by a direct service test). `attempts` = moved `submitted` + `in_progress` attempts |

Locking: the Guest row is locked `FOR NO KEY UPDATE` (conflicts with the `FOR UPDATE` that Guest bookmark/unlock/attempt-start take, and with another claim, but not with the foreign-key share locks of in-flight Guest inserts, which avoids a deadlock with a concurrent submission). A claim that waited re-reads `claimed_at IS NULL` after the first commits and finds nothing. Attempts are moved before completions so a concurrent submission finishes first. `GuestService.lock` now rejects a claimed Guest, so a request that waited for the lock cannot write to a retired Guest.

## DELEGATED — PENDING PO REVIEW (choices made under ADR-031)

1. **Unlock history representation.** The contract says "kept as history" without a User-side table. Chosen: leave the rows on the claimed Guest shell, linked by `claimed_by_user_id`, and exclude claimed shells from the 90-day Guest cleanup; they are deleted with the account (cascade). Alternative not taken: add a `user_id` column to `guest_lesson_unlocks`. Users have no quota, so nothing reads the history today.
2. **Cookie clearing.** Cleared on every successful register that carried a Guest cookie (claimed, already claimed, invalid or expired), never on a failed register (for example `409`), so the Guest keeps working after a failed sign-up.
3. **`attempts` count.** Counts moved submitted and in-progress attempts; `abandoned`, `expired` and `stopped` attempts also move (history) but are not counted.
4. **`bookmarks` / `completedLessons` counts.** Rows added to the account (bookmarks) and the Guest's completion rows (completed Lessons); equal to the Guest's totals for a new account.
5. **Claimed shell kept.** The claimed Guest row (credential hash, timestamps) is kept so a retry finds it claimed; it is not deleted by Guest retention.
6. **Authenticated caller.** Register is public today; a request that carries both a session and a Guest cookie still claims for the newly created account. Not changed.

## Verification (local, 2026-12-05)

Environment: Java 25, PostgreSQL on localhost, schema `jpn021_ci_local` (persistent, shared with earlier runs) and an extra schema `jpn021_jpn012_fresh` created and dropped by this task. No production or user data.

- New `GuestClaimIntegrationTest`: **14 tests, 0 failures** (also in the full run). Covered: claim of bookmarks, completions (with attempt link), activity, submitted and in-progress attempts, unlock history kept; results visible to the new account (`/progress`, Assessment summary, bookmark summary, resuming the moved attempt); old Guest cookie is `401` on Guest session, bookmarks, progress, attempts and bookmark writes, and `POST /guest/session` clears it; empty Guest claimed with zero counts; no cookie and no claim data (`claimedGuestData` is `null`, no `Set-Cookie`); unknown and expired credentials ignored, registration proceeds, data stays on the Guest; retry claims nothing and duplicate email is still `409`; three concurrent registrations with one Guest, exactly one claims; a failure injected inside the claim (temporary trigger on `skill_bookmarks`, removed afterwards) rolls the account back and leaves the Guest intact and claimable; duplicate email leaves the Guest and its cookie untouched; CSRF still required; merge rules against existing account data (union, earliest completion, latest activity, in-progress conflict) through the service; `MANDATORY` transaction requirement; attempt guard allows the transfer only to the claiming User and re-freezes afterwards; claimed shell survives Guest cleanup and is removed with the account; a Guest request waiting for the lock is rejected once claimed.
- Full suite `./mvnw test` on `jpn021_ci_local`: **188 tests, 1 failure, 1 error, 1 skipped** (before this task 174).
  - Failure `KanjiContentPilotIntegrationTest` (known pre-existing Windows CRLF issue; on the fresh schema it fails with `Invalid stroke asset`, in `jpn021_ci_local` with `already_applied` because earlier runs left data).
  - Error `JdbcContentReferenceResolverIntegrationTest` (`ux_content_rights_stable_key`): fixed stable keys collide with data left in the persistent `jpn021_ci_local` schema by earlier runs; it **passes on the fresh schema**. Not related to this change.
  - Skip: `StrokeAssetSecurityTest` (pre-existing Linux-only symlink assertion).
- A first full run hit `FATAL: remaining connection slots are reserved` in `ProgressMigrationV13Test` because the new test class added another cached Spring context; fixed with `@DirtiesContext(AFTER_CLASS)` on the new class, and the second full run passed that test.
- `git diff --check`: clean (only the repository-wide LF-to-CRLF notices).

## Limitations

- Frontend does not consume `claimedGuestData` and does not clear its own Guest state; no CI evidence; not merged or released.
- A Guest request that already passed credential validation and does not take the Guest row lock (for example completion or last-opened writes) can still write one row to the Guest shell in the instant around the claim commit; such a row is not moved and is removed with the account.
- Login to an existing account never merges (post-MVP, ADR-027). Claimed shells hold only unlock history and credential hash.
- Guest limits are not re-evaluated for the account; users have none.

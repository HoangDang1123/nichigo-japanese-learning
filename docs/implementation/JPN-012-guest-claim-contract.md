# JPN-012 — Guest claim at sign-up (MVP)

**Status: DELEGATED — PENDING PO REVIEW (ADR-031). Rules from ADR-018 and ADR-027.**

- Trigger: `POST /api/v1/auth/register` succeeds while the request carries a valid, unexpired Guest credential. The claim runs in the same transaction as user creation. Logging into an existing account never merges (post-MVP).
- Moved to the new User: Skills bookmarks (union; the User has no limit; duplicates collapse), Lesson unlock history (kept as history; Users have no quota), Lesson completions (earliest `completed_at` per Lesson wins), Lesson activity (latest `last_opened_at` wins), Assessment attempts: submitted attempts keep their results (latest and best are recomputed from them); an `in_progress` attempt moves too unless the User already has one for that Lesson (impossible for a brand-new account, so it always moves).
- The Guest identity is then marked claimed and becomes unusable; the Guest cookie is cleared in the register response. A claimed Guest can never be claimed again (idempotent: a retried register for the same Guest finds it claimed and claims nothing).
- Response: register returns the existing body plus `"claimedGuestData": { "bookmarks": n, "completedLessons": n, "attempts": n } | null`.
- Failure of the claim rolls back the registration (one transaction). An invalid or expired Guest credential is ignored, registration proceeds with nothing claimed.

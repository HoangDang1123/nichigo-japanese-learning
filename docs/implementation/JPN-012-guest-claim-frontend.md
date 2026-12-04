# JPN-012 frontend: Guest-data claim result after sign-up

**Status: IMPLEMENTED and locally tested on branch `jpn-012/features/frontend-guest-claim`; DELEGATED, PENDING PO REVIEW (ADR-031). Not browser-verified, no screenshots.**

Contract and backend: [JPN-012-guest-claim-contract.md](JPN-012-guest-claim-contract.md), [JPN-012-guest-claim-backend.md](JPN-012-guest-claim-backend.md).

## Scope
- `authApi.register` now returns `RegisterResult` (`AuthUser` plus `claimedGuestData: {bookmarks, completedLessons, attempts} | null`). `parseClaimedGuestData` is tolerant: a missing or non-object value is `null`; invalid counts become 0.
- `guestClaimMessage` (`src/lib/guest/guest-claim.ts`) builds "Đã chuyển tiến độ học của bạn vào tài khoản: N bài đã hoàn thành, N mục đã lưu, N bài kiểm tra." Zero parts are omitted; nothing is shown for null or all zero.
- The message is shown on the existing register success screen (a `role="status"` section, so it is announced politely) in a `claimNote` block that uses success tokens (Light/Dark via tokens).
- The `register` thunk calls the new `guestSession.markClaimed()` after success: identity becomes `none`, the cached quota summary is cleared and the activity throttle is reset, so no Guest call (activity, quota) fires against the cleared cookie. A signed-in (`disabled`) state is left untouched.
- Register does not sign the user in (unchanged: the success screen sends them to login). Progress, bookmarks and the learning path are fetched on mount after login, with no module-level cache, so the account's data is what loads; there was nothing further to invalidate.
- No existing copy said Guest progress is lost, so no copy was changed.

## Delegated choices (pending PO review)
1. Where the message appears: on the register success screen, above the "Đến trang đăng nhập" button, since register does not navigate elsewhere.
2. Message wording and part order (completed lessons, saved items, assessments).
3. Success-toned bordered note styling.

## Tests
`src/lib/guest/guest-claim.test.ts` (added to `package.json` and `tsconfig.test.json`): message formatting (null, zeros, partial, full); register parsing (full, null, absent, invalid counts); Guest state cleared after the register thunk and no Guest call afterwards. Results: lint, type-check, build PASS; `npm test` 266 pass, 0 fail.

## Limitations
- Not browser-verified; visual check in Light/Dark and mobile still to do.
- No component render test of the success screen (the project has no jsdom test of `AuthForm`); the message logic is unit tested.
- `auth-form.tsx` changes are small (import, one state, two lines in submit, one JSX line) to ease merging with `jpn-010/features/frontend-account-email`.
- API contract: no change (consumes the merged backend response).

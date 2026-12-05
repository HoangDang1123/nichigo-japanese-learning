# ADR-028 — Frontend: email verification and password reset

**Status (2026-12-05): IMPLEMENTED and E2E-verified locally against the merged backend (PR #81) with the log mailer (no mail provider): forgot password → neutral message → reset link → new password saved → reused token rejected (400) → login with new password; verification banner → resend (202) → verify link → banner gone. Token is removed from the URL after reading. Not visually reviewed by the PO; real SMTP delivery untested (no provider chosen).** Contract: [ADR-028-account-email-contract.md](ADR-028-account-email-contract.md) (DELEGATED — PENDING PO REVIEW, ADR-031); backend: [ADR-028-account-email-backend.md](ADR-028-account-email-backend.md).

## Scope delivered

- `src/api/auth.ts`: `requestPasswordReset`, `confirmPasswordReset`, `confirmEmailVerification`, `resendEmailVerification`, all through the existing `csrfMutate` path; `AuthUser.emailVerified?` (missing = unknown, no banner).
- Pages, all inside the standalone `AuthLayout`: `/forgot-password`, `/reset-password`, `/verify-email`. Login page gains a "Quên mật khẩu?" link.
- `VerifyEmailBanner` in `AppShell`: shown only when `/me` returns `emailVerified === false`; "Gửi lại email" with a friendly 429 message; dismissal kept in `sessionStorage` (per browser session).
- Pure logic and error mapping in `src/lib/auth/account-email.ts` (neutral message, error classification, token handling, banner rule, password validation reusing `validateAuthFields("register", …)`).

## Behaviour

- Forgot password: validates the email format, then always shows the neutral sentence from the contract on success. A 429 or network/server failure shows a generic error (it does not depend on whether the account exists).
- Reset password: token read from `?token=` in an effect, query removed at once with `history.replaceState`, token kept only in a ref and sent only to the confirm call; cleared after success or `invalid_or_expired_token`. Missing or rejected token shows a clear message and a link to request a new one. Success links to login and states that sessions were ended.
- Verify email: confirms exactly once on load (guarded against Strict Mode double effects), strips the query, on success refreshes `/me` (`checkSession`) so the banner disappears. Invalid/expired shows "Gửi lại email xác minh" when signed in, otherwise a login link. Network/server failure keeps the token in memory and offers "Thử lại".
- States: loading (shared `LoadingState`), submitting (`Button isLoading`), error (`role="alert"`), success (`role="status"`); results live in `aria-live` regions; semantic tokens only, so Light/Dark/System and mobile follow the existing auth styles.

## Delegated choices — DELEGATED — PENDING PO REVIEW

- Anonymous endpoints (password reset request/confirm, verification confirm) also send the CSRF header, same as login/register; the contract only states CSRF for resend. Backend must accept it or exempt these paths.
- Banner wording, "Để sau" dismiss label, per-session dismissal storage, and copy of the success/error screens.
- After a successful reset the page does not auto-login; it links to login.
- A signed-in user opening `/reset-password` or `/verify-email` is not redirected away.

## Verification (2026-12-02, worktree)

- `npm run lint`: PASS. `npm run type-check`: PASS (after `next build` regenerated `.next/types`; a stale `.next` reference to `/licenses` failed it before). `npm run build`: PASS, new routes `/forgot-password`, `/reset-password`, `/verify-email` prerendered static.
- `npm test`: 210 tests, 210 pass, 0 fail (5 new in `src/lib/auth/account-email.test.ts`: client paths/bodies/CSRF and error mapping incl. 400/429/network/5xx, neutral forgot outcome, reset validation, token removal from URL, banner visibility rules).
- Not done: component-level `renderToStaticMarkup` tests (the test runner cannot resolve the `@/` alias in compiled components); no browser or screenshot review; no Light/Dark/mobile visual check; no integration with a real backend.

## Docs impact

New note and a row in [README](README.md). `JPN-010-frontend-auth.md` still says password recovery and email verification are out of scope for JPN-010B; it is historical and left unchanged.

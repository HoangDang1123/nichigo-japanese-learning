# ADR-028 — Email verification and password reset (provider-neutral)

**Status: DELEGATED — PENDING PO REVIEW (ADR-031). Provider and its cost stay a PO decision; no provider is signed up.**

- Mail sending behind an interface. Implementations: `log` (default in dev/test: writes the message with the link to the application log, never in production profile), and generic SMTP configured only by environment (`MAIL_HOST`, `MAIL_PORT`, `MAIL_USERNAME`, `MAIL_PASSWORD`, `MAIL_FROM`), so any provider the PO picks later works without code changes. Production refuses to start in `log` mode unless explicitly allowed.
- Tokens: 32 random bytes, URL-safe; only a SHA-256 hash is stored; single use; verification valid 24 h, reset valid 1 h; issuing a new token invalidates older unused ones of the same purpose.
- Verification: sent automatically after register; `POST /api/v1/auth/email-verification/resend` (authenticated, CSRF, rate-limited); `POST /api/v1/auth/email-verification/confirm { token }` → `200 { emailVerified: true }`; `/me` gains `emailVerified`. Unverified accounts can still log in and learn; the app shows a reminder banner. (Beta gating on verification is a PO choice; not enforced.)
- Password reset: `POST /api/v1/auth/password-reset/request { email }` → always `202` (no account enumeration), rate-limited per IP and per email; `POST /api/v1/auth/password-reset/confirm { token, newPassword }` → `204`, same password rules as register, invalidates all existing sessions of that User. Errors: `400 invalid_or_expired_token`, `400` validation.
- Frontend pages: `/forgot-password`, `/reset-password?token=…`, `/verify-email?token=…`; links built from `APP_BASE_URL`. Pages do not log or persist the token.
- Emails are Vietnamese, plain text plus simple HTML, no tracking pixels.

# ADR-028 backend — email verification and password reset

**Status: IMPLEMENTED and LOCALLY TESTED on branch `jpn-010/features/backend-account-email`. Not merged, not released, not integrated with the frontend. Contract: [ADR-028-account-email-contract.md](ADR-028-account-email-contract.md). Choices marked DELEGATED were made by the backend agent under ADR-031 and are PENDING PO REVIEW. No mail provider has been chosen or signed up (PO decision).**

## What is implemented

- Package `com.nichigo.api.account`: `MailSender` port with `LogMailSender` (writes the whole mail, link included, to the log) and `SmtpMailSender` (Spring `JavaMailSenderImpl`, built from environment only). `MailConfig` picks SMTP when `MAIL_HOST` is set, otherwise the log sender.
- Production guard: with profile `prod` or `production`, startup fails when `MAIL_HOST` is unset unless `MAIL_ALLOW_LOG_IN_PRODUCTION=true`, and fails when `APP_BASE_URL` still points at localhost.
- Tokens: 32 random bytes (`SecureRandom`), Base64 URL-safe without padding (43 chars); only the SHA-256 hex is stored in `account_tokens`. Single use is enforced by one atomic `UPDATE ... WHERE used_at IS NULL AND expires_at > now RETURNING user_id`. Verification TTL 24 h, reset TTL 1 h (expiry boundary: a token is invalid at exactly `expires_at`). Issuing a token deletes the user's older unused tokens of the same purpose; verification and reset tokens do not affect each other.
- Verification: sent after `POST /auth/register` commits; `POST /auth/email-verification/resend`; `POST /auth/email-verification/confirm`; `emailVerified` on `/auth/me`, `/auth/login` and the register response.
- Reset: `POST /auth/password-reset/request`, `POST /auth/password-reset/confirm` (same 8 to 72 byte rule as register; validated before the token is spent; sets the new BCrypt hash and deletes every `spring_session` row of that principal in the same transaction).
- Security: the three anonymous endpoints are `permitAll`; CSRF still applies to every POST (anonymous clients take the token from `/auth/csrf`). Resend needs a session.
- Emails: Vietnamese, plain text plus simple HTML, no images or tracking. Links are `APP_BASE_URL` + `/verify-email?token=...` or `/reset-password?token=...`.
- Logging: tokens appear only inside the `log`-mode mail body. Send failures log only the purpose and exception class. Passwords are never logged.

## Flyway V15 (`V15__account_email_tokens.sql`)

- `users.email_verified_at TIMESTAMPTZ` (nullable).
- `account_tokens(id, user_id -> users ON DELETE CASCADE, purpose CHECK in ('email_verification','password_reset'), token_hash CHAR(64) UNIQUE, created_at, expires_at, used_at)` with a partial index on unused tokens per user and purpose and an index on `expires_at`.
- Additive only; existing rows are untouched. Verified by `AccountMigrationV15Test` on a populated V14 schema.

## Environment variables (see `nichigo_backend/.env.example`)

`MAIL_HOST` (unset = log mode), `MAIL_PORT` (default 587), `MAIL_USERNAME`, `MAIL_PASSWORD`, `MAIL_FROM` (required with `MAIL_HOST`), `MAIL_ALLOW_LOG_IN_PRODUCTION`, `APP_BASE_URL` (required in production). SMTP: STARTTLS on any port except 465, implicit TLS on 465, 10 s timeouts, authentication only when `MAIL_USERNAME` is set. Dependency added: `spring-boot-starter-mail` (only one).

## DELEGATED CHOICES — PENDING PO REVIEW

1. Existing accounts stay unverified (`email_verified_at` NULL). Nothing is gated on verification, so nothing breaks for them.
2. Mail is sent after the registration transaction commits, by the controller, and any failure is swallowed and logged. A mail failure never rolls back registration or the Guest claim; the user can use resend later.
3. Mail is sent on a small background pool (1 to 2 threads, queue 200, drops with a warning when full) so a slow SMTP server neither slows responses nor reveals whether a reset address exists. In tests `nichigo.mail.async=false` (`src/test/resources/application.properties`). A message accepted but not yet sent is lost if the process stops (no outbox/retry).
4. Rate limits (in memory, sliding window, one hour, all configurable under `nichigo.account.rate-limit.*`): resend 5 per User and 20 per IP; reset request 3 per email and 10 per IP. Over the limit returns `429 rate_limited` with `Retry-After`. Counting is by the submitted address whether or not an account exists, so the 429 does not reveal existence.
5. Resend by an already verified User returns 202 and sends nothing. Resend and reset request both answer 202 with an empty body.
6. `email-verification/confirm` works without a session (the link may open in another browser); it still needs the CSRF token.
7. A password reset does not mark the email verified and does not log the user in.
8. Validation errors reuse the existing code `invalid_request` (the contract's "400 validation").
9. Expired tokens are purged (older than 7 days) whenever any token is issued; used tokens are kept until their expiry plus 7 days.
10. `APP_BASE_URL` and a non-log `MAIL_HOST` are enforced only for profiles `prod`/`production`.

## Tests (real results)

Local PostgreSQL, fresh schema `jpn021_email_fresh` (dropped afterwards; confirmed gone). Full suite `./mvnw test` with JDK 25.0.4.1: **216 run, 0 failures, 1 error, 1 skipped**. The error is the known Windows-only `KanjiContentPilotIntegrationTest` (CRLF, "Invalid stroke asset", unrelated to this change); the skip is the existing `StrokeAssetSecurityTest` case. Log: `H:\Code\Projects\_nichigo-artifacts\logs\ADR-028-backend\full-suite.log`.

New in this task (28 tests, all PASS): `AccountEmailIntegrationTest` (19: hash-only storage, 24 h expiry boundary, single use, supersede, wrong purpose, resend auth/CSRF/rate limit, verified resend, mail failure vs registration, reset 202 for unknown and known address with identical responses and no mail for unknown, reset rate limits per email and per IP, reset changes password, ends all of the user's sessions but not others', old password fails, single use, password validated before the token is spent, 1 h expiry, cascade delete), `AccountMigrationV15Test` (1), `MailConfigTest` (5, incl. production refusing log mode and a missing public URL), `AccountTokensTest` (2), `RateLimiterTest` (1). Existing `AuthControllerIntegrationTest` and `GuestClaimIntegrationTest` still pass.

Not tested: a real SMTP exchange (no provider, no server); the HTML rendering in mail clients; multi-instance behaviour.

## Limitations and risks

- In-memory rate limiter: reset on restart, not shared across instances. Client IP is `request.getRemoteAddr()`; behind a proxy or load balancer this is the proxy address unless `server.forward-headers-strategy` is configured, which would make the per-IP limit global. Needs resolving at deployment.
- Unknown-address reset path skips the database write, so a very precise timing measurement could still distinguish it; the response and (asynchronous) mail work are identical.
- `spring_session.principal_name` is `VARCHAR(100)` while emails may be 320 characters (existing V3 limit, not changed here).
- Registration still answers 409 for a duplicate email (existing behaviour), so existence of an address is not hidden there.
- No frontend pages yet (`/forgot-password`, `/reset-password`, `/verify-email`).
- Not production ready: needs the PO's provider decision and real configuration (see the release checklist).

# JPN-050 deployment preparation runbook

**Status: PREPARED, NOT DEPLOYED.** No Vercel, Render or Neon account was created or used, nothing was deployed, and no paid service was enabled. Everything below is a procedure and a checklist, not evidence of a working environment. Choices marked **DELEGATED — PENDING PO REVIEW** were made under ADR-031 and are not approved decisions until the Product Owner accepts them. Topology and caveats: [architecture](../03-ARCHITECTURE.md) (Vercel web, Render API, Neon PostgreSQL, all free tiers). Hardening that this runbook relies on: [JPN-051](JPN-051-security-hardening.md).

Free-tier limits change; recheck Render, Neon and Vercel current policy before launch (release checklist item). Numbers below are deliberately not quoted.

## 1. Artifacts added for deployment (DELEGATED — PENDING PO REVIEW)

| File | Purpose | Verified? |
| --- | --- | --- |
| `nichigo_backend/Dockerfile`, `nichigo_backend/Dockerfile.dockerignore` | Render has no native Java runtime, so the API ships as a container. Build context is the **repository root** because `pom.xml` packages `../content/schemas`. Runs as a non-root user with the `prod` profile and a small-heap JVM setting. | **Not built.** No Docker daemon was available. The Maven jar build it wraps is verified (see JPN-051 note); the image build must be verified on the first deploy. |
| `render.yaml` (repo root) | Blueprint: one free Docker web service, health check `/api/v1/health`, auto-deploy off, secrets as `sync: false` (entered by hand). Contains no secret and creates nothing by itself. | **Not validated against Render.** |
| `application-prod.yml` | `prod` profile defaults (forwarded headers, Secure and SameSite=None cookies, small DB pool, INFO logging, no error detail). | Loaded and asserted in `ProductionStartupGuardTest`. |
| `ProductionStartupGuard` | Refuses to start (before Flyway) when required production settings are missing or unsafe. | Unit and context tests. |

Health check path: **`/api/v1/health`** (no database call). `/actuator/health` also checks the database, so using it for Render's periodic probe would keep the Neon compute awake. Use `/actuator/health` for a manual deep check.

## 2. Environment variables

Set `SPRING_PROFILES_ACTIVE=prod` on the API (the Dockerfile also defaults to it). Do **not** set it when running the operator CLI.

### Backend (Render)

| Name | Required | Secret | Example (not a real value) | Notes |
| --- | --- | --- | --- | --- |
| `SPRING_PROFILES_ACTIVE` | yes | no | `prod` | Enables guard and prod defaults. |
| `DB_URL` | yes | **yes** (host) | `jdbc:postgresql://<neon-host>/<db>?sslmode=require` | Must require TLS, must not be localhost, must not embed the password. Prefer the **direct** (non-pooler) Neon host: Flyway uses advisory locks, which transaction poolers can break. |
| `DB_USERNAME` | yes | yes | `nichigo_app` | Dedicated role, not the owner of other projects. |
| `DB_PASSWORD` | yes | **yes** | (generated) | Guard rejects blank and well-known defaults. |
| `DB_POOL_MAX` | no | no | `5` | Default 5. Keep small for the free connection cap. |
| `DB_POOL_MIN_IDLE` | no | no | `0` | Default 0 so idle connections drop before Neon suspends. |
| `PRACTICE_TOKEN_SECRET` | yes | **yes** | 32+ random characters | Guard enforces length. Rotating it invalidates open Practice questions only. |
| `ALLOWED_ORIGINS` | yes | no | `https://nichigo.example.app` | Comma-separated exact https origins; no wildcard, no trailing slash. Add each approved web origin explicitly; never a Vercel preview wildcard. |
| `APP_BASE_URL` | yes | no | `https://nichigo.example.app` | Public web URL used in emailed links; https, not localhost. |
| `SESSION_COOKIE_SECURE`, `GUEST_COOKIE_SECURE` | no | no | `true` | Prod defaults are `true`; guard fails if false. |
| `SESSION_COOKIE_SAME_SITE`, `GUEST_COOKIE_SAME_SITE` | no | no | `None` | Prod default `None` (cross-site Vercel to Render). Use `Lax` only if web and API share one site (custom domain). |
| `GUEST_COOKIE_DOMAIN` | no | no | empty | Leave empty (host-only cookie). |
| `MAIL_HOST`, `MAIL_PORT`, `MAIL_USERNAME`, `MAIL_PASSWORD`, `MAIL_FROM` | yes (see note) | `MAIL_PASSWORD`, `MAIL_USERNAME` | provider SMTP | Provider is a PO decision (ADR-028). Without `MAIL_HOST` production refuses to start unless `MAIL_ALLOW_LOG_IN_PRODUCTION=true`, which writes verification and reset links into the log and must not be used with real users. |
| `STROKE_STORAGE_ROOT` | no | no | `/data/strokes` | Needs a private persistent mount; Render Free has none, so Kanji stroke delivery stays unavailable (503, fails closed). Release blocker, see checklist. |
| `SERVER_PORT` / `PORT` | no | no | injected by Render | App binds `SERVER_PORT`, else `PORT`, else 8080. |

Optional tuning (defaults are in `application.yml`): `nichigo.auth.login-rate-limit.per-email` (10), `.per-ip` (40), `.window-minutes` (15).

`CONTENT_OPERATOR_ID` and `CONTENT_OPERATOR_TOKEN_SHA256` belong to the operator's own machine (section 7), **not** to the web service.

### Frontend (Vercel)

| Name | Required | Secret | Example | Notes |
| --- | --- | --- | --- | --- |
| `NEXT_PUBLIC_API_BASE_URL` | yes | no (public by design) | `https://nichigo-api.onrender.com` | No trailing slash. Baked into the client bundle at build time; never put a secret in a `NEXT_PUBLIC_*` variable. Without it the client reports a configuration error. |
| `NEXT_PUBLIC_SKILLS_DEMO_FALLBACK` | no | no | unset | Leave unset (off) in production. |

Frontend deployment itself is not covered further here (Vercel project setup is a PO action).

## 3. Render service (API)

- Runtime: Docker, `dockerfilePath ./nichigo_backend/Dockerfile`, `dockerContext .` (repository root). Equivalent local build: `docker build -f nichigo_backend/Dockerfile -t nichigo-api .`.
- Build: Docker multi-stage (`./mvnw -DskipTests package`; tests run in CI, not in the image build). Start: `java -jar /app/app.jar`.
- Health check path: `/api/v1/health`. Auto-deploy: off (deploy deliberately after backup, section 5).
- Instance: free plan, single instance. The login and account rate limiters are in memory per instance; do not scale beyond one instance without a shared store.
- Trust assumption (DELEGATED): `server.forward-headers-strategy=native`. Tomcat applies `X-Forwarded-For` and `X-Forwarded-Proto` only when the direct peer is in its internal-proxy range (private networks). This is correct only if all traffic reaches the container through Render's proxy and the port is not exposed otherwise. Verify at deployment that `Strict-Transport-Security` is present and that two different clients are rate-limited separately.

## 4. Neon connection

- TLS required: `sslmode=require` (guard enforces some `sslmode=require|verify-*` or `ssl=true`).
- Pool: Hikari max 5, min idle 0, idle timeout 2 min, max lifetime 10 min, connection timeout 30 s (prod profile). Neon suspends idle compute; the first query after suspend is slow, and dropping idle connections avoids stale sockets. Confirm the plan's current connection cap and compute settings in the Neon console before launch.
- Sessions are stored in PostgreSQL (`spring_session`), so they survive an API restart or cold start. Scheduled jobs (session cleanup, Guest retention) also touch the database while the API is running.
- A pooler endpoint (`-pooler` host) is not recommended without testing: Flyway locking and prepared statements can misbehave through a transaction pooler.

## 5. Flyway on deploy, first deploy, rollback

Flyway runs automatically at API startup (`spring.flyway.enabled=true`, `db/migration` V1 to V15) and the production guard runs before it, so a misconfigured instance never migrates.

**First deploy (PO performs; nothing here was run):**
1. Create the Neon project and a dedicated application role (PO action; free plan only).
2. Set all required variables on Render (section 2), `ALLOWED_ORIGINS` with the final web origin.
3. Deploy. Watch logs for the guard message (names variables, never values) or `Successfully applied 15 migrations`.
4. Check `GET /api/v1/health` and `GET /actuator/health` return 200 and `{"status":"UP"}` without component details.
5. Set `NEXT_PUBLIC_API_BASE_URL` on Vercel, deploy the web app, then run the smoke test (section 8).
6. Publish content with the operator CLI (section 7) only after Rights and language review evidence exists.

**Later deploys:** take a dump first (section 6) whenever the release adds a migration. Migrations are forward-only.

**Rollback:** Render lets you redeploy a previous image. That is safe only when the migration set is backward compatible (all current migrations are additive). If a bad migration or data change must be undone, restore from the dump into a separate database, verify it (section 6), then repoint `DB_URL` after PO approval. Never run destructive SQL on the live database without a verified dump. Rolling back code does not roll back Flyway.

## 6. Database export and restore (DB export/restore runbook)

Tools: PostgreSQL client tools matching the server major version (`pg_dump`, `pg_restore`, `psql`). Run from a trusted machine; pass the password through `PGPASSWORD` or a `.pgpass` file, never on a command line that is logged or committed. The dump contains user emails and password hashes: store it encrypted, outside the repository (not under `_nichigo-artifacts` review bundles), and delete test restores when done.

**Export (custom format, includes schema and data):**

```bash
export PGSSLMODE=require
pg_dump --format=custom --no-owner --no-privileges \
  --host <neon-direct-host> --username <role> --dbname <db> \
  --file nichigo-$(date +%Y%m%d-%H%M).dump
```

**Restore into a separate, empty database** (a second Neon database or branch, or a local PostgreSQL). Never restore over the live database as a test:

```bash
createdb --host <target-host> --username <admin> nichigo_restore_check
pg_restore --no-owner --no-privileges --exit-on-error \
  --host <target-host> --username <admin> --dbname nichigo_restore_check nichigo-YYYYMMDD-HHMM.dump
```

**Verify the restore:**
1. `SELECT version, success FROM flyway_schema_history ORDER BY installed_rank;` shows V1 to V15 all `success = true` (same as source).
2. Row counts match the source for `users`, `spring_session`, `guest_sessions`, `lesson_progress`, `assessment_attempts`, `learning_path_revisions` and the content tables (run the same `SELECT count(*)` on both sides; small drift is expected for `spring_session` if the source stayed live).
3. Start the API against the restored database (non-prod profile, local port) and check `/api/v1/health`, `GET /api/v1/learning-paths` returns the published path, and a known account can log in.
4. Record date, dump size, duration and result in the release checklist. Drop the restore-check database afterwards (only the one you created).

A restore test has **not** been performed (no database exists yet). Neon's own point-in-time or branch features may help but their availability on the free plan must be verified; do not rely on them as the only backup.

## 7. Publishing content with the operator CLI

The CLI runs on the operator's machine against the target database; it is not part of the Render service. Follow the [operator runbook](JPN-022-operator-runbook.md). For production:
- Set `DB_URL` (Neon **direct** host, `sslmode=require`), `DB_USERNAME`, `DB_PASSWORD`, `CONTENT_OPERATOR_ID`, `CONTENT_OPERATOR_TOKEN_SHA256` in the operator shell only. Do not set `SPRING_PROFILES_ACTIVE=prod` (the CLI starts without a web server and the mail guard would refuse).
- Mutating commands also run Flyway first, so run them with the same code version as the deployed API, and take a dump beforehand.
- Order: `validate`, `dry-run`, `import`, Rights review, language review, `preview`, `publish`. Never import or publish synthetic example content, and never record a Rights or language review without the responsible human's evidence.
- Verify afterwards with the public API (`GET /api/v1/learning-paths`) and `inspect publication`.

## 8. Smoke-test checklist (run after the first deploy; none of it has been run)

Use a fresh browser profile and a throwaway account email you control.
- [ ] `GET <api>/api/v1/health` returns 200; `GET <api>/actuator/health` returns 200 with no details; `GET <api>/actuator/env` is not available.
- [ ] Response headers on the API include `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Content-Security-Policy` and (over https) `Strict-Transport-Security`.
- [ ] Open the web app: Learning Path loads from the real API (no demo banner); first load after idle shows the cold-start loading state and recovers.
- [ ] Guest: start a lesson (Guest cookie `HttpOnly; Secure; SameSite=None` visible in the browser dev tools), quota display updates once.
- [ ] Lesson reader shows published content; Assessment attempt starts, answers autosave, submit passes; results screen correct; lesson marked complete once.
- [ ] Register with the Guest data present: success screen reports the claimed items; the Guest cookie is cleared; verification email arrives (needs the PO's mail provider) and the link verifies.
- [ ] Log out, log in again: progress and resume point are the same; Home resume works.
- [ ] Wrong password 11 times for one email: the 11th attempt returns 429 `rate_limited` with `Retry-After`; wait or use another email afterwards.
- [ ] Password reset request, email, confirm; old sessions are signed out.
- [ ] Try the site in a browser with third-party cookies blocked (Safari, Chrome Incognito). If sign-in or Guest state breaks, the cross-site cookie topology is not viable: see the gap in the JPN-051 note.
- [ ] Cold start: stop requests for the platform's idle period, then load the app; record time to first successful API response and whether the UI handled it.
- [ ] Neon: after its idle suspend, first API call succeeds within the Hikari connection timeout.

## 9. Cold-start notes

- Render Free spins the service down after idle and the first request can take tens of seconds; the Spring Boot start plus Flyway check adds to it. The frontend must show a loading state and tolerate a slow first call (JPN-052 covers cold-start UX testing).
- Neon compute resumes on the first connection; allow a second or more.
- Both free tiers are not availability or backup guarantees. Keep exports (section 6) and test a restore before any real beta.

## 10. Not done / needs the PO or ops

Account creation (Vercel, Render, Neon, mail provider), custom domain decision, paid-tier decision, secrets generation and storage, the first deployment, the image build check, the restore test, content publication with Rights evidence, and the stroke storage mount are all outside this task. See the remaining gaps in [JPN-051](JPN-051-security-hardening.md).

# MVP Release Gate / QA Checklist

- [ ] JPN-033 stroke delivery: approve and configure a private persistent `STROKE_STORAGE_ROOT` mount outside public/static paths; verify restart, multi-instance access, backup and permissions.
- [ ] Verify root and ancestor ACLs deny write/delete/rename to untrusted principals; verify atomic hard links and no shared writable mount. The adapter assumes this trust boundary because Java path checks do not eliminate parent-swap TOCTOU.
- [ ] Approve provenance/licensing and human review for each Kanji stroke JSON, including direction arrows; do not import AnimCJK production assets while Rights are pending.
- [ ] Verify stroke 200/404/503, no-store, no key exposure and revocation in the deployment environment; FE integration requires separate review.

## Product
- [ ] Beginner path and free skill browsing both work.
- [ ] Spotlight tour targets correct elements, dim overlay + arrow, Back/Next/Skip/Finish, progress, replay.
- [ ] Tour usable on mobile, keyboard, reduced-motion; no stuck overlay.
- [ ] First reviewed lesson works end-to-end with quiz and feedback.
- [ ] Guest quota behavior and exact configured limit approved by owner.
- [ ] Register/login/logout, return and resume progress; guest merge policy resolved.
- [ ] Published content visible, drafts hidden; language review and media rights recorded.

## Security/data
- [ ] Password hash and auth/session controls reviewed; login rate limiting. *Implemented, verify in deployment:* per-IP and per-email login limit (429 `rate_limited`), in-memory, single instance ([JPN-051](implementation/JPN-051-security-hardening.md)).
- [ ] CORS/cookies/CSRF verified across Vercel and Render origins. *Implemented, verify in deployment:* prod profile (Secure, SameSite=None, forwarded headers, exact CORS origins), CSRF on all 19 write endpoints tested locally; third-party-cookie blocking in Safari/Incognito is an open risk (needs a same-site custom domain decision).
- [ ] Secrets not in Git or client bundle. *Implemented, verify in deployment:* production startup guard refuses missing or default secrets; check the Vercel bundle and Git history at release.
- [ ] Database migration from clean state and repeat migration verified.
- [ ] V4 content migration applied to the target PostgreSQL release database; published-only API, rights revocation, and migration rollback/restore plan checked before serving content.
- [ ] V5 nullable authoring-key migration checked against a populated backup; existing content identities, order and published pointers remain intact.
- [ ] Published media uses private objects or short-lived authorized URLs; revocation is tested against the actual delivery path, not only the metadata API.
- [ ] Concurrent guest completions do not bypass quota.
- [ ] Import dry-run, idempotency, publication gate, provenance tested.
- [ ] Database export performed and restore tested on separate database. *Runbook written (not executed):* [JPN-050 runbook section 6](implementation/JPN-050-deployment-runbook.md).

## Legal / third-party licensing
- [ ] **BLOCKER — AnimCJK (LGPL-3.0-or-later per file headers) licensing review before any commercial release.** Stroke-guidance assets derived from AnimCJK (`nichigo_frontend/src/data/kana-strokes/`) must be reviewed by the Product Owner/legal for LGPL obligations on bundled data (licence/source notices, replaceability) and for the **unresolved provenance of the kana outlines** (AnimCJK says shapes were partly derived from Arphic KaitiM fonts, which fall under the Arphic Public License; it is unconfirmed whether the kana outlines can be offered under the LGPL). Status: **PENDING** — see [JPN-035-skills-kana-reference.md](implementation/JPN-035-skills-kana-reference.md). Importing the data (now all 148 chart characters) does not satisfy this item. Any later Kanji data (Arphic Public License) needs its own review. **Licence reading (Orchestrator, 2026-11-28; not legal advice):** upstream `COPYING.txt` lets Kana stroke SVGs be used under LGPL-3.0-or-later, which permits commercial use. **Update 2026-12-02:** the in-app notice, the LGPL/GPL copies and the modification statement are now IMPLEMENTED on branch `jpn-035/features/frontend-licenses` (`/licenses`; not merged yet). Still to do: merge, the Arphic provenance question and the PO/legal review (all PENDING; blocker not cleared). Original obligations: an in-app notice that NichiGo uses AnimCJK data under the LGPL, with copies of the LGPL and the GNU GPL; keep the modification statement and keep the converted data and source publicly available (the repository is public). Kanji SVGs from AnimCJK fall under the Arphic Public License instead and are not covered by this reading.

## Hosting and operations
- [ ] Vercel Free FE + Render Free BE + Neon Free DB confirmed. *Preparation only:* env inventory, Dockerfile and `render.yaml` exist ([runbook](implementation/JPN-050-deployment-runbook.md)); no account created, nothing deployed or validated.
- [ ] Render service cold-start loading/timeout UX tested.
- [ ] Neon idle resume and connection pool limits tested.
- [ ] Current free-tier limits and expiration/retention policy rechecked before launch.
- [ ] Health check, logging, incident response and migration recovery documented. *Partly:* health, logging rules, Flyway and rollback are in the [JPN-050 runbook](implementation/JPN-050-deployment-runbook.md); incident response and alerting are not written.
- [ ] Paid hosting or public beta approval explicitly obtained from owner if needed.
- [ ] **BLOCKER — Account email (ADR-028).** The Product Owner must choose a mail provider (and approve any cost); then `MAIL_HOST`, `MAIL_PORT`, `MAIL_USERNAME`, `MAIL_PASSWORD`, `MAIL_FROM` and `APP_BASE_URL` must be configured in production and a real verification and reset email sent and opened end to end. Production refuses to start in `log` mode unless `MAIL_ALLOW_LOG_IN_PRODUCTION=true`. Also decide whether the single-instance in-memory rate limiter is enough.

## E2E scenario
Guest visits → skips/completes tour → begins beginner lesson → submits quiz → completes lesson → quota increments once → registers/logs in → progress persists (if merge approved) → revisits skill view → sees consistent status.

## Sign-off
Engineering QA: ______  PM: ______  Product Owner: ______  Date: ______

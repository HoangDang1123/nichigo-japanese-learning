# MVP completion run (ADR-031)

Working tracker for the one-pass MVP completion the Product Owner delegated on 2026-12-02 ([ADR-031](../02-DECISIONS.md)). It lists the planned steps, their verified status and every choice made under delegation. It is not a source of truth for decisions or contracts: each delegated choice also lives in the implementation note that owns it. The final report to the PO is built from this file.

## Steps

| # | Step | Tickets | Status |
|---|---|---|---|
| 1 | Record ADR-030/031 and the delegation tracker | JPN-032 docs | MERGED (PR #65) |
| 2 | Assessment content model: Question entity, package schema 1.2, import/publish | JPN-032 BE-1 | MERGED (PR #66) |
| 3 | 30 chapter-1 Questions drafted, AI-reviewed, fixture in repo | JPN-032 content | DRAFTED and AI-reviewed (30 Questions, package v0.2.0 outside the repo in `_nichigo-artifacts/drafts`); published only in a disposable E2E schema; no human language/Rights review; no fixture in repo |
| 4 | Attempts: start/resume, autosave, restart, summary, expiry | JPN-032 BE-2 | MERGED (PR #70) |
| 5 | Grading and submit, results, Rights stop | JPN-032 BE-3 | MERGED (PR #71) |
| 6 | Assessment screens (five types, kana pad, autosave, results) | JPN-032 FE | MERGED (PR #74), E2E-verified locally 2026-12-05 |
| 7 | Lesson completion and progress API, "Hoàn thành bài" | JPN-040 BE+FE | MERGED (BE PR #72, FE PR #75), E2E-verified locally 2026-12-05 |
| 8 | Home Study Desk resume and `/progress` on real data | JPN-041 | MERGED (PR #75), E2E-verified locally 2026-12-05 |
| 9 | Practice mode (immediate feedback, no score) | JPN-032 Practice | MERGED (BE PR #73, FE PR #76), E2E-verified locally 2026-12-05 |
| 10 | Guest claim at sign-up | JPN-012 | MERGED (BE PR #78, FE PR #80), E2E-verified locally 2026-12-05 |
| 11 | Email verification and password reset, provider-neutral | ADR-028 | MERGED (BE PR #81, FE PR #82), E2E-verified locally 2026-12-05 with the log mailer; no mail provider chosen (release blocker) |
| 12 | Spotlight onboarding tour | JPN-034 | MERGED (PR #67, fix PR #79), browser-verified 2026-12-05 (all steps, keyboard, finish) |
| 13 | `/licenses` page | release blocker | MERGED (PR #68); browser-checked 2026-12-05; licensing review still a release blocker |
| 14 | Security hardening and deployment preparation (no deploy) | JPN-051, JPN-050 | MERGED (PR #83); locally tested; nothing deployed, Docker image not built, runbook not executed |
| 15 | End-to-end verification of the vertical slice | JPN-052 | PARTIAL: verified locally against the real backend on 2026-12-05 in a disposable schema: assessment, practice, progress, Home, `/licenses`, tour, Guest claim at sign-up, email verification and reset (log mailer); Light desktop and Dark mobile. Not covered: hosted environment, real mail, cold start |

## Delegated choices — PENDING PO REVIEW

Each row: the choice, why, and where it is recorded.

| # | Choice | Why | Home |
|---|---|---|---|
| 1 | Chapter-1 Assessment pins Lessons `ch01-l1/l2/l3`, bank of 10, 5 per attempt | ADR-030 delivery choices | [ADR-030](../02-DECISIONS.md) |
| 2 | Assessment attempt/grading clarifications (slot `questionId`, autosave versioning, expiry from last save or start, 409 returns current attempt, result carries prompt/option text) | Needed to build BE-2/BE-3 and the result screen | [Assessment contract](../implementation/JPN-032-assessment-contract.md) |
| 3 | Assessment and Practice screen details (layout, kana pad, tap interactions, review screen) | UI built to ADR-030 without a separate mock-up | [Assessment FE](../implementation/JPN-032-assessment-frontend.md), [Practice FE](../implementation/JPN-032-practice-frontend.md) |
| 4 | Practice: stateless HMAC question tokens, nothing stored, `PRACTICE_TOKEN_SECRET` | No score or persistence needed (ADR-020/029) | [Practice contract](../implementation/JPN-032-practice-contract.md) |
| 5 | Completion on first Assessment pass, explicit completion only for Lessons without one; progress and recent-Lessons API; backfill of earlier passes | JPN-040 needed a contract | [JPN-040 contract](../implementation/JPN-040-progress-contract.md) |
| 6 | Guest claim on register only, merge rules per data kind, claimed Guest unusable | JPN-012 needed a contract | [JPN-012 contract](../implementation/JPN-012-guest-claim-contract.md) |
| 7 | Email verification and password reset, provider-neutral, no provider signed up | ADR-028 needed a contract | [Email contract](../implementation/ADR-028-account-email-contract.md) |
| 8 | Spotlight tour steps and behaviour | JPN-034 built without a separate UI review | [JPN-034 note](../implementation/JPN-034-spotlight-tour.md) |

## Open items for the PO

Collected during the run; none is decided here.

- Opening the Assessment page after a pass starts a new attempt at once, so Home shows an unfinished 0/5 attempt. Proposed: show the last result with a "Làm lại" action instead.
- Home copy "Đăng nhập để xem gợi ý cá nhân khi tiến độ học tập được hỗ trợ" is outdated now that progress exists.
- Tour: the Guest-quota step is usually skipped because the quota sits inside a closed menu.
- Content: さようなら vs さよなら in chapter 1.
- Losing Question Rights only disables the Assessment (Lesson stays readable).
- `questionId` in attempts is a per-attempt slot id, not the content Question id.
- Retention of ended attempts and of completions (no deletion rule yet).
- `PRACTICE_TOKEN_SECRET` must be provisioned at deploy.

## Out of reach without the PO

Paid services and provider sign-up (email provider, hosting accounts), real deployment and production publishing, Rights clearance and language-review acceptance of content, minimum release content (open question 4), repository settings.

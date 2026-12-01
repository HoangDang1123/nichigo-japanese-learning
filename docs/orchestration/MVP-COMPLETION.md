# MVP completion run (ADR-031)

Working tracker for the one-pass MVP completion the Product Owner delegated on 2026-12-02 ([ADR-031](../02-DECISIONS.md)). It lists the planned steps, their verified status and every choice made under delegation. It is not a source of truth for decisions or contracts: each delegated choice also lives in the implementation note that owns it. The final report to the PO is built from this file.

## Steps

| # | Step | Tickets | Status |
|---|---|---|---|
| 1 | Record ADR-030/031 and the delegation tracker | JPN-032 docs | IN PROGRESS |
| 2 | Assessment content model: Question entity, package schema 1.2, import/publish | JPN-032 BE-1 | PLANNED |
| 3 | 30 chapter-1 Questions drafted, AI-reviewed, fixture in repo | JPN-032 content | PLANNED |
| 4 | Attempts: start/resume, autosave, restart, summary, expiry | JPN-032 BE-2 | PLANNED |
| 5 | Grading and submit, results, Rights stop | JPN-032 BE-3 | PLANNED |
| 6 | Assessment screens (five types, kana pad, autosave, results) | JPN-032 FE | PLANNED |
| 7 | Lesson completion and progress API, "Hoàn thành bài" | JPN-040 BE+FE | PLANNED |
| 8 | Home Study Desk resume and `/progress` on real data | JPN-041 | PLANNED |
| 9 | Practice mode (immediate feedback, no score) | JPN-032 Practice | PLANNED |
| 10 | Guest claim at sign-up | JPN-012 | PLANNED |
| 11 | Email verification and password reset, provider-neutral | ADR-028 | PLANNED |
| 12 | Spotlight onboarding tour | JPN-034 | PLANNED |
| 13 | `/licenses` page | release blocker | PLANNED |
| 14 | Security hardening and deployment preparation (no deploy) | JPN-051, JPN-050 | PLANNED |
| 15 | End-to-end verification of the vertical slice | JPN-052 | PLANNED |

## Delegated choices — PENDING PO REVIEW

Each row: the choice, why, and where it is recorded.

| # | Choice | Why | Home |
|---|---|---|---|

## Out of reach without the PO

Paid services and provider sign-up (email provider, hosting accounts), real deployment and production publishing, Rights clearance and language-review acceptance of content, minimum release content (open question 4), repository settings.

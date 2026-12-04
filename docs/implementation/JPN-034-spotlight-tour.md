# JPN-034 — Spotlight onboarding tour (frontend)

**Status (2026-12-05):** MERGED to `main` via PR #67 (both CI checks SUCCESS); locally tested. Not yet walked through in a browser end to end; the Product Owner has not reviewed the UI. Not released.

Requirement sources: PRD Onboarding bullet and FR-02, ADR-007 (spotlight element tour), design system (theme rules for the tour). This note records the implementation; the decisions marked DELEGATED below are pending PO review.

## What it does

An element-level spotlight tour mounted once in `AppShell` (`src/components/tour/spotlight-tour.tsx`, rendered through a portal to `document.body`). A fixed highlight box sits over the real target; its large `box-shadow` dims everything else (same scrim colour as the shared dialog overlay), so the target stays visible and unchanged. An anchored popover with a rotated-square arrow shows step number and progress ("Bước 2/5"), title, copy, and Bỏ qua / Quay lại / Tiếp theo / Hoàn tất.

- First step: no Back. Last step: Finish instead of Next.
- Keyboard: Esc = skip, ArrowRight/ArrowLeft = next/back (ArrowRight does nothing on the last step), Enter on the popover = next (buttons keep native Enter/Space). Focus moves to the popover when the tour opens and is restored to the previously focused element on skip/finish (if still connected). There is no focus trap.
- Placement (`tour-position.ts`, pure): preferred side, then the opposite side, then perpendicular sides; the first with room wins, otherwise the roomiest. Cross axis is centred on the target and shifted to stay inside the viewport; the arrow follows the target centre. Re-measured on resize and on scroll (any scroll container, one frame throttle). The target is scrolled into view with `block: "nearest"`.
- Missing target: the step is skipped (at start, on Next/Back, and if it disappears mid-tour); if no step remains the tour closes. The page behind is only covered by an invisible click shield while the tour is open; Esc and Skip always close it.
- Route change closes the tour (state reset during render, not marked as seen).
- Reduced motion: highlight and popover transitions are disabled under `prefers-reduced-motion: reduce`; `scrollIntoView` uses the default (non-smooth) behaviour.
- Theme: semantic tokens only; the scrim literal matches `ui/dialog.module.css`.

## Delegated choices — DELEGATED — PENDING PO REVIEW

1. **Auto-start once on Home (`/`)** for any visitor (Guest or signed-in) who has not completed or skipped it, after the auth check has settled (`status !== "checking"`). Remembered in `localStorage` key `nichigo.tour.v1` (value `"done"`) when the tour is skipped or finished; if storage fails the tour auto-starts at most once per page session (module-level flag). No server persistence. Closing by route change does not mark it as seen.
2. **Replay:** "Xem lại hướng dẫn" button in the account menu (both Guest and signed-in states; no separate Help location exists). It starts the tour on any page that shows the shell, regardless of the seen flag.
3. **Steps** (anchors are `data-tour` attributes on existing elements; Vietnamese copy as briefed): Lộ trình học (`nav-learn`), Kỹ năng (`nav-skills`), Guest quota (`guest-quota`), Giao diện (`theme-switcher`), Tài khoản (`account`). On mobile the two nav steps fall back to the menu button (`menu-button`) with the same copy.
4. **Added by the implementer, not in the brief:** the quota and account steps are `guestOnly` and are skipped for signed-in visitors (the "create an account" copy does not fit them), so a signed-in visitor sees 3 steps. The tour also waits for the auth check so this decision uses the real status.

## Limitation to review: Guest quota step

The Guest quota indicator (`GuestUsageView`) only exists inside the account menu popover, which is closed while the tour runs. Its target is therefore normally absent and the step is skipped, so in practice a Guest sees 4 steps (path, skills, theme, account). Showing it for real would need either the tour to open the account menu for that step or a quota display outside the menu: a UI decision for the PO. No quota number is ever invented.

## Files

New: `src/components/tour/` — `tour-logic.ts` (steps, filtering, progress, buttons, storage gating), `tour-position.ts` (placement math), `tour-popover.tsx` (presentational popover), `spotlight-tour.tsx` (behaviour, portal, events), `spotlight-tour.module.css`, `spotlight-tour.test.tsx`.
Edited: `layout/app-shell.tsx` (mounts the tour), `layout/desktop-sidebar.tsx`, `layout/mobile-nav.tsx`, `theme-switcher.tsx`, `account/account-menu.tsx` (anchor and replay entry), `account/guest-usage.tsx` (anchor), `tsconfig.test.json`, `package.json` (test script).

No API, schema, contract or dependency change.

## Verification (run in `nichigo_frontend`, 2026-12-02)

| Check | Result |
| --- | --- |
| `npm run lint` | PASS, no output |
| `npm run type-check` | PASS |
| `npm test` | PASS: 224 tests, 224 pass, 0 fail, 0 skipped (19 new in `spotlight-tour.test.tsx`) |
| `npm run build` | PASS |

New tests cover: step content/order, filtering with missing targets and signed-in visitors, navigation skip/close, progress text, first/last-step buttons and popover markup, storage gating (auto-start once, seen state, replay independent of the flag, storage failure), placement flip/shift/arrow/narrow phone/tiny viewport, and the `data-tour` wiring in source.

## Limitations

- **No browser or visual verification** was done: no screenshots, no desktop/mobile, Light/Dark/System, real keyboard or reduced-motion run. DOM behaviour (measurement, portal, focus, Esc/arrow handling, scroll re-measure) is covered only by type-check, lint, build and pure-function tests; component-level interaction tests are not included because the repo has no DOM test environment.
- Mobile fallback highlights the hamburger button for both nav steps (same copy).
- Tab can still move focus to the page behind the popover (by design, to avoid a trap); the click shield blocks pointer interaction only.
- Guest quota step is effectively skipped (see above).
- Tour copy has not had language review.

## Fixed 2026-12-05

- **Bug:** when the tour auto-started on Home the popover stayed hidden (no highlight) while the transparent backdrop blocked the whole page until a resize/scroll.
- **Cause:** `sessionRef` was synced in a passive `useEffect`, but the per-step `useLayoutEffect` calls `measure()` first (layout effects run before passive ones), so `measure()` read a null (first step) or previous-step session and returned early.
- **Fix:** `sessionRef` is now synced in a `useLayoutEffect` declared before the measuring layout effect; the step effect also schedules one `requestAnimationFrame(measure)` so the backdrop is never left without a layout. No behaviour change otherwise.
- **Tests:** regression test in `spotlight-tour.test.tsx` asserts the sync is a layout effect declared before the measuring effect (source-order check, as the Node runner has no DOM) and that the follow-up measure exists. Real-browser behaviour was verified by the orchestrator on the production build report; re-verify after merge.

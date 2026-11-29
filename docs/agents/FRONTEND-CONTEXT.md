# NichiGo Frontend Context & Architecture Guide

A lightweight, persistent guide for AI coding sessions working on `nichigo_frontend`.
Read this file first before touching frontend code. Do not reread the entire repository.

---

## 1. Authoritative Documents & Reading Strategy

Always defer to authoritative project documentation for product and architectural rules:
- [Root Agent Workflow](../../AGENTS.md) — Single-workspace Git, branch naming, and commit conventions.
- [Frontend Agent Rules](../../nichigo_frontend/AGENTS.md) — Next.js 16 breaking change warnings and loading rules.
- [Visual Design System](../../docs/07-DESIGN-SYSTEM.md) — Sakura Pink palette, typography tokens, AppShell, and skeleton policy.
- [Technical Architecture](../../docs/03-ARCHITECTURE.md) — System topology, modular boundaries, and API expectations.
- [Feature Backlog](../../docs/05-BACKLOG.md) — Scoped tickets, dependencies, and verified implementation status.

> **Reading Rule for Agents:** Inspect only the specific files relevant to your current ticket (e.g., target component, its CSS module, and direct types). Never reload the entire codebase.

---

## 2. Tech Stack & Directory Structure

- **Framework:** Next.js 16.2.12 (App Router, Turbopack)
- **UI & Language:** React 19.2.4, TypeScript 5
- **State & Networking:** Redux Toolkit (`@reduxjs/toolkit`), `react-redux`, Axios (`^1.21.0`)
- **Theme & Icons:** `next-themes` (`^0.4.6`), `lucide-react` (`^1.63.0`)
- **Testing:** Node test runner with `tsc -p tsconfig.test.json` (`npm test`; new test files must be added to `tsconfig.test.json` `include` and to the `npm test` script). CI runs lint, type-check, `npm test` and build.

```text
nichigo_frontend/
├── src/
│   ├── api/          # Axios instance, typed ApiError, auth, CSRF (csrfMutate), public Skills content (skills.ts), Guest and bookmark clients (guest.ts), Learning Path/Lesson/access/unlock client (learning-path.ts)
│   ├── app/          # Routes, layouts and framework boundaries only (see section 6 for the routes)
│   ├── components/   # Shared UI plus feature folders
│   │   ├── account/  # Account menu dropdown
│   │   ├── auth/     # AuthForm, AuthLayout
│   │   ├── branding/ # BrandLogo component
│   │   ├── home/     # HomeStudyDesk, state adapter, home-skeleton, home.module.css
│   │   ├── learning/ # LearningTerm glossary popover (shared learning terms)
│   │   ├── layout/   # AppShell, DesktopSidebar, MobileNav, AppHeader, navigation.ts
│   │   ├── learning-path/ # /learn Railway UI on the real API + basic Lesson reader (data modules, start-lesson hook, skeletons, tests)
│   │   ├── providers/     # ReduxProvider
│   │   ├── skills/
│   │   │   ├── overview/    # /skills directory: SkillsOverview, SkillsSkeleton
│   │   │   ├── kana/        # Kana chart, drawer, stroke guidance (+ data adapter, types, mock data, tests)
│   │   │   ├── category/    # /skills/[category] detail (Kanji demo, "unavailable" placeholders) and its mock data
│   │   │   ├── kanji/       # /skills/kanji and /skills/kanji/[itemId]: Skills Content API (mapping, list reducer, detail loader, dev-only demo fallback, tests)
│   │   │   ├── vocabulary/  # Vocabulary feature: Explore on the API (explore-*), plus demo prototype (provider, logic, data, tests)
│   │   │   ├── grammar/     # Grammar feature (overview, detail, data, logic, tests)
│   │   │   ├── shared/      # skills-detail.module.css (page chrome) and skills-categories.ts (category metadata), used by more than one area
│   │   │   └── skills-mock-data.ts, skills-library.*   # legacy; see "Legacy files" below
│   │   ├── states/   # EmptyState, ErrorState, LoadingState
│   │   ├── theme-*   # ThemeProvider, ThemeSwitcher
│   │   └── ui/       # Button, Input, Card, Dialog, Tooltip, Progress, Skeleton
│   ├── data/         # kana-strokes (vendored AnimCJK-derived JSON, source SVGs, README)
│   ├── lib/          # Utilities (auth helpers); guest/ = Guest identity controller, hooks, bootstrap and activity (JPN-011 FE)
│   ├── store/        # Redux store and slices (auth-slice, hooks.ts)
│   └── styles/       # tokens.css, themes.css
```

### Where new code goes (JPN-ARCH-004)
- **Routes** (`src/app/`): pages, layouts, `generateStaticParams`; import the screen from a feature folder. No feature logic or feature CSS here.
- **Feature code** (`src/components/<feature>/` or `src/components/skills/<area>/`): components, logic, types, demo data, CSS Module and the tests that exercise them, together. Prefer relative imports inside a feature and `@/` for other areas.
- **Shared** (`ui/`, `layout/`, `states/`, `branding/`): only genuinely reusable primitives and shell. Do not promote a component because two nearby screens use it. A file used by two skills areas goes in `skills/shared/`.
- **Direction of imports:** features may import shared folders; shared folders must not import features; skills areas do not import each other. Keep the import graph free of cycles.
- **Demo data** stays separate from types and logic, keeps its "demo data, not approved for publishing" labelling, and is never presented as production content.
- **Legacy files** (not imported by tracked source; do not delete without owner approval): `skills/skills-mock-data.ts` (a re-export kept so the untracked `skills-library.tsx` compiles) and the untracked `skills-library.*`.

---

## 3. Design System, Semantic Tokens & Themes

Follow the **Modern Japanese Learning Studio** visual direction ([docs/07-DESIGN-SYSTEM.md](../../docs/07-DESIGN-SYSTEM.md)):
- **Palette (Sakura Pink):** Centralized in `src/styles/themes.css`.
  - Light: Primary `#983B62` (Deep Sakura), Background `#FFF9FB`, Accent `#F3B6CB`, Text `#30252C`.
  - Dark: Primary `#DDA3BD`, Background `#17191C`, Surface `#22262B`, Accent `#F3B6CB`.
  - *Note:* Sage green (`#4F8F7B`) was a historical bootstrap proposal and is no longer active.
  - **Rule:** Never embed raw hex colors in JSX or CSS modules. Reference `var(--color-*)`.
- **Typography Rule:** Loaded via `next/font/google` in `src/app/layout.tsx`:
  - `--font-body`, `--font-heading`: **Be Vietnam Pro** (UI copy, Vietnamese text).
  - `--font-japanese`: **Noto Sans JP** (Kana, Kanji, learning content, Furigana).
  - `--font-japanese-serif`: **Noto Serif JP** (Decorative accents only, never for body/headings).
- **Themes:** Light, Dark, System (default). Powered by `next-themes` via `data-theme` attribute on `<html>`.

---

## 4. Reusable UI Primitives & Locations

All primitives live in `src/components/ui/` with scoped `.module.css`:
- **`Button`:** Variants (`primary`, `secondary`, `outline`, `ghost`, `danger`), sizes (`sm`, `md`, `lg`), `isLoading` spinner.
- **`Input`:** Accessible `<label>`, `aria-invalid`, `aria-describedby` referencing only rendered error/helper elements.
- **`Card`:** Compound components (`CardHeader`, `CardTitle`, `CardDescription`, `CardContent`, `CardFooter`); variants (`default`, `accent`, `interactive`).
- **`Dialog`:** Accessible modal with backdrop, Escape dismiss, scroll lock, and Tab/Shift+Tab focus containment.
- **`Tooltip`:** Hover & focus triggered (`onFocus`/`onBlur`, Escape dismiss, responsive viewport wrapping).
- **`Progress`:** `role="progressbar"`, smooth transitions, `primary` / `accent` variants.
- **`Skeleton`, `SkeletonRegion`:** Accessible loading primitive with `line`, `circle`, `block` shapes and single status announcement.
- **Standard State Components (`src/components/states/`):** `EmptyState`, `ErrorState`, `LoadingState`.

---

## 5. Shared AppShell & Navigation

- **Component:** `src/components/layout/app-shell.tsx`
- **Features:** Collapsible desktop sidebar with `localStorage` persistence, mobile drawer (`MobileNav`), top `AppHeader` (title, user status, `AccountMenu`, `ThemeSwitcher`), and accessible `#main-content` skip link.
- **Navigation config:** `src/components/layout/navigation.ts`
  - Active/Available routes: `/` (Trang chủ), `/learn` (Lộ trình học), `/skills` (Kỹ năng), `/progress` (Tiến độ).
  - Planned proposals (`available: false`): `/courses`, `/games`, `/profile`, `/settings`.

---

## 6. Page Inventory & Implementation Status

| Route | Implementation State | Notes |
|---|---|---|
| `/` | **Home Study Desk** | Auth-aware desktop layout with Redux session check and skeleton loading adapter. |
| `/learn` | **Learning Path on the real API (JPN-030)** | Railway UI over `GET /learning-paths` + `/{slug}`: stations are published Chapters, lessons of the selected chapter with access (`.../lesson/access`) and the Guest "Bắt đầu học" unlock flow; `?chapter=<id>` preselects a chapter. Streak and review panels stay honest empty states; no progress. See [JPN-030](../implementation/JPN-030-learning-path.md). |
| `/learn/[pathSlug]/[placementId]` | **Basic Lesson reader (JPN-031 basic)** | Pinned Lesson revision: objectives, vocabulary cards, dialogue turns, safe fallbacks, prev/next. A locked lesson shows no content, only the unlock button. See [JPN-031](../implementation/JPN-031-lesson-reader.md). |
| `/skills` | **Skills directory (backend Directory API; screens behind the cards still demo)** | `SkillsOverview` loads `GET /api/v1/skills` via `src/api/skills.ts` (PR #41), with `SkillsSkeleton` while loading, `ErrorState` with Retry and `EmptyState`. Card metadata comes from `shared/skills-categories.ts`; cards that open a demo screen say so. The Kanji card opens the real-API Kanji screens (not labelled demo). Flashcard endpoints exist in the client but no screen consumes them. |
| `/skills/kanji`, `/skills/kanji/[itemId]` | **Kanji on the Skills Content API (JPN-033 Slice 2)** | Overview: `skillsApi.items` with search and cursor "Tải thêm"; Detail (dynamic route, real UUIDs): `skillsApi.kanjiDetail` with readings, related Vocabulary and Examples; stroke order shows only a neutral note (no renderer, asset not fetched). Empty API = honest EmptyState; `NEXT_PUBLIC_SKILLS_DEMO_FALLBACK=true` (default off, dev only) shows labelled "Dữ liệu minh họa" Kanji instead. |
| `/skills/kana` | **Kana reference (demo data)** | Chart, drawer and verified stroke guidance from vendored AnimCJK-derived data. |
| `/skills/vocabulary/explore` | **Vocabulary Explore on the Skills Content API (JPN-036 / JPN-033 Slice 3)** | `ExploreBrowser`: `skillsApi.items({type:'vocabulary'})`, debounced search, cursor "Tải thêm", skeleton/error/empty states; shows surface, reading (only if different), meaning and "Cách dùng". Real words have a "Lưu từ" / "Đã lưu" button (JPN-011 FE) and `?item=<uuid>` opens that word. No POS/topic/examples/progress for real items. Same `NEXT_PUBLIC_SKILLS_DEMO_FALLBACK` flag as Kanji (labelled "Dữ liệu minh họa"). |
| `/skills/vocabulary/saved` | **Saved words on the bookmarks API (JPN-011 FE)** | `SavedBrowser`: `GET /skills/bookmarks` keyset "Tải thêm", server count header, "Bỏ lưu", unavailable entries; empty state when no Guest exists (no request). Demo prototype only behind the dev flag when the real list is empty. |
| `/skills/vocabulary` (+ `study/[topicId]`) | **Vocabulary UI prototype (demo data, labelled)** | Home, topic study and Quick Check stay demo and carry a "Dữ liệu minh họa" label. In-memory state in `VocabularyProvider`, mounted by `app/skills/vocabulary/layout.tsx`; it survives in-app navigation and resets on reload. |
| `/skills/grammar` (+ `[grammarId]`) | **Grammar UI prototype (demo data)** | Filter chips, local search, pattern cards, detail notebook; no persistence. |
| `/skills/[category]` | **Category detail** | Kanji no longer generated here (own routes above; its old demo branch is unreachable); other categories show an "unavailable" notice. Kana, Vocabulary and Grammar have their own routes. |
| `/progress` | **Empty State** | Wraps `EmptyState` in `AppShell`. |
| `/login`, `/register` | **Auth Pages** | Form components connected to Redux auth actions. |
| `/dev/ui`, `/dev/states` | **Dev Showcases** | Development-only verification pages; return `404` in production builds. |

---

## 7. API Integration & Frontend Data Conventions

- **Axios Client (`src/api/index.ts`):** Pre-configured with `withCredentials: true`, JSON headers, and typed `ApiError` hierarchy (`configuration_error`, `network_error`, `http_error`, `cancelled`).
- **Base URL:** Reads `NEXT_PUBLIC_API_BASE_URL` without trailing slash.
- **Demo fallback flag:** `NEXT_PUBLIC_SKILLS_DEMO_FALLBACK=true` (exact string, default off, set in `.env.local`) lets the Kanji screens and Vocabulary Explore show labelled demo content only when the API has no published items for an unsearched list. Never enable by default or in CI.
- **CSRF & Mutations (`src/api/auth.ts`):** Mutations call `bootstrapCsrf()` to obtain `X-CSRF-TOKEN`. Invalidated tokens clear cache automatically.
- **Guest identity (`src/lib/guest/`, JPN-011 FE):** a module-level controller (not Redux) created lazily: `GuestBootstrap` (in `ReduxProvider`) detects an existing Guest with `GET /guest/session` for anonymous visitors; `POST /guest/session` only runs inside `guestSession.run()` right before a stateful action (re-create once and retry once on `401 guest_identity_invalid`); `GuestActivity` (in `app/skills/layout.tsx` and `app/learn/layout.tsx`) sends a silent `POST /guest/activity` at most once per 5 minutes per tab. Signed-in users never call Guest endpoints. Components read it through `useGuest()`; the Guest ID is never handled (HttpOnly cookie). Account menu rows: `components/account/guest-usage.tsx`.
- **Redux Store (`src/store/`):** Manages user session state (`user`, `status`, `error`). Use `useAppDispatch` and `useAppSelector` from `src/store/hooks.ts`.

---

## 8. Accessibility, Loading & State Patterns

- **UI Loading Policy:** Skeletons represent initial asynchronous data-backed requests only.
  - Never display a skeleton for confirmed empty, failed, or static preview content.
  - Wrap skeleton layouts in `SkeletonRegion` with a meaningful localized label (e.g., `"Đang tải thư viện kỹ năng…"`).
  - All decorative skeleton shapes are `aria-hidden="true"`.
  - Respect `prefers-reduced-motion: reduce` (stops pulse animations).
- **Accessibility:** Ensure visible focus rings (`:focus-visible`), proper ARIA attributes, semantic headings, and keyboard navigation.

---

## 9. Git Conventions & Ownership Boundaries

- **Boundary:** Work strictly inside `nichigo_frontend/` for UI tasks. Do not modify backend files or unrelated configs.
- **Branch Naming:** `jpn-<ticket-id>/features/frontend-<feature-slug>` (e.g., `jpn-030/features/frontend-skills`).
- **Commits:** Conventional Commits: `<type>(<ticket-id>): <short-description>` (e.g., `feat(jpn-030): implement skills library UI`).
- **Strict Rule:** Never create, switch, commit, push, or merge branches without explicit owner authorization.

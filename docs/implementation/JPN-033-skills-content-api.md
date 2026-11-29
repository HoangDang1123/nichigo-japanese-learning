# JPN-033 Skills Content API foundation

This is one backend/API foundation slice of JPN-033 Skills & Practice, **merged via PR #36** (`3a39048` on `main`; developed on `jpn-033/backend/skills-content-api`). Not released. JPN-033 as a whole is not complete: frontend integration (the Kana, Vocabulary and Grammar UIs still use demo data and do not call this API), any review experience or Flashcard review persistence, and production content remain pending. JPN-037 remains the separate Grammar UI frontend ticket.

## Implemented API contract

All routes are public GET under `/api/v1`, return `Cache-Control: no-store`, and use the existing `{ "code", "message" }` error shape. They do not create a Guest identity, consume Lesson unlocks, or mutate bookmarks. Directory contains eight Skills; content list/detail/search/flashcards remain limited to the four canonical Skills kinds (`kana`, `vocabulary`, `grammar`, `kanji`). Existing `/skills/{type}/items` remains available with its original DTO and cursor semantics.

| Route | Response | Query |
| --- | --- | --- |
| `GET /skills` | `{ groups: [{ id, skills: [{ type, availability, itemCount }] }] }` in fixed group and Skill order | None |
| `GET /skills/items` | `{ items: [SkillContent], nextCursor }` | Optional `type`, optional `q`, `limit` 1–50 (default 20), optional `after` stable key |
| `GET /skills/items/{itemId}` | `SkillContent` | Canonical UUID only; no revision selector |
| `GET /skills/flashcards` | `{ cards: [Flashcard], nextCursor }` | Optional `type`, `limit` 1–50 (default 20), optional `after` stable key |

`SkillContent` has `id`, `key`, `revision`, `kind`, `displayTextJa`, `displayTextVi`, and a public projection of the immutable published `payload`. Only kind-schema fields from the pinned revision are returned. Vocabulary/Grammar `exampleRefs` are withheld because a referenced Example may be unpublished or Rights-ineligible; eligible example resolution needs a separate reviewed presentation contract. The payload is not padded with FE demo fields. Search is case-insensitive literal substring matching on the published Japanese and Vietnamese display text; blank `q` means no search. It does not search draft payloads or define ranking. Results use ascending unique `stable_key` keyset pagination. A cursor belongs to the same query and type; clients must retain their filters between pages. Empty lists have `nextCursor: null`.

`Flashcard` has `id`, `key`, `revision`, `kind`, `front`, `back`, and nullable `reading`. Kana uses `glyph` / `reading`; vocabulary uses `surface` / `glossVi` plus `reading`; grammar uses `pattern` / `explanationVi`; kanji uses `glyph` / `meaningVi`. A card is omitted when a required side is missing or blank. No answer generation, progress, scheduler, score, or review persistence is included.

### Directory scope and availability assumption

`groups` always contains `foundation-knowledge` (Kana, Vocabulary, Grammar, Kanji) followed by `language-skills` (Listening, Speaking, Reading, Writing). These are directory identities, not canonical Item kinds or learner progress. Flashcards remain a separate review tool, not a ninth Directory Skill.

`availability` describes **published-content read usability through this API**, not FE integration or release readiness. Its values are `available`, `no_published_content`, and `feature_unavailable`. The four Foundation Skills have implemented read routes; they are `available` only when their eligible published Item count is positive, otherwise `no_published_content`. This is a technical assumption for the Directory API, combining explicit route support with actual eligible content. The four Language Skills remain `feature_unavailable` regardless of any Item tags or kinds, because their learning features are not implemented. Their `itemCount` is `null`, meaning no approved mapping/count contract exists; it is not a fabricated zero. Foundation `itemCount` is the real eligible count, including zero. FE demo availability remains independent of this API field.

All Foundation directory counts, list, detail, search and flashcard queries resolve `content_items.published_revision` and call `item_revision_public` for live withdrawal, sealed revision, Rights and referenced Media checks. A missing or unavailable detail returns 404. Counts represent currently eligible Items, not learner progress. Public queries expose neither Rights evidence nor historical revisions. No database change is required.

## Integration and verification

The frontend may consume `id` for JPN-011 bookmarks and use `payload` fields only when present. The UI must keep an empty state for zero eligible Items and avoid interpreting `itemCount` as progress. The existing FE Vocabulary and Grammar prototypes still use demo data. A FE adapter must map only reviewed source fields and handle missing example content; this branch does not integrate the FE.

The source uses `SkillsContentController`, `SkillsContentService`, and `SkillsContentRepository`; the existing SecurityConfig grants anonymous GET access and the existing content exception handler preserves the error shape. No migration was added. No JPN-032/JPN-040, lesson unlock, bookmark mutation, or spaced repetition code was changed.

On 2026-11-17, `mvnw.cmd -q test` passed **74 tests, zero failures/errors** against a fresh, isolated PostgreSQL 17 schema (`jpn021_jpn033_review`) with Flyway V1–V9. `SkillsContentIntegrationTest` covers all eight Directory entries, eligible counts, stable availability, related Item tags, an eligible Flashcard before Rights revocation and absence across every paginated page afterward, anonymous Directory/list/detail/flashcard reads with `Cache-Control: no-store`, and no Guest identity creation. The suite also includes JPN-011 Guest/unlock/bookmark regressions, existing Auth and content tests, and the populated migration test. `mvnw.cmd -q -DskipTests package` passed using JDK 25.0.4.1. The isolated cluster was started from the ignored backend `target/` directory. Earlier suite runs used a `public` schema that two existing tests correctly refused, and then reused a schema whose fixed fixture key collided. The final run on a fresh schema passed.

Pending: FE integration and responsive/visual review, independently reviewed and published Skills content, any eligible Example presentation contract, and Product Owner review of the full feature. This backend foundation is merged (PR #36) but not released. The test results above are branch-era evidence, not rerun for this documentation update.

## Frontend Slice 1: Skills API client and Directory integration

Merged to `main` via PR #41 (`70d9885`; developed on branch `jpn-033/features/frontend-skills-directory-api`). **Implemented and locally tested on 2026-11-18 (evidence below is not rerun); merged; no Product Owner review of the two added status lines is recorded; not released.** JPN-033 as a whole remains incomplete. Kanji UI, Flashcards UI, Skill Detail integration and Guest frontend are not part of this slice.

**Scope.** `/skills` now loads `GET /api/v1/skills` and renders the eight backend Skills in backend group and Skill order. Flashcards stays a frontend review tool (`planned`), not a ninth backend Skill. Kana, Vocabulary, Grammar and Kanji screens are unchanged and still use demo data.

**Files.** `nichigo_frontend/src/api/skills.ts` (typed client: `directory`, `items`, `item`, `flashcards`; Directory response validation), `src/components/skills/overview/skills-directory.ts` (adapter, filter, status, load state), `skills-overview.tsx` (container/view split, loading/error/empty states), `skills-overview.module.css` (status lines), `skills-skeleton.tsx` (comment only), tests `src/api/skills.test.ts` and `skills-directory.test.tsx`, plus `package.json` and `tsconfig.test.json` registration.

**Contract verified from source** (`SkillsContentController`, `SkillsContentService`): `GET /skills` returns `{ groups: [{ id, skills: [{ type, availability, itemCount }] }] }`; `availability` is `available`, `no_published_content` or `feature_unavailable`; `itemCount` is an integer (0 is a real zero) or `null` (no count contract). Item payload fields per kind are optional: kana `script/glyph/reading`; vocabulary `surface/reading/glossVi/usageNoteVi`; grammar `pattern/explanationVi/usageNoteVi`; kanji `glyph/meaningVi/onReadings/kunReadings`. The client reuses the shared Axios instance, `ApiError` and `NEXT_PUBLIC_API_BASE_URL`, sends query values and cursors unmodified, and creates no Guest session or CSRF request (all four routes are anonymous GETs).

**Availability semantics.** Each card keeps three separate facts. The backend status line (`N mục đã xuất bản` / `Chưa có nội dung xuất bản`) reports published-content readability only; `feature_unavailable` shows no line. Frontend readiness stays the existing badge (demo, planned, unavailable). Cards that open a demo-data screen state `Giao diện đang dùng dữ liệu minh họa`, so `available` is never presented as published content being shown. `itemCount` is never treated as progress. Backend Skills or groups unknown to the frontend are skipped rather than invented; a malformed response is an error, not a render.

**States.** Loading uses the existing `SkillsSkeleton` region; error uses `ErrorState` with a working Retry (aborts the superseded request); an empty response uses `EmptyState`; no mock Items or timers are used. Directory search and filters apply only to card metadata (title, subtitle, description) and make no claim about Item search.

**Verification (2026-11-18, local).** `npm run lint` clean; `npm run type-check` clean; `npm test` 103 pass, 0 fail (91 before this slice); `npm run build` succeeds; `node scripts/sync-agent-skills.mjs --check` OK. Browser QA used headless Chrome against a production build and a **local mock API that returns fixture data** (not the real backend or published content): 1440, 390 and 320 px in Light and Dark showed no horizontal overflow and no console errors; filter, search, no-result, error then Retry, loading and empty states behaved as described; the request log showed only `GET /api/v1/skills` and `GET /api/v1/auth/me`, with no Guest requests. **No end-to-end check against the real Spring Boot backend and database was run**, and no published Skills content was available to confirm real counts.

**Pending.** Real-backend integration check and CORS verification; Kanji and Flashcards slices; adapters for Kana, Vocabulary and Grammar (the API lacks most fields those UIs show); Guest frontend and bookmarks; Product Owner visual review of the two added status lines.

## Frontend Slice 0: Skills API client hardening

Branch `jpn-033/features/frontend-skills-api-client` (ADR-023 plan, approved 2026-11-29). **Implemented and locally tested on 2026-11-29; not merged, not released.** API-client only: no UI, no new dependency, no backend or contract change.

**Scope.** `skillsApi` in `nichigo_frontend/src/api/skills.ts` now validates every response and throws `ApiError` with code `invalid_response` on a mismatch, instead of returning the body unchecked. New parsers: `parseItem`, `parseItemPage` (`items` + `nextCursor`), `parseFlashcardPage` (`cards`, nullable `reading`), `parseKanjiDetail`, `parseKanjiStrokeAsset`. Payload fields stay optional: only the documented public fields per kind are kept and only when present; nothing is defaulted or invented. New clients `kanjiDetail(itemId, signal?)` (`GET /api/v1/skills/kanji/{itemId}`) and `kanjiStrokeAsset(itemId, signal?)` (`.../stroke-asset`, typed as a validated JSON object; no renderer yet). Types follow the backend `KanjiDetail` records, including related Vocabulary, Examples with `segments: [{ text, reading? }]` and `strokeOrder` `metadata_only` | `unavailable` (consistency enforced: `unavailable` requires null media fields, `metadata_only` requires media id, revision and MIME type). Path parameters are encoded with `encodeURIComponent`; query values and cursors are still sent unmodified.

**Errors.** Backend `{ code, message }` bodies pass through the shared interceptor unchanged (`invalid_content_query` 400, `content_not_found` 404, `content_unavailable` 503). If a gateway answers 400/404/503 without that body, the client normalises `http_<status>` to the same documented code; other statuses keep `http_<status>`; network failures stay `network_error`. No new `ApiError` category.

**Files.** `nichigo_frontend/src/api/skills.ts`, `nichigo_frontend/src/api/skills.test.ts` (already registered in `package.json` and `tsconfig.test.json`).

**Verification (2026-11-29, local, from `nichigo_frontend`).** `npm run lint` clean; `npm run type-check` clean; `npm test` 107 pass, 0 fail (103 before); `npm run build` succeeds. A stale ignored `.next` directory from another branch broke type-check/build first and was removed and regenerated. Tests use a mocked Axios adapter, not the real backend; **no end-to-end check against the Spring Boot backend was run.**

**Pending.** Kanji UI, stroke renderer, Flashcards UI and adapters (later slices); real-backend and CORS check; PO review.

## Frontend Slice 2: Kanji Overview and Detail on the real API

Branch `jpn-033/features/frontend-kanji-api`, from `main` at `2f94896` (Slice 0 merged via PR #56). **Implemented and locally tested on 2026-11-29; not pushed, not reviewed by the Product Owner, not merged, not released.** JPN-033 as a whole remains incomplete. Flashcards, Kana/Vocabulary/Grammar integration and Guest frontend are not part of this slice.

**Scope.** The approved Kanji learning experience v2a (state of commit `7763d43` on the Product Owner's local branch `jpn-033/features/frontend-kanji-ui`, which stays untouched) is ported unchanged and wired to the validated client. Nothing from the stroke pilot commit `2c6d730` is ported (kanji stroke data/sections, stroke figure, convert-animcjk changes, manifest, config changes); stroke licensing is undecided.
- **Overview `/skills/kanji`:** `skillsApi.items({ type: "kanji", q?, limit: 24, after? })`, debounced search (backend `q` matches only `displayTextJa` / `displayTextVi`, not readings), "Tải thêm" through the opaque `nextCursor`, superseded requests aborted and ignored by sequence number, a failed append keeps the loaded cards. Skeleton, error with Retry and honest empty state ("Chưa có Kanji nào được xuất bản") are distinct.
- **Detail `/skills/kanji/[itemId]`:** `skillsApi.kanjiDetail(itemId)`. The route is dynamic (no `generateStaticParams`), so any real UUID works from a direct URL. Real fields: glyph, `meaningVi`, On/Kun readings, related Vocabulary (`surface`, `reading`, `glossVi`) and their Examples rendered with `<ruby>` from `segments`. The vocabulary block appears only when the API returns words; empty strings are dropped, never filled in. 404/400 show an honest not-found state; other failures show an error with Retry.
- **Stroke order:** no renderer and the stroke asset is not fetched. `unavailable` shows "Chưa có hướng dẫn nét viết cho chữ này."; `metadata_only` shows "Hướng dẫn nét viết chưa hiển thị được ở phiên bản này." (neutral notes under the glyph).
- **Shared `LearningTerm` glossary** (`src/components/learning/`) and the overview guide are ported as in v2a; the wording is the Product Owner-approved v2a wording.

**Real vs demo.** Everything shown comes from the API. v2a does not display any field the backend lacks (Hán Việt, stroke count, JLPT level, radical): they are neither modelled nor rendered, so there is nothing to label. Absent real fields show plain notes ("Chưa có nghĩa tiếng Việt", "Chưa có dữ liệu cách đọc…"). The guide's 山 / 富士山 examples are static explanations, not Items.

**Demo fallback (Product Owner decision, default off).** `NEXT_PUBLIC_SKILLS_DEMO_FALLBACK=true` (exact string; set in `nichigo_frontend/.env.local`; no tracked env example exists) makes the Overview show three illustrative Kanji (日 月 木, ids `demo-kanji-01..03`) **only** when the API returns no published Kanji for an unsearched list (never on loading, error, a search with no result, or any real data). Overview and Detail then carry a "Dữ liệu minh họa" banner. With the flag off (default and CI) an empty result is the honest EmptyState and a `demo-kanji-*` URL is just an unknown id (not found). Files: `kanji-demo.ts`, `kanji-demo-banner.tsx`.

**Files.** New under `nichigo_frontend/src/`: `components/skills/kanji/{kanji-data.ts, kanji-demo.ts, kanji-demo-banner.tsx, kanji-overview.tsx, kanji-detail.tsx, kanji-article.tsx, kanji-intro.tsx, kanji-skeleton.tsx, kanji.module.css, kanji.test.tsx}`, `components/learning/{glossary.ts, learning-term.tsx, learning-term.module.css, popover-position.ts, learning-term.test.tsx}`, `app/skills/kanji/page.tsx`, `app/skills/kanji/[itemId]/page.tsx`. Changed: `app/skills/[category]/page.tsx` (Kanji no longer generated there), `components/skills/shared/skills-categories.ts` (`contentSource: "api"`), `components/skills/overview/skills-directory.ts` (+ test: Kanji not labelled demo), `components/ui/use-popover.ts` (generic ref), `package.json` and `tsconfig.test.json` (test registration). The legacy Kanji demo branch in `category-detail.tsx` is unreachable but kept.

**Deviation from v2a.** Additive only: the related-vocabulary section, the neutral stroke note and the demo banner. No existing v2a screen, wording or layout was changed.

**Verification (2026-11-29, local, from `nichigo_frontend`).** `npm run lint` clean; `npm run type-check` clean; `npm test` 141 pass, 0 fail (107 before: +28 Kanji, +6 LearningTerm); `npm run build` succeeds (`/skills/kanji` static, `/skills/kanji/[itemId]` dynamic). A stale ignored `.next` was removed before the build. Tests use controlled fixtures and server-rendered markup (no DOM): state transitions loading to content / empty / error to Retry, 404 detail, stroke `unavailable` and `metadata_only`, demo flag off and on, missing-field notes. **Not done:** no browser screenshots (Light/Dark, 1440/390/320) and no run against the real Spring Boot backend in this slice; the container-level effects (debounce, abort) are not unit-tested.

**Pending.** Browser/visual QA and real-backend/CORS check with published Kanji; Product Owner review; stroke renderer (blocked on the stroke licensing decision); Flashcards slice.

## Frontend Slice 3: Vocabulary Explore on the real API

`/skills/vocabulary/explore` now reads `GET /skills/items?type=vocabulary` (payload `surface`, `reading`, `glossVi`, `usageNoteVi`). Design, real-vs-demo split and verification are in [JPN-036 note, section "Explore on the real Skills API"](JPN-036-vocabulary-ui-foundation.md). Implemented and locally tested 2026-11-29; not merged. Other Vocabulary screens and Grammar remain demo.

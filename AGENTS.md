# AGENTS.md

> Canonical guidance for AI coding agents working in this repo.
> `CLAUDE.md` imports this file, so there is a single source of truth.
> Deep-dive human docs live in [`docs/`](./docs).

## Working Rules

- **Code wins over docs**: when documentation and the existing code disagree,
  follow the code's conventions, and list every discrepancy you found in your
  final reply.

## Project Overview

**Athena** is a content-driven website, organized as a Bun-workspaces monorepo:

- **`apps/cms`** — Payload CMS 3 on Next.js 16 (App Router): admin panel and REST/GraphQL API. It serves no public pages; old public URLs redirect to `WEB_URL`.
- **`apps/web`** — Astro 7 public frontend consuming the CMS over its REST API.
- **`packages/shared`** — generated Payload types + cross-app constants (cache tags, the draft cookie name, collection slugs).

Both apps deploy to **Vercel** (two projects, one repo) with Neon PostgreSQL and Vercel Blob for media storage. The Neon database is in Singapore, so both `vercel.json` files pin functions to `"regions": ["sin1"]` (Hobby allows one region; Vercel's default `iad1` puts ~220 ms on every query).

## Tech Stack

- **CMS**: Payload CMS 3 + Next.js 16 (App Router); the admin's Ghost-like theme is plain CSS in `custom.scss` plus daisyUI v5 for our own admin components, every class `tw:`-prefixed and scoped to `.whoa-ui` (Tailwind via `@tailwindcss/postcss`, no preflight; rules and the Payload 4.0 steps in [`docs/ADMIN.md`](./docs/ADMIN.md))
- **Web**: Astro 7 + `@astrojs/vercel` (SSR + ISR), Tailwind CSS v4 (`@tailwindcss/vite`) + daisyUI v5 (themes in `src/styles/global.css`; design rules in [`docs/BASELINE.md`](./docs/BASELINE.md))
- **Language**: TypeScript (strict mode). Both apps are on TypeScript 7.1 (native `tsc`, one copy hoisted to the root); `apps/web` type-checks `.astro` files with `tsc --runExternalCode` through `@astrojs/ts-content-mapper`, not `astro check` (which refuses TypeScript 7)
- **Runtime**: Vercel Functions of both apps run on **Bun 1.4** (`"bunVersion": "1.4.x"` in each `vercel.json`, Vercel's Bun runtime, beta), and both production builds run under Bun (`bun --bun next build` / `bun --bun astro build`; the Astro adapter derives `bun1.x` from the build process, which Vercel maps to Bun 1.3, so `apps/web/scripts/pin-bun-runtime.mjs` rewrites it to `bunVersion` after the build). Do not add `engines.node` to the app `package.json` files: it overrides `bunVersion` and puts functions back on Node. Node.js 24 LTS (pinned to 24.22.1 via `.nvmrc`, Vercel project setting 24.x) still runs tooling (Payload CLI, CI) and the CMS dev server (`next dev` under Bun fails to resolve Turbopack's hashed externals)
- **Package Manager**: Bun (always use `bun`, never `npm` or `pnpm`)
- **Database**: PostgreSQL 16 (`@payloadcms/db-postgres`, Neon)
- **Rich Text**: Lexical (`@payloadcms/richtext-lexical`; the web app renders it via `convertLexicalToHTML` in `apps/web/src/lib/richtext.ts`). Tables come from Payload's `EXPERIMENTAL_TableFeature`, imported through `apps/cms/src/fields/tableFeature.ts` (Payload 4.0 renames it `TableFeature`); the web app renders them itself (daisyUI `table` in a scroll box), not with Payload's converter
- **Monitoring**: Sentry (CMS), Vercel Web Analytics + Speed Insights (web)

## Key Commands (run from the repo root)

```bash
bun run dev:cms               # CMS dev server (localhost:3000)
bun run dev:web               # Astro dev server (localhost:4321)
bun run build                 # Build all workspaces
bun run build:cms             # CMS production build (next build, Turbopack)
bun run build:web             # Astro production build
bun run lint                  # Biome (cms) + tsc with the Astro content mapper (web)
bun run typecheck             # tsc --noEmit (cms)
bun run --filter @athena/web test      # Web unit tests (bun test)
bun run --filter @athena/cms test      # CMS unit tests (bun test)
bun run --filter @athena/web test:e2e  # Web E2E (Playwright, E2E_BASE_URL; cases in docs/TESTING.md)
bun run generate:types        # Regenerate Payload types -> packages/shared
bun run generate:importmap    # Regenerate admin import map
bun run deploy:preview        # Merge development -> preview and push
bun run deploy:production     # Open a preview -> main PR and enable auto-merge
```

## Directory Structure

```
apps/cms/src/
├── app/(payload)/            # Payload admin panel + API routes
├── blocks/ collections/ fields/ heros/ hooks/ plugins/   # configs only; rendering lives in apps/web (plugins/adminNav.ts: sidebar groups)
├── admin-ui/index.css        # Tailwind + daisyUI for the admin components (tw: prefix, .whoa-ui scope)
├── components/               # admin components: AdminBrand, AdminHome, PostRowCell, TranslateButton, ...
├── Site/ Stack/ About/ Header/ Footer/  # globals (Site = name, intro, links, projects; Stack = /stacks tools + favicon fetch; About = /about profile)
├── github/                   # sync.ts: GitHub snapshot for the projects (/builds) collection; contributions.ts: home contribution graph
├── x/                        # oembed.ts: reads posts on X for the Site global picks
├── ai/                       # AI search index: sources.ts (notes, pages, builds, about, stack) → lexical.ts → chunk.ts → embeddings.ts (Voyage) → store.ts (ai.chunks, pgvector); indexer.ts, hooks.ts, search.ts
├── utilities/                # invalidateWeb.ts, generatePreviewPath.ts, env.ts, getURL.ts
└── payload.config.ts         # Main Payload CMS configuration

apps/cms/config/next.config.mjs   # Real Next.js config (root next.config.mjs re-exports it)

apps/web/src/
├── pages/                    # [...slug], notes/* (posts), builds/* (projects), stacks, about, search, sitemaps, 404, api/* endpoints
├── components/               # Block/hero renderers (blocks/, heros/, ...)
├── lib/                      # cms.ts (REST client), site.ts (site global), work.ts (/builds entries), stack.ts (/stacks), about.ts (/about), richtext.ts, draft.ts, seo.ts, media.ts, ai*.ts (AI search: CMS search call, ranking, limits, Claude answers)
├── layouts/Layout.astro      # Theme init, meta tags, Header/Footer
└── middleware.ts             # Redirects-collection handling

packages/shared/src/
├── payload-types.ts          # Auto-generated (DO NOT EDIT; bun run generate:types)
└── constants.ts              # CACHE_TAGS, DRAFT_COOKIE, COLLECTION_SLUGS, IMAGE_SIZES, ROUTES (public section paths)

infra/terraform/              # Vercel projects, domains, app env vars and the Cloudflare AI Gateway as code (README.md there)
```

## CMS ⇄ Web Contract

The CMS knows the web app via `WEB_URL`; the web app reaches the CMS via `CMS_URL`.

- **Cache invalidation**: on publish/unpublish, `apps/cms/src/utilities/invalidateWeb.ts` POSTs `{ paths, tags }` to `${WEB_URL}/api/invalidate` with `Authorization: Bearer ${REVALIDATE_SECRET}`. The Astro endpoint marks the Vercel cache tag `content` stale (every cached page, feed, sitemap and `/search-index.json` carries it, added in `middleware.ts`) and re-renders the affected paths right away. ISR expiration is 7 days, only a safety net. A new deployment starts with an empty cache, so `.github/workflows/warm-cache.yml` (on Vercel's `deployment_status`) runs `scripts/warm-cache.sh` to request every sitemap URL once on the preview or production domain (repository variables `PREVIEW_WEB_URL` / `PRODUCTION_WEB_URL`; update the defaults there when the domain moves). The preview domain is behind Vercel Authentication, so warming it needs the athena-web Protection Bypass for Automation secret as the repository secret `VERCEL_AUTOMATION_BYPASS_SECRET`; without it the run ends early with a warning. On a miss, `middleware.ts` starts the layout's CMS requests together (memos keyed by `Astro.locals`), so pass `Astro.locals`, not `Astro.request`, to `getSite`/`getWork`/nav helpers. Published CMS responses are also kept in the Vercel Runtime Cache (`apps/web/src/lib/cms-cache.ts`, tag `cms-data`, 1-day TTL, Vercel only): `/api/invalidate` expires it before anything re-renders, and the re-renders it requests (`x-prerender-revalidate`) use only entries read after that expiry and after the invalidation time `/api/invalidate` sends in `x-athena-invalidated-at` (trusted only with the token), so the first page of each language reads that language's layout data from the CMS and the rest reuse it; a request with the token but without that time (Vercel's own ISR revalidation) never reads the Runtime Cache; `/api/invalidate` re-renders one page at a time per language, the languages side by side (`apps/web/src/lib/rerender.ts`), because rendering every path at once started a cold CMS instance per request and used up Hobby's Fluid Active CPU (2026-11-22). Page routes 404 an unknown slug from the cached `getPublishedSlugs()` list (not in draft mode), so a crawler's made-up URLs never reach the CMS or wake Neon. Hovered links are prerendered (speculation rules in `Layout.astro`): scripts that must only run when a page is shown wait for `prerenderingchange`. The ISR bypass token is derived from `REVALIDATE_SECRET` (`apps/web/src/lib/isr-bypass.mjs`); draft preview sets it as the `__prerender_bypass` cookie.
- **Draft preview**: the admin Preview button targets `${WEB_URL}/api/preview?slug&collection&path&previewSecret` (`generatePreviewPath.ts`). The endpoint validates `PREVIEW_SECRET`, sets the HttpOnly `athena-draft` and `__prerender_bypass` cookies, and redirects (only to a path on the site, `isLocalPath`); `isDraft` needs both cookies, the second equal to the ISR bypass token, so `athena-draft` alone shows no drafts; draft-aware pages then fetch with `draft=true` using the `web-frontend` service account's API key (`PAYLOAD_API_KEY`). That account has the read-only `service` role (no admin, no writes, no user management). Create/rotate it with `apps/cms/src/scripts/create-web-service-account.ts`, which also sets the role.
- **AI search** ([`docs/AI_SEARCH.md`](./docs/AI_SEARCH.md)): the CMS keeps excerpts of notes, pages, builds, /about and /stacks with embeddings in `ai.chunks` (own schema `ai`, outside Payload; one table keyed by `kind` + `doc_id`, the web builds links from `kind` + `slug` and `ROUTES`; manual SQL `docs/sql/2026-11-15-ai.sql`), updated by the Posts, Pages, Projects, About and Stack hooks after the commit from what an anonymous visitor can read; an index change then POSTs the tag `ai_index` to `/api/invalidate`, which only expires `cms-data` (the publish's own invalidation ran before the embedding call). Saves do not index while the index is empty; the first search builds it in one transaction. The browser calls the web app's `/api/ai/search` and `/api/ai/ask` (same origin only, on Enter); the web server asks `${CMS_URL}/api/ai/search` with `Authorization: Bearer ${REVALIDATE_SECRET}`, keeps results and finished answers in the Runtime Cache (`cms-data`, expired by every publish), and writes answers with Claude from the excerpts (`search_result` blocks, citations). Finished answers are also kept in `ai.answers` (`POST ${CMS_URL}/api/ai/answers`, same SQL file) and reused while their excerpts are unchanged; a reuse must look exactly like a new answer (paced, no cached flag). The model and the suggested questions are Site global fields (`aiModel`, `aiPresets`); the questions show in Ask AI and, while the box is empty, in the composer and the "/" popup menus. `/search` has two tabs, Search (keyword filter while typing, by meaning on Enter: `?mode=meaning`) and Ask AI; Enter in the composer and the "/" popup opens Search by meaning, and their "Ask Hoo" row opens Ask AI (never selected by itself). By meaning shows wherever athena-web has `REVALIDATE_SECRET`; Ask AI also needs `ANTHROPIC_API_KEY` there; `AI_SEARCH=off` hides both.
- **Forms**: the web `FormBlock` posts JSON to its own `/api/form-submissions`, which forwards it server-side to `${CMS_URL}/api/form-submissions` with the protection bypass (`apps/web/src/lib/form-submission.ts`); browsers never call the CMS.

`PREVIEW_SECRET` and `REVALIDATE_SECRET` must be identical in both deployments — drift shows up as silent 401s (`invalidateWeb` logs errors but never throws; a missing secret logs `Web invalidation skipped`, a redirect to the Vercel login `Web invalidation failed: 302`).

## Code Conventions

- **TypeScript strict mode** with `noUncheckedIndexedAccess` and `strictNullChecks`
- **Path alias**: `@/*` maps to `./src/*` in both apps. Import anything outside the
  file's own folder through `@/` (`@/utilities/invalidateWeb`, not `../../utilities/...`);
  `./` is for files in the same folder. Exceptions: the files Payload generates under
  `apps/cms/src/app/(payload)/` (kept as generated) and imports of files outside `src/`
- **Never edit** `packages/shared/src/payload-types.ts` - regenerate with `bun run generate:types`
- **CMS**: Server Components by default; add `'use client'` only when needed
- **CMS admin UI** ([`docs/ADMIN.md`](./docs/ADMIN.md)): build it to survive Payload 4.0. Use only the stable admin APIs (`graphics`, `beforeLogin`, `beforeDashboard`, field `Cell`, `admin.group`); style our components with `tw:`-prefixed daisyUI classes inside `.whoa-ui`, not Payload's `Button` or SCSS imports; colors come from the `--whoa-*` tokens; Payload 3 class overrides go only in part 3 of `custom.scss`. Check every admin change at 1440, 390 and 320px, light and dark (TC-A-*)
- **Accessibility** (`apps/web`): follow the contributor checklist in
  [`ACCESSIBILITY.md`](./ACCESSIBILITY.md) (keyboard and visible focus in both views,
  shortcuts off in text fields and dialogs and behind the Keyboard shortcuts setting,
  reduced motion, accessible names, `lang` on text in another language, no sideways
  scroll at 320px). When a change fixes or adds a barrier listed there, update its
  Known limitations table in the same change
- **Front-end design and browser support** (`apps/web`): read [`docs/BASELINE.md`](./docs/BASELINE.md) before changing UI, CSS or client-side JS. It holds the Baseline target (Widely available freely; Newly available and Limited only as progressive enhancement), the features in use and their fallbacks, and the design rules: themes and dark mode (`data-theme`, not the OS media query), the daisyUI `include:` list, motion, switches, narrow widths
- **Prefix unused vars** with `_` to suppress lint warnings
- **Section paths**: posts live under `/notes`, projects under `/builds`, the Stack global at `/stacks` (renamed in 1.2.0), the About global at `/about`. Build them from `ROUTES` in `packages/shared/src/constants.ts`, never as string literals (the E2E specs in `apps/web/e2e/` are the exception: they spell the public URLs out, so a change to `ROUTES` that moves a public URL fails them); `middleware.ts` answers the old `/posts`, `/work`, `/stack` (every language) with a 308 to the new path (query kept; `apps/web/scripts/route-legacy-redirects.mjs` routes those paths to the plain function after the build, because the ISR function never sees the query and caches by path), and CMS links typed with an old path are mapped by `currentRoute`
- **Links from data**: a URL from the CMS, GitHub or a query string becomes an `href` or redirect only through `safeHref` / `httpUrl` / `isLocalPath` (`apps/web/src/lib/safe-url.ts`)
- **Search** (`/search`) is one ISR page per language filtered in the browser; never read `?q=` on the server. The AI modes call `/api/ai/*` from the browser on Enter only, never while typing or while the page is prerendered
- **Tests**: add or update a case in `docs/TESTING.md` with each behavior change, and run both web suites before pushing
- **Lint (cms)**: Biome (`apps/cms/biome.json`, `react` + `next` domains), not ESLint: typescript-eslint has no TypeScript 7 support. Suppress with `// biome-ignore lint/<group>/<rule>: reason`. Prettier still formats

## Payload CMS Patterns

- Collections export a `CollectionConfig` typed with their slug
- Use `authenticatedOrPublished` access for public read, `isEditor` for write (and on every `users` rule): users have a `role`, `editor` or `service`, and the `service` role (the `web-frontend` API key) may only read, drafts included. Globals set `update: isEditor`; plugin collections get it through their `overrides.access`. `src/access/isEditor.test.ts` checks every collection and global
- Versions/drafts with autosave enabled on Posts and Pages
- Revalidation hooks (`afterChange`, `afterDelete`) call `invalidateWeb()`, which POSTs to the web app's `/api/invalidate`
- Changing `src/payload.config.ts` requires a dev server restart
- Run `bun run generate:importmap` after adding new Payload admin components **or after upgrading any `@payloadcms/*` package** (component import paths can move between versions)

## Build Configuration (`apps/cms/config/next.config.mjs`)

Three things there are load-bearing and easy to break:

1. **`withPayload(...)`** wraps the config so Payload's server-only packages are
   externalized correctly. Do not remove it.
2. **Browser alias for `payload/internal`** — the Vercel Blob client upload
   handler pulls `getFileKey` from a barrel that also re-exports server-only code
   (`resolveSignedURLKey` -> `payload/internal` -> undici, which references
   `node:*` builtins). That code never runs in the browser. Production builds use
   Turbopack, where `turbopack.resolveAlias` maps it (browser condition only) to
   `config/empty-module.mjs`; Turbopack currently tree-shakes the chain anyway,
   so the alias is a safety net. The `webpack()` callback keeps the original
   `'payload/internal': false` alias for a `next build --webpack` fallback, which
   otherwise fails with `UnhandledSchemeError: Reading from "node:console"`.
3. **Turbopack builds** (`next build`, no `--webpack`) — about half the build
   time of webpack. Turbopack ignores the `webpack()` callback, so any new
   client alias must go in `turbopack.resolveAlias` too.

Sentry (`withSentryConfig`) wraps the result only when `SENTRY_DSN` +
`SENTRY_ORG`/`SENTRY_PROJECT` are set. With Turbopack, source maps are uploaded
by Sentry's after-production-compile hook (needs `SENTRY_AUTH_TOKEN`), and only
when `VERCEL_ENV=production` (it adds ~10 s to every build); the
options under `webpack` (`treeshake`, `automaticVercelMonitors`) are no-ops.

## Git Workflow

Three-branch linear promotion: `development` -> `preview` -> `main`

| Branch | Purpose | Deploys To |
|---|---|---|
| `development` | Active development | None |
| `preview` | Staging review | Vercel Preview |
| `main` | Production | Vercel Production |

`main` is branch-protected — direct pushes are rejected. Production ships via a
PR from `preview` to `main`; `bun run deploy:production` opens it with `gh` and
enables auto-merge. `preview` still accepts direct pushes (`bun run deploy:preview`).

CI (GitHub Actions) runs lint + type check on push to `main`/`preview` and PRs to `main`.

**Versioning** ([`docs/VERSIONING.md`](./docs/VERSIONING.md)): one SemVer for
the whole site in the root `package.json` `version`. Bump it and add a
`CHANGELOG.md` section on `development` before promoting a code change
(content edits never bump it). On push to `main`,
`.github/workflows/release.yml` tags `vX.Y.Z` and publishes a GitHub Release
from that section when the tag does not exist yet. The web app shows the
version beside the site name and in its `/status` panel, with a
`-preview.<sha>` / `-dev.<sha>` suffix outside Production
(`apps/web/src/lib/build-info.mjs`).
CodeRabbit (`.coderabbit.yaml`) reviews PRs to `main`, `development`, and
`preview` in English; when a rule in this file changes, update the matching
`path_instructions` entry there too.

Vercel deploy triggers are declared in each app's `vercel.json` (read from the
project's Root Directory) to avoid duplicate builds:

- `git.deploymentEnabled` is a **whitelist**: `"**": false` plus `main`/`preview`
  `true`. Unspecified branches default to enabled, so listing only `development:
  false` still deploys every `cursor/*` PR branch and burns Hobby (1 concurrent
  build, 100 deploys/day). GitHub Actions still runs on PRs to `main`.
- `ignoreCommand` runs `scripts/vercel-ignore-build.sh` (shared by both apps).
  It skips Preview builds on the `preview` branch when HEAD is a
  `preview -> main` release merge commit (`Merge pull request #N from .../preview`):
  that exact tree was just built for Production, so rebuilding it after the
  post-release branch sync is redundant. Caveat: if `main` ever gets hotfix
  commits of its own, the staging URL lags until the next real `preview` push.
  It also skips an app when nothing it depends on (its own folder,
  `packages/`, `scripts/`, root `package.json`, `bun.lock`, `.nvmrc`) changed
  since `$VERCEL_GIT_PREVIOUS_SHA`, so a web-only change does not queue a CMS
  build on Hobby's single build slot. If the comparison fails, it builds. A
  Redeploy of the same commit (e.g. after changing env vars) always builds;
  before this, it was silently canceled.
- `apps/web` uses Astro's passthrough image service (no `astro:assets`), which
  keeps sharp out of the server functions (26 MB -> 7 MB each). Switch it back
  before using `<Image>`.

**Infrastructure as code** (`infra/terraform/`, see its `README.md`): both
Vercel projects, their domains, the env vars the apps own and the Cloudflare
AI Gateway in front of Claude are Terraform (`vercel/vercel`,
`cloudflare/cloudflare`). Change those there, not in the dashboard, or the
next `terraform apply` reverts it. Settings in `apps/*/vercel.json` stay in
`vercel.json` and are never repeated in Terraform; integration-written env vars
(Neon, Blob, Sentry, Checkly) are not managed. No credential ever goes to git:
the Vercel token comes from `VERCEL_API_TOKEN` (Cloudflare: `CLOUDFLARE_API_TOKEN`), secret values from the
git-ignored `secrets.auto.tfvars` and are write-only (`value_wo`), and the state
is git-ignored. `infra/` is outside `vercel-ignore-build.sh`'s paths, so a
Terraform-only push builds nothing.

## Environment Variables

CMS (`apps/cms/.env`):

```bash
POSTGRES_URL=              # Neon Postgres connection string (required at startup)
PAYLOAD_SECRET=            # 32+ char JWT secret
CMS_URL=                   # CMS origin (NEXT_PUBLIC_SERVER_URL is a legacy alias)
WEB_URL=                   # Astro frontend origin; unset = no invalidation webhook, preview targets localhost:4321
PREVIEW_SECRET=            # Shared with web: gates the draft cookie
REVALIDATE_SECRET=         # Shared with web: bearer token for /api/invalidate (Preview and Production)
WEB_PROTECTION_BYPASS=     # optional; athena-web Protection Bypass for Automation (invalidation past Vercel Authentication)
BLOB_READ_WRITE_TOKEN=     # Vercel Blob storage token
ANTHROPIC_API_KEY=         # Translate button (Claude); TRANSLATION_MODEL optional
ANTHROPIC_BASE_URL= CF_AIG_TOKEN=  # optional, both apps: Claude via Cloudflare AI Gateway, key stored there (BYOK, spend limit; docs/AI_SEARCH.md); ANTHROPIC_API_KEY then unused
VOYAGE_API_KEY=            # AI search embeddings (voyage-4-lite); EMBEDDING_PROVIDER/MODEL/BASE_URL optional (openai uses OPENAI_API_KEY)
GITHUB_TOKEN=              # /builds GitHub sync (fine-grained, public repos read-only)
```

Web (`apps/web/.env` — see `apps/web/README.md`):

```bash
CMS_URL= WEB_URL= PREVIEW_SECRET= REVALIDATE_SECRET=
PAYLOAD_API_KEY=           # web-frontend service account key (draft fetches)
CMS_PROTECTION_BYPASS=     # optional; athena-cms Protection Bypass for Automation
ANTHROPIC_API_KEY=         # AI search answers (or ANTHROPIC_BASE_URL + CF_AIG_TOKEN, see CMS above); neither = no Ask AI tab (By meaning still shows; AI_SEARCH=off hides both). AI_ANSWER_MODEL (used only when Site has no aiModel), AI_DAILY_LIMIT (default 100) optional
```

## Key URLs (Local Dev)

- `http://localhost:4321` - Astro frontend
- `http://localhost:3000` - CMS (redirects to `/admin`)
- `http://localhost:3000/admin` - Payload admin panel
- `http://localhost:3000/api/graphql-playground` - GraphQL Playground

## Common Pitfalls

1. `POSTGRES_URL` is required at startup - the cms throws without it
2. Bun is the only supported package manager; `bun.lock` is the only lockfile
   (the dev-container Dockerfile runs `bun install --frozen-lockfile`, so keep
   it in sync and delete any stray `package-lock.json`).
3. Sentry wraps Next.js config only when `SENTRY_DSN` + `SENTRY_ORG`/`SENTRY_PROJECT` are set
4. The Dockerfile is the dev container only (Docker Hardened Images, `dhi.io/`):
   Node 24 plus Bun pinned by `BUN_VERSION` — bump it with `packageManager`
5. Use type-only imports for Payload generated types
6. Keep `withPayload` and the browser `payload/internal` alias (in both
   `turbopack.resolveAlias` and `webpack()`) in apps/cms (see [Build Configuration](#build-configuration-appscmsconfignextconfigmjs))
7. Re-run `bun run generate:importmap` after upgrading `@payloadcms/*` packages
8. Astro excludes underscore-prefixed files from routing — the invalidation
   endpoint is `/api/invalidate` (no underscore); keep `invalidateWeb.ts` in sync
9. Payload REST defaults to `limit=10`, and drafts require auth — the web app's
   `lib/cms.ts` always sets `depth`/`limit` explicitly and authenticates draft fetches
10. Vercel `git.deploymentEnabled` unspecified keys default to `true`. Keep the
    `"**": false` whitelist or Hobby Preview will build every `cursor/*` branch.
11. `apps/web` type-checks with `astro sync && tsc --noEmit --runExternalCode`
    (`bun run --filter @athena/web check`): the `contentMappers` entry in its
    `tsconfig.json` (`@astrojs/ts-content-mapper`, TypeScript 7.1+) maps `.astro`
    files for `tsc`, and `--runExternalCode` is the opt-in TypeScript requires
    to run it. Don't bring back `@astrojs/check`: it refuses TypeScript 7 and
    its Volar copy needs TypeScript 6 at the root. The `paths` entry for
    `@vercel/speed-insights/astro` routes around that package's stale
    `@ts-expect-error`; drop it once the package no longer needs it.
12. **New tables or columns need manual SQL in production and on the preview
    Neon branch** (schema push is off there). Write idempotent SQL and record it
    in `docs/UPGRADE_NOTES.md` (procedure: `docs/DATABASE.md`). The web app
    falls back to defaults while the `site` table is missing.
13. **Content is localized** (`en` default, `ja`, `zh`). Localized fields live
    in `*_locales` tables, so adding `localized: true` to an existing field is
    a schema change (see pitfall 12). The web app passes `locale` +
    `fallback-locale=en` on every CMS fetch and must keep `/ja`/`/zh` links
    via `localizePath` (`apps/web/src/lib/i18n.ts`).
14. **Before protecting athena-cms Production with Vercel Deployment
    Protection, set `CMS_PROTECTION_BYPASS` on athena-web Production** (the
    athena-cms Protection Bypass for Automation secret). Without it the CMS
    302s `/api/*` to Vercel SSO and athena-web HTML routes 500. With it, every
    web → CMS call (page reads, form forwarding) passes; nothing in the browser
    calls the CMS. Check `/api/payload-jobs/run` in the athena-cms logs after
    switching: Vercel does not document whether Schedules pass protection.
15. **Bun runtime caveats**: Vercel's automatic source maps and bytecode
    caching are Node-only; `engines.node` in an app `package.json` silently
    switches its functions back to Node. To roll back, remove `bunVersion`
    and the `--bun` flags and restore `engines.node: "24.x"`.
    `@sentry/nextjs` stays at 11.12 or older (pinned 11.11.0): from 11.13 its
    package has a `bun` export that the Bun runtime picks, but Vercel traces
    the function files with Node conditions, so `index.bun.js` (and the
    `@sentry/bun` it needs) are missing and every CMS route answers 500
    (`Cannot find module '@sentry/nextjs-<hash>'`, preview 2026-12-18). A
    build without `SENTRY_DSN` or a local `next start` does not show it.

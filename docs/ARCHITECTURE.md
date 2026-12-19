# Architecture

This document describes how Athena is put together: the deployable parts, how
they talk to each other, and the design decisions behind that shape. It is
written against the code on `main`; when the code and this document disagree,
the code wins and this document should be fixed.

> **Related**: [Functional Specification](./SPECIFICATION.md) ·
> [Content Model](./CONTENT_MODEL.md) · [API Reference](./API.md) ·
> [Database](./DATABASE.md) · [Decision Records](./adr/)

## 1. System Context

Athena is a content-driven website. Editors manage pages, blog posts, media,
navigation and forms in a headless CMS; visitors read the public site that is
rendered from that content.

```mermaid
graph LR
    Editor([Editor]) -->|admin UI| CMS
    Visitor([Visitor]) -->|HTTPS| Web

    subgraph Vercel
        Web[athena-web<br/>Astro 7, SSR + ISR]
        CMS[athena-cms<br/>Payload 3 on Next.js 16]
    end

    Web -->|REST: content reads| CMS
    CMS -->|POST /api/invalidate| Web
    Visitor -.->|form POST /api/form-submissions| Web
    Web -->|forwards form submissions| CMS

    CMS --> DB[(Neon PostgreSQL)]
    CMS --> Blob[(Vercel Blob<br/>media files)]
    Visitor -.->|image GET| Blob
    CMS --> Sentry[Sentry]
```

| Element | Technology | Responsibility |
|---|---|---|
| **athena-web** (`apps/web`) | Astro 7, `@astrojs/vercel`, Tailwind v4 + daisyUI v5 | Public website. Renders every page on demand from CMS data and caches the HTML with Vercel ISR. |
| **athena-cms** (`apps/cms`) | Payload CMS 3.92, Next.js 16 (App Router, Turbopack builds) | Admin panel, content storage, REST + GraphQL API, form submission intake, cache-invalidation webhooks. Serves no public pages (see §6). |
| **Shared package** (`packages/shared`) | TypeScript only | Generated Payload types and cross-app constants (`CACHE_TAGS`, `DRAFT_COOKIE`, `COLLECTION_SLUGS`, `IMAGE_SIZES`). |
| **Database** | Neon PostgreSQL 16 via `@payloadcms/db-postgres` | All documents, versions, users, form submissions, search index. |
| **Media storage** | Vercel Blob via `@payloadcms/storage-vercel-blob` | Original uploads and all generated renditions. Served directly from Blob (`disablePayloadAccessControl: true`). |
| **Monitoring** | Sentry (CMS), Vercel Analytics + Speed Insights (web) | Errors, performance, uptime. |

Production lives at **https://whoa.me** (athena-web; `www.whoa.me` redirects there; the old
findb.uk domains still serve the site, with canonical URLs on whoa.me) with the CMS at https://cms.whoa.me. The staging
deployment is built from the `preview` branch.

## 2. Repository Layout

Bun-workspaces monorepo. One repository, two Vercel projects distinguished by
Root Directory.

```
athena/
├── apps/
│   ├── cms/                 # @athena/cms  — Payload + Next.js
│   │   ├── config/          # real next.config.mjs, empty-module.mjs (browser alias target)
│   │   └── src/
│   │       ├── app/(payload)/   # admin panel + /api routes (Payload)
│   │       ├── collections/ globals in Header/ Footer/
│   │       ├── blocks/ heros/ fields/ hooks/ access/ plugins/ search/
│   │       ├── endpoints/seed/  # demo content
│   │       ├── migrations/      # Payload SQL migrations
│   │       ├── scripts/         # one-off maintenance scripts
│   │       └── utilities/       # invalidateWeb, generatePreviewPath, getURL, env
│   └── web/                 # @athena/web  — Astro
│       └── src/
│           ├── pages/           # routes, incl. api/ endpoints and sitemaps
│           ├── components/      # Astro ports of the CMS blocks and heros
│           ├── lib/             # cms.ts (REST client), richtext, draft, seo, media, links
│           ├── layouts/Layout.astro
│           └── middleware.ts    # Redirects-collection handling
├── packages/shared/         # @athena/shared — types + constants
├── docs/                    # this documentation
└── .github/workflows/       # CI (lint + type check)
```

`packages/shared` is consumed as TypeScript source (its `exports` point at
`.ts` files). Both apps import it as `@athena/shared/payload-types` and
`@athena/shared/constants`.

## 3. Runtime Architecture

### 3.1 Web app rendering model

`apps/web/astro.config.mjs` sets `output: 'server'`: every route is rendered on
demand by a Vercel Function. Vercel ISR then caches the rendered response:

- Every cached response carries the Vercel cache tag `content` (the middleware
  calls `addCacheTag`). `/api/invalidate` marks the tag stale on any CMS change,
  so pages are served from cache until content actually changes (§3.3).
- `isr.expiration: 604800` (7 days) — only a safety net for a missed webhook.
  Keeping it long means pages rarely re-render, and so rarely wake the CMS and
  its Neon database, while nothing changes.
- `isr.bypassToken: sha256("isr-bypass:" + REVALIDATE_SECRET)` — a request
  carrying `x-prerender-revalidate: <token>` forces a fresh render and
  re-caches it (targeted invalidation, §3.3). Draft preview sets it as the
  `__prerender_bypass` cookie so editors skip the cache.
- `isr.exclude: [/^\/api\/.+/]` — API endpoints are never cached. ISR drops
  the query string, so `/search` is one cached page that filters in the
  browser.
- Dotted paths that are not routes (`/wp-login.php`, `/.env`) get a plain 404
  from the middleware without any CMS request; 404 pages are CDN-cached for a
  day under the `content` tag.
- The popup search loads `/search-index.json` once and filters in the browser,
  so typing sends no requests.

Why server output instead of static: draft preview needs a per-request cookie
check, and publishing must update the site within seconds without a rebuild.
See [ADR 0002](./adr/0002-isr-with-webhook-invalidation.md).

### 3.2 Reading content

All CMS access from the web app goes through `apps/web/src/lib/cms.ts`:

```mermaid
sequenceDiagram
    participant V as Visitor
    participant E as Vercel Edge (ISR cache)
    participant W as athena-web function
    participant C as athena-cms /api
    V->>E: GET /about
    alt cached and fresh
        E-->>V: cached HTML
    else miss or stale
        E->>W: render /about
        W->>C: GET /api/pages?where[slug][equals]=about&depth=2
        W->>C: GET /api/globals/header, /api/globals/footer
        C-->>W: JSON
        W-->>E: HTML (cached)
        E-->>V: HTML
    end
```

Rules the client enforces:

- **Explicit `depth` and `limit`** on every call. Payload's REST default is
  `limit=10`, which silently truncates sitemaps and listings.
- **`redirect: 'manual'` and a 15 s timeout.** A redirect from the CMS (most
  often Vercel Deployment Protection's SSO page) is turned into a
  `CmsRequestError` instead of a JSON parse crash.
- **Draft reads authenticate** with `Authorization: users API-Key <PAYLOAD_API_KEY>`
  (the `web-frontend` service account) and add `draft=true`.
- **Optional `x-vercel-protection-bypass`** header when `CMS_PROTECTION_BYPASS`
  is set.

Failure isolation: `Header.astro` and `Footer.astro` catch CMS errors and
render without navigation; the redirects middleware lets the request through if
the CMS is unreachable; sitemaps return `503` with `no-store`; the `500` page
is standalone and does not fetch the CMS.

### 3.3 Publishing and cache invalidation

```mermaid
sequenceDiagram
    participant Ed as Editor
    participant C as athena-cms
    participant W as athena-web /api/invalidate
    participant E as Vercel ISR cache
    Ed->>C: Publish post "hello"
    C->>C: afterChange hook (revalidatePost)
    C->>W: POST {paths:["/notes/hello","/notes"], tags:["posts","sitemap"]}<br/>Authorization: Bearer REVALIDATE_SECRET
    W->>W: map tags to paths (sitemap → *-sitemap.xml, posts → /notes)
    loop each path
        W->>E: GET path with x-prerender-revalidate
        E-->>W: re-rendered
    end
    W-->>C: {revalidated:[...], failed:[...]}
```

- Collection and global hooks call `invalidateWeb()`
  (`apps/cms/src/utilities/invalidateWeb.ts`). It never throws; failures are
  logged. A publish therefore always succeeds even if the web app is down.
- Pages and posts send concrete paths, which are re-rendered at once. Every
  change also invalidates the `content` cache tag, so header, footer, site and
  redirect changes reach every page on its next request.
- Hooks skip invalidation when `req.context.disableRevalidate` is set (used by
  seeding).

Paginated archives (`/notes/page/N`), pages containing an Archive block and
pages that link to a renamed document are not re-rendered at once: the cache
tag marks them stale and they re-render on their next request.

When `WEB_URL` or `REVALIDATE_SECRET` is missing in the CMS deployment, the
call is skipped with a `Web invalidation skipped` warning; a redirect (the
Vercel login of a protected Preview) is logged as a failure. Set
`WEB_PROTECTION_BYPASS` on the CMS to pass Vercel Authentication.

### 3.4 Draft preview

```mermaid
sequenceDiagram
    participant Ed as Editor (admin)
    participant W as athena-web
    participant C as athena-cms
    Ed->>W: GET /api/preview?slug&collection&path&previewSecret
    W->>W: check previewSecret == PREVIEW_SECRET
    W-->>Ed: Set-Cookie athena-draft=1 + __prerender_bypass=<token> (HttpOnly), 307 → path
    Ed->>W: GET path (with cookie)
    W->>C: GET /api/posts?...&draft=true (API key)
    C-->>W: newest draft
    W-->>Ed: HTML, Cache-Control: private, no-store
```

`generatePreviewPath()` builds the Preview button URL. When `WEB_URL` is unset
(local dev) it targets the Astro dev server at `http://localhost:4321`. Live Preview in
the admin uses the same URL in an iframe. `GET /api/exit-preview` clears the
cookie. See [ADR 0003](./adr/0003-draft-preview-service-account.md).

### 3.5 Forms

Form definitions live in the Form Builder plugin's `forms` collection and are
placed on pages through the **Form** block. The web app renders the fields as
HTML and a small inline script submits them to the web app itself:

```
POST /api/form-submissions
Content-Type: application/json
{ "form": "<form id>", "submissionData": [{ "field": "email", "value": "..." }] }
```

The web app checks the body and forwards it server-side to
`${CMS_URL}/api/form-submissions` with the `x-vercel-protection-bypass`
header (`apps/web/src/lib/form-submission.ts`), so no browser ever calls the
CMS and the CMS can sit behind Vercel Deployment Protection. After success the form
shows its confirmation message or redirects, depending on `confirmationType`.
No email adapter is configured, so submissions are stored only.

### 3.6 Redirects

The Redirects plugin manages a `redirects` collection. `apps/web/src/middleware.ts`
loads all redirects (cached per function instance for 60 s) and answers a
matching pathname with a `301`. Requests for `/api/*`, `/_*` and paths with a
file extension skip the lookup.

### 3.7 Search

The Search plugin keeps a `search` collection in sync with published posts
(`beforeSync` copies slug, meta and categories). The web app no longer queries
it per request: `/search` and the popup both filter every post in the browser
(`/search-index.json` for the popup, server-rendered rows for the page).

### 3.8 Media

Uploads go to Vercel Blob. Payload generates seven renditions with sharp
(`thumbnail`, `square`, `small`, `medium`, `large`, `xlarge`, `og`). The web
app builds `srcset` from the renditions and appends `updatedAt` as a cache
buster. Rows created before Blob was introduced store relative `/api/media/...`
URLs; `mediaUrl()` prefixes those with `CMS_URL`.

### 3.9 Scheduled jobs

`apps/cms/vercel.json` registers an hourly Vercel Schedule (`0 * * * *` UTC,
`GET`) that calls `/api/payload-jobs/run`. Schedules replaced Vercel Cron
because Hobby Cron is limited to once a day; Hobby Schedules may run as often
as every 15 minutes and start within a 15-minute jitter window. Unauthenticated
calls must carry `Authorization: Bearer ${CRON_SECRET}` (Schedules sends it the
same way Cron did). The queue powers **scheduled publish** on Pages and Posts,
so a scheduled publish takes effect on the next run (usually within about 75
minutes), not at the exact minute chosen. Each run processes at most 10 jobs
(Payload's default `limit`), so if more are due at once the rest wait for later
runs.

The same runner queues **scheduled tasks**: `syncGitHub` (cron `0 */6 * * *`)
refreshes the GitHub snapshot of every `projects` entry for `/builds` and saves
only the entries that changed, so a quiet run costs one GitHub request and no
web re-render. It then reads the home page's contribution calendar (one more
request) and saves the Site global only when the calendar changed; that save
invalidates the site like any Site edit, so on a day you contribute the cached
pages re-render up to four times (once per run that saw a new count). With the preview schedule disabled, the preview CMS fetches
GitHub only when an entry is saved.

Keep the interval at hourly or longer: every run wakes the Neon compute, which
then stays active for 5 minutes (scale to zero is fixed on the Neon Free plan),
and all branches share the project's 100 CU-hours a month. Hourly costs at most
about 15 CU-hours a month at 0.25 CU; every 15 minutes would cost about 62.
Static schedules are inactive on Preview branches by default. Leave the
`preview` branch's schedule disabled: enabling it runs scheduled publishes
against whatever database the preview CMS points at (live content if that is
production, see [SPECIFICATION §5](./SPECIFICATION.md#5-environments)) and adds
a second hourly wake-up to the shared CU-hour budget.

## 4. Security Model

| Concern | Mechanism |
|---|---|
| Admin access | Payload auth on the `users` collection. Users with the `editor` role have full rights; the `service` role can only read (drafts included) and cannot open the admin. |
| Public reads | `authenticatedOrPublished` on Pages/Posts returns only `_status = published` to anonymous callers. Media, Categories, Header, Footer are public. Users are private. |
| Draft reads from web | `web-frontend` service account API key (`service` role, read-only), server-side only (`PAYLOAD_API_KEY`). |
| Preview entry | `PREVIEW_SECRET` query param, HttpOnly `SameSite=Lax` cookies, `Secure` in production. Draft mode needs both `athena-draft` and a `__prerender_bypass` cookie equal to the ISR bypass token (`lib/draft.ts`), so setting `athena-draft` by hand shows nothing. `/api/preview` and `/api/exit-preview` redirect only to a path on the site (`lib/safe-url.ts`). |
| Cache invalidation | `REVALIDATE_SECRET` bearer token. The ISR bypass token is a SHA-256 derived from it (`lib/isr-bypass.mjs`), never the secret itself. |
| Links from content | CMS and GitHub URLs become an `href` only as http(s), mailto, tel or an on-site path (`safeHref` / `httpUrl` in `lib/safe-url.ts`); X picks link only to `https://x.com/<handle>/status/<id>`. Text from the CMS, GitHub and X is escaped by Astro; rich text goes through Payload's HTML converter. |
| Outbound requests (CMS) | Fixed hosts only: `api.github.com` (GraphQL, repository names checked against `owner/name`), `publish.twitter.com/oembed`, the Claude API, and `${WEB_URL}/api/invalidate`. |
| Scheduled jobs | `CRON_SECRET` bearer token. |
| Cross-origin form posts | Payload `cors`/`csrf` allow-lists limited to `CMS_URL` and `WEB_URL`. |
| Author privacy | `populateAuthors` copies only `id` and `name` into `populatedAuthors`; the `users` collection itself is never exposed. |

`PREVIEW_SECRET` and `REVALIDATE_SECRET` must be identical in both Vercel
projects. A mismatch produces silent `401`s.

Vercel Deployment Protection on athena-cms Production turns `/api/*` into SSO
redirects for any request without the bypass. Set `CMS_PROTECTION_BYPASS` on
athena-web Production before enabling it, or every web page fails.

## 5. Build and Deployment

| | athena-cms | athena-web |
|---|---|---|
| Root Directory | `apps/cms` | `apps/web` |
| Build | `bun --bun next build` (Turbopack) | `bun --bun astro build` |
| Functions | Bun 1.4 (`bunVersion: "1.4.x"`) | Bun 1.4 (`bunVersion: "1.4.x"`; adapter writes `bun1.x`) |
| Node | 24.x for tooling (`vercel.json` `NODE_VERSION` 24.22.1) | 24.x for tooling |
| Deploys on | `main` (Production), `preview` (Preview) | same |

Both `vercel.json` files whitelist only `main` and `preview` and skip the
Preview build when `preview` is synced to a `preview → main` release merge
commit (that tree was just built for Production). GitHub
Actions runs lint + type generation; it does not deploy. Details:
[DEPLOYMENT.md](./DEPLOYMENT.md), [CI_CD.md](./CI_CD.md).

Load-bearing CMS build settings (`withPayload`, the browser alias for
`payload/internal`, Turbopack) are documented in
[AGENTS.md → Build Configuration](../AGENTS.md#build-configuration-appscmsconfignextconfigmjs).

## 6. The Retired CMS Frontend

The CMS was originally the Payload Website Template with its own Next.js
public frontend (`apps/cms/src/app/(frontend)`). The public site moved to
Astro ([ADR 0001](./adr/0001-separate-astro-frontend.md)), and the legacy
frontend was removed from the CMS in 2026-11, together with Tailwind v3,
daisyUI v4, PostCSS, `next-sitemap` and the template's Next render components.

What remains of it in the CMS:

- Block, hero, header and footer **configs** (the Payload schema). Their
  renderers exist only in `apps/web`.
- `config/next.config.mjs` `redirects()`: `/` → `/admin` (307), and when
  `WEB_URL` is set, every other path outside `/admin`, `/api`, `/_next`,
  `/monitoring` and the root static files → the same path on `WEB_URL` (308),
  so old `cms.whoa.me/posts/...` links land on the public site.
- `public/robots.txt` disallows crawling the CMS origin.

## 7. Cross-Cutting Conventions

- TypeScript strict mode with `noUncheckedIndexedAccess`.
- `@/*` → `./src/*` in both apps.
- Generated types are never edited by hand; run `bun run generate:types`.
- Dark mode is driven by `data-theme` on `<html>`, stored in localStorage under
  `payload-theme` in both apps.
- Bun is the only package manager.


## 8. Implementation Notes

These notes were the long-form sections of `AGENTS.md` until 2026-12-19. They
are kept here, unchanged, because they explain why the rules in `AGENTS.md`
exist. When they disagree with the code, the code wins.

### Tech Stack

- **CMS**: Payload CMS 3 + Next.js 16 (App Router); the admin's Ghost-like theme is plain CSS in `custom.scss` plus daisyUI v5 for our own admin components, every class `tw:`-prefixed and scoped to `.whoa-ui` (Tailwind via `@tailwindcss/postcss`, no preflight; rules and the Payload 4.0 steps in [`docs/ADMIN.md`](./ADMIN.md))
- **Web**: Astro 7 + `@astrojs/vercel` (SSR + ISR), Tailwind CSS v4 (`@tailwindcss/vite`) + daisyUI v5 (themes in `src/styles/global.css`; design rules in [`docs/BASELINE.md`](./BASELINE.md))
- **Language**: TypeScript (strict mode). Both apps are on TypeScript 7.1 (native `tsc`, one copy hoisted to the root); `apps/web` type-checks `.astro` files with `tsc --runExternalCode` through `@astrojs/ts-content-mapper`, not `astro check` (which refuses TypeScript 7)
- **Runtime**: Vercel Functions of both apps run on **Bun 1.4** (`"bunVersion": "1.4.x"` in each `vercel.json`, Vercel's Bun runtime, beta), and both production builds run under Bun (`bun --bun next build` / `bun --bun astro build`; the Astro adapter derives `bun1.x` from the build process, which Vercel maps to Bun 1.3, so `apps/web/scripts/pin-bun-runtime.mjs` rewrites it to `bunVersion` after the build). Do not add `engines.node` to the app `package.json` files: it overrides `bunVersion` and puts functions back on Node. Node.js 24 LTS (pinned to 24.22.1 via `.nvmrc`, Vercel project setting 24.x) still runs tooling (Payload CLI, CI) and the CMS dev server (`next dev` under Bun fails to resolve Turbopack's hashed externals)
- **Package Manager**: Bun (always use `bun`, never `npm` or `pnpm`)
- **Database**: PostgreSQL 16 (`@payloadcms/db-postgres`, Neon)
- **Rich Text**: Lexical (`@payloadcms/richtext-lexical`; the web app renders it via `convertLexicalToHTML` in `apps/web/src/lib/richtext.ts`). Tables come from Payload's `EXPERIMENTAL_TableFeature`, imported through `apps/cms/src/fields/tableFeature.ts` (Payload 4.0 renames it `TableFeature`); the web app renders them itself (daisyUI `table` in a scroll box), not with Payload's converter
- **Monitoring**: Sentry (CMS), Vercel Web Analytics + Speed Insights (web)

### CMS ⇄ Web Contract

The CMS knows the web app via `WEB_URL`; the web app reaches the CMS via `CMS_URL`.

- **Cache invalidation**: on publish/unpublish, `apps/cms/src/utilities/invalidateWeb.ts` POSTs `{ paths, tags }` to `${WEB_URL}/api/invalidate` with `Authorization: Bearer ${REVALIDATE_SECRET}`. The Astro endpoint marks the Vercel cache tag `content` stale (every cached page, feed, sitemap and `/search-index.json` carries it, added in `middleware.ts`) and re-renders the affected paths right away. ISR expiration is 7 days, only a safety net. A new deployment starts with an empty cache, so `.github/workflows/warm-cache.yml` (on Vercel's `deployment_status`) runs `scripts/warm-cache.sh` to request every sitemap URL once on the preview or production domain (repository variables `PREVIEW_WEB_URL` / `PRODUCTION_WEB_URL`; update the defaults there when the domain moves). The preview domain is behind Vercel Authentication, so warming it needs the athena-web Protection Bypass for Automation secret as the repository secret `VERCEL_AUTOMATION_BYPASS_SECRET`; without it the run ends early with a warning. On a miss, `middleware.ts` starts the layout's CMS requests together (memos keyed by `Astro.locals`), so pass `Astro.locals`, not `Astro.request`, to `getSite`/`getWork`/nav helpers. Published CMS responses are also kept in the Vercel Runtime Cache (`apps/web/src/lib/cms-cache.ts`, tag `cms-data`, 1-day TTL, Vercel only): `/api/invalidate` expires it before anything re-renders, and the re-renders it requests (`x-prerender-revalidate`) use only entries read after that expiry and after the invalidation time `/api/invalidate` sends in `x-athena-invalidated-at` (trusted only with the token), so the first page of each language reads that language's layout data from the CMS and the rest reuse it; a request with the token but without that time (Vercel's own ISR revalidation) never reads the Runtime Cache; `/api/invalidate` re-renders one page at a time per language, the languages side by side (`apps/web/src/lib/rerender.ts`), because rendering every path at once started a cold CMS instance per request and used up Hobby's Fluid Active CPU (2026-11-22). Page routes 404 an unknown slug from the cached `getPublishedSlugs()` list (not in draft mode), so a crawler's made-up URLs never reach the CMS or wake Neon. Hovered links are prerendered (speculation rules in `Layout.astro`): scripts that must only run when a page is shown wait for `prerenderingchange`. The ISR bypass token is derived from `REVALIDATE_SECRET` (`apps/web/src/lib/isr-bypass.mjs`); draft preview sets it as the `__prerender_bypass` cookie.
- **Draft preview**: the admin Preview button targets `${WEB_URL}/api/preview?slug&collection&path&previewSecret` (`generatePreviewPath.ts`). The endpoint validates `PREVIEW_SECRET`, sets the HttpOnly `athena-draft` and `__prerender_bypass` cookies, and redirects (only to a path on the site, `isLocalPath`); `isDraft` needs both cookies, the second equal to the ISR bypass token, so `athena-draft` alone shows no drafts; draft-aware pages then fetch with `draft=true` using the `web-frontend` service account's API key (`PAYLOAD_API_KEY`). That account has the read-only `service` role (no admin, no writes, no user management). Create/rotate it with `apps/cms/src/scripts/create-web-service-account.ts`, which also sets the role.
- **AI search** ([`docs/AI_SEARCH.md`](./AI_SEARCH.md)): the CMS keeps excerpts of notes, pages, builds, /about and /stacks with embeddings in `ai.chunks` (own schema `ai`, outside Payload; one table keyed by `kind` + `doc_id`, the web builds links from `kind` + `slug` and `ROUTES`; manual SQL `docs/sql/2026-11-15-ai.sql`), updated by the Posts, Pages, Projects, About and Stack hooks after the commit from what an anonymous visitor can read; an index change then POSTs the tag `ai_index` to `/api/invalidate`, which only expires `cms-data` (the publish's own invalidation ran before the embedding call). Saves do not index while the index is empty; the first search builds it in one transaction. The browser calls the web app's `/api/ai/search` and `/api/ai/ask` (same origin only, on Enter); the web server asks `${CMS_URL}/api/ai/search` with `Authorization: Bearer ${REVALIDATE_SECRET}`, keeps results and finished answers in the Runtime Cache (`cms-data`, expired by every publish), and writes answers with Claude from the excerpts (`search_result` blocks, citations). Finished answers are also kept in `ai.answers` (`POST ${CMS_URL}/api/ai/answers`, same SQL file) and reused while their excerpts are unchanged; a reuse must look exactly like a new answer (paced, no cached flag). The model and the suggested questions are Site global fields (`aiModel`, `aiPresets`); the questions show in Ask AI and, while the box is empty, in the composer and the "/" popup menus. `/search` has two tabs, Search (keyword filter while typing, by meaning on Enter: `?mode=meaning`) and Ask AI; Enter in the composer and the "/" popup opens Search by meaning, and their "Ask Hoo" row opens Ask AI (never selected by itself). By meaning shows wherever athena-web has `REVALIDATE_SECRET`; Ask AI also needs `ANTHROPIC_API_KEY` there; `AI_SEARCH=off` hides both.
- **Forms**: the web `FormBlock` posts JSON to its own `/api/form-submissions`, which forwards it server-side to `${CMS_URL}/api/form-submissions` with the protection bypass (`apps/web/src/lib/form-submission.ts`); browsers never call the CMS.

`PREVIEW_SECRET` and `REVALIDATE_SECRET` must be identical in both deployments — drift shows up as silent 401s (`invalidateWeb` logs errors but never throws; a missing secret logs `Web invalidation skipped`, a redirect to the Vercel login `Web invalidation failed: 302`).

### Build Configuration (`apps/cms/config/next.config.mjs`)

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

### Git Workflow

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

**Versioning** ([`docs/VERSIONING.md`](./VERSIONING.md)): one SemVer for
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
  Redeploy of the same commit (e.g. after changing env vars) always builds,
  except a `preview` release-merge commit, which the rule above skips;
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

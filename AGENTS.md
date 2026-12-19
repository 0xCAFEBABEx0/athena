# AGENTS.md

Guidance for AI coding agents in this repo. `CLAUDE.md` imports this file, so
there is one source of truth. It only holds what the code does not show you;
how the system fits together is in [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md)
(section 8 has the long-form notes this file used to carry), and the other
deep dives are in [`docs/`](./docs).

## Working rules

- When documentation and the existing code disagree, follow the code's
  conventions, and list every discrepancy you found in your final reply.
- Bun is the only package manager (`bun.lock` is the only lockfile; the dev
  container runs `bun install --frozen-lockfile`, so a stray
  `package-lock.json` or an out-of-date `bun.lock` breaks it). When you bump
  `packageManager`, bump `BUN_VERSION` in the dev-container `Dockerfile` too.
- Commits, PRs, code comments and docs are in English.

## What this is

Athena is a Bun-workspaces monorepo for a content site: `apps/cms` (Payload CMS
3 on Next.js 16, admin and API only; old public URLs redirect to `WEB_URL`),
`apps/web` (Astro 7, the public site, reading the CMS over REST) and
`packages/shared` (generated Payload types and cross-app constants). Both apps
deploy to Vercel on the Hobby plan (one build at a time, 100 deploys a day),
with Neon Postgres in Singapore and Vercel Blob for media.

## Commands (repo root)

```bash
bun run dev:cms                            # localhost:3000 (/admin)
bun run dev:web                            # localhost:4321
bun run lint                               # Biome (cms) + tsc with the Astro content mapper (web)
bun run typecheck                          # tsc --noEmit (cms)
bun run --filter @athena/web check         # astro sync && tsc --noEmit --runExternalCode
bun run --filter @athena/web test          # web unit tests (bun test)
bun run --filter @athena/cms test          # cms unit tests (bun test)
bun run --filter @athena/web test:e2e      # Playwright against E2E_BASE_URL (cases in docs/TESTING.md)
bun run generate:types                     # Payload types -> packages/shared
bun run generate:importmap                 # admin import map
```

The root `bun run test` is a no-op; use the filtered commands above.

## Before you call a change done

- Add or update a case in `docs/TESTING.md` for every behavior change, and run
  both web suites before pushing: direct pushes to `development` only run
  CodeQL, so nothing else catches a failure there.
- Run `bun run generate:importmap` after adding an admin component or upgrading
  any `@payloadcms/*` package, because component import paths move between
  versions. Restart the CMS dev server after changing `payload.config.ts`.
- Regenerate `packages/shared/src/payload-types.ts` with
  `bun run generate:types`; never edit it by hand, the next generation
  overwrites it.
- A new table or column (including making an existing field `localized: true`,
  which moves it to a `*_locales` table) needs idempotent manual SQL on
  production and on the preview Neon branch, because schema push is off there.
  Record it in `docs/UPGRADE_NOTES.md` (procedure: `docs/DATABASE.md`).

## Rules that are easy to break

### Runtime and build

- Don't add `engines.node` to an app `package.json`: it overrides
  `bunVersion` in `vercel.json` and silently puts that app's functions back on
  Node. To roll back to Node deliberately, remove `bunVersion` and the `--bun`
  flags and restore `engines.node: "24.x"`.
- Keep `@sentry/nextjs` at 11.12 or older (pinned 11.11.0). From 11.13 its
  `bun` export is picked by the Bun runtime but missing from the traced
  function files, so every CMS route answers 500 on Vercel (preview,
  2026-12-18). A build without `SENTRY_DSN` or a local `next start` does not
  show it.
- The CMS dev server runs under Node (`next dev` under Bun fails to resolve
  Turbopack's hashed externals); production builds run under Bun.
- In `apps/cms/config/next.config.mjs`, keep `withPayload(...)` and the browser
  alias for `payload/internal` in both `turbopack.resolveAlias` and
  `webpack()`: without it a `next build --webpack` fallback fails on `node:*`
  imports. Turbopack ignores `webpack()`, so any new client alias goes in both.
- Don't bring back `@astrojs/check`: it refuses TypeScript 7, and its Volar copy
  needs TypeScript 6 at the root. The web app type-checks `.astro` files
  through the `contentMappers` entry in its `tsconfig.json`.
- `apps/web` uses Astro's passthrough image service to keep sharp out of the
  server functions (26 MB to 7 MB each). Switch it back before using `<Image>`.
- Functions are pinned to `"regions": ["sin1"]` next to the database; Vercel's
  default `iad1` adds about 220 ms to every query.

### CMS and web contract

- `PREVIEW_SECRET` and `REVALIDATE_SECRET` must be identical in both
  deployments. Drift shows up only as silent 401s, because `invalidateWeb`
  logs and never throws.
- The invalidation endpoint is `/api/invalidate` (Astro skips
  underscore-prefixed routes); keep `apps/cms/src/utilities/invalidateWeb.ts`
  in sync with it.
- Pass `Astro.locals`, not `Astro.request`, to `getSite`, `getWork` and the nav
  helpers: their memos are keyed by `locals`, which is what lets a cache miss
  start the layout's CMS requests together.
- `/search` is one ISR page per language filtered in the browser, so never read
  `?q=` on the server. The AI modes call `/api/ai/*` from the browser on Enter
  only, never while typing or while the page is prerendered, because every call
  costs an embedding or a Claude request.
- Payload REST defaults to `limit=10` and drafts need auth, so every fetch in
  `apps/web/src/lib/cms.ts` sets `depth` and `limit` and authenticates draft
  reads.
- Content is localized (`en` default, `ja`, `zh`): pass `locale` and
  `fallback-locale=en` on every CMS fetch, and keep `/ja` and `/zh` links with
  `localizePath` (`apps/web/src/lib/i18n.ts`).
- Build section paths from `ROUTES` in `packages/shared/src/constants.ts`,
  never as string literals, so a rename moves every link. The E2E specs in
  `apps/web/e2e/` spell public URLs out on purpose, so a change to `ROUTES` that
  moves a public URL fails them; old paths need a redirect in `middleware.ts`.
- A URL from the CMS, GitHub or a query string becomes an `href` or a redirect
  only through `safeHref`, `httpUrl` or `isLocalPath`
  (`apps/web/src/lib/safe-url.ts`), because those values are not ours.
- Before protecting athena-cms Production with Vercel Deployment Protection,
  set `CMS_PROTECTION_BYPASS` on athena-web Production; otherwise the CMS
  redirects `/api/*` to Vercel SSO and every web page answers 500.

### Code and Payload conventions

- Import anything outside the file's own folder through `@/` (both apps);
  `./` is for the same folder. Exceptions: the files Payload generates under
  `apps/cms/src/app/(payload)/` (kept as generated) and imports of files
  outside `src/`, such as `../sentry.server.config`.
- Use `authenticatedOrPublished` for public read and `isEditor` for writes
  (and on every `users` rule); globals set `update: isEditor`. The `service`
  role behind the web app's API key may only read, drafts included.
  `src/access/isEditor.test.ts` checks every collection and global.
- CMS lint is Biome, not ESLint (typescript-eslint has no TypeScript 7
  support). Suppress with `// biome-ignore lint/<group>/<rule>: reason`.
- Admin UI has to survive Payload 4.0: stable admin APIs only, our components
  styled with `tw:`-prefixed daisyUI classes inside `.whoa-ui`. Rules and the
  1440/390/320px light and dark check are in `docs/ADMIN.md`.
- Web UI, CSS and client JS follow `docs/BASELINE.md` (Baseline target,
  themes via `data-theme`, motion) and the checklist in `ACCESSIBILITY.md`.
  When a change fixes or adds a barrier listed there, update its Known
  limitations table in the same change.

## Infrastructure

- Vercel projects, domains, the env vars the apps own and the Cloudflare AI
  Gateway are Terraform in `infra/terraform/`. Change them there, not in the
  dashboard, or the next `terraform apply` reverts it. Settings in
  `apps/*/vercel.json` stay there. No credential goes to git; secret values come
  from the git-ignored `secrets.auto.tfvars`.
- `git.deploymentEnabled` in each `vercel.json` is a whitelist (`"**": false`
  plus `main` and `preview`). Unlisted branches default to deploying, which
  burns Hobby's single build slot on every agent branch.
- Env vars: `apps/cms/.env.example` and `apps/web/.env.example`, with meanings
  in `docs/API.md` section 5 and `docs/DEPLOYMENT.md`.

## Git workflow

`development` -> `preview` -> `main` (Production). `main` only takes a PR from
`preview` (`bun run deploy:production`); details in
`docs/DEVELOPMENT_WORKFLOW.md`.

- Before promoting a code change, bump the root `package.json` `version` and
  add a `CHANGELOG.md` section on `development` (`docs/VERSIONING.md`); a push to
  `main` tags and releases from that section. Content edits never bump it.
- CodeRabbit reviews PRs from `.coderabbit.yaml`. When a rule in this file
  changes, update the matching `path_instructions` entry there too, or the
  review keeps enforcing the old rule.

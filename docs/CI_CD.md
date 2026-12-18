# CI/CD Pipeline

Athena ships through two cooperating mechanisms across **two Vercel projects**
(`apps/cms` and `apps/web`) built from one monorepo:

1. **Vercel Git integration** (deploys) — each project auto-builds and deploys its
   workspace on pushes to `preview` and `main`.
2. **GitHub Actions** (quality gate) — runs lint + type check. It does **not**
   deploy.

## Trigger Matrix

GitHub Actions (`.github/workflows/deployment.yml`) triggers on:

| Event | Runs Lint & Type Check? | Vercel deploy? |
|---|---|---|
| Push to `development` | ❌ (no GH Actions trigger) | ❌ None |
| Push to `preview` | ✅ | ✅ Preview (both apps) |
| Push to `main` | ✅ | ✅ Production (both apps) |
| PR `preview` → `main` | ✅ | ✅ Preview (source branch `preview` is enabled) |
| PR targeting `main` from other branches | ✅ | ❌ None (feature/`cursor/*` sources are disabled) |

> The workflow listens on `push: [main, preview]` and `pull_request: [main]`.
> Plain pushes to `development` do not start the GH Actions job; promote to
> `preview` (e.g. `bun run deploy:preview`) to exercise CI.

## CI/CD Flow

```mermaid
graph TB
    Dev[Developer] -->|git push| DevBranch[development branch]
    DevBranch -->|merge / deploy:preview| PreviewBranch[preview branch]
    PreviewBranch -->|PR + merge| MainBranch[main branch]

    PreviewBranch -->|push| GHA[GitHub Actions: Lint & Type Check]
    MainBranch -->|push / PR| GHA

    PreviewBranch -->|Vercel Git integration| VercelPreview[Vercel Preview]
    MainBranch -->|Vercel Git integration| VercelProd[Vercel Production]

    VercelPreview --> CMSPrev[athena-cms preview]
    VercelPreview --> WebPrev[athena-web preview]
    VercelProd --> CMSProd[athena-cms production]
    VercelProd --> WebProd[athena-web production]

    style PreviewBranch fill:#fff4e1
    style MainBranch fill:#ffe1e1
    style VercelPreview fill:#e1ffe1
    style VercelProd fill:#ffe1e1
```

## GitHub Actions Job

`.github/workflows/deployment.yml` defines a single **`lint`** job:

```yaml
on:
  push:
    branches: [main, preview]
  pull_request:
    branches: [main]

jobs:
  lint:                              # "Lint and Type Check"
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7   # node-version: 24.22.1
      - uses: oven-sh/setup-bun@v2    # bun-version: 1.4.4
      - run: bun install --frozen-lockfile
      - run: bun run lint             # Biome (cms) + tsc with the Astro content mapper (web)
      - run: bun run typecheck        # tsc --noEmit (cms, TypeScript 7.1)
      - run: bun run generate:types   # regenerate Payload types
```

- **`bun run lint`** fans out across workspaces: Biome in `apps/cms`, and in
  `apps/web` `astro sync` plus `tsc --noEmit --runExternalCode` with the Astro
  content mapper (which type-checks the web app, `.astro` files included).
- **`bun run typecheck`** runs `tsc --noEmit` in `apps/cms`.
- **`bun run generate:types`** regenerates `packages/shared/src/payload-types.ts`
  (a config error here fails CI).
- Deployment jobs (`deploy-preview` / `deploy-production`) remain **commented
  out** — deploys are handled by Vercel's Git integration, so the
  `VERCEL_TOKEN` / `VERCEL_ORG_ID` / `VERCEL_PROJECT_ID` secrets are not required.

## AI Code Review (CodeRabbit)

The [CodeRabbit](https://coderabbit.ai) GitHub App reviews pull requests in
English, configured by `.coderabbit.yaml` at the repo root.

- **Which PRs**: PRs to `main` (the default branch), plus PRs to `development`
  (Dependabot opens its PRs there) and `preview`. Draft PRs and titles
  containing `WIP` or `[skip review]` are skipped.
- **Check**: each review shows up as a `CodeRabbit` check run. A review that
  errors out reports as failed (`fail_commit_status: true`), so the check can
  be made required on `main` alongside "Lint and Type Check".
- **Skipped paths**: generated files (`payload-types.ts`, `importMap.js`),
  migration JSON snapshots, and `bun.lock`.
- **Review rules**: `path_instructions` in `.coderabbit.yaml` encode the
  load-bearing rules from AGENTS.md (strict TS, Payload access patterns,
  `next.config.mjs` aliases, the CMS⇄web contract, the `vercel.json`
  whitelist). CodeRabbit also reads `AGENTS.md` as coding guidelines.
- **Commands**: comment `@coderabbitai review` to re-run, `@coderabbitai pause`
  / `resume` to toggle auto-review on a PR.

The app itself is installed once per repository at
<https://github.com/apps/coderabbitai>; without it, the config file does nothing.

## Release Workflow

`.github/workflows/release.yml` runs on every push to `main`. It reads the root
`package.json` `version`, and when the tag `vX.Y.Z` does not exist yet it
creates the tag on the merge commit and a GitHub Release whose notes are that
version's `CHANGELOG.md` section (the job fails if the section is missing).
When the version was not bumped it does nothing. Rules: `docs/VERSIONING.md`.

## Warm-cache Workflow

`.github/workflows/warm-cache.yml` runs when Vercel reports a successful
athena-web deployment (`deployment_status`). `scripts/warm-cache.sh` requests
every sitemap URL, the feeds, the search index and `/search` once on the
production or preview domain (repository variables `PRODUCTION_WEB_URL` /
`PREVIEW_WEB_URL`), so the first visitor gets a cached page. The preview
domain is behind Vercel Authentication: add the athena-web Protection Bypass
for Automation secret as the repository secret
`VERCEL_AUTOMATION_BYPASS_SECRET`, or the run ends with a "Cache not warmed"
warning. The secret is only ever sent to the given domain.

## Build Configuration (Vercel)

Each app has a `vercel.json` (Vercel reads it from the project's Root Directory).
`git.deploymentEnabled` allows **only** `main` and `preview` (`"**": false`, then
those two `true`). Feature/`cursor/*` source branches do not create Vercel
Preview deployments — required on Hobby (1 concurrent build). A release PR
from `preview` to `main` still can, because `preview` is enabled. Two projects, one
repo, split by **Root Directory**:

| Project | Root Directory | Build Command | Install Command |
|---|---|---|---|
| `athena-cms` | `apps/cms` | `bun run build` (set in `vercel.json`) → `next build` (Turbopack) | `bun install --frozen-lockfile` |
| `athena-web` | `apps/web` | `bun run build` → `astro build` | `bun install --frozen-lockfile` |

- **Function runtime**: Bun 1.4 (`"bunVersion": "1.4.x"` in each `vercel.json`; Vercel's Bun runtime is in beta). Builds run under Bun too (`bun --bun next build`, `bun --bun astro build`). The app `package.json` files must not set `engines.node`, which would override `bunVersion`.
- **Node.js**: 24 LTS (pinned to `24.22.1` via `.nvmrc`; the Vercel projects' Node setting is 24.x) for tooling and CI
- **Package manager**: Bun `1.4.4`
- The CMS builds with Turbopack. A client-side alias must live in
  `turbopack.resolveAlias` (the `webpack()` callback is ignored). See
  [AGENTS.md → Build Configuration](../AGENTS.md#build-configuration-appscmsconfignextconfigmjs).

Full project setup: [DEPLOYMENT.md](./DEPLOYMENT.md).

## Environment Variables

Set per Vercel project (CMS vs web) and per environment (Preview / Production).
The CMS↔web shared secrets (`PREVIEW_SECRET`, `REVALIDATE_SECRET`) must be
identical across both projects. See
[DEPLOYMENT.md → Environment Variables](./DEPLOYMENT.md#environment-variables).

## Monitoring Deployment Status

1. **GitHub Actions** — repo "Actions" tab → "Lint and Type Check".
   The `CodeRabbit` check on each PR links to its review.
2. **Vercel** — each project's dashboard for build/deploy logs.
3. **Sentry** — runtime errors and performance.

## Troubleshooting

### Deployment not executing

- Check each Vercel project's *Settings → Git* connection and **Root Directory**.
- Confirm the branch is one Vercel deploys (`preview` / `main`).

### Build errors

```bash
bun run build:cms        # reproduce the CMS build
bun run build:web        # reproduce the Astro build
bun install --frozen-lockfile
```

Then review the failing project's Vercel build logs.

## Summary

1. **Development** — work on `development`; no deploy, no GH Actions run.
2. **Preview** — push `preview` (e.g. `bun run deploy:preview`); GH Actions
   lint/type-check + Vercel deploys both apps to Preview.
3. **Production** — PR `preview → main`; on merge Vercel deploys both apps to
   Production.

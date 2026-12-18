# Content Model

The CMS schema: collections, globals, blocks, reusable fields, access rules and
hooks. Source of truth is `apps/cms/src/payload.config.ts` and the files it
imports; the TypeScript view of the same schema is
`packages/shared/src/payload-types.ts` (generated, never hand-edited).

> **Related**: [Architecture](./ARCHITECTURE.md) · [API Reference](./API.md) ·
> [Database](./DATABASE.md)

## 1. Overview

```mermaid
erDiagram
    PAGES ||--o{ MEDIA : "hero.media, meta.image"
    PAGES ||--o{ FORMS : "Form block"
    PAGES ||--o{ POSTS : "Archive block"
    POSTS ||--o{ MEDIA : "heroImage, meta.image"
    POSTS }o--o{ CATEGORIES : categories
    POSTS }o--o{ POSTS : relatedPosts
    POSTS }o--o{ USERS : authors
    CATEGORIES ||--o{ CATEGORIES : "parent (nested docs)"
    FORMS ||--o{ FORM_SUBMISSIONS : submissions
    SEARCH }o--|| POSTS : "doc (synced)"
    REDIRECTS }o--o| PAGES : "to.reference"
    REDIRECTS }o--o| POSTS : "to.reference"
    HEADER ||--o{ PAGES : "navItems links"
    FOOTER ||--o{ PAGES : "navItems links"
```

| Slug | Kind | Defined in | Drafts | Public read |
|---|---|---|---|---|
| `pages` | Collection | `collections/Pages/index.ts` | Yes (autosave 100 ms, scheduled publish, 50 versions) | Published only |
| `posts` | Collection | `collections/Posts/index.ts` | Yes (same) | Published only |
| `media` | Collection (upload) | `collections/Media.ts` | No | Yes |
| `categories` | Collection | `collections/Categories.ts` | No | Yes |
| `users` | Collection (auth) | `collections/Users/index.ts` | No | No |
| `redirects` | Collection (plugin) | `plugins/index.ts` → Redirects plugin | No | Yes (plugin default) |
| `forms` | Collection (plugin) | Form Builder plugin | No | Yes (plugin default) |
| `form-submissions` | Collection (plugin) | Form Builder plugin | No | Create only |
| `search` | Collection (plugin) | Search plugin | No | Yes (plugin default) |
| `header` | Global | `Header/config.ts` | No | Yes |
| `footer` | Global | `Footer/config.ts` | No | Yes |

Payload also maintains internal tables (`payload_migrations`,
`payload_preferences`, `payload_locked_documents`, `payload_jobs`,
`payload_kv`, `users_sessions`, version tables `_pages_v` / `_posts_v`).

## 2. Access Control

Defined in `apps/cms/src/access/`:

| Function | Rule |
|---|---|
| `anyone` | Always `true`. |
| `isEditor` | `true` when the user's `role` is `editor` (not for the `service` role or anonymous callers). |
| `authenticatedOrPublished` | `true` for logged-in users (both roles); otherwise a query constraint `_status = 'published'`. |

| Collection | create | read | update | delete |
|---|---|---|---|---|
| pages, posts | isEditor | authenticatedOrPublished | isEditor | isEditor |
| media, categories | isEditor | anyone | isEditor | isEditor |
| projects | isEditor | logged-in users: all; visitors: entries without `hidden` | isEditor | isEditor |
| users | isEditor | isEditor | isEditor | isEditor (also `admin`, `unlock`) |
| redirects, forms | isEditor | anyone | isEditor | isEditor |
| form-submissions | anyone | isEditor | nobody | isEditor |
| search | nobody (synced by hooks) | anyone | isEditor | isEditor |
| site, stack, about, header, footer | n/a | anyone | isEditor | n/a |

Users have a `role`: `editor` (the default; full rights, including other
users and the admin panel) or `service`. The `web-frontend` service account
has the `service` role: its API key reads drafts and the other content a
logged-in user can read, except users and form submissions (editor-only), and
cannot open the admin, write content or manage users.
The `/api/translate` and `/api/ai/reindex` routes, running, queueing or
cancelling jobs, changing document locks and the scheduler's
`payload-jobs-stats` global are editor-only as well. The first user is
always an editor, and the last editor can be neither demoted nor deleted
(a bulk delete then skips editors, so their admin preferences stay too).
The seed updates its demo author in place rather than deleting it.

## 3. Collections

### 3.1 Pages (`pages`)

Block-based landing pages served at `/{slug}`; the page with slug `home` is
served at `/`.

| Field | Type | Notes |
|---|---|---|
| `title` | text, required | Admin title. |
| `hero` | group | See [Hero](#5-hero). Tab "Hero". |
| `layout` | blocks, required | `cta`, `content`, `mediaBlock`, `archive`, `formBlock`. Tab "Content". |
| `meta.title` / `meta.description` / `meta.image` | SEO plugin fields | Tab "SEO". `meta.image` → `media`. |
| `publishedAt` | date | Set to now by `populatePublishedAt` when missing. |
| `slug` / `slugLock` | text (indexed) / checkbox | See [Slug](#61-slug). |

- `defaultPopulate`: `title`, `slug` (what other documents get when they
  reference a page).
- Hooks: `beforeChange: populatePublishedAt`, `afterChange: revalidatePage`,
  `afterDelete: revalidateDelete`.

### 3.2 Posts (`posts`)

Blog articles served at `/notes/{slug}`.

| Field | Type | Notes |
|---|---|---|
| `title` | text, required | |
| `heroImage` | upload → media | |
| `content` | richText, required | Lexical with H1–H4, horizontal rule, toolbars, and inline blocks `banner`, `code`, `mediaBlock`. |
| `relatedPosts` | relationship → posts, many | Excludes itself. |
| `categories` | relationship → categories, many | |
| `meta.*` | SEO plugin fields | |
| `publishedAt` | date (day and time) | Set to now on publish when empty. |
| `authors` | relationship → users, many | |
| `populatedAuthors` | array `{ id, name }` | Hidden, read-only; filled by `populateAuthors` after read so author names are public without exposing `users`. |
| `slug` / `slugLock` | | |

- `defaultPopulate`: `title`, `slug`, `categories`, `meta.image`,
  `meta.description`.
- Hooks: `afterChange: revalidatePost`, `afterRead: populateAuthors`,
  `afterDelete: revalidateDelete`.

### 3.3 Media (`media`)

| Field | Type |
|---|---|
| `alt` | text (optional) |
| `caption` | richText |

Upload settings: focal point enabled, admin thumbnail `thumbnail`, files stored
in Vercel Blob. Renditions (also listed in `IMAGE_SIZES`):

| Name | Size |
|---|---|
| `thumbnail` | 300 w |
| `square` | 500 × 500 |
| `small` | 600 w |
| `medium` | 900 w |
| `large` | 1400 w |
| `xlarge` | 1920 w |
| `og` | 1200 × 630, center crop |

### 3.4 Categories (`categories`)

`title` (required) plus slug. The Nested Docs plugin adds `parent` and
`breadcrumbs`, with URLs built by joining ancestor slugs.

### 3.5 Users (`users`)

Auth collection with `useAPIKey: true` and the custom fields `name` and
`role` (`editor` | `service`, required, default `editor`, in the JWT).
Timestamps on. Create or rotate the web service account with
`apps/cms/src/scripts/create-web-service-account.ts`.

### 3.5a Work (`projects`)

Repositories shown on the public site at `/builds` (and pinned ones on the home
page), one entry per public GitHub repository. Nothing is imported
automatically: only repositories added here appear, and **Hidden** takes one
off the site without deleting it (visitors' reads filter it out).

| Field | Notes |
|---|---|
| `repo` | Required, unique, `owner/name` (a pasted `https://github.com/` prefix is stripped). |
| `title`, `liveUrl` | Optional; default to the repository name and homepage. |
| `description`, `brief`, `notes` | Localized. One-line summary (filled from GitHub on first save), what the author set out to build (shown as the user's message of the thread), and the write-up (shown as the reply). The Translate button fills `ja`/`zh`. |
| `status` | `auto` (default), `waiting`, `working`, `idle`, `done`. Shown as Waiting on you / Working / Idle / Resolved, in that order. Auto: pushed in the last 30 days = working, archived = done, else idle; `waiting` ("try it / feedback wanted") is only set by hand. |
| `privateRepo` | "Private on GitHub": GitHub is never asked; the entry is shown only with a `liveUrl`, from the CMS text (no source link, commits or languages), and visitors' reads omit `repo` and `github`. Auto status = Resolved. |
| `order`, `pinned`, `hidden` | Home page selection and order; `hidden` keeps the entry off the site. |
| `slug` | Read-only, from the repository name: `/builds/<slug>`. |
| `github`, `syncedAt`, `syncError` | Read-only snapshot from GitHub (languages, topics, stars, latest release, last 5 commits, commit count, open pull requests, custom social preview image, activity) and sync state. |

The snapshot is fetched on save when the entry is new or its repository
changed, and refreshed by the `syncGitHub` job every 6 hours
(`apps/cms/src/github/sync.ts`, one GraphQL request for all entries; needs
`GITHUB_TOKEN`). A document is only written, and the web cache only
invalidated, when its snapshot changed. Private or missing repositories get a
`syncError` and stay off the site. The web app never calls GitHub.

### 3.6 Plugin collections

| Plugin | Collection | Configuration in Athena |
|---|---|---|
| Redirects | `redirects` (`from`, `to.type`, `to.reference`, `to.url`) | Applies to pages and posts. `afterChange: revalidateRedirects` sends the `redirects` tag. |
| Form Builder | `forms`, `form-submissions` | Payment field disabled. `confirmationMessage` uses Lexical with H1–H4. |
| Search | `search` | Indexes `posts`. `beforeSync` copies `slug`, `meta` (title falls back to the post title) and `categories` (`{ relationTo, categoryID, title }`). Extra fields come from `search/fieldOverrides.ts`. |
| SEO | (fields only) | `generateTitle` → `"{title} \| Payload Website Template"`; `generateURL` → `${CMS_URL}/{slug}`. |
| Nested Docs | (fields only) | `categories`. |

## 3.7 Localization

`payload.config.ts` enables `localization` with `en` (default), `ja` and `zh`
and English fallback. Localized fields: post/page `title`, post `content`,
page `layout` and hero, SEO meta title/description, category `title`, nav
link labels, form-builder labels, search entries and the `site` texts above.
Slugs are shared by all languages and follow the English title.

Editors write in English, then press **Translate** (post/page sidebar, English
only). Claude translates the English draft and saves `ja`/`zh` as drafts;
review each language and publish. See `src/translation/`.

## 4. Globals

`site` holds what the public site shows about you (`Site/config.ts`):

| Field | Type | Used for |
|---|---|---|
| `siteName` | text, required, default `whoa.me` | Header brand, page titles, RSS title |
| `authorName` | text | Home heading, copyright line |
| `defaultView` | select `cli` / `modern` (shown as ADE), default `cli` | Look shown until the visitor picks one |
| `welcome` | text, localized, default `Welcome to whoa.me` | First line of the home intro box |
| `intro` | textarea, localized | Sentence(s) under the name on the home page |
| `tagline` | text, localized | Home page title after the site name (`whoa.me — <tagline>`); empty = site name only |
| `description` | textarea, localized | Home meta description, default for pages without their own, RSS description (empty = intro, then welcome) |
| `ogImage` | upload → `media` | Default share image for pages without their own; empty = built-in `/og.png` |
| `socialLinks` | array (max 8) of `label`, `url` | Links in the home intro box |
| `projects` | array (max 12) of `name`, `url`, `description` (localized) | "Things I built" list on the home page |
| `picks` | array (max 6) of `url` (required, stored as `https://x.com/<handle>/status/<id>`), `note` (localized), `text`, `authorName`, `authorHandle`, `postedAt` (day), `lang` | "Picks from X" cards on the home page. On save, a new pick, a changed link or an empty text is filled from X's oEmbed endpoint; edited text is kept |
| `github.username` | text (a GitHub username) | Contribution graph on the home page; empty = no graph |
| `github.contributions` | json, hidden, filled by the CMS | The last year: `login`, `total`, `start` (first day, a Sunday), `counts` and `levels` (0–4) per day |
| `github.syncedAt`, `github.syncError` | date / text, read-only | When the calendar was last read, and the last error (shown under the field) |
| `banner.style` | select `fetch` / `off`, default `fetch` | CLI view: Hoo the owl + details, or the plain intro box |
| `banner.mascot` | checkbox, default on | Show Hoo in the CLI banner |
| `banner.tips` | array (max 12) of `text` (localized) | Lines Hoo says when woken, in order; empty = built-in |

Hooks: `beforeChange` fills the X picks (`Site/hooks/fillXPicks.ts`, `x/oembed.ts`; a pick X cannot read and that has no text rejects the save with a message) and reads the GitHub calendar when the username is new or changed (`github/contributions.ts`; a failure is stored in `syncError` and does not block the save); `afterChange` invalidates `/` and `/posts` with the `global_site` tag.

`stack` lists the tools shown on `/stacks` (`Stack/config.ts`). The page answers 404, and the sitemap leaves it out, until at least one tool exists.

| Field | Type | Used for |
|---|---|---|
| `intro` | text, localized | Line under the title and the page's meta description; empty = built-in line |
| `groups` | array (max 12) of `title` (required, localized), `description` (localized), `items` | Sections of the page, in order |
| `groups.items` | array (max 40) of `name` (required, not localized), `url` (http(s)), `note` (localized), `since` (year), `status` (`current` / `trying` / `former`, default `current`), `icon` (upload → `media`) | One row per tool. `trying` adds a small label; `former` tools of every group are folded together at the end of the page |

Hooks: `beforeChange` fills the `icon` of each item that has a link but no icon (`Stack/hooks/fillStackIcons.ts`, `Stack/favicon.ts`): the site's own declared icon (SVG, then the largest PNG/WebP, then apple-touch-icon; `.ico` skipped), else Google's favicon service, converted with sharp to a 64×64 PNG and stored once per host in Media as `favicon-<host>.png` (outside the save's transaction). Only public http(s) hosts are fetched, redirects are re-checked, pages are capped at 1 MB and images at 512 KB, 8 s each. A hand-picked icon is kept; changing the link to another site replaces an icon that was fetched for the old site. No readable icon is not an error: the web app shows the name's initials. `afterChange` invalidates `/stack` with the `global_stack` and `sitemap` tags.

`about` is the profile shown on `/about` (`About/config.ts`). The page answers 404, and the sitemap leaves it out, until `lead` or `body` has text.

| Field | Type | Used for |
|---|---|---|
| `heading` | text, localized | The page's `h1`; empty = "About" |
| `lead` | textarea, localized | Opening paragraph and the page's meta description |
| `portrait` | upload → `media` | Optional picture beside the lead (its `alt` is read aloud) |
| `portraitCaption` | text, localized | Line under the portrait |
| `body` | richText (Lexical: paragraphs, H2/H3, lists, quotes, rules, links), localized | The story below the lead |

Hooks: `afterChange` invalidates `/about` with the `global_about` and `sitemap` tags.

`header` and `footer` share the same shape:

| Field | Type |
|---|---|
| `navItems` | array (max 6) of `link` (no appearance option) |

Hooks: `afterChange` sends the `global_header` / `global_footer` tag.

## 5. Hero

`hero` is a group used by Pages (`heros/config.ts`):

| Field | Type | Notes |
|---|---|---|
| `type` | select, required | `none`, `highImpact`, `mediumImpact`, `lowImpact` (default). |
| `richText` | richText | H1–H4. |
| `links` | linkGroup, max 2 | |
| `media` | upload → media, required | Shown only for high and medium impact. |

Posts use a fixed `PostHero` built from the post's title, categories, authors,
date and `heroImage`.

## 6. Reusable Fields

### 6.1 Slug

`fields/slug` returns `slug` (indexed text) and `slugLock` (hidden checkbox,
default `true`). While locked, the slug is derived from `title` by
`formatSlug` (lowercase, spaces → `-`, non-word characters removed). The
`beforeValidate` hook also formats slugs written through the API.

### 6.2 Link

`fields/link.ts` produces a `link` group:

| Field | Notes |
|---|---|
| `type` | `reference` (default) or `custom` |
| `newTab` | checkbox |
| `reference` | relationship → pages or posts (when `type = reference`) |
| `url` | text (when `type = custom`) |
| `label` | text, required (unless `disableLabel`) |
| `appearance` | `default` or `outline` (unless `appearances: false`) |

Resolution (both apps): a page reference becomes `/{slug}`, a post reference
`/notes/{slug}`, a custom link its `url`.

`fields/linkGroup.ts` wraps `link` in an array named `links`.

## 7. Blocks

Layout blocks (Pages `layout`):

| Slug | Interface | Fields |
|---|---|---|
| `cta` | `CallToActionBlock` | `richText`, `links` (max 2, default/outline). |
| `content` | `ContentBlock` | `columns[]`: `size` (`oneThird` default, `half`, `twoThirds`, `full`), `richText`, `enableLink`, `link`. |
| `mediaBlock` | `MediaBlock` | `media` (required). |
| `archive` | `ArchiveBlock` | `introContent`, `populateBy` (`collection` default / `selection`), `relationTo` (`posts`), `categories`, `limit` (field default 10; renderers fall back to 3 when empty), `selectedDocs`. |
| `formBlock` | `FormBlock` | `form` (required → forms), `enableIntro`, `introContent`. |

Rich-text blocks (Posts `content`):

| Slug | Interface | Fields |
|---|---|---|
| `banner` | `BannerBlock` | `style` (`info` default, `warning`, `error`, `success`), `content` (required). |
| `code` | `CodeBlock` | `language` (`typescript` default, `javascript`, `css`), `code` (required). |
| `mediaBlock` | `MediaBlock` | as above. |

Each block's schema lives in `apps/cms/src/blocks/*/config.ts`; it renders in
`apps/web/src/components/blocks/` or, for rich-text blocks, through an HTML
converter in `apps/web/src/lib/richtext.ts`. Adding a block means touching
both apps, plus `bun run generate:types`.

## 8. Hooks Summary

| Hook | Where | Effect |
|---|---|---|
| `populatePublishedAt` | Pages `beforeChange` | Sets `publishedAt` to now if missing. |
| `publishedAt` field hook | Posts | Sets `publishedAt` to now when publishing without a date. |
| `populateAuthors` | Posts `afterRead` | Fills `populatedAuthors` with `{ id, name }`. |
| `revalidatePage` / `revalidateDelete` | Pages | Invalidates `/` or `/{slug}` (old path too on unpublish) with tags `pages`, `sitemap`. |
| `revalidatePost` / `revalidateDelete` | Posts | Invalidates `/notes/{slug}` and `/notes` with tags `posts`, `sitemap`. |
| `fillFromGitHub` | Projects `beforeChange` | Normalizes `repo`, sets `slug`, fetches the GitHub snapshot for new or re-pointed entries. |
| `revalidateProject` / delete | Projects | Invalidates `/`, `/builds`, `/builds/{slug}` (old slug too) with tag `projects`. |
| `revalidateSite` | Global | Paths `/`, `/notes`; tag `global_site`. |
| `fillStackIcons` | Stack `beforeChange` | Fetches a favicon into Media for items with a link and no icon. |
| `revalidateStack` | Global | Path `/stacks`; tags `global_stack`, `sitemap`. |
| `revalidateAbout` | Global | Path `/about`; tags `global_about`, `sitemap`. |
| `revalidateHeader` / `revalidateFooter` | Globals | Tag `global_header` / `global_footer`. |
| `revalidateRedirects` | Redirects | Tag `redirects`. |
| `formatSlugHook` | slug field | Formats slug before validation. |
| `beforeSyncWithSearch` | Search plugin | Shapes search documents. |

## 9. Changing the Schema

1. Edit the collection, global or block config in `apps/cms/src`.
2. Run `bun run generate:types` (updates `packages/shared`).
3. If admin components were added, run `bun run generate:importmap`.
4. Update the Astro rendering in `apps/web` if the field is shown publicly.
5. Plan the database change. See [DATABASE.md](./DATABASE.md): production does
   not auto-push schema, so the SQL must be applied before or with the deploy.

# Changelog

All notable changes to the site are listed here. The version rules are in
[`docs/VERSIONING.md`](docs/VERSIONING.md); the release workflow publishes the
section of each new version as a GitHub Release.

## [1.9.0] - 2026-12-18

### Security

- CMS users have a role, `editor` or `service`. The web app's
  `web-frontend` service account (its API key is `PAYLOAD_API_KEY` on
  athena-web) gets `service`: it still reads drafts for preview, but can no
  longer open the admin, create, edit or delete users, or change any
  content, global, redirect, form, job, document lock or the AI index.
  Before, any logged-in user, that key included, could do all of it, so a
  leaked key meant a new admin login. Every other existing user becomes an editor.
  The first user is always an editor, and the last editor can be neither
  demoted nor deleted, so the admin cannot be locked out (a bulk delete
  skips that editor and keeps their admin preferences; the seed updates its
  demo author in place, so reseeding works when that is the only editor).
  Needs `docs/sql/2026-11-25-user-roles.sql` before the CMS deploys.

### Fixed

- `create-web-service-account.ts` did nothing under `payload run` (the
  command exited before the script's async work started); it now creates or
  rotates the account, and sets its `service` role.

## [1.8.3] - 2026-12-18

### Security

- A CMS Redirects entry only sends visitors to a path on this site. An entry
  whose custom URL points elsewhere (`https://…`, `//host`) is ignored, so a
  CMS account can no longer turn an old link on the site into a redirect to
  another website.
- Search by meaning and Ask AI count each visitor in the shared Runtime
  Cache instead of one server instance's memory, and one visitor (an IPv4
  address or an IPv6 /64) may use at most a tenth of the day's AI budget, so
  one client can no longer use it up for everyone. Requests to `/api/ai/*`
  that do not come from a page of this site (no `Origin` and no
  `Sec-Fetch-Site: same-origin`, as with curl) are refused.
- The Stack favicon fetch connects only to the addresses it has just checked
  as public. It used to look the host up again when connecting, so a DNS
  server that changes its answer (DNS rebinding) could point the request at
  an internal address.

### Changed

- Dependency updates: Payload 3.96, Next.js 16.5.1, Astro 7.5 with
  `@astrojs/vercel` 12, Tailwind CSS 4.3.5 with daisyUI 5.8.3,
  the Anthropic SDK 1.22, Biome 2.6.11, Playwright 1.66 and smaller patches.
  No schema change (checked against Payload 3.93 on an empty database).
  Sentry stays on 11.11: newer versions break the CMS on Vercel's Bun
  runtime.

## [1.8.2] - 2026-12-18

### Changed

- TypeScript 7.1 for the whole repository (the web app was still on 6). The
  web app's type check now runs TypeScript itself with Astro's content
  mapper instead of `astro check`, and takes about a second instead of ten.
  Nothing changes on the site.

## [1.8.1] - 2026-11-24

### Added

- An accessibility statement, `ACCESSIBILITY.md`, which GitHub shows as the
  repository's Accessibility tab: the WCAG 2.2 AA target (not a claim of
  conformance), what the site does for keyboard, motion, themes, zoom and
  languages today, the browsers it supports and what has not been tested
  yet, the known barriers with their workarounds, how to report a barrier
  and what happens next, and the checks expected from contributors and
  coding agents.
- An "Accessibility barrier" issue form, which files reports with the
  `accessibility` label and asks only what went wrong (page, setup and
  screenshots are optional).

## [1.8.0] - 2026-11-22

### Added

- Tables in rich text: notes, the Content block of pages and the About
  story can hold tables (Payload's table feature: the toolbar's + menu or
  `/table`, then the cell menu for rows, columns, merged cells, header rows
  and columns, row striping and a frozen first column). On the site a table
  follows the theme in both views, and a table wider than the text column
  scrolls sideways inside its own box (also with the keyboard), so phones
  never scroll the whole page. Column widths and cell colors set in the
  editor are not used on the site.
- AI search reads tables as rows with their header, so a question about a
  value in a table finds it, and an excerpt cut from a long table still
  says what each column means (merged cells and very long cells too).
  Translate translates each cell.

## [1.7.1] - 2026-11-22

### Fixed

- The 6-hourly GitHub sync saved every build on every run, even when nothing
  had changed on GitHub (Postgres reorders the keys of the stored snapshot,
  so the comparison always saw a difference). Each save re-rendered the home
  page and /builds in every language and re-indexed the build for AI search.
  It now saves only the builds whose GitHub data changed.
- After a CMS change the site re-renders the changed pages one at a time per
  language (the three languages side by side) instead of all at once, and
  those re-renders reuse the CMS data the first page of each language read.
  One saved build used to send about 60
  requests to the CMS in the same second, each starting the CMS from cold,
  which used up most of the monthly Vercel Active CPU allowance.

## [1.7.0] - 2026-11-16

### Added

- The suggested questions (Site → "AI search: suggested questions") also
  show in the search box's menu on other pages and in the "/" popup while the
  box is empty. Picking one (click, or ↓ and Enter) opens it in Ask AI, where
  it is asked right away. None is picked by itself.

### Fixed

- Ask AI: a question sent with Enter or a suggested question leaves the
  search box and shows only on the prompt line above the answer, so it no
  longer looks unsent, also when the question on screen is asked again. If
  asking fails, the question goes back into the box.
- Ask AI: an answer that stops before it ends (a cut connection) shows the
  error and stops the spinner instead of waiting forever.

## [1.6.0] - 2026-11-16

### Added

- Claude can be reached through Cloudflare AI Gateway with the Anthropic key
  stored there (BYOK), so a spending limit can cap what Ask AI and the
  Translate button cost. Set `ANTHROPIC_BASE_URL` and `CF_AIG_TOKEN` on both
  apps instead of `ANTHROPIC_API_KEY`; without them nothing changes. Setup:
  `docs/AI_SEARCH.md`.

### Changed

- When Claude refuses for a rate or spending limit, Ask AI says the limit is
  reached instead of a generic error, and the Translate button answers 429.

## [1.5.0] - 2026-11-13

### Added

- Search by meaning: `/search` still narrows the notes by keyword as you
  type, and Enter now searches the whole site for what you mean, not only the
  words you typed: notes, /about, /builds, /stacks and other pages, best
  first, with the closest passage under each title. Enter in the search box
  on every page and in the "/" popup does the same.
- **Ask AI** tab on `/search`: answers a question from the site (the notes
  and the about, builds and stacks pages), in the page's language, with
  numbered citations that link to the pages it used.
  While you type in the search box or the "/" popup, an **Ask Hoo** row opens
  your question there.
- Suggested questions under Ask AI, set per language in the CMS (Site).
- Answers are kept and reused for the same question, or one meaning nearly
  the same, as long as the pages they came from have not changed, so common
  questions cost nothing after the first time; uncached questions are
  limited per visitor and per day.
- The answer model is chosen in the CMS (Site) and takes effect on save,
  no deploy.
- The CMS keeps an index of the text visitors can read (one pgvector table
  outside Payload's own, for notes, pages, builds, About and Stack), updated
  on publish. Needs `docs/sql/2026-11-15-ai.sql` and the `VOYAGE_API_KEY` /
  `ANTHROPIC_API_KEY` settings ([`docs/AI_SEARCH.md`](docs/AI_SEARCH.md));
  without them `/search` stays as it was.

### Changed

- The search boxes, the sidebar's search button and the home tips no longer
  say "Search notes": they say "Search", or "Search, or ask Hoo" where Ask
  AI is on, and an AI error now points to the keyword search that still works
  as you type, not to the old Keyword tab.

### Security

- Pages can no longer be shown in a frame by other sites (only the site
  itself and the CMS's Live Preview), and a link from another site to an AI
  question waits for Enter instead of asking it.
- A kept answer is reused for a reworded question only when it was written
  for one of the suggested questions; the daily AI limit refuses requests
  when it cannot count them.

## [1.4.0] - 2026-11-13

### Changed

- CMS admin redesigned in a Ghost-like style: cool greys, Inter, ink pill
  buttons, drafts in pink, a quiet floating sidebar, a big borderless title
  in the editor, and dark mode to match.
- The admin dashboard opens with your name, links to the site and a new
  note, draft / published / build counts, and the five latest notes.
- The Notes list shows each note as one row with its image (none, and no
  empty box, when it has no hero image, as in Ghost), title,
  author, how long ago it changed, and Draft or Published.
- The note and page editors show the title big and without a label, with
  a `Title` placeholder on a new one; other forms (Builds) keep a labelled
  title field.
- The sidebar is grouped into Content, Site, Forms and System; Posts are
  called Notes and Projects Builds, like the site's sections.
- The admin's own components use daisyUI (Tailwind with a `tw:` prefix),
  built so the move to Payload 4.0 only renames `custom.scss` and redoes
  its Payload 3 overrides ([`docs/ADMIN.md`](docs/ADMIN.md)).

### Removed

- The template's welcome box on the admin dashboard.

## [1.3.2] - 2026-11-13

### Changed

- CLI header on phones and tablets (below 768px): `[ade] [en] [dark]` sit
  on the right of the site name row, and the section links take the row
  below. The switches are a little tighter there so all three fit beside
  the name from 320px.

## [1.3.1] - 2026-11-13

### Fixed

- CLI header on phones: the switches `[ade] [en] [dark]` now wrap as one
  group onto their own row under the section links, instead of `[dark]`
  (or `[en] [dark]`) dropping onto a line of its own. Wider screens keep
  everything on one row.

## [1.3.0] - 2026-11-12

### Added

- `h` / `l` go to the previous / next section of the header nav (home,
  notes, builds, stacks, about), in both views. The Keys tab in `/status`,
  the shortcut hints and the home banner's "Tips for getting started" list
  them, with `j` / `k`.
- `g` then `h` goes to the home page (in the page's language) from anywhere
  on the site. It is listed in the same places.

### Fixed

- `j` / `k` now move through the tools on `/stacks`, including tools without
  a link, and through the home project list. The hints say "move through the
  list" instead of "move between notes".
- Typing in the `/status` panel's Config list no longer triggers page
  shortcuts (for example `t` toggling the theme while searching for it).

## [1.2.0] - 2026-11-12

### Added

- A **GitHub contribution graph** on the home page: the last year of
  contributions, one square per day in the site's accent, with the yearly
  total; the whole graph links to the profile. Set the GitHub username in the CMS under
  Globals → Site → GitHub contributions; the CMS reads the graph from GitHub
  when you save and every 6 hours after, and visitors load nothing from
  GitHub. On phones the graph shows the last 6 months (4 below 360 px).
- An **About** page (`/about`, `/ja/about`, `/zh/about`): a greeting, a short
  lead, an optional portrait with a caption, and the longer story in rich
  text, followed by the social links from Site. The CLI view prints it as
  `cat about.md`; the ADE view puts the lead and portrait in a card. Write
  it in the CMS under Globals → About; the page stays hidden until it has a
  lead or a story. Add an `/about` link to the Header nav to show it in the
  menu.

### Changed

- The three sections have new names and addresses: posts are **Notes** at
  `/notes`, projects are **Builds** at `/builds`, and the tools page is
  **Stacks** at `/stacks` (also under `/ja` and `/zh`). Headings, page
  titles, the CLI commands (`ls notes`, `ls ~/builds`, `stacks --tree`), the
  sitemap, RSS, `llms.txt` and the search index use the new names.
- Old addresses (`/posts/...`, `/work/...`, `/stack`, in every language)
  redirect permanently (308) to the new ones, with their query string, so
  existing links and search results keep working. A CMS redirect written for
  an old address still takes precedence, also when it is reached through
  its new address (a CMS link typed with the old path). Header links saved in the CMS with
  an old path point at the new page directly. RSS items keep their old IDs,
  so feed readers do not list every post again.

## [1.1.0] - 2026-11-12

### Added

- A **Stack** page (`/stack`, `/ja/stack`, `/zh/stack`) listing the tools
  behind the site in groups, each with a one-line note, the year it came in
  and a link to its site. The CLI view prints it as a `stack --tree`; the ADE
  view lists it like /work, with each tool's favicon. Tools you are trying
  get a small label, and tools you no longer use fold into a "Former" group
  at the end. Everything is edited in the CMS under Globals → Stack.
- Favicons are fetched by the CMS when you save a tool with a link and kept
  in Media, so visitors load them from the site's own storage. You can pick
  another image instead; a site without a readable icon shows the tool's
  initials.

## [1.0.8] - 2026-11-12

### Changed

- Contact forms now send to the site itself (`/api/form-submissions`), which
  passes the submission on to the CMS. Visitors' browsers no longer talk to
  cms.whoa.me at all, so the CMS can be closed to the public with Vercel
  Authentication (pages and forms keep working as long as athena-web has
  `CMS_PROTECTION_BYPASS`). The forwarder only accepts a form id and up to 50
  text fields (32 KB), and keeps showing the CMS's own messages, such as a
  missing required field. This also fixes the form on the Preview site,
  where the CMS is already protected.

## [1.0.7] - 2026-11-11

### Changed

- The site keeps the content it reads from the CMS (site settings, menus,
  recent posts, work, redirects, the lists of published pages and posts) in
  Vercel's Runtime Cache until the next CMS change. A page that is not cached
  yet no longer asks the CMS up to seven times, and an address that does not
  exist answers 404 from the cached list of pages and posts, so crawlers
  trying made-up addresses no longer keep the database awake (the free plan's
  100 compute hours a month). The CMS is still read once after each CMS
  change or deploy, after a day, or when the cache is unavailable.
- Speed Insights now measures a quarter of page views, so Vercel's free
  10,000 events per 30 days last four times longer.
- Posts and pages in the CMS autosave 2 seconds after you stop typing
  (Payload's default) instead of 0.1 seconds, so a draft is no longer saved
  on almost every keystroke. Live preview refreshes at the same time.

## [1.0.6] - 2026-11-11

### Added

- ADE view on phones and tablets (below 1024px wide, where the sidebar is
  hidden): sun | moon tabs in the top bar, next to CLI | ADE and the
  language tabs, switch between light and dark. Before, the only way was
  the status panel in the footer. On phones the top bar tabs are a little
  narrower so the bar stays on one row.

### Changed

- The CLI header, the ADE top bar and the status panel now list their
  switches in one order: view, language, theme. The CLI header reads
  `[ade] [en] [dark]`; the ADE top bar has the sun | moon tabs last; the
  status panel lists Language before Theme. Where the CLI language menu
  sits at the start of a row on narrow phones, it opens to the right so it
  stays on screen.

## [1.0.5] - 2026-11-11

### Fixed

- In the CLI view, the header's language menu now reads `[en]` / `[jp]` /
  `[zh]` in the same bracketed style, size and colour as the `[ade]` and
  `[dark]` switches next to it (it was a bare `en` in the nav links' style).

## [1.0.4] - 2026-11-11

### Changed

- The CMS and the site's server functions now run in Singapore (`sin1`),
  next to the database, instead of Washington, D.C. (`iad1`). Each database
  query used to travel between the US and Asia, which made the admin panel
  slow.

## [1.0.3] - 2026-11-11

### Fixed

- Unpublished posts could stay listed on `/posts` and the home page: the
  CMS asked the site to re-render before its own save was committed, so the
  re-render read the old data. The CMS now notifies the site after the save
  has finished.
- Publishing or unpublishing several posts at once no longer logs
  "Web invalidation unreachable" in the CMS: the CMS sends the notice after
  the save has finished and waits up to 25 s (was 5 s) for the site to
  re-render the changed pages.
- On a deployment behind Vercel Authentication, those re-renders now pass the
  project's Protection Bypass for Automation. An unpublished post's page
  answering 404 counts as re-rendered, and the CMS warns about pages that
  could not be re-rendered instead of reporting success.
- The CMS API functions may run for 60 s (was 30 s): a bulk save on a cold
  preview database plus the site's re-renders could pass 30 s and be cut off.

## [1.0.2] - 2026-11-11

### Changed

- ADE view: the site avatar (sidebar, top bar, home intro, project replies)
  is now the favicon's ❯_ mark instead of the site name's first letter.

## [1.0.1] - 2026-11-11

### Changed

- The production site moved to https://whoa.me (CMS: https://cms.whoa.me);
  `www.whoa.me` redirects there, and canonical URLs, feeds and sitemaps
  name whoa.me. Docs and the
  cache warm-up workflow's default production URL follow.

## [1.0.0] - 2026-11-11

First versioned release: the portfolio and blog redesign for whoa.me.

### Added

- Two views of the same site, switched from the header or with `v`: a
  terminal-style CLI view and an agent-app style ADE view.
- English, Japanese and Chinese content under `/`, `/ja` and `/zh`, with an
  EN / JP / ZH switch.
- Popup search (`/` or `⌘K`) that searches posts and pages in the browser from
  a cached index, plus `/status` as a command (also in the inline prompt at
  the bottom of the page, which suggests it as you type `/`).
- Site version next to the site name, and a settings panel (click the
  version, press `s`, or run `/status`) with build and cache details and a
  searchable Config list, including Reduce motion and an option to turn off
  single-key shortcuts. The panel stays open when you change the language
  or reset the settings.
- Site name, intro, links, projects and the default view are editable in the
  CMS (Site global).
- A prompt-style favicon, and a share image with Hoo for pages without
  their own (replaceable in the CMS, Site global).
- CLI view: the home intro box is a banner with Hoo, a pixel owl in round
  glasses. Click it to wake it: it waves, winks and says a tip (still with
  Reduce motion on). Style, owl and tips are set in the CMS (Site global).
  On wide screens the box splits in two, like an agent CLI's startup
  screen: Hoo and the profile on the left, and clickable "Tips for getting
  started" and "Recent activity" (newest posts, pushes and releases) on the
  right.
- Home page "Picks from X": posts on X chosen in the CMS (Site global) are
  shown as cards with the text, author, date and an optional note, linking
  to the post. Paste the link and save; the CMS reads the rest from X.
  Visitors' browsers load nothing from X.
- `/work`: GitHub repositories shown like threads in an agent app, grouped
  as Waiting on you / Working / Idle / Resolved (from GitHub activity
  unless set in the CMS), with open pull request counts and the
  repository's social preview image, and a searchable, keyboard-driven
  picker in the CLI view. Live projects whose repository is private can be
  listed too, without source or commit details. Each repository has its own page
  with a brief, a write-up, the latest release and recent commits. Entries
  are added, pinned, hidden and translated in the CMS; GitHub data refreshes
  every 6 hours.

### Changed

- Pages, feeds, sitemaps and the search index are cached at Vercel until the
  CMS publishes a change, instead of being re-rendered on a timer.
- Faster Vercel builds: apps with no changes are skipped, and the web
  functions no longer bundle sharp.
- Higher text contrast in both themes.
- Server functions of both apps run on Bun instead of Node.js.
- Links are prerendered on hover (Chrome and Edge; prefetched where the
  browser declines), and pages crossfade on navigation, so switching
  language or opening a post feels faster. Web Analytics counts a
  prerendered page only when it is shown.
- A page that is not cached yet renders faster: the layout's CMS requests
  (site settings, header and footer, recent posts, work) start together in
  the middleware instead of one after another.
- `/search` filters in the browser from one cached page, so a new query
  never waits for the server; requests for files that do not exist
  (`/wp-login.php` and similar) are answered at once, and missing pages are
  cached. Less CSS (about 60% smaller) and no inlined fonts.
- Japanese and Chinese pages draw "…" full width, so it no longer crowds
  the next character.
- Search metadata: every page has a description (posts without an SEO
  description use their opening text), posts are marked as articles with
  their dates, and the home page, posts and /work entries carry structured
  data (schema.org). Search results and missing pages are kept out of
  search engines, and the sitemap lists the home page and no longer lists
  search or gives made-up change dates. The home page title can carry a
  tagline after the site name (CMS, Site global).
- After each Vercel deployment of the web app, a GitHub Actions workflow
  requests every page once, so visitors do not wait for the first renders.
  `/work` pages are in the sitemap.
- Phones: larger tap targets in the ADE top bar (search icon, view and
  language switches), the /status panel and /work group headings; search
  fields no longer make iOS zoom in; rows react to a tap at once; keyboard
  hints are hidden on touch screens.
- The dev container installs the same Bun as the repo (1.4) next to Node.js 24,
  installs every workspace from `bun.lock`, and exposes the web dev server.

### Security

- Draft preview needs the unguessable cookie set by the Preview button; a
  hand-made `athena-draft` cookie no longer asks the CMS for drafts.
- Leaving preview can only return to a page on this site (it accepted
  `//other-site` as a path).
- Links from the CMS and from GitHub are shown only as web, mail or phone
  links or pages on this site, never `javascript:` and the like.

### Fixed

- Saving in the CMS now reports when it could not refresh the cached site
  (missing secret, or a redirect to the Vercel login) instead of failing
  silently, and can pass Vercel Authentication on a protected Preview.
- Redeploying a Vercel deployment (for example after changing environment
  variables) builds again instead of being skipped as "no changes".
- Japanese and Chinese pages: a missing page now shows the 404 in the page's
  language (it fell back to English), and the settings panel, previous and
  next links and the home summary line are translated.

### Removed

- Leftovers of the Payload website template: its footer links (Source Code,
  Payload) in new databases, its share image, its static `/llms.txt`
  (now built from the CMS), its "| Payload Website Template" SEO title
  suffix and the Checkly example checks.
- The Admin link in the footer (new databases no longer get it).

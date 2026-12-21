# Coverage plan: imports, exports and social-platform integrations

Area owner: mapping subagent, Dec 2026 test round. Read-only map; no tests written.
Scope: `client/src/features/{kindle-clippings, kindle-import, substack-import,
substack2markdown, obsidian, social, twitter, twitter-bot, reddit, linkedin,
instagram, facebook, tiktok, user-data-migration}`, the Obsidian touchpoint
(`client/touchpoints/obsidian`), `server/src/features/{twitter, x-sync,
twitter-bot, kindle-clippings, reddit, linkedIn, instagram, tiktok, facebook,
social-content}`.

## Facts that decide the test layer for this whole area

1. **Server-side social acquisition is off on a local stack.** Every X, Reddit,
   LinkedIn, Instagram, TikTok, Facebook (and YouTube) post/profile fetch goes
   through the social-provider adapter
   (`server/src/features/social-content/services/index.ts`,
   `resolveSocialContentProviderConfig`). The native launcher writes
   `MEMEX_SOCIAL_PROVIDER_MODE=disabled` (`server/launcher/config.mjs:404`). The
   per-platform services throw "must be supplied by the configured
   social-provider adapter" (`server/src/features/{tiktok,instagram,facebook,reddit,linkedIn,twitter}/services/index.ts`).
   Enabling it needs `MEMEX_SOCIAL_API_KEY` (Memex Social API on Railway) or
   `SOCIALCRAWL_API_KEY` (paid). So on localhost a feed save creates the
   content row and its interaction tag, but title/body/media enrichment fails.
   Content-level assertions (title, author, text) for these platforms belong
   in **provider adapter replay** tests, or in a live E2E only if Oliver
   provides a social-provider key for the test namespace (open question 1).
2. **Captured real responses already exist** and are the replay base:
   `server/src/features/twitter/testing/` (tweets 2033205282717741395,
   2038284524535316686, twttrapi gz captures, a profile),
   `server/src/features/reddit/testing/` (posts 1r46b4r, 1n7e3n9, r/PKMS about),
   `server/src/features/linkedIn/testing/` (post HTML with and without a quote,
   transcription), `server/src/features/tiktok/testing/` (post 7603570874620382478
   with cover, avatar, VTT subtitle, OpenRouter recording),
   `server/src/features/books/services/testing/fixtures/` (Open Library). No
   Instagram or Facebook captures exist yet. Note: `profile-andrewyang.json`
   (a former US presidential candidate) and the Open Library fixture
   `mindfck-inside-cambridge-analytica` are politically adjacent; new
   scenarios should not use them (open question 3).
3. **The site scripts only run on the real third-party hosts** (`isUrlOnDomain`
   / hostname checks in each content script). A fabricated host page is
   forbidden by `testing/e2e/AGENTS.md`, so extension black-box tests need
   the real site. Logged-out public pages work for Reddit only. X, LinkedIn,
   Instagram, Facebook and TikTok inject or listen on controls that appear
   only when signed in (like/bookmark/repost buttons, LinkedIn's post control
   menu, TikTok's context menu, Facebook's reel menu). Those need a dedicated
   test account per platform (open question 2), or stay at the replay layer.
4. **Several flows need a third-party sign-in that cannot run on localhost:**
   Amazon (Kindle Notebook sync), X OAuth (X sync "Connect X", bot account
   claim), Memex V1 Firebase (user data migration), Obsidian Desktop (plugin).

Legend per workflow: "Localhost black-box: yes/no" answers the task's question
directly.

---

## kindle-clippings (client/src/features/kindle-clippings)

Surfaces: web dashboard and extension dashboard (drop a `*clippings*.txt` file
anywhere on the dashboard: `dashboard/ui/dashboard-file-drop-logic.ts:134`,
`dashboard/utils/dashboard-drop-files.ts`) → overlay "Import Kindle clippings"
(`dashboard/kindle-clippings-import-overlay.tsx`, parser and viewer from
`kindle-clippings/ui/kindle-clippings-tool-landing*.tsx`). Not on mobile (no
file drop). No app route; there is no file-picker button.
Stability: stable (last changes: icon import refactor, Tailwind per chunk,
lazy loading; no behaviour churn).

### Workflow: import-clippings-file

- Intent: turn a Kindle `My Clippings.txt` into Memex books with their highlights and notes.
- Entry point(s): drag the file onto `/dashboard` → overlay "Import Kindle clippings" (filename shown under the title) → "Save with Memex" (`kindle-results-toolbar.tsx:62`).
- Starting state: signed-in account, empty library. Fixture: sign in only.
- Steps: drop file → wait for books list "Parsed Kindle books" → optionally search "Search books and highlights" → "Save with Memex".
- Acceptance: visible: the overlay lists each book with its clipping count; after save the dashboard shows the book cards with their highlights as annotations; books without ISBN produce the yellow notice "Skipped because this book is missing ISBN metadata." Persisted: new `content_entities` rows `type='book'` with `source_identity='isbn'` and `isbn_13` from Open Library, linked through `user_content_entities` to the user; highlight/note annotations linked to each book (`content_entities_relationships` / `user_content_entity_references`), all created after the drop (before/after count).
- Cases: main path + reload (books stay); a book whose title/author Open Library cannot match → skipped with the yellow notice and not persisted; re-import of the same file → no duplicate books (dedupe by ISBN); file named without "clippings" → no overlay; empty or non-Kindle `.txt` named `clippings.txt` → parse error state, nothing saved; offline during save → error shown on the book rows ("kindleImportSaveState: error"), recovery after going online and saving again.
- Layer: black-box E2E (web). Parser edge cases (page vs location, multi-language "Added on" dates, bookmarks without text) → unit tests on `kindle-clippings/index.ts` with real clipping lines.
- Real data needed: a real `My Clippings.txt` from a Kindle (non-political books, ideally public-domain titles with Open Library ISBNs). Network to openlibrary.org (`server/src/features/books/services/index.ts`), no key, no credits.
- Blockers: confirm the `@e2e-dev/web` engine can dispatch a file drop (DataTransfer) on the dashboard; real clippings file from Oliver (open question 4).
- Priority: P1

### Workflow: filter-and-export-clippings

- Intent: narrow clippings by date and download them as CSV or JSON.
- Entry point(s): same overlay → "Date Filter" (start/end presets "Start date presets"/"End date presets") → toolbar "CSV" / "JSON".
- Starting state: overlay open with a parsed real file (scenario drops it; not a persistence action).
- Steps: set a date range → the book list shrinks → click CSV, then JSON.
- Acceptance: visible: books outside the range disappear; a download starts. Persisted: none in DB; assert the downloaded file contents contain exactly the in-range highlights from the source file.
- Cases: range that excludes everything (empty state); start after end; no filter.
- Layer: black-box E2E (web) if the engine exposes downloads; otherwise UI Logic integration (`KindleClippingsToolLandingLogic.onDownloadFormatClick`).
- Real data needed: same real clippings file. No network.
- Blockers: download capture support in the engine.
- Priority: P2

### Workflow: resume-unsaved-import

- Intent: an interrupted import is still there when the dashboard reopens.
- Entry point(s): dashboard boot (`dashboard/ui/dashboard-boot-logic.ts:255` reads `kindleClippingsTool.getLastImportState()`; landing path redirects to `/dashboard?kindleImport=auth`).
- Starting state: import state stored by a previous drop (scenario creates it by dropping, then reloads before saving).
- Acceptance: visible: after reload the previous import is saved/shown; "previously imported on …" text when `previousManualImportStartedAt` exists. Persisted: books as in import-clippings-file; stored import state removed afterwards.
- Cases: reload mid-save; sign-out in between (state must not leak to another account).
- Layer: UI Logic integration (state lives in background storage; black-box adds little beyond import-clippings-file).
- Priority: P2

---

## kindle-import (client/src/features/kindle-import)

Surfaces: web + extension Settings → Integrations → "Kindle" section ("Kindle highlights" sync button), only when the user has feature flag `kindleImport` (`common/src/features/feature-flags/index.ts:26`, `settings/ui/pages/integrations.tsx:806`); dashboard action bar alerts and overlays ("Install Kindle importer", "Kindle import is starting", `dashboard/action-bar/integration-overlays.tsx`); extension content scripts on Amazon Kindle Notebook (`read.amazon.*/notebook`): sync button, login-complete overlay with "Sync frequency" and "Start first sync" (`kindle-import/ui/content-script/*`); background alarm `memex-kindle-import-sync` for periodic syncs.
Stability: stable in code; depends on Amazon's notebook DOM (`notebook-dom-parser.ts`) which changes without notice.

### Workflow: kindle-setup-without-extension

- Intent: a web user who clicks Kindle setup learns they need the extension.
- Entry point(s): `/settings` Integrations → Kindle → set-up button (`logic.syncOrSetUpKindleImport`).
- Starting state: signed-in user with `kindleImport` flag on (fixture writes the flag into `user_profiles.settings.featureFlags`), no extension.
- Acceptance: visible: dialog "Install Kindle importer" with the explanation; closes. Persisted: none.
- Cases: flag off → no Kindle section.
- Layer: black-box E2E (web). Localhost black-box: yes.
- Real data needed: none.
- Priority: P2

### Workflow: kindle-first-sync

- Intent: connect the Amazon session and import all Kindle books, highlights and notes.
- Entry point(s): extension Settings → Kindle → set up → extension opens Kindle Notebook tab → login-complete overlay → "Sync frequency" → "Start first sync".
- Starting state: extension installed, `kindleImport` flag, a real Amazon account with Kindle highlights.
- Acceptance: visible: overlay progress, then books on the dashboard. Persisted: `content_entities` type `book` + annotations; `user_profiles.settings.kindleImport.config.lastSyncAt` set; alarm `memex-kindle-import-sync` exists with period `1440/syncsPerDay`.
- Layer: not black-box on localhost. Localhost black-box: no (Amazon sign-in, 2FA, bot checks). Use: (a) unit/replay on `notebook-dom-parser.ts` with real saved Kindle Notebook HTML captured from a real account; (b) background integration for `kindle-import/background/index.ts` (`updateSettings`, `pause`, `resume`, alarm reconcile) with `setupBackgroundTestServices`.
- Real data needed: a captured real Kindle Notebook page (HTML) and Amazon book list response.
- Blockers: Amazon account for capture; captures contain personal reading data (store a non-political test account's captures only).
- Priority: P1 (feature-flagged)

### Workflow: kindle-sync-frequency-and-pause

- Intent: change how often Kindle syncs, pause and resume.
- Entry point(s): login-complete overlay "Update Syncing Frequency"; Settings Kindle section.
- Acceptance: persisted `settings.kindleImport.config.syncsPerDay` (normalized), status paused/active; alarm cleared on pause.
- Layer: background integration (needs extension alarms; Amazon page for the overlay). Localhost black-box: no.
- Priority: P2

### Workflow: kindle-sync-needs-attention

- Intent: user sees that Kindle sync needs a new Amazon sign-in.
- Entry point(s): dashboard action bar alert (`dashboard/action-bar/logic.ts:396` `getKindleImportAttention`).
- Starting state: fixture writes `settings.kindleImport` with `status:'error'` and an error message containing "login" (prerequisite, not the tested action).
- Acceptance: visible message "Kindle sync needs you to sign in to Amazon again before we can continue importing highlights."; dismiss hides it and stays dismissed after reload for the same alert key. Persisted: dismissal key (check where it is stored before writing the assertion).
- Cases: `status:'error'` without auth words → "unreachable" message; healthy status → no alert.
- Layer: black-box E2E (web). Localhost black-box: yes.
- Priority: P2

---

## substack-import (client/src/features/substack-import) and substack2markdown (client/src/features/substack2markdown)

Surfaces: none reachable. `SubstackImportBackground.importFromUrl` (`substack-import/background/index.ts:244`) runs when the extension receives `START_SUBSTACK_IMPORT` (`common/src/features/web-extension-api/command-bridge-protocol.ts:37`), but nothing in `client/` or the website sends it: `startSubstackImportFlow` and `sendStartImportCommand` have no caller. There is no Substack **export file** (zip/CSV) import anywhere in the repo. `substack2markdown` is a vendored library (`browser.js`, `LICENSE`).
Stability: not-applicable (no user entry point) for substack-import; not-applicable (vendored library) for substack2markdown.

### Workflow: import-substack-publication (planned only if an entry point is added)

- Intent: import all posts of a Substack publication (including paid posts the user can read) into Memex.
- Behaviour in code: verifies the publication, scrapes posts (`single-post` / `delta` / `backfill`), saves each via `save-content-entity` `type:'substack'`, retries premium posts by opening a popup with the user's cookies.
- Layer if exposed: black-box E2E (extension) for a public free publication is feasible on localhost (no Substack login for free posts; network needed); paid posts need a subscribed Substack account. Parser → replay tests with captured real Substack HTML.
- Priority: P2 (blocked: no UI)

Saving a single Substack article by URL belongs to the add-content area.

---

## obsidian (client/src/features/obsidian) + Obsidian touchpoint (client/touchpoints/obsidian)

Surfaces: web/extension search result cards → action menu "Copy" and "Edit copy template" (`search/ui/result-cards/index.tsx:2858`) → `ResultTemplateEditor` dialog ("Embed card" / "Custom Markdown", "Markdown result template", "Insert {{…}}", "Save template", "Cancel"); Obsidian Desktop plugin: commands "Toggle Memex Sidebar", "Login with Memex", "Paste Memex Callback URL", "Run Memex Pull Import" (`touchpoints/obsidian/main.tsx:717-741`), `obsidian://memex-auth` callback, sidebar iframe of `/dashboard?host=obsidian` (`obsidian/hosted-dashboard.ts`, `sidebar-iframe-bridge.ts`), `memex` code-block result cards, pull-import rules (content types → vault folder, templates under `Memex Plugin/Templates`).
Stability: stable (last changes: token callback hardening, object storage move).

### Workflow: edit-copy-template

- Intent: choose how a result is copied (embed card vs custom Markdown with placeholders) per content type.
- Entry point(s): result card action menu → "Edit copy template".
- Starting state: signed-in user with one saved real web page (fixture saves a real public URL through the normal save path as setup).
- Steps: open editor → switch to "Custom Markdown" → insert a placeholder → "Save template" → reopen.
- Acceptance: visible: editor reopens with the saved template; "Copy" uses it. Persisted: `user_profiles.settings.resultTemplates.config.templates[<type>]` has `mode:'custom'` and the template text, changed by this action (before/after).
- Cases: Cancel discards; reload keeps the template; empty custom template (check the editor rule); switch back to "Embed card".
- Layer: black-box E2E (web). Localhost black-box: yes.
- Real data needed: one real public web page for the result card.
- Priority: P1

### Workflow: copy-result-with-template

- Intent: copy a result as Markdown to paste into Obsidian or elsewhere.
- Entry point(s): result card action menu → "Copy".
- Acceptance: clipboard text equals the template rendered with the real page's fields (`obsidian/result-card-format.ts`).
- Layer: black-box E2E (web) if the engine reads the clipboard; rendering rules → unit tests on `result-card-format.ts` with real saved entities.
- Priority: P2

### Workflow: obsidian-sign-in, obsidian-sidebar, obsidian-pull-import, obsidian-result-card-block

- Intent: sign in from Obsidian, search Memex inside the vault, import new items as notes, render dropped result cards.
- Localhost black-box: no. The plugin runs only inside Obsidian Desktop (Electron, `obsidian` API); the harness cannot drive it.
- Layer: integration tests on the plugin's own modules: `obsidian-pull-import-logic.ts` (rule evaluation, cursor, annotation appended under `## Annotations` of the parent note found by `<!-- memex-content-id: … -->`, templates restored without overwriting edits) against a temp-dir vault adapter and the local backend; `sidebar-bridge-controller.ts` + `obsidian/ui/sidebar-surface-logic.ts` message protocol; `obsidian-auth-session-logic.ts` callback parsing. The hosted dashboard mode (`/dashboard?host=obsidian`) needs a host frame sending `MemexHostInitMessage`; a test host page would be a fabricated host, so keep it at the integration layer.
- Real data needed: real saved content in the local backend (saved through the normal path).
- Priority: P2

---

## social (client/src/features/social)

Surfaces: none of its own; `utils/social-link-display.ts` formats social profile links for `profile-card`.
Stability: not-applicable (internal helper; behaviour shows through the profile card, covered in that area). Unit tests for username parsing per platform if wanted.

---

## twitter (client/src/features/twitter)

Surfaces: extension content script on `x.com` / `twitter.com` (`twitter/content-script/index.ts`): **no injected button**; it listens to X's own controls `[data-testid=like|bookmark|retweet|retweetConfirm|repostDropdownRepostBtn]` and saves the post with a special tag (Liked / Bookmarked / Retweeted) through `pageInteractions.saveTweetFromFeed` (`page-interactions/background/index.ts:1959`); shows the Memex save notification ("Error saving tweet (like): …" on failure); a network bridge collects tweet metadata from X's own responses (`content-script/network-bridge.ts`). Settings → Integrations → "X Integration" (`id="settings-x"`): switch "Toggle X Integration", per-type rows "Toggle Liked/Retweeted/Bookmarked" (`X_IN_FEED_SAVE_TYPES`), people rows (followers/following, behind X sync's flag), "Full sync + 50% cheaper" with own-key fields (API key, API key secret, access token, access token secret; saved on blur; "Delete credentials"). Timeline scroll anchor util keeps position in the in-page sidebar.
Stability: stable client; X's DOM `data-testid`s change without notice.

### Workflow: x-integration-save-types-setting

- Intent: choose which X actions auto-save to Memex.
- Entry point(s): `/settings` Integrations → X Integration → switch and per-type toggles (web and extension options page).
- Starting state: signed-in user, defaults (`enabled:true`, `['like','retweet','bookmark']`, `common/src/features/users/types.ts:519`).
- Acceptance: visible toggle state after reload. Persisted: `user_profiles.settings.xIntegration.config.enabled` / `.enabledSaveTypes` change by exactly the toggled value.
- Cases: turn the whole integration off (rows disabled/hidden); remove one type; re-add; offline toggle → error shown at the row and value restored after reload.
- Layer: black-box E2E (web). Localhost black-box: yes.
- Priority: P1

### Workflow: save-post-by-x-interaction

- Intent: liking, bookmarking or reposting on X saves that post to Memex.
- Entry point(s): x.com timeline or post page, X's own like/bookmark/repost (incl. the repost confirm menu).
- Starting state: extension signed in to Memex; signed in to X; setting enabled for the type; X sync not connected (when connected the backend sync owns saving and the client only completes onboarding: `twitter/ui/logic.ts:85-104`).
- Acceptance: visible: Memex save notification "saving" → "success"; post appears in the dashboard with the special tag. Persisted: a `content_entities` row for the post URL (external id = tweet id) linked to the user, plus `user_content_entity_tags` row for the special tag of this type, created after the click.
- Cases: type disabled → no Memex save and the native action still happens; unlike/remove bookmark → no save; repost with confirmation step → exactly one save; signed out of Memex → no save; X sync status error → red "Could not confirm X sync status. Reload this X tab and try again."
- Layer: black-box E2E (extension) only with a dedicated X test account and the social provider configured. Localhost black-box: **no without an X login** (logged-out X shows no like/bookmark controls for saving). Without provider keys the row + tag can be asserted, the title/text cannot. Content shape → provider adapter replay with `server/src/features/twitter/testing/tweet-2033205282717741395.json` (+ twttrapi captures) through `TestBackendServiceOverrides`. Click → save-type mapping → UI Logic integration with `setupContentScriptTestServices` (`TwitterInteractionLogic.saveTweetViaInteraction`).
- Real data needed: real public X posts (non-political); X test account; social provider key or replay captures.
- Blockers: X login in a headless browser (bot checks), provider key.
- Priority: P1

### Workflow: x-own-developer-keys

- Intent: use own X API keys for all X work (own-keys rule, `server/src/features/twitter/AGENTS.md`).
- Entry point(s): X Integration → "Full sync + 50% cheaper" → four credential fields (saved on blur) → "Delete credentials".
- Acceptance: visible saved hint per field; delete clears them. Persisted: credentials stored via `manage-x-developer-credentials` (encrypted row; check the storage table in `server/src/features/twitter/storage`), X sync `beforeOwnKeysChange`/`afterOwnKeysChange` switch `x_sync_connections.auth_mode`.
- Cases: invalid keys → error reaches the user (no fallback to Memex keys); delete while X sync connected → connection moves back to Memex keys.
- Layer: backend entry tests for `manage-x-developer-credentials` + `XSyncLogic.beforeOwnKeysChange/afterOwnKeysChange` with replayed real X API responses. Localhost black-box: partial — the form and persistence of non-validated fields is testable; any step that calls X needs real keys (paid X developer account).
- Real data needed: captured real X API responses for credential checks and webhook registration.
- Priority: P1 (billing correctness)

---

## x-sync (server/src/features/x-sync; UI in settings Integrations "X sync")

Surfaces: Settings → Integrations → "X sync": "Connect X", "Use my own X keys", "Disconnect X", "Estimate history import", "History import" feed choices (`X_SYNC_IMPORT_FEED_LABELS`: Bookmarks, …), "Start import" (`settings/ui/pages/integrations.tsx:194-330`). Backend `manage-x-sync` actions: status, connect, connect-own-keys, disconnect, activity, interaction, settings-changed, get-import-estimate, start-import (`x-sync/logic/index.ts:186`); `x-sync-webhook` (likes events); sweep and import worker steps.
Stability: unstable (recent design work on likes webhook and demand-driven API; see memory note "X sync cost strategy"; followers/full sync behind a flag).

### Workflow: connect-and-disconnect-x-sync

- Localhost black-box: no (X OAuth 2 sign-in returns the provider token; X API `api.x.com` calls).
- Layer: backend entry tests on `XSyncLogic.manage` with replayed real X API responses (`getAccount`, likes/bookmarks pages, webhook subscription) → assert `x_sync_connections` row (`auth_mode`, `x_user_id`, baseline ids) and like-subscription state; duplicate X account on another user → refused.
- Priority: P1

### Workflow: likes-webhook-saves-post

- Layer: backend entry on `handleWebhookEvent` with a captured real likes webhook payload (signature verified with the user's API key secret for own keys, `X_SYNC_WEBHOOK_ID` for Memex keys) → content row + Liked tag. Localhost black-box: no (X must call the webhook).
- Priority: P1

### Workflow: history-import-estimate-and-start

- Layer: backend entry with replayed X pages: estimate numbers, credits check (`XSyncInsufficientCreditsError`), import pages saved with tags, `runImportStep` progress. Localhost black-box: the settings UI part only once a connection exists; connection needs X OAuth → no.
- Priority: P2

---

## twitter-bot (client/src/features/twitter-bot; server/src/features/twitter-bot)

Surfaces: web dashboard read-only viewer `/dashboard?tid=<x-handle>` (`twitter-bot/utils/dashboard-viewer.ts`, `resolve-twitter-bot-dashboard-viewer`, `search-twitter-bot-dashboard`) with the "claim-twitter-account" promo (`search/ui/search-container/preview-promos.ts`) → X OAuth → `claim-twitter-bot-account`. Server: `twitter-bot-webhook` → `process-twitter-mention` (intent detection, summary/transcript/chapter replies, translation) replying on Memex's own X account (Memex keys are correct here).
Stability: stable (backend hardening only).

### Workflow: view-bot-dashboard-by-handle

- Intent: someone who mentioned the bot opens their public read-only library.
- Entry point(s): `/dashboard?tid=<handle>` (also `@Handle`, mixed case → normalized).
- Starting state: a bot-created user for a handle with saved content. Fixture must create that user and save real public content for it through the normal save path (prerequisite; the viewing is under test).
- Acceptance: visible: read-only dashboard with that handle's items and the claim promo; no edit controls. Persisted: none.
- Cases: unknown handle → error state; signed-in owner of another account still sees read-only.
- Layer: black-box E2E (web). Localhost black-box: yes, if the fixture can create the bot user (`get-or-create-twitter-bot-user.ts`) without X.
- Priority: P2

### Workflow: claim-bot-account

- Localhost black-box: no (X OAuth identity required, `claim-twitter-bot-account.ts` reads the X identity).
- Layer: backend entry test with a real-shaped auth identity from a captured sign-in.
- Priority: P2

### Workflow: bot-replies-to-mention

- Localhost black-box: no (X webhook + reply API on Memex's account, LLM).
- Layer: backend entry on `process-twitter-mention` with a captured real mention payload, replayed X post fetch and recorded LLM responses; assert `twitter_bot_mentions` row state and the replies built (`build-summary-replies.ts`, `build-transcript-replies.ts`, `build-chapter-replies.ts`, `detect-mention-intent.ts`).
- Priority: P2

---

## reddit (client/src/features/reddit)

Surfaces: extension on reddit.com: a "Save to Memex" outline button injected into each post's action row (`shreddit-post`, not comments; `.memex-reddit-button-container`, `reddit/ui/logic.ts:280-340`, `reddit/ui/index.tsx:75-95`); states "Save to Memex" → spinner → "Saved to Memex!" (disabled) or "error" with tooltip "Error saving post". Data comes from Reddit's public JSON in the content script (`reddit/services/http.ts`: `https://www.reddit.com/comments/<id>.json?sr_detail=1`) and is saved with `createPageFromData`, so it does **not** need the social provider. A second listener saves on Reddit's own `reddit-bookmark` button (`reddit/content-script/index.ts`).
Stability: stable in code; Reddit's `shreddit-*` DOM changes occasionally.

### Workflow: save-reddit-post-from-page

- Intent: save a Reddit post from the feed or its post page.
- Entry point(s): "Save to Memex" button in the post action row (feed, subreddit, post page).
- Starting state: extension installed and signed in to Memex; not signed in to Reddit.
- Acceptance: visible: button turns to "Saved to Memex!"; Memex save notification; post on dashboard with its real title and subreddit. Persisted: `content_entities` row type `reddit` with the permalink's external id, title/author/subreddit from Reddit JSON, linked to the user; created by this click (before/after).
- Cases: already-saved post → button resolves to the saved entity without a duplicate; comment rows get no button; signed out of Memex → error visible; Reddit JSON fails (offline) → "error" label with tooltip, recovery on retry.
- Layer: black-box E2E (extension). **Localhost black-box: yes** on public logged-out pages (live network). Reddit may rate-limit or block headless/datacenter IPs; record that as a source failure. Server enrichment (`enrich-reddit-content`, media) → replay with `server/src/features/reddit/testing/reddit3-post-*.json`.
- Real data needed: a real public, non-political post (e.g. in r/PKMS, matching the existing `subreddit-about-pkms-response.json`).
- Priority: P1

### Workflow: save-reddit-post-via-native-save

- Intent: Reddit's own Save button also saves to Memex.
- Localhost black-box: no (Reddit's save needs a Reddit login). Layer: UI Logic/content-script integration with the real post JSON capture.
- Priority: P2

---

## linkedin (client/src/features/linkedin)

Surfaces: extension on linkedin.com feed and post pages: in each post's control menu (three dots, "Control Menu Options") the script inserts "Save to Memex" right after LinkedIn's own "Save", plus "Open Post in new Tab"; private posts show "Private post - can't be saved to Memex" (`linkedin/content-script/index.ts:39-44,670-720`); states "Saving..." / "Saved to Memex" / "Error saving". After saving, an "Add tags" pill ("Add tags to saved Memex post") opens the tag picker bridge (`linkedin/ui/post-tag-picker-bridge*.tsx`). Saves via `saveContentEntity({type:'linkedin', url, quoted_post_url})` → server `save-linked-post` → social provider `linkedin-post` (Memex Social API only; not SocialCrawl).
Stability: stable in code; LinkedIn markup changes often.

### Workflow: save-linkedin-post-from-menu

- Intent: save a LinkedIn post (with its quoted post) from the feed.
- Starting state: extension signed in; signed in to LinkedIn.
- Acceptance: visible menu item "Saved to Memex", notification, then "Add tags" pill. Persisted: `content_entities` type `linkedin` for the post URN URL (+ quoted post relationship when present) linked to the user.
- Cases: post with a quote vs without; private post → disabled item; second save → no duplicate; Memex signed out → "Error saving".
- Layer: **Localhost black-box: no** (control menu only exists when signed in to LinkedIn; content needs the Memex Social API key). Replay: `server/src/features/linkedIn/testing/linkedin-7474903468013703168-has-quote.html` and `…-no-quote.html` for parsing and persistence; menu injection + URN resolution → content-script integration with a captured real LinkedIn feed DOM snapshot.
- Priority: P1

### Workflow: tag-saved-linkedin-post

- Intent: tag the post right after saving it.
- Layer: content-script integration (needs a saved post on a signed-in LinkedIn page). Localhost black-box: no.
- Priority: P2

---

## instagram (client/src/features/instagram)

Surfaces: extension on instagram.com: no Memex button; Instagram's own Like / Repost / Share / Save controls (matched by `aria-label` or SVG `<title>`, `instagram/content-script/index.ts:155`) save the post (canonical `/p/<code>/` or `/reel/<code>/`) when that type is enabled in Settings → "Instagram Integration" (`settings-instagram`, rows Like/Repost/Share/Save); a video progress controller (seek bar + remembered mute preference) is injected over Instagram videos (`instagram/ui/video-progress-controller/*`, preference in extension storage).
Stability: stable in code; Instagram DOM labels change.

### Workflow: instagram-save-types-setting

- Same pattern as x-integration-save-types-setting. Persisted: `user_profiles.settings.instagramIntegration.config.enabledSaveTypes`. Localhost black-box: yes (web settings). Priority: P2

### Workflow: save-instagram-post-by-interaction

- Localhost black-box: no (like/save/repost need an Instagram login; content needs the social provider). Layer: content-script integration for label → save type → URL resolution; provider adapter replay for content — **no Instagram capture exists yet**, one must be captured from a real public post first.
- Priority: P2

### Workflow: instagram-video-controls

- Intent: seek in Instagram videos and keep the mute choice across videos.
- Localhost black-box: partly; a public reel page can show the video logged out, but Instagram often shows a login wall. Layer: UI integration for `video-progress-controller` + `video-muted-preference.ts`.
- Priority: P2

---

## facebook (client/src/features/facebook)

Surfaces: extension on facebook.com reels only: Facebook's own "Like" button and the "More options" menu item "Save reel"/"Save video" save the reel `https://www.facebook.com/reel/<id>` (`facebook/content-script/index.ts:10-126`) when enabled in Settings → "Facebook Reels Integration" (`settings-facebook-reels`, types like/bookmark).
Stability: stable in code.

### Workflow: facebook-reels-save-types-setting

- Same pattern as above. Persisted: `user_profiles.settings.facebookReelsIntegration.config.enabledSaveTypes`. Localhost black-box: yes. Priority: P2

### Workflow: save-facebook-reel-by-interaction

- Localhost black-box: no (Facebook login; social provider). Layer: content-script integration + replay; **no Facebook capture exists yet**.
- Priority: P2

---

## tiktok (client/src/features/tiktok)

Surfaces: extension on tiktok.com: a "Save to Memex" item injected into TikTok's video context menu (`div.TUXPopover-content.context-menu.TUXMenu`; states loading / "Saved to Memex" / error, `tiktok/content-script/index.ts:17-26,264-300`); TikTok's own like (`data-e2e="like-icon"`) and favourite (`favorite-icon`) save the video when enabled in Settings → "TikTok Integration" (`settings-tiktok`, types like/bookmark).
Stability: stable in code.

### Workflow: tiktok-save-types-setting

- Same pattern as above. Persisted: `user_profiles.settings.tiktokIntegration.config.enabledSaveTypes`. Localhost black-box: yes. Priority: P2

### Workflow: save-tiktok-video-from-menu

- Intent: save a TikTok video through the injected menu item.
- Localhost black-box: uncertain — the context menu appears on logged-out video pages in some regions, but TikTok blocks headless browsers aggressively and content needs the social provider. Try once with a public video; otherwise content-script integration with a captured DOM. Content → replay with `server/src/features/tiktok/testing/post-detail-7603570874620382478.*` (incl. VTT subtitle, cover and recorded OpenRouter analysis).
- Priority: P2

### Workflow: save-tiktok-video-by-like-or-favourite

- Localhost black-box: no (TikTok login). Layer: content-script integration + replay.
- Priority: P2

---

## user-data-migration (client/src/features/user-data-migration)

Surfaces: web route `/migrate` (`touchpoints/web/app-routes.tsx:1308`): steps "Sign in to Memex V1" (Firebase, "Continue with Google"/email "Continue") → "Choose your Memex account" ("Log in or sign up for Memex", "Sign in with a different account") → "Use the linked Memex account" → "Your migration is running" ("Continue to Memex") / "Migration unavailable" ("Try again"); dashboard banner while a migration is queued/running/finalizing ("Dismiss", "Contact support", `ui/banner.tsx`). Backend `self-serve-user-data-migration` (preflight/start/status), worker `run-user-data-migration-worker`; tables `user_data_migration_runs`, `user_data_migration_state`.
Stability: stable (no behaviour changes in recent history).

### Workflow: migrate-v1-account

- Localhost black-box: no (needs a real Memex V1 Firebase account and the V1 data source).
- Layer: backend entry tests for preflight/start/status and the worker with captured real V1 export data of a non-political test account; assert `user_data_migration_runs` rows and migrated `content_entities`.
- Priority: P2

### Workflow: migration-progress-banner

- Intent: user sees that a migration is running and can dismiss it.
- Starting state: fixture inserts a `user_data_migration_runs` row with status `running` for the user (prerequisite).
- Acceptance: banner visible; "Dismiss" hides it and it stays hidden after reload (stored in `user-data-migration/local-storage.ts`, browser storage); status `completed` → no banner.
- Layer: black-box E2E (web). Localhost black-box: yes.
- Priority: P2

### Workflow: migrate-page-error-states

- Intent: a user who opens `/migrate` without a valid V1 session gets a clear state.
- Acceptance: "Sign in to Memex V1" step shows; a refused preflight shows "Migration unavailable" with "Try again".
- Layer: black-box E2E (web) for the first screen only (no Firebase call before the user acts). Firebase steps → no.
- Priority: P2

---

## black-box-coverage.json fragment

```json
{
    "features": {
        "kindle-clippings": {
            "workflows": {
                "import-clippings-file": { "status": "planned" },
                "filter-and-export-clippings": { "status": "planned" },
                "resume-unsaved-import": { "status": "planned" }
            }
        },
        "kindle-import": {
            "workflows": {
                "kindle-setup-without-extension": { "status": "planned" },
                "kindle-sync-needs-attention": { "status": "planned" },
                "kindle-first-sync": {
                    "status": "unstable",
                    "note": "Needs an Amazon sign-in; covered by parser replay and background integration tests, not black-box."
                },
                "kindle-sync-frequency-and-pause": {
                    "status": "unstable",
                    "note": "Runs on the Amazon Kindle Notebook page; background integration tests instead."
                }
            }
        },
        "substack-import": {
            "status": "not-applicable",
            "reason": "No user entry point: nothing sends START_SUBSTACK_IMPORT and startSubstackImportFlow has no caller."
        },
        "substack2markdown": {
            "status": "not-applicable",
            "reason": "Vendored third-party library used by substack-import."
        },
        "obsidian": {
            "workflows": {
                "edit-copy-template": { "status": "planned" },
                "copy-result-with-template": { "status": "planned" },
                "obsidian-plugin-sign-in-sidebar-and-pull-import": {
                    "status": "unstable",
                    "note": "Runs only inside Obsidian Desktop; plugin integration tests instead."
                }
            }
        },
        "social": {
            "status": "not-applicable",
            "reason": "Internal link-formatting helper; its output is covered through the profile card."
        },
        "twitter": {
            "workflows": {
                "x-integration-save-types-setting": { "status": "planned" },
                "save-post-by-x-interaction": {
                    "status": "unstable",
                    "note": "Needs an X login and a social-provider key; UI Logic integration and adapter replay instead."
                },
                "x-own-developer-keys": {
                    "status": "unstable",
                    "note": "Validation calls X with real keys; backend entry tests with replayed X responses."
                }
            }
        },
        "twitter-bot": {
            "workflows": {
                "view-bot-dashboard-by-handle": { "status": "planned" },
                "claim-bot-account": {
                    "status": "unstable",
                    "note": "Needs X OAuth identity."
                },
                "bot-replies-to-mention": {
                    "status": "unstable",
                    "note": "Server-only X webhook flow; backend entry tests with captured payloads."
                }
            }
        },
        "reddit": {
            "workflows": {
                "save-reddit-post-from-page": { "status": "planned" },
                "save-reddit-post-via-native-save": {
                    "status": "unstable",
                    "note": "Needs a Reddit login."
                }
            }
        },
        "linkedin": {
            "workflows": {
                "save-linkedin-post-from-menu": {
                    "status": "unstable",
                    "note": "Post control menu exists only when signed in to LinkedIn; needs Memex Social API."
                },
                "tag-saved-linkedin-post": {
                    "status": "unstable",
                    "note": "Depends on save-linkedin-post-from-menu."
                }
            }
        },
        "instagram": {
            "workflows": {
                "instagram-save-types-setting": { "status": "planned" },
                "save-instagram-post-by-interaction": {
                    "status": "unstable",
                    "note": "Needs an Instagram login and social provider; no real capture yet."
                },
                "instagram-video-controls": {
                    "status": "unstable",
                    "note": "Instagram login wall in headless browsers."
                }
            }
        },
        "facebook": {
            "workflows": {
                "facebook-reels-save-types-setting": { "status": "planned" },
                "save-facebook-reel-by-interaction": {
                    "status": "unstable",
                    "note": "Needs a Facebook login and social provider; no real capture yet."
                }
            }
        },
        "tiktok": {
            "workflows": {
                "tiktok-save-types-setting": { "status": "planned" },
                "save-tiktok-video-from-menu": {
                    "status": "unstable",
                    "note": "TikTok blocks headless browsers; content needs the social provider."
                },
                "save-tiktok-video-by-like-or-favourite": {
                    "status": "unstable",
                    "note": "Needs a TikTok login."
                }
            }
        },
        "user-data-migration": {
            "workflows": {
                "migration-progress-banner": { "status": "planned" },
                "migrate-page-error-states": { "status": "planned" },
                "migrate-v1-account": {
                    "status": "unstable",
                    "note": "Needs a real Memex V1 Firebase account; backend entry tests instead."
                }
            }
        }
    }
}
```

`planned` is not a boilerplate status; the coordinator should translate it
(drop until a scenario exists, or mark `unstable` with a note) before the check runs.

## Shared page objects and fixtures needed

- Page objects: `dashboard-page-object.ts` (file drop target, book cards, action-bar alerts), `kindle-clippings-import-page-object.ts` (overlay: books list, search, date filter, CSV/JSON, "Save with Memex"), `settings-integrations-page-object.ts` (X Integration, X sync, Instagram, TikTok, Facebook Reels, Kindle sections; toggles by "Toggle …" labels), `result-card-page-object.ts` (action menu "Copy", "Edit copy template"), `result-template-editor-page-object.ts`, `migrate-page-object.ts`, `migration-banner-page-object.ts`, `reddit-post-page-object.ts` (extension: injected "Save to Memex" button on a real reddit.com post).
- Fixtures (`testing/e2e/fixtures.ts`): `signIn`; `enableFeatureFlag(user, 'kindleImport')`; `setKindleImportStatus(user, {status:'error', errorMessage})`; `saveRealPage(user, url)` via the normal save path (setup only); `createTwitterBotUser(handle)` + `saveRealPageFor(botUser, url)`; `insertMigrationRun(user, status)`; read helpers for `content_entities` / `user_content_entities` / `user_content_entity_tags` / `user_profiles.settings` scoped to ids returned after the action; `goOffline`/`goOnline`.
- Assets: a real `My Clippings.txt`; a chosen public non-political Reddit post URL; for replay tests, new real captures for Instagram and Facebook.

## Open questions for Oliver

1. Should the e2e namespace get a social-provider key (`MEMEX_SOCIAL_API_KEY` for the Memex Social API, or SocialCrawl) so feed saves can assert real titles live? Without it, X/LinkedIn/Instagram/TikTok/Facebook content stays at adapter-replay level and live tests only assert the row and tag.
2. Do you want dedicated test accounts for X, LinkedIn, Instagram, TikTok and Facebook (and Amazon for Kindle)? Without them those site flows cannot be black-box tested; with them, headless sign-in will still hit bot checks, so a saved browser profile per account would be needed.
3. The existing replay fixtures include an Andrew Yang profile and a "Mindf\*ck: Inside Cambridge Analytica" Open Library lookup. Keep them, or replace them with non-political captures?
4. Can you provide a real `My Clippings.txt` (non-political books) for the Kindle clippings tests? It must be real Kindle output to satisfy the no-synthetic-data rule.
5. Substack import has background code but no button or sender. Is it meant to be reachable (website or app), or should it be removed? Until then it is marked not-applicable.

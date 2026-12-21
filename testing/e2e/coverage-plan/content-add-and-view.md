# Coverage plan: adding content and viewing it

Area owner: test round Dec 2026. Read-only mapping; written 2026-12-08 from the
`release/20261206` checkout (with other agents' uncommitted edits in the tree).

Scope folders (`client/src/features/`): save-outbox, content-extraction,
cloud-functions, content-viewer, reader-sidebar, transcript-display, video,
youtube, browser-pdf-viewer, pdf-metadata, images, image-support,
image-compression, media-transcription, arxiv, svg-renderer. The add-content
entry points live in folders other plans may also map (dashboard, search,
in-page-ui, mobile touchpoint); they are listed here once, in
"Add-content entry points", and the coordinator decides which manifest key
owns them.

Stability note: git history of every scope folder starts at 2026-11-22 (the
`frontend/`→`client/` rename), so commit counts only show the last two weeks.
content-viewer (15 commits, viewer isolation hardened 11-30/12-01),
reader-sidebar (12, X video transcript fix 11-24) and media-transcription (8,
X video action button fix 11-23) move fastest.

---

## Content types the save pipeline supports

Source of truth: `common/src/features/page-interactions/types.ts:61-94`
(`WebContentType`, `InternalContentType`), the enrichment switch in
`server/src/features/content-enrichment/logic/content-enrichment.ts:715-905`,
and `SPECIAL_VIEWER_CONTENT_TYPES` in `client/src/utils/open-in-viewer.ts:9`.
EPUB is **not** a supported type: no client or server code accepts it; the
dashboard file picker accepts `application/pdf,.pdf,image/*` only
(`client/src/features/dashboard/ui/overlays/dashboard-file-drop-overlay.tsx:141`).

Provider legend: **free-net** = direct public fetch, needs internet only;
**social** = social provider adapter (`server/src/features/social-content/services/provider-config.ts`,
mode `memex` needs `MEMEX_SOCIAL_API_KEY`, mode `socialcrawl` needs
`SOCIALCRAWL_API_KEY`; both paid external APIs); **OR** = OpenRouter (paid,
`OPENROUTER_API_KEY`); **STT** = media transcription worker
(`server/src/features/media-transcription/runtime/server.mjs`, runs locally on
the background-workers port but calls xAI / Groq speech-to-text, paid).

| Type                                       | How a user adds it                                                | Save/fetch                                                                         | Enrichment                                                                                         | Viewer (`/read?contentId=`)                                           |
| ------------------------------------------ | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| web                                        | URL, extension Save Page, mobile share                            | free-net (server `fetchPublicWebPageContent`) or extension-extracted HTML          | web enricher; default summary via user's provider-runtime connection, else OR `qwen/qwen3.7-flash` | web reader                                                            |
| substack                                   | URL, extension                                                    | free-net                                                                           | web enricher + summary (OR)                                                                        | web reader                                                            |
| pdf                                        | URL, file picker, drop, extension (native PDF viewer, arXiv)      | client parses XMP/metadata (`pdf-metadata`), uploads bytes; server `pdf-ingestion` | own pipeline: per-page vision model via OR (`DEFAULT_PDF_VISION_MODEL`), cover image, chunks       | PDF viewer (embedpdf)                                                 |
| youtube, youtubeShorts                     | URL, extension on youtube.com, mobile share                       | social (`youtube-video`)                                                           | social transcript (`youtube-transcript`); STT fallback via `youtube-audio`; summary OR             | YouTube backend + reader sidebar transcript                           |
| youtubeChannel                             | URL                                                               | social                                                                             | social channel info                                                                                | unsupported card                                                      |
| twitter, twitterProfile                    | URL, extension (X like/bookmark/retweet hooks)                    | social (`x-post`) / X API                                                          | images OR vision, video STT, summaries OR                                                          | web reader (twitter document) when opened from card; else unsupported |
| reddit, subreddit                          | URL, extension                                                    | social                                                                             | video STT, summaries                                                                               | unsupported                                                           |
| linkedin, linkedinCompany, linkedinProfile | URL, extension                                                    | social                                                                             | social                                                                                             | unsupported                                                           |
| instagram, instagramProfile                | URL, extension hooks                                              | social                                                                             | social                                                                                             | unsupported                                                           |
| tiktok, rumble, rumbleChannel, facebook    | URL                                                               | social                                                                             | social (+ STT for facebook)                                                                        | unsupported                                                           |
| substackPublication                        | URL                                                               | social (`substack-publication-search`)                                             | no-op                                                                                              | unsupported                                                           |
| book, audiobook                            | Kindle import, book URLs                                          | books service                                                                      | book enricher                                                                                      | unsupported                                                           |
| pinterest                                  | URL detection only                                                | —                                                                                  | not in `ENRICHABLE_CONTENT_TYPES`                                                                  | unsupported                                                           |
| chatgpt, claude                            | extension on chat pages                                           | extension extraction                                                               | no-op (index only)                                                                                 | unsupported                                                           |
| image                                      | file picker, drop, mobile share, YouTube Snapshot, PDF screenshot | image upload to object storage (`image-support` background `uploadImage`)          | image analysis via OR vision                                                                       | no viewer; shown inline in result card                                |
| transcribedMedia                           | (voice memos removed 2026-11-21)                                  | —                                                                                  | no-op                                                                                              | —                                                                     |
| annotation, selector, chatThread           | notes/highlights/chat (other areas)                               | —                                                                                  | annotation/selector enrichers                                                                      | —                                                                     |

Pipeline stages (`server/src/features/AGENTS.md`): `save-content-entity`
(fetch) → `enrich-content` → `index-content` (selectors, `content_search_chunks`,
Qdrant points, embeddings). Durable status: `content_processing_requests`
(`fetch_status`, `enrichment_status`, `indexing_status`, errors);
`content_entities.lifecycle_status` (`enrichment-done`, `indexing-done`).
PDF marks the wrapper's enrichment/indexing `skipped` and runs its own
pipeline (`pdf_ingestion_jobs`).

### What runs on localhost

| Stage                                | Provider                                                                | Paid / external      | Runs on an isolated localhost namespace?                                                                                                                             |
| ------------------------------------ | ----------------------------------------------------------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web page fetch                       | direct HTTPS fetch                                                      | free, needs internet | yes                                                                                                                                                                  |
| PDF bytes upload + metadata          | local object storage, client XMP parse                                  | free                 | yes                                                                                                                                                                  |
| PDF page extraction (text/vision)    | OR vision model                                                         | **paid**             | only with `OPENROUTER_API_KEY` (in `server/.env.local`)                                                                                                              |
| Image upload                         | local object storage                                                    | free                 | yes                                                                                                                                                                  |
| Image description                    | OR vision                                                               | **paid**             | only with OR key                                                                                                                                                     |
| Social fetch (YouTube, X, Reddit, …) | social provider                                                         | **paid** external    | only if namespace sets `MEMEX_SOCIAL_PROVIDER_MODE=socialcrawl` (key in `.env.local`) or `MEMEX_SOCIAL_API_KEY`; default mode `memex` without key → `not_configured` |
| YouTube transcript                   | social `youtube-transcript`                                             | **paid**             | as above                                                                                                                                                             |
| Generate transcript from audio       | social `youtube-audio` + STT (xAI/Groq)                                 | **paid** ×2          | needs social key + `GROQ_API_KEY`/`XAI_API_KEY`                                                                                                                      |
| Default summary                      | user's connected provider runtime, else OR qwen                         | **paid** (OR)        | with OR key                                                                                                                                                          |
| Embeddings                           | OR `google/gemini-embedding-2` (`server/src/utils/embedding-config.ts`) | **paid**             | with OR key; without it `indexing_status` fails                                                                                                                      |
| Qdrant writes, selectors, chunks     | local Qdrant/Postgres                                                   | free                 | yes                                                                                                                                                                  |

---

## Add-content entry points (cross-folder: dashboard, search, in-page-ui, mobile)

Surfaces: web (dashboard action bar "Add" menu, search field, drop overlay) | extension (in-page sidebar Save, arXiv, Chrome PDF viewer) | mobile (OS share sheet)
Stability: stable (web Add URL and file upload), unstable for mobile share (2026-11-29/30 mobile shell redesign, untested on device per Oliver's notes)

### Workflow: add-single-url

- Intent: save one web page by pasting its link.
- Entry point(s): web dashboard `Add` button → menu item "Add URL(s)" (`client/src/features/dashboard/ui/action-bar/index.tsx`) → dialog with textbox "URLs to import" → button "Import URLs" (`action-bar/add-content-overlay.tsx:176,224`); logic `importAddContentUrls` (`action-bar/logic.ts:685`) → `importDashboardUrls` (`global-ui-state/ui/base-logic.ts:3588`).
- Starting state: signed-in account with credits, empty library. Fixture: account + credit balance only.
- Steps: open Add menu → Add URL(s) → paste URL → Import URLs.
- Acceptance: dialog closes; a card with the page's real title appears in the library; survives reload. Persisted: one new `user_content_entities` row for the user joined to a `content_entities` row of `type='web'` whose `normalized_url` matches; a `content_processing_requests` row for that user/url with `fetch_status='completed'` (before/after count).
- Cases: main path + reload; URL with tracking query string (normalized); already-saved URL (no duplicate row, card stays single); invalid text ("not a link") → failed-import card "Failed to process saved content" with Retry/Remove (`search/ui/content-types/web.tsx:695-717`); unreachable host (DNS fail / 404) → failed card; empty textbox → Import does nothing; insufficient credits → failure with credit message (`getUrlImportCreditFailureMessage`); signed-out → redirected to sign-in; backend offline at submit → failure visible, then retry succeeds after `goOnline()`.
- Layer: black-box E2E (web).
- Real data needed: a stable, non-political public article (e.g. a Wikipedia science article or MDN page); expectations read from the live page title.
- Blockers: internet. Card title needs no paid provider; searchable-by-body needs embeddings (see `saved-content-becomes-searchable`).
- Priority: P0

### Workflow: add-url-with-tags

- Intent: tag content while adding it.
- Entry point(s): same dialog, control "Assign tags to imported content" (`add-content-overlay.tsx:319`).
- Starting state: account with one existing tag (fixture creates the tag).
- Steps: open Add URL(s) → paste URL → pick tag → Import URLs.
- Acceptance: card shows the tag; reload keeps it. Persisted: tag link row for the new entity id (tags table owned by tagging plan).
- Cases: existing tag; no tag; multiple tags.
- Layer: black-box E2E (web).
- Real data needed: one public article.
- Blockers: none beyond internet.
- Priority: P1

### Workflow: add-multiple-urls

- Intent: bulk-add several links at once.
- Entry point(s): same dialog; comma or newline separated; batch path `saveContentEntityBatch`; progress shown by the import progress button (`dashboard/import-progress-button.tsx`).
- Starting state: account with credits.
- Steps: paste 3 URLs separated by newline and comma → Import URLs → watch progress.
- Acceptance: progress reaches done; 3 cards; persisted: 3 `user_content_entities` rows, 3 processing requests.
- Cases: all valid; one invalid among valid (2 saved + 1 failed card); duplicates within the input collapse; boundary: exactly 1 URL takes the single path, 2 URLs the batch path.
- Layer: black-box E2E (web).
- Real data needed: 3 stable public articles.
- Blockers: internet.
- Priority: P1

### Workflow: add-url-per-content-type

- Intent: any supported link type lands in the library as its own type.
- Entry point(s): Add URL(s) dialog.
- Starting state: account with credits.
- Steps: one case per URL-detectable type: web, substack post, PDF URL (goes through `savePdfUrlToLibrary`), youtube, youtubeShorts, youtubeChannel, twitter post, twitterProfile, reddit post, subreddit, linkedin post/company/profile, instagram post/profile, tiktok, rumble, rumbleChannel, facebook.
- Acceptance: card renders with the type's card layout and real title/author; persisted `content_entities.type` equals the expected type for the new entity.
- Cases: one URL per type; no permutations.
- Layer: black-box E2E (web) for web, pdf, substack (free); for social types black-box E2E only when the namespace has a social provider key, otherwise provider adapter replay tests on recorded real responses (`server/src/features/social-content`).
- Real data needed: real public posts/channels per platform (coordinator reads URLs from Oliver's production library, read-only).
- Blockers: social types need a paid social provider key and network; some platforms (LinkedIn, Instagram, Facebook) rate-limit or require login.
- Priority: P0 web/pdf/youtube; P1 twitter/reddit/substack; P2 the rest

### Workflow: add-url-from-search-field

- Intent: paste a link into the dashboard search field and save it.
- Entry point(s): dashboard search field; URL detection `getImportableWebUrls` (`search/ui/search-container/web-url-import.ts:41`).
- Starting state: account with credits.
- Steps: paste URL into search → choose the save/import action offered.
- Acceptance: same as add-single-url.
- Cases: single URL; multiple URLs separated by comma; text that is not a URL stays a search.
- Layer: black-box E2E (web).
- Real data needed: public article.
- Blockers: none.
- Priority: P1

### Workflow: upload-pdf-file

- Intent: add a local PDF.
- Entry point(s): `Add` → "Add PDFs and images" (`action-bar/index.tsx:217`) → file input "Choose PDF or image files" (`dashboard-file-drop-overlay.tsx:140`); handler `uploadDroppedFiles` (`dashboard/logic.ts:625`) → `importPdfToLibrary` (`client/src/utils/import-pdf-to-library.ts`).
- Starting state: account with credits; a real public PDF file on disk (e.g. an arXiv paper downloaded once, provenance recorded).
- Steps: choose file → wait for pending card → card shows title.
- Acceptance: pending PDF card appears, then a PDF card whose title comes from the PDF's own metadata/first page; reload keeps it. Persisted: `content_entities` `type='pdf'` with fingerprint `external_id`, source object in object storage, `user_content_entities` row, `pdf_ingestion_jobs` row for the entity.
- Cases: PDF with XMP title; PDF without metadata title (falls back to file name/first page); same PDF uploaded twice (dedup by fingerprint, one entity); file named `.pdf` with wrong MIME still accepted; corrupt/non-PDF bytes named `.pdf` → visible failure (`dashboardPdfImportFailed`); over-page credit limit (`maxBillablePages`) → user sees limit; signed out.
- Layer: black-box E2E (web).
- Real data needed: real public PDFs (arXiv paper, a public-domain report).
- Blockers: page text extraction and searchability need OR (paid vision model).
- Priority: P0

### Workflow: upload-image-file

- Intent: add a local image.
- Entry point(s): same file input; `imageSupport.uploadImage` (`image-support/background/index.ts`).
- Starting state: account; real public-domain image files (Wikimedia Commons, provenance recorded).
- Steps: choose image → pending preview card → saved image card.
- Acceptance: image card shows the uploaded picture; reload keeps it. Persisted: `content_entities` `type='image'` + stored object in image storage for the new id.
- Cases: one per accepted MIME: PNG, JPEG (`image/jpg` normalized), GIF, WebP, SVG; unsupported file (e.g. `.txt`, `.epub`) → toast "Drop a PDF, PNG, JPEG, GIF, WebP, or SVG file." (`dashboard/logic.ts`); empty file → "Image bytes are empty"; mixed selection of image + PDF; signed out → "User is not authenticated".
- Layer: black-box E2E (web).
- Real data needed: Commons images.
- Blockers: description enrichment needs OR (paid); upload itself is local.
- Priority: P0

### Workflow: drop-files-on-dashboard

- Intent: drag files onto the dashboard.
- Entry point(s): dashboard drop overlay "Drop any PDF or image" (`dashboard-file-drop-overlay.tsx:64-70`), `handleFileDrop` (`dashboard/ui/dashboard-file-drop-logic.ts:108`).
- Starting state: account.
- Steps: drag a PDF and an image over the dashboard → overlay shows → drop.
- Acceptance: as upload-pdf-file / upload-image-file; overlay closes.
- Cases: PDF + image; non-file drag (text) does not open import; `My Clippings.txt` routes to the Kindle import dialog (owned by the Kindle plan).
- Layer: black-box E2E (web) if the E2E engine supports synthetic file drag; otherwise UI Logic integration for `DashboardFileDropLogic` (risk: only routing, upload covered by picker test).
- Real data needed: same files as above.
- Blockers: drag-and-drop of OS files in the E2E engine.
- Priority: P1

### Workflow: retry-or-remove-failed-import

- Intent: recover from a failed link import.
- Entry point(s): failed card buttons "Retry" and remove (`search/ui/content-types/web.tsx:700-730`), failed URL inbox actions in `page-interactions/background`.
- Starting state: a failed import produced in the same test through the UI (an unreachable URL, or backend offline via `goOffline()`).
- Steps: Retry after recovery; or Remove.
- Acceptance: Retry turns the card into the saved item (entity row appears); Remove deletes the card and the failed inbox entry (gone after reload).
- Cases: retry success after `goOnline()`; retry still failing; remove.
- Layer: black-box E2E (web).
- Real data needed: public article.
- Blockers: none.
- Priority: P0

### Workflow: extension-save-page

- Intent: save the page I am reading.
- Entry point(s): extension in-page sidebar action "Save Page" (label Save/Saved, `in-page-ui/ui/sidebar/index.tsx:987-1020`), configured `savePage` hotkey (default shown with Shift), `globalLogic.savePage` (`global-ui-state/ui/base-logic.ts:2186`); extraction via `content-extraction` `getPageEntityData`.
- Starting state: extension installed and signed in to the namespace backend.
- Steps: open a real article → open sidebar → Save Page.
- Acceptance: button turns to "Saved" (filled heart); the page appears in the web dashboard; persisted entity + user library row for that URL; reload of the page still shows Saved.
- Cases: button; hotkey; already saved page shows Saved and offers Delete; save on a YouTube video page (type youtube); save on a PDF tab; backend offline → error visible, then outbox replay (see save-outbox).
- Layer: black-box E2E (extension).
- Real data needed: public articles, a YouTube video.
- Blockers: headless extension harness; YouTube type needs social key.
- Priority: P0

### Workflow: extension-arxiv-save-and-view

- Intent: save or open an arXiv paper from arxiv.org.
- Entry point(s): injected buttons "Save to Memex" / "Saved to Memex" / "View in Memex" on `/abs/` pages and "memex" links on `/list` pages (`arxiv/content-script/index.ts:13-16`).
- Starting state: extension signed in.
- Steps: open a real arXiv abstract page → Save to Memex; View in Memex.
- Acceptance: label becomes "Saved to Memex"; PDF entity in library; View opens `/read` viewer with the PDF.
- Cases: abs page save; list page link; already saved.
- Layer: black-box E2E (extension).
- Real data needed: a real arXiv paper (non-political, e.g. a math/CS paper).
- Blockers: arxiv.org network; PDF page extraction paid.
- Priority: P2

### Workflow: extension-chrome-pdf-viewer-button

- Intent: act on a PDF open in Chrome's built-in viewer.
- Entry point(s): "Memex" button injected into the native viewer toolbar (`browser-pdf-viewer/content-script/index.ts:7-8`).
- Starting state: extension signed in.
- Steps: open a public PDF URL → click Memex button.
- Acceptance: Memex PDF viewer/sidebar opens for that PDF; saving persists a pdf entity.
- Cases: main path only.
- Layer: black-box E2E (extension), if headless Chromium exposes the native PDF viewer; otherwise not testable headless (record as blocker).
- Real data needed: public PDF.
- Blockers: headless Chromium usually has no built-in PDF viewer.
- Priority: P2

### Workflow: mobile-share-url

- Intent: share a link from another app into Memex.
- Entry point(s): OS share sheet → Memex (`client/touchpoints/mobile/src/features/welcome/logic/shared-file.ts`, `ui/mobile-share-intent.ts`, save queue `background/save-queue.ts`).
- Starting state: signed-in mobile app.
- Steps: share a Safari/Chrome page URL to Memex.
- Acceptance: Memex shows completion; item appears in the library; persisted entity for the user.
- Cases: URL; text containing a URL; sign-in changed since queued → "Your sign-in changed. Sign in to the account that saved this link, then retry." (`save-queue.ts:288`) + retry; offline then retry.
- Layer: black-box E2E (mobile) via `e2e.mobile.config.ts` / simulator device tools.
- Real data needed: public article.
- Blockers: simulator share-sheet automation; mobile shell recently redesigned.
- Priority: P1

### Workflow: mobile-share-image

- Intent: share a photo into Memex.
- Entry point(s): same; image files read as data URLs (`shared-file.ts:8-28`), at most 2 concurrent reads. PDFs are not forwarded by the share path.
- Starting state: signed-in app; a real public-domain image in the simulator photo library (`simctl addmedia`).
- Steps: share image → Memex.
- Acceptance: image card appears; persisted image entity + object.
- Cases: one image; several images; a PDF share (not supported: record the actual visible behaviour).
- Layer: black-box E2E (mobile).
- Real data needed: Commons image.
- Blockers: simulator automation.
- Priority: P2

---

## save-outbox (client/src/features/save-outbox)

Surfaces: extension and web background (no own UI)
Stability: stable (1 commit since rename)

### Workflow: failed-save-replays-later

- Intent: a save made while the backend is unreachable is not lost.
- Entry point(s): any save; failure path `enqueueFailedSaveRequest` and `replayQueuedSaveRequests` on an interval (`page-interactions/background/index.ts:1030-1090`); storage `save-outbox/storage/index.ts`.
- Starting state: signed in.
- Steps: `goOffline()` → Save Page / Add URL → `goOnline()` → wait for replay.
- Acceptance: item appears in the library after recovery without user re-entry; persisted entity row created after reconnect (count before/after).
- Cases: offline then online; insufficient-credits errors are not queued (`SAVE_INSUFFICIENT_CREDITS_ERROR_CODE`); signed-out user is not queued.
- Layer: black-box E2E (extension) for the main path; UI Logic integration for the credits/no-user rules (risk: rules only, no UI).
- Real data needed: public article.
- Blockers: replay interval length (`SAVE_OUTBOX_RETRY_INTERVAL_MS`) may make the E2E slow.
- Priority: P1

---

## Enrichment and indexing (server pipeline, seen through the UI)

Surfaces: web (library cards, search), extension sidebar, mobile
Stability: stable architecture; providers unstable on localhost (keys)

### Workflow: saved-content-becomes-searchable

- Intent: after saving, I can find the item by words from its body.
- Entry point(s): add-single-url, then dashboard search.
- Starting state: account; saved via the UI in the same test.
- Steps: add a real article → wait for processing → search for a distinctive phrase from the live article body.
- Acceptance: result card for the item; persisted `content_processing_requests.indexing_status='completed'` and `content_search_chunks` rows for the entity id.
- Cases: web page; PDF (phrase from page 2); YouTube video (phrase from transcript).
- Layer: black-box E2E (web).
- Real data needed: live article; phrase read from the live page at test time.
- Blockers: embeddings require OR (paid) — without the key indexing fails; social key for YouTube.
- Priority: P0

### Workflow: processing-failure-is-visible

- Intent: when a save fails I see it and can act.
- Entry point(s): pending card "Processing saved content" → "Failed to process saved content" (`search/ui/content-types/web.tsx:692-696`); PDF import failed state (`dashboardPdfImportFailed`); image upload failed (`emitPendingUploadFailed`).
- Starting state: account.
- Steps: add an unreachable URL; upload a corrupt PDF.
- Acceptance: failure tooltip/state on the card with Retry/Remove; failed fetch row has `fetch_status='failed'` with error text.
- Cases: fetch failure; PDF failure; image failure. Enrichment/indexing failures: no user-visible surface found (see open questions).
- Layer: black-box E2E (web).
- Real data needed: a real unreachable host (e.g. reserved `.invalid` TLD — real DNS failure, not fabricated content).
- Blockers: none.
- Priority: P1

### Workflow: image-gets-description

- Intent: an uploaded image is findable by what it shows.
- Entry point(s): upload-image-file then search.
- Starting state: account.
- Steps: upload a Commons photo → search for its subject.
- Acceptance: image card in results; persisted description in entity metadata.
- Cases: main path only.
- Layer: black-box E2E (web), else provider adapter replay of a recorded OR vision response.
- Real data needed: Commons photo with a clear subject.
- Blockers: OR vision (paid).
- Priority: P2

### Workflow: pdf-pages-ingested

- Intent: a PDF's pages are extracted so I can read and search them.
- Entry point(s): upload-pdf-file.
- Starting state: account.
- Steps: upload → wait for ingestion → open the viewer and search.
- Acceptance: card leaves the indexing state; `pdf_ingestion_jobs` completed and chunks exist for the entity.
- Cases: text PDF; scanned PDF (vision path).
- Layer: backend entry test for the ingestion stages with recorded real OR responses; one black-box E2E for the main path when an OR key is present.
- Real data needed: real PDFs; recorded OR responses with provenance.
- Blockers: paid OR.
- Priority: P1

---

## content-viewer (client/src/features/content-viewer)

Surfaces: web route `/read?contentId=<id>[&selectorId=]` (`client/src/utils/open-in-viewer.ts:55-123`), opened from library cards; extension and mobile (mobile adds a viewer query param, PDFs excluded)
Stability: unstable (viewer isolation and page bridge reworked 2026-11-30 and 2026-12-01; 15 commits in two weeks)

### Workflow: read-saved-web-page

- Intent: read a saved article inside Memex.
- Entry point(s): library card click → `/read?contentId=`; web backend `backends/web/renderer.tsx` ("Document content" region), "Open original" link (`ui/page.tsx:2855`).
- Starting state: an article saved earlier in the test via the UI, or a fixture that saves a real article through the API as a prerequisite (not under test here).
- Steps: open card → read → Open original.
- Acceptance: "Document content" contains the live article's heading; notes sidebar "My Notes" shown; reload keeps the document; Open original targets the source URL.
- Cases: web; substack; twitter post rendered as twitter document ("View on X", quoted post); deep link with `selectorId` scrolls to the highlight; unknown `contentId` → "Failed to load document" (`ui/page.tsx:2887`); another user's private content → refused; signed out → sign-in.
- Layer: black-box E2E (web).
- Real data needed: real article, real X post (social key).
- Blockers: twitter case needs social key.
- Priority: P0

### Workflow: unsupported-type-shows-placeholder

- Intent: content without a viewer shows a clear message.
- Entry point(s): `/read?contentId=` for e.g. a reddit item; `backends/unsupported/index.tsx` ("Viewing this content type is currently unsupported in Memex Viewer…").
- Starting state: a saved non-viewer type.
- Steps: open it in the viewer.
- Acceptance: placeholder with the item's title; notes sidebar still available.
- Cases: one type.
- Layer: black-box E2E (web).
- Real data needed: real reddit post (social key) — or a real image item (free) if images route here.
- Blockers: social key for most types.
- Priority: P2

### Workflow: read-pdf

- Intent: read a saved PDF.
- Entry point(s): PDF card → `/read`; PDF backend (`backends/pdf/`), toolbar in `ui/page.tsx:1040-2153`.
- Starting state: a PDF saved via the UI (or fixture prerequisite).
- Steps: open → scroll pages → zoom in/out → type zoom percentage → toggle search and search a word → open chapters → page settings → download original → fullscreen → print.
- Acceptance: pages render with the real PDF's first-page text; zoom percentage changes; search highlights a real word from the PDF; "Download original PDF" downloads bytes identical in size to the upload; unavailable option shows "This PDF option is unavailable for this document".
- Cases: zoom boundaries (min/max); search with no match; PDF without outline (chapters empty); PDF by URL vs uploaded; reload keeps page position if persisted.
- Layer: black-box E2E (web).
- Real data needed: real public PDF with an outline.
- Blockers: none for rendering (local); search text depends on ingestion (paid OR) or client-side text layer.
- Priority: P0 (open + render + zoom), P1 (search, chapters, download), P2 (print, fullscreen, security, export options)

### Workflow: pdf-highlight-and-screenshot

- Intent: highlight text or capture a region in a PDF.
- Entry point(s): text selection → highlight; "Open PDF annotation tools" (Shapes, Colors); "Take PDF screenshot" (`ui/page.tsx:1517,2153`); renderer errors "Failed to save PDF highlight" etc. (`backends/pdf/renderer.tsx`).
- Starting state: saved PDF.
- Steps: select text → highlight; change color; delete highlight; take a region screenshot.
- Acceptance: highlight visible and listed in notes; persists after reload; persisted annotation/selector row for the entity; screenshot creates an image reference.
- Cases: create, recolor, delete; save failure (offline) shows the error and rolls back.
- Layer: black-box E2E (web). Coordinate with the annotations plan, which may own highlights.
- Real data needed: real PDF.
- Blockers: none.
- Priority: P1

### Workflow: watch-youtube-in-viewer

- Intent: watch a saved video with its transcript next to it.
- Entry point(s): YouTube card → `/read`; YouTube backend iframe "YouTube video" (`backends/youtube/renderer.tsx:63`) + reader sidebar.
- Starting state: saved YouTube video with transcript.
- Steps: open → play → transcript panel shows.
- Acceptance: iframe for the real video id; transcript lines from the real transcript.
- Cases: video with transcript; Shorts; video without captions (see reader-sidebar).
- Layer: black-box E2E (web).
- Real data needed: real Creative-Commons/educational YouTube video with captions.
- Blockers: social key; YouTube iframe playback in headless.
- Priority: P0

---

## reader-sidebar (client/src/features/reader-sidebar)

Surfaces: web viewer sidebar, extension sidebar on youtube.com / X / social video pages
Stability: unstable (X video transcript fix 2026-11-24; 12 commits)

### Workflow: transcript-loads-or-recovers

- Intent: see the transcript, or recover when it is missing.
- Entry point(s): `reader-sidebar/ui/index.tsx:118-160`: progress label, "Transcript not loaded" + Retry, "No transcript — This video has no transcript. Generate from audio."
- Starting state: saved video.
- Steps: open video; on failure press Retry; on no-transcript press Generate from audio.
- Acceptance: transcript appears; generation progress label then transcript; persisted transcript chunks/selectors for the entity.
- Cases: captions available; captions missing → generate from audio; provider failure → Retry.
- Layer: black-box E2E (web/extension); provider failure path as UI Logic integration (risk: forcing provider failure in E2E needs a broken key).
- Real data needed: one video with captions, one without.
- Blockers: social key + STT key (paid).
- Priority: P1

### Workflow: export-transcript-selection

- Intent: copy part of a transcript.
- Entry point(s): "Reader export options" menu → Copy Markdown / Copy HTML / Copy rich text; "Clear selection of N sections" (`reader-sidebar/ui/index.tsx:240-275`).
- Starting state: video with transcript.
- Steps: select 2 segments → export menu → Copy Markdown.
- Acceptance: clipboard holds the real transcript text of the selected segments.
- Cases: each format; no selection copies all; clear selection.
- Layer: black-box E2E (web).
- Real data needed: real transcript.
- Blockers: clipboard access in headless.
- Priority: P2

### Workflow: add-transcript-reference-to-note

- Intent: quote transcript lines in a note.
- Entry point(s): segment action → add to editor; error "Could not add this transcript reference." (`reader-sidebar/ui/logic.ts:1041,1119`).
- Starting state: video with transcript.
- Steps: select segment → add to note → save note.
- Acceptance: note shows the quoted segment with timestamp; persisted annotation + media_range selector.
- Cases: one segment; range of segments.
- Layer: black-box E2E (web). Coordinate with annotations plan.
- Real data needed: real transcript.
- Blockers: social key.
- Priority: P1

---

## transcript-display (client/src/features/transcript-display)

Surfaces: inside reader-sidebar (web viewer, extension)
Stability: stable (6 commits)

### Workflow: search-and-seek-transcript

- Intent: find a moment in the video by text.
- Entry point(s): "Search transcript" field, "Follow playback" toggle, segment click (`transcript-display/ui/index.tsx:154,246`); load error "Failed to load transcript" (`:306`).
- Starting state: video with transcript open in viewer.
- Steps: type a word from the transcript → click matching segment → player seeks; toggle Follow playback.
- Acceptance: filtered/highlighted segments contain the word; player time equals the segment start.
- Cases: match; no match; follow on/off.
- Layer: black-box E2E (web).
- Real data needed: real transcript.
- Blockers: headless video playback for seek assertion.
- Priority: P1

---

## video (client/src/features/video)

Surfaces: web viewer and extension (mini player when scrolling away from the video)
Stability: stable (8 commits)

### Workflow: use-mini-player

- Intent: keep watching while reading notes.
- Entry point(s): mini player controls "Drag mini player", "Add timestamp to editor", "View Transcript", "View Notes", "Close mini player" (`video/ui/mini-player/index.tsx:94-187`); error "Could not read the current video timestamp." (`logic.ts:206`).
- Starting state: video open in viewer.
- Steps: trigger mini player → add timestamp → view transcript → close.
- Acceptance: editor receives a timestamp chip matching the playback time; panels switch.
- Cases: each control once.
- Layer: black-box E2E (web).
- Real data needed: real video.
- Blockers: headless playback.
- Priority: P2

---

## youtube (client/src/features/youtube)

Surfaces: extension background + in-page YouTube injections (`in-page-ui/ui/youtube-injections/`), reused inside the web viewer through `content-viewer/youtube-injection-integration.ts`
Stability: stable (5 commits)

### Workflow: youtube-snapshot

- Intent: capture the current frame as a note reference.
- Entry point(s): action "Snapshot" (`in-page-ui/ui/youtube-injections/index.tsx:626`), logic `getScreenshot` → `video_screenshot` selector + image upload (`logic.ts:2059-2170`).
- Starting state: signed in; video open on youtube.com (extension) or in viewer.
- Steps: pause at a time → Snapshot.
- Acceptance: screenshot appears in the note editor; persisted selector `selector_type='video_screenshot'` and stored image for that video entity; signed out → "User must be authenticated to save screenshots".
- Cases: main; signed out; upload failure → "Error uploading screenshot" visible.
- Layer: black-box E2E (extension), viewer variant P2.
- Real data needed: real video.
- Blockers: canvas capture of cross-origin video may be blocked in headless.
- Priority: P1

### Workflow: youtube-add-note-and-speed

- Intent: add a timestamped note; change playback speed.
- Entry point(s): "Memex: Add Note", "Decrease speed", "Increase speed" (`youtube-injections/index.tsx:434-1091`).
- Starting state: video page.
- Steps: Add Note at a time → save; change speed.
- Acceptance: note with timestamp persisted (annotation row); speed label updates.
- Cases: speed min/max boundary.
- Layer: black-box E2E (extension).
- Real data needed: real video.
- Blockers: extension harness.
- Priority: P1 (note), P2 (speed)

### Workflow: youtube-summarize

- Intent: get an AI summary of the video.
- Entry point(s): "Summarize" (`youtube-injections/index.tsx:920`).
- Starting state: video with transcript, AI provider connected or credits.
- Steps: Summarize.
- Acceptance: summary text appears in the sidebar/chat.
- Cases: main; no provider/credits → prompt.
- Layer: black-box E2E (extension) — likely owned by the AI-chat plan.
- Real data needed: real video.
- Blockers: paid AI.
- Priority: P2

---

## media-transcription (client/src/features/media-transcription)

Surfaces: extension on social video pages (X, Reddit, Facebook, …), reader sidebar view "Video Transcript" with "Reload transcript"
Stability: unstable (X video action button fixed 2026-11-23; X transcript skip fixed 2026-11-24, per memory not yet deployed)

### Workflow: transcribe-social-video

- Intent: get a transcript of a video in a social post.
- Entry point(s): "Video actions" menu (`media-transcription/ui/video-action-menu/index.tsx:47`; transcribe / timestamp / summarize actions), sidebar view "Video Transcript" + "Reload transcript" (`ui/sidebar-view/index.tsx:50-63`).
- Starting state: extension signed in with credits; real public X post with a short video.
- Steps: open post → Video actions → transcribe → sidebar shows progress then transcript.
- Acceptance: transcript text in sidebar; persisted transcript on the post entity / processing request.
- Cases: post with video; quoted post with video; reload transcript; provider failure.
- Layer: black-box E2E (extension) with keys; otherwise backend entry test with recorded STT response.
- Real data needed: real public non-political X video post.
- Blockers: X login in headless browser, social key, STT key (paid ×2).
- Priority: P1

---

## image-support (client/src/features/image-support)

Surfaces: web/extension/mobile everywhere an image renders (`ResolvedImage`), image upload background module
Stability: stable (6 commits)

### Workflow: uploaded-and-remote-images-render

- Intent: images in my library show up reliably.
- Entry point(s): `image-support/ui/resolved-image.tsx`, allowed remote hosts `allowed-remote-image-host-patterns.json`, cached fetcher.
- Starting state: library with an uploaded image and a saved article with a lead image.
- Steps: open dashboard; reload.
- Acceptance: both images visible after reload (not broken); upload path persisted (see upload-image-file).
- Cases: uploaded image; remote host on allow list; remote host unreachable → fallback/placeholder visible.
- Layer: black-box E2E (web) for render; unit for host allow-list matching (risk: pure pattern logic).
- Real data needed: real article with lead image.
- Blockers: none.
- Priority: P1

---

## Not-applicable or covered through other workflows

- **cloud-functions** — internal transport to backend functions (`services/function-request.ts`); no UI. Covered by every save workflow.
- **content-extraction** — extension page-metadata/HTML extraction service; no own UI. Covered by `extension-save-page`.
- **pdf-metadata** — client XMP/metadata parse during PDF import; covered by `upload-pdf-file` (title case). Unit test candidate for XMP parsing with real PDFs.
- **images** — `file-to-base64` utility only.
- **image-compression** — browser compression helper used before upload; covered by `upload-image-file`.
- **svg-renderer** — no importer found outside the folder (`rg svg-renderer`); likely dead code. Not-applicable.
- **browser-pdf-viewer**, **arxiv** — workflows listed under entry points.

---

## black-box-coverage.json fragment

```json
{
    "content-viewer": {
        "status": "unstable",
        "note": "Viewer isolation and page bridge reworked 2026-11-30/12-01; planned workflows: read-saved-web-page, read-pdf, pdf-highlight-and-screenshot, watch-youtube-in-viewer, unsupported-type-shows-placeholder"
    },
    "reader-sidebar": {
        "workflows": {
            "transcript-loads-or-recovers": { "status": "planned" },
            "export-transcript-selection": { "status": "planned" },
            "add-transcript-reference-to-note": { "status": "planned" }
        }
    },
    "transcript-display": {
        "workflows": { "search-and-seek-transcript": { "status": "planned" } }
    },
    "video": { "workflows": { "use-mini-player": { "status": "planned" } } },
    "youtube": {
        "workflows": {
            "youtube-snapshot": { "status": "planned" },
            "youtube-add-note-and-speed": { "status": "planned" },
            "youtube-summarize": { "status": "planned" }
        }
    },
    "media-transcription": {
        "status": "unstable",
        "note": "X video transcription fixes 2026-11-23/24 not yet deployed; planned workflow: transcribe-social-video"
    },
    "image-support": {
        "workflows": {
            "uploaded-and-remote-images-render": { "status": "planned" }
        }
    },
    "save-outbox": {
        "workflows": { "failed-save-replays-later": { "status": "planned" } }
    },
    "arxiv": {
        "workflows": {
            "extension-arxiv-save-and-view": { "status": "planned" }
        }
    },
    "browser-pdf-viewer": {
        "workflows": {
            "extension-chrome-pdf-viewer-button": { "status": "planned" }
        }
    },
    "cloud-functions": {
        "status": "not-applicable",
        "reason": "Internal function transport without UI; covered by save workflows"
    },
    "content-extraction": {
        "status": "not-applicable",
        "reason": "Extension extraction service without UI; covered by extension-save-page"
    },
    "pdf-metadata": {
        "status": "not-applicable",
        "reason": "PDF metadata parsing utility; covered by upload-pdf-file"
    },
    "images": {
        "status": "not-applicable",
        "reason": "file-to-base64 utility only"
    },
    "image-compression": {
        "status": "not-applicable",
        "reason": "Upload compression helper; covered by upload-image-file"
    },
    "svg-renderer": {
        "status": "not-applicable",
        "reason": "No importer outside the folder; likely unused"
    }
}
```

Entry-point workflows for the owning folders (merge with the dashboard,
search and in-page-ui plans):

```json
{
    "dashboard": {
        "workflows": {
            "add-single-url": { "status": "planned" },
            "add-url-with-tags": { "status": "planned" },
            "add-multiple-urls": { "status": "planned" },
            "add-url-per-content-type": { "status": "planned" },
            "upload-pdf-file": { "status": "planned" },
            "upload-image-file": { "status": "planned" },
            "drop-files-on-dashboard": { "status": "planned" },
            "retry-or-remove-failed-import": { "status": "planned" },
            "saved-content-becomes-searchable": { "status": "planned" },
            "processing-failure-is-visible": { "status": "planned" },
            "image-gets-description": { "status": "planned" },
            "pdf-pages-ingested": { "status": "planned" }
        }
    },
    "search": {
        "workflows": { "add-url-from-search-field": { "status": "planned" } }
    },
    "in-page-ui": {
        "workflows": { "extension-save-page": { "status": "planned" } }
    }
}
```

Mobile (`mobile-share-url`, `mobile-share-image`) belong to the mobile
touchpoint, which has no `client/src/features/` key; track them in the mobile
config.

---

## Shared page objects and fixtures needed

Page objects (`testing/e2e/page-objects/`):

- `app-shell-page-object.ts` — Add menu ("Add", "Add URL(s)", "Add PDFs and images"), search field.
- `add-content-dialog-page-object.ts` — "URLs to import", "Assign tags to imported content", "Import URLs", "Cancel".
- `file-import-page-object.ts` — "Choose PDF or image files", drop overlay.
- `library-page-object.ts` — result cards by title, pending/failed card state, Retry/Remove, import progress button.
- `viewer-page-object.ts` — "Document content", "Open original", "Loading document", error text, notes sidebar.
- `pdf-viewer-page-object.ts` — zoom, search, chapters, download, screenshot, annotation tools.
- `youtube-viewer-page-object.ts` + `reader-sidebar-page-object.ts` — iframe, transcript search, Follow playback, export menu, Retry / Generate from audio.
- `extension-sidebar-page-object.ts` — "Save Page"/"Saved", hotkey.
- `youtube-injection-page-object.ts`, `arxiv-page-object.ts`, `mobile-share-page-object.ts`.

Fixtures (`testing/e2e/fixtures.ts`):

- `signInAs(account)` with credit balance; `grantCredits(n)`; `createTag(name)`.
- `saveRealUrlAsPrerequisite(url)` for viewer tests (prerequisite only, never in add-content tests).
- `waitForProcessingStage(entityUrl, stage)` + DB probes: `countLibraryEntries(userId)`, `findEntityByNormalizedUrl`, `getProcessingRequest(url)`, `countSearchChunks(entityId)`, `getPdfIngestionJob(entityId)`, `findSelectors(entityId, type)`, `getStoredImageObject(id)`.
- `goOffline()` / `goOnline()` (boilerplate).
- A real-source registry (URLs, PDFs and images with provenance) shared by all scenarios.

---

## Open questions for Oliver

1. Paid providers on localhost: may the isolated test namespaces use the keys in `server/.env.local` (OpenRouter for summaries, embeddings, PDF vision, image description; SocialCrawl for YouTube/X/Reddit; Groq/xAI for audio transcription)? Without OpenRouter, nothing becomes searchable and PDFs never finish ingesting; without a social key, no YouTube/social save works (default mode `memex` has no `MEMEX_SOCIAL_API_KEY` locally).
2. Enrichment and indexing failures (summary, transcript, embeddings) are recorded only in `content_processing_requests`; I found no user-visible signal for them (only fetch failures show "Failed to process saved content"). Is that intended, or should the tests expect a visible state?
3. Image viewing: there is no image backend in the viewer registry; images are shown inline in their card. Is that the intended "image viewer", or is one planned?
4. EPUB is not supported anywhere. Confirm it is out of scope (not a regression).
5. Mobile share does not forward PDFs (images and URLs only). Intended?

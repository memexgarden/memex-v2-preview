# Coverage plan: library, search and views

Area owner: mapping subagent, Dec 2026 test round. Read-only map; no tests
written here. Scope: the dashboard/library, search, saved views and shared
views, bulk actions, keyboard navigation, empty states, pagination and the
content-change feed.

## Ground rules this plan assumes

- Black-box scenarios follow the boilerplate "Black box tests" rules: page
  objects locate by role/label/text only, setup in `testing/e2e/fixtures.ts`
  never performs the tested action, `resetApp` before each test.
- Real data (binding, `testing/e2e/AGENTS.md`): library content is created
  by saving **real public URLs through the real save pipeline** (live fetch),
  never by inserting content rows. Expected titles come from the live page or
  from a capture with recorded provenance (URL + capture date) in
  `fixtures.ts`. Text the test types as a user (view names, note text, tag
  names, search terms) is user input, not source data.
- The older notes `testing/test-flows/05-views-and-content-filters.md` and
  `08-comprehensive-search.md` prescribe a **synthetic** corpus with exact ID
  truth tables. That conflicts with the binding real-data rule for E2E. Their
  truth-table matrices (tag match modes × types × time × view expressions,
  ranking, session paging) move to **backend-entry tests over real saved
  pages** (`server/src/features/search`, `server/src/features/views`), not
  black-box E2E. Black-box covers one value per equivalence group.
- Search results depend on asynchronous indexing (Qdrant + embeddings via
  OpenRouter, `server/src/features/search/logic/process-content-embeddings.ts`).
  Scenarios must wait for an observable condition ("result card with the
  title appears after re-running the search"), never a fixed delay.
- Persisted assertions are action-scoped: use ids returned by the action or a
  before/after probe through a fixture read helper (never `fetch()` in
  scenarios).

Page size facts used below: search page size is 15
(`DEFAULT_SEARCH_LIMIT`, `common/src/features/search/logic/constants.ts:3`);
domain filter options page at 50 (`search-container/logic.ts:2615`).

---

## dashboard (client/src/features/dashboard)

Surfaces: web (`/dashboard`, `/dashboard/search`, `/dashboard/ask`, aliases
`/search`, `/ask`; `client/touchpoints/web/app-routes.tsx:1241-1251`),
extension (in-page sidebar renders `<Dashboard context="sidebar" />`),
mobile (WebView dashboard, phone layout, bottom bar, sheets).
Stability: stable for library/search shell; unstable for mobile chrome
(phone layout reworked 2026-11-29 … 12-01, commits 63c9439a3, 6472f02a1,
6dfcdf5a6).

### Workflow: open-library

- Intent: see my saved content, newest first.
- Entry point(s): web `/dashboard` and `/search`; mobile app home; extension
  sidebar Search route.
- Starting state: signed-in user with 3 real pages saved by a fixture
  (`saveRealPages`), indexing finished.
- Steps: open `/dashboard`.
- Acceptance: result cards with the three captured titles, in save order
  newest first; reload keeps the list. No write.
- Cases: main path; reload; missing session → redirected to sign-in (auth
  area owns the sign-in page itself); backend unreachable on load
  (`goOffline`) → visible load error, recovers after `goOnline` + retry.
- Layer: black-box E2E (web); mobile repeat once the mobile harness runs.
- Real data needed: 3 public, non-political web pages (e.g. Wikipedia
  science/nature articles); network.
- Blockers: none beyond the shared save fixture.
- Priority: P0

### Workflow: empty-library

- Intent: a new user understands how to start.
- Entry point(s): `/dashboard` (`dashboard/ui/dashboard-initial-empty-state.tsx`).
- Starting state: fresh account, no content.
- Steps: open dashboard; click "Add content".
- Acceptance: "Save something to get started" panel visible; "Add content"
  opens the add-content menu (add-content area owns what happens next). No write.
- Cases: main path; after first save via fixture + reload the panel is gone.
- Layer: black-box E2E (web)
- Real data needed: none
- Blockers: none
- Priority: P0

### Workflow: route-switching

- Intent: move between Search and Ask without losing state.
- Entry point(s): action bar mode buttons; URLs `/dashboard/search`,
  `/dashboard/ask` (`dashboard/utils/dashboard-route-url.ts`).
- Starting state: library with real pages; a query typed in Search.
- Steps: switch to Ask, then back to Search; browser Back; open
  `/dashboard/ask` directly.
- Acceptance: URL path changes per route; Search keeps the typed query and
  results after returning; deep link opens Ask. No write.
- Cases: main path; browser back/forward; deep link.
- Layer: black-box E2E (web); extension sidebar route stacking → extension plan.
- Real data needed: saved real pages
- Blockers: none (Ask itself is agent-chat area)
- Priority: P1

### Workflow: restore-dashboard-state

- Intent: on return, the dashboard looks as I left it.
- Entry point(s): reload of `/dashboard`
  (`search-container/logic.ts:1037` persists query, search mode, depth,
  view mode, selected view, content scope, filters to local storage).
- Starting state: library with real pages, one tag on one page.
- Steps: set grid view, a tag filter and a query; reload.
- Acceptance: grid view, tag filter chip and query are restored; result set
  equals the pre-reload set. Persisted: page-local storage (browser-session
  mutation → visible survival of reload is the proof per `testing/e2e/AGENTS.md` rule 6).
- Cases: main path; "Clear filters" then reload → defaults restored.
- Layer: black-box E2E (web)
- Real data needed: saved real pages
- Blockers: none
- Priority: P1

### Workflow: open-view-deep-link

- Intent: a link to a view opens the dashboard with that view selected.
- Entry point(s): `/dashboard?viewId=<id>` (`dashboard-route-url.ts:153`,
  also used after joining a shared view).
- Starting state: user owns a view (fixture creates it via API; creation is
  not under test here).
- Steps: open the URL.
- Acceptance: the view is shown as selected in the filter sidebar and only
  its matching content is listed.
- Cases: own view; view id the user cannot access → no foreign content, the
  library is shown (confirm exact UX with Oliver if a message is expected).
- Layer: black-box E2E (web)
- Real data needed: saved real pages
- Blockers: none
- Priority: P1

### Workflow: drop-files-on-dashboard

- Intent: drag files from the desktop into Memex.
- Entry point(s): dashboard drop zone "Add files" / "Choose files"
  (`ui/overlays/dashboard-file-drop-overlay.tsx`).
- Starting state: signed-in user.
- Steps: drop a real public PDF onto the dashboard (or "Choose files").
- Acceptance: the PDF card appears with its real title; a library row exists
  for the returned entity id.
- Cases: PDF; unsupported file type → visible rejection, no row.
- Layer: black-box E2E (web) via "Choose files" file chooser; real
  drag-drop only if `@e2e-dev/web` supports file DataTransfer, otherwise UI
  Logic integration for `dashboard-file-drop-logic.ts`.
- Real data needed: a public PDF (e.g. an arXiv paper); network not needed
  after download, PDF ingestion runs locally.
- Blockers: overlaps add-content/import area; coordinate to test once.
- Priority: P1

### Workflow: import-kindle-clippings-drop

- Intent: import a dropped Kindle "My Clippings.txt".
- Entry point(s): drop → `dashboard-dropped-kindle-import-dialog.tsx`.
- Starting state: signed-in user.
- Steps: drop the file, confirm import.
- Acceptance: book/highlight cards appear; book rows exist.
- Layer: black-box E2E (web)
- Real data needed: a real Kindle clippings export.
- Blockers: needs a real clippings file (Oliver's own or a public sample);
  import area likely owns it.
- Priority: P2

### Workflow: save-anywhere-prompt

- Intent: learn about the extension/mobile app, dismiss the card for good.
- Entry point(s): `dashboard/save-anywhere-prompt/` card, "Close".
- Starting state: account that has not dismissed it.
- Steps: close the card; reload.
- Acceptance: card gone and stays gone after reload; local setting written.
- Layer: black-box E2E (web)
- Real data needed: none
- Blockers: confirm display conditions (logic reads a stored dismissal).
- Priority: P2

### Workflow: app-update-button

- Intent: update the web app when a new version is deployed.
- Entry point(s): "Update available" / "Update failed. Retry"
  (`ui/dashboard-update-button.tsx`, `services/app-update-service.ts`).
- Starting state: a newer build than the running one.
- Layer: UI Logic integration (`dashboard-update-logic.ts`) — producing a new
  deploy mid-test is not practical on localhost.
- Blockers: needs two builds.
- Priority: P2

### Workflow: unsaved-settings-guard

- Intent: not lose unsaved settings edits when closing the settings overlay.
- Entry point(s): `ui/overlays/dashboard-unsaved-settings-dialog.tsx`
  ("You have unsaved edits", "Save").
- Layer: black-box E2E (web) — settings area should own; listed for routing only.
- Priority: P2

### Workflow: mobile-dashboard-shell

- Intent: browse and search on a phone.
- Entry point(s): mobile app / 390 px web: collapsed search bar expands,
  pull-to-refresh, account menu sheet, bottom bar.
- Steps: expand search, type, submit, collapse; pull to refresh.
- Acceptance: results update; pull-to-refresh shows newly saved content
  (fixture saves one page meanwhile).
- Layer: black-box E2E (mobile) with `@e2e-dev/mobile`; web at 390 px as a
  stand-in until then.
- Blockers: mobile chrome unstable (see Stability).
- Priority: P1

---

## search (client/src/features/search)

Surfaces: web dashboard Search route; extension sidebar Search route and
reference-search overlay; mobile dashboard.
Stability: stable at the workflow level; ranking internals change weekly
(e.g. 49337291c, d6dde3b2e, a68883b47), so assertions check membership and
visibility, never rank positions beyond "appears".

### Workflow: keyword-search

- Intent: find saved content by a word in it.
- Entry point(s): "Search Dashboard" input, search mode toggle "Search mode"
  set to keyword (`lexical`); hotkey Alt+F focuses search.
- Starting state: 3 real pages saved and indexed.
- Steps: type a distinctive word that occurs in only one page's real text;
  press Enter.
- Acceptance: that page's card appears; the other two do not; snippet shows
  the word. No write (search-performance record: see that folder).
- Cases: title word; body-only word; no match → "No results found / Try
  adjusting your search terms"; clearing the query returns the full library;
  query with only stopwords; leading/trailing spaces ignored.
- Layer: black-box E2E (web)
- Real data needed: real pages; words chosen from the captured text.
- Blockers: indexing latency; confirm lexical indexing works without an
  embeddings key (open question).
- Priority: P0

### Workflow: ai-search

- Intent: find content by meaning, not exact words.
- Entry point(s): search mode toggle → AI/semantic (`hybrid`);
  depth fast/thorough (`searchDepthMode`).
- Starting state: real pages indexed with embeddings.
- Steps: switch to AI mode, enter a paraphrase that shares no keyword with
  the target page.
- Acceptance: target page appears; mode stays selected after reload.
- Cases: fast vs thorough (one each); provider/embedding unavailable →
  visible "search quality degraded" warning (`search-quality-warning`
  status) and lexical results still shown.
- Layer: black-box E2E (web) for the main path; backend-entry tests for
  fallback and rerank permutations.
- Real data needed: real pages; live OpenRouter embeddings (and possibly an
  LLM for query rewrite / named entities).
- Blockers: API key and credits on localhost; non-deterministic relevance —
  pick a paraphrase with a wide margin and assert only presence.
- Priority: P0

### Workflow: ask-from-search

- Intent: turn the current query into an Ask conversation.
- Entry point(s): search mode toggle "Ask"; "Add to AI" on a card; "Add to
  AI" in the selection menu; "Connect an AI agent" gate.
- Acceptance: Ask route opens with the query/content attached.
- Layer: black-box E2E (web) — agent-chat area owns the answer; this plan
  only checks the hand-off.
- Blockers: AI provider connection.
- Priority: P1

### Workflow: filter-by-content-type

- Intent: narrow results to e.g. PDFs only, or exclude a type.
- Entry point(s): filter sidebar "Content Types" (`search-filter-sidebar/index.tsx:2129`).
- Starting state: real web pages + one real PDF saved.
- Steps: include PDF; then exclude PDF.
- Acceptance: include → only the PDF card; exclude → only web pages; chip
  visible; "Clear filters" restores all.
- Cases: include one; exclude one; include two types; type with no items →
  empty state.
- Layer: black-box E2E (web); full type matrix at backend-entry.
- Real data needed: public web pages + public PDF
- Blockers: none
- Priority: P0

### Workflow: filter-by-tags

- Intent: show content with some tags.
- Entry point(s): filter sidebar "Tags", match mode cycle (all / any / not
  all / not any, `tag-filter-match-mode.ts`); "Filter by tag" from a card tag.
- Starting state: pages A (tag X), B (X+Y), C (none); tags added by fixture.
- Steps: select X; add Y; cycle match mode.
- Acceptance per mode: all → B; any → A,B; not any → C; not all → A,C.
- Cases: one tag; two tags in each mode; deleted tag disappears from the list.
- Layer: black-box E2E (web)
- Real data needed: 3 real pages; tag names are user input.
- Blockers: none
- Priority: P0

### Workflow: filter-by-time

- Intent: see what I saved recently or in a date range.
- Entry point(s): "Time Range" presets (All time, Today, Last 48 hours, Last
  7 days, Last 30 days, Last month, Last year), "Last… N days/weeks/months",
  custom start/end date-time pickers.
- Starting state: pages saved during the test (saved-at = now).
- Steps: pick "Last 48 hours"; set a custom end date of yesterday.
- Acceptance: preset shows the pages; range ending yesterday shows the empty
  state; clearing restores. Use the browser clock, no hard-coded dates.
- Cases: preset; relative "Last 1 day" boundary; start-only; end-only;
  start after end → visible validation error (`viewTimeRangeErrorMessage`).
- Layer: black-box E2E (web); exact boundary semantics at backend-entry.
- Real data needed: real pages
- Blockers: older items need backdating, which would alter real metadata —
  avoided by using ranges relative to now.
- Priority: P1

### Workflow: filter-by-domain-and-entities

- Intent: narrow to a website or to a named person/organisation.
- Entry point(s): "Domains" (search domains, load more), "Associated Named
  Entities" (search entities, feedback).
- Starting state: pages from two different domains.
- Acceptance: domain filter shows only that domain's pages.
- Cases: domain; >50 domains "load more" → backend-entry only.
- Layer: black-box E2E (web) for domains; named entities need the beta switch
  and an AI extraction → UI Logic integration or later.
- Real data needed: pages from 2 domains
- Blockers: named-entity indexing behind a beta flag and AI provider.
- Priority: P2

### Workflow: list-grid-and-preview

- Intent: change how results are laid out.
- Entry point(s): "View Mode" → "List", "Grid view, N columns", "Increase /
  Decrease grid columns"; result preview toggle (chunks vs original);
  "Sort results" (newest / oldest).
- Starting state: 3 real pages.
- Acceptance: same titles in both layouts; column count label changes;
  sort oldest reverses order; choice survives reload.
- Cases: list; grid min and max columns (boundary: decrease disabled at min);
  sort both ways.
- Layer: black-box E2E (web)
- Real data needed: real pages
- Blockers: none
- Priority: P1

### Workflow: infinite-scroll

- Intent: keep scrolling through a long library.
- Entry point(s): results list sentinel (`loadMore`, page size 15).
- Starting state: 16+ real pages saved (one more than a page).
- Steps: scroll to the end.
- Acceptance: the 16th page's card loads below the first 15, no duplicates;
  same with a keyword query that matches >15 pages; pagination failure shows
  `search_pagination_unavailable` warning.
- Layer: black-box E2E (web)
- Real data needed: 16+ real public pages (e.g. a set of Wikipedia articles).
- Blockers: fixture save time for 16 pages (parallel live fetch).
- Priority: P1

### Workflow: keyboard-navigation

- Intent: browse results without a mouse.
- Entry point(s): ArrowDown/ArrowUp (list), ArrowLeft/Right (grid), Enter
  opens, Escape clears; Shift+Arrow extends selection
  (`search-container/logic.ts:9937`); configured action hotkeys on the
  focused card (Alt+N show notes, Alt+G transcript, Alt+T tag).
- Acceptance: focus ring moves card by card (accessible "current"/selected
  state); Enter opens the reader; Alt+N opens the notes panel.
- Cases: list; grid; keys ignored while typing in an input.
- Layer: black-box E2E (web)
- Real data needed: real pages
- Blockers: needs an accessible focus/selected state on cards (check before
  writing; may need an aria attribute).
- Priority: P1

### Workflow: open-result

- Intent: open a saved item.
- Entry point(s): click a card / Enter → `/read/...`; PDF opens in viewer;
  YouTube segment opens at offset.
- Acceptance: reader shows the real title. No write.
- Layer: black-box E2E (web) — reader area owns the reader itself.
- Priority: P0

### Workflow: card-actions

- Intent: act on one result.
- Entry point(s): card "More options" / hover controls / mobile action sheet:
  Save, Select, Show Notes, Show Entities, Edit, Add to AI, Tag, Transcript,
  Copy, Share Note, Share with Others / private, Delete
  (`result-cards/index.tsx:2690-2930`).
- Steps (per action): Tag → pick tag; Delete → confirm; Copy → clipboard.
- Acceptance: Tag → chip on card + `user_content_entity_tags` row for
  (entity, tag); Delete → card gone, library row for the entity gone, stays
  gone after reload; Copy → clipboard holds the URL/text; Show Notes → notes
  panel; private toggle → icon changes + entity privacy persisted.
- Cases: delete cancelled → nothing changes; delete offline → visible error
  and card restored.
- Layer: black-box E2E (web); mobile action sheet on mobile.
- Real data needed: real pages
- Blockers: none
- Priority: P0 (Tag, Delete), P1 (others)

### Workflow: bulk-select-and-act

- Intent: act on many results at once.
- Entry point(s): card "Select"; Shift+click range; drag-rectangle selection;
  selection bar "Selection actions" menu: copy, Add to AI, Delete, Clear
  (confirm), "Add tags to selected content", show only selected ("Back to search results").
- Starting state: 4 real pages.
- Steps: select 2 via Select, add a tag; select 2 others, delete; clear.
- Acceptance: add tag → chip on both cards + 2 tag rows scoped to those ids;
  delete → confirm "Do you really want to delete 2 items?" → both gone,
  library rows gone, unselected pages untouched; selection persists across
  reload (stored selected ids) and "Selected" content scope lists them.
- Cases: single; range (Shift+click); cancel delete; clear selection.
  "Move" in Memex = tagging/folders (views are rule-based), covered by add tag
  and the folder drop below.
- Layer: black-box E2E (web); drag-rectangle → UI Logic integration
  (`drag-selection-logic.ts`) unless the engine supports pointer drags.
- Real data needed: real pages
- Blockers: none
- Priority: P0

### Workflow: drop-content-on-folder-or-tag

- Intent: file content by dragging a card onto a folder/tag row.
- Entry point(s): filter sidebar rows `Add to folder "<name>"`
  (`resource-picker/ui/index.tsx:888`), reorder handles.
- Acceptance: tag/folder membership row exists; card shows it.
- Layer: black-box E2E (web) if drag supported, else UI Logic integration.
- Priority: P2

### Workflow: search-in-scope

- Intent: search only my library, all accessible content, selected items, or
  a view.
- Entry point(s): filter sidebar "My Library", "All content", "Selected",
  "Views" (Mine / Others).
- Starting state: own pages + one view shared with me by a second user.
- Acceptance: My Library excludes the other user's pages; All content
  includes the shared view's pages; never another user's private pages.
- Layer: black-box E2E (web) for the main path; access matrix at backend-entry.
- Real data needed: real pages saved by both accounts.
- Blockers: two-account fixture.
- Priority: P0 (no leakage), P1 (others)

### Workflow: share-search-link

- Intent: share the current search as a public link and manage links.
- Entry point(s): "Share" button in search → `SearchShareModal` (create,
  copy, title/description, delete existing link); visited shared links list
  with alias edit/delete.
- Steps: create link; open it signed out in a fresh context; delete link.
- Acceptance: link opens the shared search read-only (filters locked) with
  the same titles; `shared_resources` row created then removed; deleted link
  shows the refused state.
- Cases: create; copy; delete; open after delete → refused; visitor alias
  rename persists.
- Layer: black-box E2E (web)
- Real data needed: real pages
- Blockers: overlaps sharing area (resolve page).
- Priority: P1

### Workflow: import-url-from-search-bar

- Intent: paste a URL into search to save it.
- Entry point(s): search input with URL (`web-url-import.ts`,
  `hasImportableQueryUrls`), "Failed saves: N" inbox with retry/remove.
- Acceptance: page card appears with its real title; a failed URL (real
  unreachable host) shows in "Failed saves"; retry/remove update the inbox.
- Layer: black-box E2E (web)
- Real data needed: a real public URL; a real non-resolving host for failure.
- Blockers: overlaps add-content area.
- Priority: P1

### Workflow: reference-search-overlay

- Intent: find content to reference inside a note or Ask.
- Entry point(s): `search/ui/reference-search-overlay` ("Reference content",
  chunk vs summary reference mode).
- Layer: black-box E2E (web) — notes/Ask areas own insertion; listed here for
  the search part.
- Priority: P2

### Workflow: mobile-share-inbox

- Intent: URLs shared to the mobile app are saved.
- Entry point(s): `consumeMobileSharedUrls` on dashboard load.
- Layer: black-box E2E (mobile) — mobile area owns.
- Priority: P2

---

## views (client/src/features/views)

Surfaces: web dashboard filter sidebar "Views" section + editor dialog;
public view page `/views/*` and shared resource page with
`SharedViewWelcome`; extension sidebar filter sidebar; mobile sheets.
Stability: stable (last functional change 1673f234c, 12-02, removed unread check).

### Workflow: create-view

- Intent: save a reusable filter as a View.
- Entry point(s): "Add view" (filter sidebar), "Add your first View" /
  "Create your first View" empty states; dialog fields "View name",
  "Description", "Choose view favicon", "Set rules" (rules designer:
  keyword, tag, content type, created date, AI filter; AND/OR groups, NOT).
- Starting state: real pages, tag X on one page.
- Steps: name "Reading", rule tag = X, Create.
- Acceptance: view appears at top of Views and is selectable; selecting it
  lists only the tagged page; `views` row with title and scope expression
  `{type:'tag', tagId}` for the returned id; survives reload.
- Cases: empty name → "Title is required"; incomplete rule → error text, no
  row; keyword rule; content-type rule; NOT rule; AND vs OR group (one each);
  date rule.
- Layer: black-box E2E (web); full expression matrix at backend-entry.
- Real data needed: real pages
- Blockers: none
- Priority: P0

### Workflow: ai-filter-view

- Intent: a view whose rule is an AI prompt.
- Entry point(s): rules designer "AI" condition (`aiFilter`,
  `view_ai_filter_classifications`).
- Acceptance: matching pages appear once classification finishes.
- Layer: black-box E2E (web) with live AI provider.
- Blockers: AI provider key and credits; async classification.
- Priority: P2

### Workflow: edit-view

- Intent: rename or change the rules of my view.
- Entry point(s): view row menu "Edit"; dialog "Save"; dirty close →
  discard confirmation.
- Acceptance: same view id updated (title/scope), other views unchanged,
  reopening shows the saved rules.
- Cases: rename; change rule; close dirty → discard keeps old row; others'
  views have no Edit.
- Layer: black-box E2E (web)
- Priority: P1

### Workflow: delete-view

- Intent: remove a view.
- Entry point(s): "Delete view" in the editor, confirm `Delete view "<title>"?`.
- Acceptance: row gone from list and `views`; dashboard falls back to library
  with no stale filter; content untouched.
- Cases: confirm; cancel.
- Layer: black-box E2E (web)
- Priority: P1

### Workflow: select-and-search-view

- Intent: browse and search within a view.
- Entry point(s): click view row; "Clear selected Views"; "Search Views".
- Acceptance: results limited to the view; keyword search stays inside it;
  clearing returns to library.
- Layer: black-box E2E (web)
- Priority: P0

### Workflow: share-view

- Intent: share a view publicly or with collaborators.
- Entry point(s): view row menu "Share" → sharing modal: permission
  "Read Access" / "Collaboration Access", "Create Link", "Copied Link",
  "Open without a key" switch, "Active Sharing Links", "Remove link";
  display-name gate ("You're sharing as").
- Acceptance: link created (`shared_resources` row with access mode
  `public_link` or `public_link_contribute`); keyless switch sets the view
  public (`library-resources.setViewPublic`); removing a link deletes it and
  the link then refuses access.
- Cases: read link; contribute link; keyless on/off; user without display
  name → gate asks for a name first; remove link.
- Layer: black-box E2E (web)
- Blockers: overlaps sharing area.
- Priority: P1

### Workflow: join-shared-view

- Intent: as a recipient, open a shared view and add it to my Memex.
- Entry point(s): shared link → `SharedViewWelcome` ("Join View-Only",
  "Join as Collaborator").
- Starting state: owner account with a shared view; second account signed in.
- Acceptance: preview shows creator name and rules without creating a grant;
  join creates a `shared_resource_grants` row with the chosen role and lands
  on `/dashboard?viewId=<id>` with the owner's matching pages listed under
  Views → Others.
- Cases: read link → only View-Only offered; contribute link → both; signed
  out → sign-in then join; removed link → error state; join error shown.
- Layer: black-box E2E (web), two browser contexts.
- Real data needed: real pages saved by the owner.
- Blockers: two-account fixture.
- Priority: P1

### Workflow: auto-tag-view-backfill (removed)

The view row menu "auto-tag" and the multi-select "Auto-Tag" item were
removed in 9c722ee75; their wiring (`AutoTagBackfillModal`) was deleted on
2026-12-15. Applying a rule to existing items is now only "Apply to full
library" in the rule designer (auto-tagging area).

### Workflow: add-view-to-ask / favourite-view

- Intent: use a view as Ask context; pin it to favourites.
- Entry point(s): row menu "Add to Ask"; "Add favourite" in the sidebar.
- Acceptance: Ask opens with the view attached; favourite row persists after reload.
- Layer: black-box E2E (web)
- Priority: P2

---

## search-performance (client/src/features/search-performance)

Surfaces: web Settings → Activity (speed, recent searches)
(`settings/ui/pages/activity-speed.tsx`, `activity-recent-searches.tsx`).
Stability: stable (one commit, 2026-11-25).

### Workflow: recent-searches-recorded

- Intent: see my recent searches and their speed.
- Steps: run two searches; open Settings → Activity.
- Acceptance: both queries listed newest first; `search_performance_events`
  rows for this user (batched write; wait for them).
- Layer: black-box E2E (web) — settings area may own the page; this plan
  owns the recording.
- Priority: P2

---

## notes-list (client/src/features/notes-list)

Surfaces: dashboard notes route / inline notes panel from a result card
("Show Notes", Alt+N); extension sidebar notes; mobile notes sheet.
Stability: stable at workflow level (layout tweaks only since 11-27).

### Workflow: notes-panel-for-result

- Intent: read and write notes about a saved item.
- Entry point(s): card "Show Notes"; notes route.
- Steps: open notes, type a note, "Save note"; edit; delete; toggle private;
  tag the note; export visible notes.
- Acceptance: note listed under the item and survives reload; annotation row
  created/updated/deleted for the returned id; card shows the note-presence
  indicator; note is searchable by its text after indexing.
- Cases: save; edit cancel ("Cancel Edit"); delete confirm; offline save →
  unsaved note with retry ("retryUnsavedNotes").
- Layer: black-box E2E (web)
- Blockers: overlaps annotations/notes area — coordinate so one plan owns it.
- Priority: P0 (save/reload), P1 (rest)

### Workflow: shared-note-sources

- Intent: switch between my notes and a collaborator's notes on shared content; share notes.
- Entry point(s): source dropdown (My notes / shared sources), share
  dropdown (permission, invite link copy, remove grant, share title).
- Layer: black-box E2E (web), two accounts.
- Blockers: overlaps sharing area.
- Priority: P2

### Workflow: named-entity-associations

- Intent: see people/organisations linked to an item.
- Entry point(s): "Show Entities" / entities section.
- Layer: UI Logic integration (beta flag + AI extraction).
- Priority: P2

---

## content-entity-actions (client/src/features/content-entity-actions)

Surfaces: overlays used by result cards (tag picker overlay, notes overlay).
Stability: stable. Workflows are exercised through search
`card-actions` (Tag, Show Notes). Manifest: map `card-actions` here too, or
mark not-applicable with that reason; recommended: not-applicable
("presentation wrapper; covered by search/card-actions").

## action-menu (client/src/features/action-menu)

Internal "Show actions" menu button used by cards. Not-applicable: generic
UI part; covered by search/card-actions.

## contextual-actions (client/src/features/contextual-actions)

Phone footer / tablet ribbon / contextual header used by sidebar, tag
picker, content viewer, add-credits. Not-applicable: layout part; covered by
the workflows of the screens that use it.

## resource-picker (client/src/features/resource-picker)

Shared virtualised row list for tags, folders, views, domains (filter
sidebar, tag picker, view list). Not-applicable as a feature: its user
workflows are the filter, view and tag workflows above and in the tagging
plan. Keyboard list navigation (`list-keyboard.ts`) is covered by
`filter-by-tags`.

## library-resources (client/src/features/library-resources)

Background module: `listResources`, `setViewPublic`. Not-applicable: no
own UI; covered by views/share-view (keyless switch) and the filter sidebar
lists.

## global-ui-state (client/src/features/global-ui-state)

Surfaces: all (global logic, caches, Realtime content-change feed).
Stability: unstable — the content-change subscription changed on
2026-12-08 (716dc44f2 pause when hidden/idle, 3ab2d9370) and 11-30.

### Workflow: content-changes-across-tabs

- Intent: a change made in another tab, device or by the server shows up
  without reload.
- Entry point(s): `syncContentChangesSubscription`
  (`global-ui-state/ui/base-logic.ts:4527`),
  `page-interactions/services/content-changes-realtime.ts` (topic
  `user-content-changes:<user>`, replay after reconnect, resync).
- Starting state: same user signed in in two browser pages A and B on the
  dashboard.
- Steps: in A, add a tag to a page / delete a page; in B, do nothing.
- Acceptance: B shows the tag chip / removes the card within the wait budget,
  no reload. Persisted proof comes from A's action.
- Cases: tag; delete; server-side change (indexing finishing / auto-tag)
  appears; B hidden > 30 s (`CONTENT_CHANGES_HIDDEN_GRACE_MS`) then visible
  → replay brings the change; B offline then online → change appears.
- Layer: black-box E2E (web), two pages same context; pause/idle timing
  (5 min idle, replay window) → UI Logic integration with a fake clock.
- Real data needed: real pages
- Blockers: local Realtime service must run in the test namespace; unstable
  status until Oliver signs off on the 12-08 behaviour.
- Priority: P0 (once stable)

### Workflow: processing-status-updates

- Intent: a freshly saved item updates from "processing" to ready.
- Entry point(s): `subscribeToContentProcessingRealtime` (base-logic.ts:1661).
- Acceptance: card leaves its processing state without reload.
- Layer: black-box E2E (web) — add-content area may own.
- Priority: P1

### Workflow: full-screen-overlay

- Internal overlay registry (`ui/full-screen-overlay/`). Covered by notes/
  reader workflows. No own workflow.

## keyboard-shortcuts (client/src/features/keyboard-shortcuts)

Surfaces: web app routes (`WebAppRouteKeyboardShortcutsLogic`), extension
content script, mobile hardware keyboard diagnostics.
Stability: stable.

### Workflow: global-hotkeys

- Intent: reach Search and Ask from anywhere.
- Entry point(s): defaults in `common/src/features/users/types.ts:398`
  (Alt+F search, Alt+K Ask AI, Alt+N show notes, Alt+T add tag, Alt+G
  transcript; Alt+S/H/A in-page only).
- Steps: on dashboard press Alt+F, Alt+K; on a focused result Alt+N, Alt+T.
- Acceptance: search input focused; Ask route opens; notes panel / tag picker
  opens for the focused card. Hotkeys ignored while typing in an editor
  (except allowed bindings).
- Cases: default binding; rebound key (fixture sets a custom binding via
  settings API; rebinding UI is settings area) → new key works, old does not.
- Layer: black-box E2E (web); in-page hotkeys → extension plan.
- Blockers: `toggleAudioRecording` (Alt+R) default still exists although
  voice memos were removed on 2026-11-21 — open question.
- Priority: P1

## boot-prefetch (client/src/features/boot-prefetch)

Not-applicable: boot request de-duplication with no user-visible behaviour
of its own; a regression shows as a failed `open-library`.

## window-scroll (client/src/features/window-scroll)

Not-applicable: browser scroll service; covered by `infinite-scroll` and the
"scroll to top on new search" behaviour (89f82555d) in `keyword-search`
(add the case: after scrolling, a new search shows results from the top).

## ui-scrollbars (client/src/features/ui-scrollbars)

Surfaces: Settings → Appearance "hide scrollbars" switch.

### Workflow: hide-scrollbars-setting

- Acceptance: switch on → setting saved in account settings, stays on after
  reload and in a second browser. Visual effect itself is CSS.
- Layer: black-box E2E (web) — settings area may own.
- Priority: P2

## favicons (client/src/features/favicons)

Not-applicable: background favicon lookup for cards; missing favicons are
cosmetic and fall back to an icon. Server side (`favicon-fetcher`) can get a
backend-entry test with a real domain if wanted.

## icons (client/src/features/icons)

Not-applicable: icon registry and source icons (presentation only).

## Internal folders

- component-library: not-applicable — the `/components` developer gallery.
- core: not-applicable — shared UI parts, logic runtime, error boundaries;
  build checks live in `client/src/features/core/tests/browser/`.
- ui-components: not-applicable — shared UI parts (inline error box, copy
  button, result-card frame).
- testing: not-applicable — test utilities.
- button-component, tooltip, resource-rows: empty local folders with no
  tracked files (`git ls-files` returns nothing). Do not list them in the
  manifest: a CI checkout has no such folders, so a manifest entry would be
  an unknown feature. Ask Oliver whether to delete the empty folders.

---

## black-box-coverage.json fragment

```json
{
    "dashboard": {
        "workflows": {
            "open-library": { "status": "planned" },
            "empty-library": { "status": "planned" },
            "route-switching": { "status": "planned" },
            "restore-dashboard-state": { "status": "planned" },
            "open-view-deep-link": { "status": "planned" },
            "drop-files-on-dashboard": { "status": "planned" },
            "import-kindle-clippings-drop": { "status": "planned" },
            "save-anywhere-prompt": { "status": "planned" },
            "app-update-button": { "status": "planned" },
            "unsaved-settings-guard": { "status": "planned" },
            "mobile-dashboard-shell": {
                "status": "unstable",
                "note": "phone chrome reworked 2026-11-29..12-01"
            }
        }
    },
    "search": {
        "workflows": {
            "keyword-search": { "status": "planned" },
            "ai-search": { "status": "planned" },
            "ask-from-search": { "status": "planned" },
            "filter-by-content-type": { "status": "planned" },
            "filter-by-tags": { "status": "planned" },
            "filter-by-time": { "status": "planned" },
            "filter-by-domain-and-entities": { "status": "planned" },
            "list-grid-and-preview": { "status": "planned" },
            "infinite-scroll": { "status": "planned" },
            "keyboard-navigation": { "status": "planned" },
            "open-result": { "status": "planned" },
            "card-actions": { "status": "planned" },
            "bulk-select-and-act": { "status": "planned" },
            "drop-content-on-folder-or-tag": { "status": "planned" },
            "search-in-scope": { "status": "planned" },
            "share-search-link": { "status": "planned" },
            "import-url-from-search-bar": { "status": "planned" },
            "reference-search-overlay": { "status": "planned" },
            "mobile-share-inbox": { "status": "planned" }
        }
    },
    "views": {
        "workflows": {
            "create-view": { "status": "planned" },
            "ai-filter-view": { "status": "planned" },
            "edit-view": { "status": "planned" },
            "delete-view": { "status": "planned" },
            "select-and-search-view": { "status": "planned" },
            "share-view": { "status": "planned" },
            "join-shared-view": { "status": "planned" },
            "add-view-to-ask": { "status": "planned" },
            "favourite-view": { "status": "planned" }
        }
    },
    "search-performance": {
        "workflows": { "recent-searches-recorded": { "status": "planned" } }
    },
    "notes-list": {
        "workflows": {
            "notes-panel-for-result": { "status": "planned" },
            "shared-note-sources": { "status": "planned" },
            "named-entity-associations": { "status": "planned" }
        }
    },
    "global-ui-state": {
        "workflows": {
            "content-changes-across-tabs": {
                "status": "unstable",
                "note": "Realtime pause/idle behaviour changed 2026-12-08"
            },
            "processing-status-updates": { "status": "planned" }
        }
    },
    "keyboard-shortcuts": {
        "workflows": { "global-hotkeys": { "status": "planned" } }
    },
    "ui-scrollbars": {
        "workflows": { "hide-scrollbars-setting": { "status": "planned" } }
    },
    "content-entity-actions": {
        "status": "not-applicable",
        "reason": "Overlay wrappers for result cards; covered by search card-actions."
    },
    "action-menu": {
        "status": "not-applicable",
        "reason": "Generic actions menu button; covered by search card-actions."
    },
    "contextual-actions": {
        "status": "not-applicable",
        "reason": "Layout part (phone footer, ribbon, header); covered by the screens that use it."
    },
    "resource-picker": {
        "status": "not-applicable",
        "reason": "Shared row list; its workflows are the filter, view and tag workflows."
    },
    "library-resources": {
        "status": "not-applicable",
        "reason": "Background module without UI; covered by views share-view and filter sidebar lists."
    },
    "boot-prefetch": {
        "status": "not-applicable",
        "reason": "Boot request de-duplication; a regression shows as a failed dashboard open-library."
    },
    "window-scroll": {
        "status": "not-applicable",
        "reason": "Scroll service; covered by search infinite-scroll and keyword-search."
    },
    "favicons": {
        "status": "not-applicable",
        "reason": "Cosmetic favicon lookup for cards with an icon fallback."
    },
    "icons": {
        "status": "not-applicable",
        "reason": "Icon registry, presentation only."
    },
    "component-library": {
        "status": "not-applicable",
        "reason": "Developer component gallery at /components."
    },
    "core": {
        "status": "not-applicable",
        "reason": "Shared UI parts and logic runtime; build checks live in core/tests/browser."
    },
    "ui-components": {
        "status": "not-applicable",
        "reason": "Shared presentational parts."
    },
    "testing": { "status": "not-applicable", "reason": "Test utilities." }
}
```

The boilerplate manifest has no `planned` status for CI; the coordinator
converts `planned` to `covered` (with scenario paths) or `unstable` (with an
`issue`) before committing. `unstable` entries need a beads `issue` id.

## Shared page objects and fixtures

Page objects (`testing/e2e/page-objects/`):

- `dashboard-page-object.ts` — action bar (Search/Ask), empty state, "Add
  content", update button, save-anywhere card, drop zone / "Choose files".
- `search-page-object.ts` — "Search Dashboard" input, "Search mode" toggle,
  "Sort results", result cards by title, card "More options" menu items,
  "Select"/"Selected", selection bar "Selection actions", empty state,
  warnings, load-more, "Failed saves".
- `filter-sidebar-page-object.ts` — My Library / All content / Selected,
  Views (Mine/Others, "Add view", "Search Views", row menus), View Mode,
  Time Range, Content Types, Domains, Tags + match mode, "Clear filters",
  "Add favourite".
- `view-editor-page-object.ts` — "View name", "Description", "Choose view
  favicon", rules designer, Create/Save/Delete, discard confirm.
- `view-sharing-page-object.ts` — permission select, "Create Link",
  "Open without a key", "Active Sharing Links", "Remove link", display-name gate.
- `shared-view-welcome-page-object.ts` — "Join View-Only", "Join as Collaborator".
- `search-share-modal-page-object.ts` — create/copy/delete shared search links.
- `notes-panel-page-object.ts` — note editor, "Save note", edit/delete, private, export.
- `confirmation-dialog-page-object.ts` — shared confirm/cancel.
- `app-shell-page-object.ts` — hotkeys, mobile bottom bar/sheets.

Fixtures (`testing/e2e/fixtures.ts`):

- `signInAs(account)` and `createSecondAccount()` for two-user flows.
- `saveRealPages(urls)` — saves real public URLs through the real save API
  (live fetch), waits until each is indexed, returns entity ids + captured
  titles with provenance. Needs 16+ URLs for pagination.
- `saveRealPdf(url)` — same for a public PDF.
- `addTagsToContent(entityId, tagNames)`, `createView(definition)`,
  `shareViewLink(viewId, mode)` — prerequisites for flows that do not test them.
- Read helpers for action-scoped persisted assertions: library membership,
  tag rows, `views` row by id, `shared_resources` / `shared_resource_grants`
  rows, annotation rows, `search_performance_events` count.
- `waitForSearchable(title, mode)` — observable wait for indexing.
- `goOffline()` / `goOnline()` (boilerplate).

## Open questions for Oliver

1. Can fixtures save real public URLs through the backend save API as a
   prerequisite (live fetch, real content), or must every library item be
   saved through the UI? The real-data rule forbids inserting content rows;
   this plan assumes API saving of real URLs is fine.
2. Is a local OpenRouter key available to the test stack for embeddings
   (AI search, AI view filters)? And does keyword search find a page when
   its embeddings failed, or does indexing block on embeddings?
3. `global-ui-state` content-change feed changed today (12-08): mark it
   stable and test it now, or keep it `unstable`?
4. Alt+R "Start or stop recording" is still a default shortcut although
   voice memos were removed on 11-21 — intended?
5. Empty folders `button-component`, `tooltip`, `resource-rows` in
   `client/src/features/` hold no tracked files: delete them locally?

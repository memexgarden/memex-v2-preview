# Coverage plan: notes, editor, tagging and sharing

Area owner: mapping subagent, Dec 2026 test round. Read-only map; no tests
written. Scope folders (`client/src/features/`): `annotations`, `editor`,
`editor-copy`, `clipboard`, `emoji-picker`, `tag-picker`, `manage-tags`,
`auto-tagging`, `sharing`, `cancellation`.

Cross-folder note: most note and highlight UI lives outside `annotations/`.
The sidebar notes list is `client/src/features/notes-list/`, the selection
tooltip is `client/src/features/in-page-ui/ui/highlighting-tooltip/`, the
YouTube buttons are `client/src/features/in-page-ui/ui/youtube-injections/`,
the view share dialog is in `client/src/features/views/ui/index.tsx`, and the
chat share button is in `client/src/features/agent-chat/ui/index.tsx`. The
workflows below are listed under the feature they belong to by intent
(`annotations`, `sharing`); the coordinator should deduplicate against the
`notes-list`, `in-page-ui`, `views` and `agent-chat` plans and pick one owner
per workflow in `black-box-coverage.json`.

Shared persistence facts used in Acceptance lines:

- Notes and highlights are written by the SQL function
  `save_annotation_with_relationships` (baseline migration
  `server/database/migrations/20261217120000_baseline.sql`): rows in
  `content_entities` (the annotation and its new selector entities),
  `user_content_entities`, `content_entities_relationships` (annotation →
  page / selector / references) and `user_content_entity_tags`.
  Client entry: `saveNoteToPage` in
  `client/src/features/global-ui-state/ui/base-logic.ts:9409`; delete:
  `deleteAnnotation` (`base-logic.ts:9905`) → background
  `pageInteractions.deleteAnnotation`
  (`client/src/features/page-interactions/background/index.ts:2449`).
- Note privacy: SQL function `set_annotation_private`.
- Tags and tag folders: `user_tags`; tag ↔ content: `user_content_entity_tags`.
- Auto-tag rules: `user_auto_tagging_rules`; queued "apply to existing items"
  work: `content_processing_requests` (claimed by
  `claim_auto_tagging_backfill_requests`).
- Sharing: `shared_resources`, `shared_resource_invites`,
  `shared_resource_grants`, `shared_resource_visits`. Keyless view access:
  `set_view_public` inserts/deletes a `shared_resources` row
  (`baseline.sql:30708`).
- Tag picker favourites / last-used list: browser storage only
  (`client/src/features/tag-picker/storage/preferences.ts`), not the database.

Surfaces abbreviations: **web** = web app (dashboard `/`, reader `/read/*`,
views `/views/*`, invite `/invite`), **ext** = Chrome extension in-page UI and
sidebar on a real webpage, **mobile** = Expo shell around the web app.

---

## annotations (client/src/features/annotations)

Surfaces: ext (selection tooltip + sidebar notes on any webpage, YouTube
buttons), web (reader `/read/*` mounts the same in-page UI through
`client/src/features/content-viewer/backends/web/renderer.tsx`; dashboard
note result cards; `/note/:noteId` route in
`client/touchpoints/web/app-routes.tsx:1249`), mobile (in-app browser sidebar
uses the same notes list via `client/src/features/mobile-sidebar-page/`).
Stability: stable (12 commits since Sept, all refactors/perf: deferred loading,
Lucide icons, Supabase removal; no behaviour rewrites). The folder itself is
mostly highlight anchoring/rendering infrastructure plus the global logic
plugin `annotations/global-logic-plugin/index.ts` (`addHighlight`,
`deleteHighlight`, `renderHighlights`, `anchorAndScrollToSelector`).

### Workflow: highlight-selection

- Intent: highlight a passage on a webpage so it is kept and shown again.
- Entry point(s): ext — select text → toolbar "Highlight selection actions" →
  "Highlight" (`in-page-ui/ui/highlighting-tooltip/index.tsx:378`,
  logic `createHighlight` at `logic.ts:2244`), keyboard shortcut via
  `handleShortcutTriggered`, context menu `handleContextMenuAddHighlight`;
  web — same toolbar inside reader `/read/<url>`.
- Starting state: signed-in user, extension installed, real public article
  page open (fixture may pre-save the page; not required — highlighting an
  unsaved page saves it).
- Steps: select a sentence → click Highlight → reload page.
- Acceptance: highlight mark visible on the selected text; after reload the
  same text is highlighted again (anchoring) and the sidebar lists the
  highlight with the quoted text. Persisted: one new annotation in
  `content_entities` linked by `content_entities_relationships` to the page
  and a `text_selector` entity whose quote equals the selected text
  (before/after count scoped to the page URL).
- Cases: main path + reload; selection across two paragraphs; selection that
  is whitespace only (no toolbar); signed-out user (sign-in prompt, nothing
  saved); offline at click → visible failure, retry after online.
- Layer: black-box E2E (ext), plus black-box E2E (web reader).
- Real data needed: a stable real public article (e.g. a Wikipedia page) and
  its real sentence text; network.
- Blockers: headless extension loading (harness); reader needs the page
  fetched by the local backend (network).
- Priority: P0

### Workflow: annotate-selection

- Intent: add a written note attached to a highlighted passage.
- Entry point(s): ext/web reader — toolbar "Add note" (`createAnnotation`
  actions in `highlighting-tooltip/index.tsx:411/459/487`), context menu
  `handleContextMenuAddNote`; note editor in the sidebar
  (`notes-list/ui/index.tsx`, "Save note" button `:531`, Cmd/Ctrl+Enter).
- Starting state: as highlight-selection.
- Steps: select text → Add note → type note → Save note → reload.
- Acceptance: sidebar shows the note with the quote and the typed text; the
  page highlight shows the note indicator. Persisted: annotation
  `content_entities` row whose metadata text contains the typed text and a
  relationship to the new selector.
- Cases: main + reload; empty note body (saves as plain highlight or is
  refused — confirm product rule); Escape cancels and leaves nothing saved;
  offline save → "Retry saving note" (`notes-list/ui/index.tsx`) → online →
  retry succeeds once (no duplicate).
- Layer: black-box E2E (ext), black-box E2E (web reader).
- Real data needed: real article page; network.
- Blockers: extension harness.
- Priority: P0

### Workflow: add-page-note

- Intent: write a note about the whole page without a quote.
- Entry point(s): ext sidebar notes field; web reader sidebar
  (`client/src/features/reader-sidebar/`); mobile in-app browser sidebar;
  dashboard result card note action (`search/ui/search-container/annotation-result-logic.ts:279`).
- Starting state: saved real page in the library (fixture saves it).
- Steps: open sidebar → type in the note field → Save note → reload.
- Acceptance: note listed in "my notes" with count `N my notes`
  (`notes-list/ui/index.tsx`); dashboard result card shows the note.
  Persisted: annotation row related to the page, no selector entity.
- Cases: main + reload; long note (multi-paragraph, formatting);
  Cmd/Ctrl+Enter submits; offline + retry.
- Layer: black-box E2E (web reader and ext); mobile only as smoke.
- Real data needed: real saved page.
- Blockers: none on web.
- Priority: P0

### Workflow: edit-note

- Intent: change the text of an existing note.
- Entry point(s): click note in sidebar / result card → edit → "Save note" or
  "Cancel Edit" (`notes-list/ui/index.tsx`); `notes-list/logic.ts:1269-1304`.
- Starting state: page with one note (fixture creates note through a trusted
  API, not the UI under test).
- Steps: open edit → change text → save → reload; second run: change → Cancel.
- Acceptance: new text visible after reload; cancel restores the old text.
  Persisted: same annotation id, updated text (`p_is_update`), no new
  annotation row.
- Cases: save; cancel (no write); clear all text (product rule: delete or
  refuse?); offline save + retry.
- Layer: black-box E2E (web).
- Real data needed: real saved page; note text is user input (allowed).
- Blockers: none.
- Priority: P0

### Workflow: delete-note

- Intent: remove a note.
- Entry point(s): note editor "Delete Note" (`notes-list/ui/index.tsx`),
  dashboard card menu (`dashboard/logic.ts:1145`).
- Starting state: page with two notes (fixture).
- Steps: delete one note → confirm if asked → reload.
- Acceptance: deleted note gone in sidebar and dashboard, the other remains.
  Persisted: that annotation id absent from `content_entities` /
  `user_content_entities`; sibling note unchanged.
- Cases: main + reload; offline delete → error shown, note still present
  after reload, retry succeeds.
- Layer: black-box E2E (web).
- Real data needed: real saved page.
- Blockers: none.
- Priority: P0

### Workflow: delete-highlight-and-undo

- Intent: remove a highlight from the page, with a chance to undo.
- Entry point(s): click highlight → toolbar "Delete highlight"
  (`highlighting-tooltip/index.tsx:592`, `deleteHighlight` `logic.ts:2088`);
  undo toast (`handleUndo` `logic.ts:1542`, `handleRedo`).
- Starting state: page with one highlight (fixture).
- Steps: click highlight → Delete → (a) reload; (b) Undo before timeout.
- Acceptance: (a) mark gone after reload; (b) mark restored. Persisted:
  (a) annotation row removed; (b) annotation present after undo.
- Cases: delete; undo; delete of a highlight that carries a note (note also
  gone or kept — confirm product rule).
- Layer: black-box E2E (ext).
- Real data needed: real article page.
- Blockers: extension harness.
- Priority: P1

### Workflow: change-highlight-color

- Intent: colour-code a highlight.
- Entry point(s): toolbar colour picker
  (`highlighting-tooltip/highlight-color-picker.tsx`, `selectColor`
  `logic.ts:1921`); default colour in highlight settings ("Settings").
- Starting state: page with one highlight.
- Steps: click highlight → open colour picker → choose colour → reload.
- Acceptance: highlight renders in the chosen colour after reload. Persisted:
  annotation metadata colour id changed for that annotation only.
- Cases: change existing; set default colour then create new highlight.
- Layer: black-box E2E (ext).
- Real data needed: real article page.
- Blockers: extension harness; colour assertion must use an accessible
  name/state (check the picker exposes the selected colour by name).
- Priority: P2

### Workflow: set-note-privacy

- Intent: keep one note private or make it shared with page collaborators.
- Entry point(s): note editor "Note privacy" select
  (`notes-list/ui/index.tsx`).
- Starting state: page with one note, and a share of the page notes to a
  second account (fixture) for the visibility check.
- Steps: switch to Private → save → second account opens the shared page.
- Acceptance: owner sees privacy state after reload; second account does not
  see the private note but sees a shared one. Persisted: `set_annotation_private`
  outcome on that annotation.
- Cases: private → shared and back; second user refused.
- Layer: black-box E2E (web, two browser contexts).
- Real data needed: real saved page.
- Blockers: needs `openSignUp` or a second seeded account.
- Priority: P1

### Workflow: filter-notes-sources

- Intent: show only my notes vs. shared notes vs. related annotations.
- Entry point(s): sidebar "Filter related annotations" (`notes-list/ui/index.tsx`),
  "Notes sections", toolbar menu "Show only my notes" (`toggleShowOnlyMyNotes`).
- Starting state: page with my note and a shared note from another account.
- Steps: switch filter options.
- Acceptance: list and page highlights follow the filter; no persistence.
- Cases: each option once.
- Layer: UI Logic integration (pure presentation over loaded data) — black-box
  only as part of set-note-privacy.
- Real data needed: real page.
- Blockers: second account.
- Priority: P2

### Workflow: youtube-timestamp-note

- Intent: write a note tied to the current video time.
- Entry point(s): ext on youtube.com — injected "Add note at <time>" /
  "Memex: Add Note" (`in-page-ui/ui/youtube-injections/index.tsx:517/1091`);
  sidebar "Add current video timestamp" (`notes-list/ui/index.tsx`);
  web reader for a YouTube URL.
- Starting state: signed-in, extension, a real public YouTube video page.
- Steps: play/seek → Add note → type → save → click the timestamp chip.
- Acceptance: note shows a timestamp reference chip; clicking it seeks the
  video. Persisted: annotation with a YouTube segment selector (start time)
  related to the video entity.
- Cases: main + reload; note at 0:00.
- Layer: black-box E2E (ext).
- Real data needed: real YouTube video (non-political, stable, e.g. a
  long-lived official channel upload); network; YouTube may block headless
  playback.
- Blockers: YouTube headless playback / consent pages; ads.
- Priority: P1

### Workflow: youtube-snapshot-note

- Intent: capture the current video frame as a note reference.
- Entry point(s): ext youtube — "Add snapshot at <time>" / "Snapshot"
  (`youtube-injections/index.tsx:519/626`).
- Starting state: as youtube-timestamp-note.
- Steps: Snapshot → note editor opens with image chip → save → reload.
- Acceptance: note shows the screenshot reference with its time; persisted
  screenshot selector + stored image object (object storage key present).
  The AI description of the frame is optional and needs credits.
- Cases: main; description generation failure shows recovery
  (`editor/youtube-screenshot-recovery.ts`).
- Layer: black-box E2E (ext); description path: provider adapter replay.
- Real data needed: real YouTube video; network; AI description needs an AI
  provider.
- Blockers: headless video frame capture (canvas from cross-origin video may
  be blank); AI credits.
- Priority: P2

### Workflow: pdf-area-screenshot-note

- Intent: annotate a region of a PDF as an image reference.
- Entry point(s): web reader on a PDF — "Take PDF screenshot"
  (`content-viewer/ui/page.tsx:1517`), PDF renderer save
  (`content-viewer/backends/pdf/renderer.tsx:583`).
- Starting state: saved real public PDF.
- Steps: take screenshot → drag region → save note → reload.
- Acceptance: note with image reference; persisted annotation + image object.
- Cases: main; dismiss selection (nothing saved).
- Layer: black-box E2E (web). Probably owned by the reader/content-viewer plan.
- Real data needed: real public PDF (e.g. an arXiv paper); network.
- Blockers: none known beyond network.
- Priority: P2

### Workflow: export-notes-to-clipboard

- Intent: copy all visible notes of a page as Markdown or HTML.
- Entry point(s): sidebar "Export notes" menu (`notes-list/ui/index.tsx`,
  `exportVisibleNotes` `notes-list/logic.ts:1123`), result card "Copy"
  (`search/ui/result-cards/index.tsx:2852`).
- Starting state: page with a highlight + a note (fixture).
- Steps: Export notes → Markdown; paste into a text field to read it.
- Acceptance: "copied" feedback; pasted text contains the real quote and the
  note text and the page title. No persistence.
- Cases: Markdown; HTML/rich text; no notes (menu disabled or nothing copied).
- Layer: black-box E2E (web) if the runner can read the clipboard; otherwise
  unit tests of `annotations/utils/export-annotation.ts` and
  `buildAnnotationCopyText` formatting.
- Real data needed: real page title and quote.
- Blockers: headless clipboard permission in `@e2e-dev/web` (open question).
- Priority: P2

### Workflow: open-note-route

- Intent: open a single note by link.
- Entry point(s): `/note/:noteId` (`client/touchpoints/web/app-routes.tsx:806`).
- Starting state: one note (fixture).
- Steps: visit the URL.
- Acceptance: note and its source page shown; other account → refused/
  unavailable message.
- Cases: owner; other user; unknown id.
- Layer: black-box E2E (web).
- Real data needed: real saved page.
- Blockers: none.
- Priority: P2

---

## editor (client/src/features/editor)

Surfaces: web, ext, mobile — every note editor (sidebar, reader, dashboard
note cards), Ask/agent chat composer (`t3-composer-*`), prompt templates.
Stability: stable for notes (22 commits since Sept, mostly styling/perf; recent
behaviour changes: reference chips context `2ffe4f8ed`, `@` after text
`0e62bf5c4`, placeholder caret fix `9fa5523bf` — all regression candidates).
Spec: `client/src/features/editor/SPEC.md`.

### Workflow: mention-content-reference

- Intent: link another saved item inside a note.
- Entry point(s): type `@` in a note (`editor/suggestion-extensions.ts:23`),
  sidebar "Add reference" / "Find a reference" (`notes-list/ui/index.tsx`).
- Starting state: two real saved pages (fixture).
- Steps: type `@` + part of page B's title → pick result → save → reload →
  click the chip.
- Acceptance: chip shows page B title (`editor/reference-display-title.ts`);
  clicking opens page B; after reload chip still there. Persisted:
  `content_entities_relationships` row annotation → page B;
  `user_content_entity_references`.
- Cases: `@` at line start; `@` right after text (regression `0e62bf5c4`);
  no results; Escape closes popup without inserting; remove chip with
  Backspace then save (relationship removed).
- Layer: black-box E2E (web).
- Real data needed: two real pages with real titles; search index (Qdrant)
  for suggestions.
- Blockers: local Qdrant must be running in the test namespace.
- Priority: P0

### Workflow: tag-reference-in-note

- Intent: tag a note or reference a tag inline.
- Entry point(s): type `#` (`editor/suggestion-extensions.ts:78`), sidebar
  tooltip "Reference tags to include all content tagged with them"
  (`notes-list/ui/index.tsx`).
- Starting state: existing tag "X" with tagged content (fixture).
- Steps: `#` + name → pick tag (or create new from the popup) → save → reload.
- Acceptance: tag chip shown; note appears under that tag filter. Persisted:
  `user_content_entity_tags` row for the annotation (via `p_tag_ids`).
- Cases: existing tag; create new tag from popup; Escape cancels.
- Layer: black-box E2E (web).
- Real data needed: real saved page.
- Blockers: none.
- Priority: P1

### Workflow: paste-or-drop-image-in-note

- Intent: add an image to a note.
- Entry point(s): paste/drop into editor (`editor/dropped-image-utils.ts`,
  `editor/services/dropped-image.ts`, `editor/drag-image-utils.ts`).
- Starting state: saved real page; a real image file (public-domain image
  downloaded once and stored with provenance).
- Steps: drop the image → save → reload.
- Acceptance: image node renders after reload; persisted image object and
  reference in the note content.
- Cases: drop; paste; non-image file refused.
- Layer: black-box E2E (web) if the runner supports file drop; else UI Logic
  integration.
- Real data needed: real image file with provenance.
- Blockers: file drop support in the runner.
- Priority: P2

### Workflow: rich-text-formatting

- Intent: format note text (lists, bold, links, maths).
- Entry point(s): Markdown shortcuts in TipTap editor (`editor/index.tsx`,
  `editor/document-extensions.ts`).
- Starting state: saved page.
- Steps: type `- item`, `**bold**`, save, reload.
- Acceptance: formatting kept after reload; static read-only rendering in
  search results matches (`editor/static-document.ts`, regression
  `1b6db3433`).
- Cases: list, bold, link, inline maths.
- Layer: UI Logic integration for serialization
  (`normalizeDocForStorage`/`convertStorageContentToRuntime`); black-box only
  the list + reload smoke inside add-page-note.
- Real data needed: user-typed text only.
- Blockers: none.
- Priority: P2

---

## editor-copy (client/src/features/editor-copy)

Surfaces: web/ext/mobile — only inside Ask/agent chat message actions
(`EditorCopyButton` used in `agent-chat/ui/index.tsx:2786`).
Stability: stable (4 commits, cosmetic).

### Workflow: copy-chat-message-formats

- Intent: copy an AI answer as Markdown, HTML or rich text.
- Entry point(s): chat message "Copy" button + "Copy format" menu
  (`editor-copy/ui/index.tsx:52/73`, formats at `:20-23`).
- Starting state: an existing chat thread with an assistant message (fixture
  seeds a thread captured from a real run; not generated in the test).
- Steps: Copy → paste into a field; open "Copy format" → HTML.
- Acceptance: button label switches to "Copied"; pasted text equals the
  message in the chosen format. No persistence.
- Cases: each of the three formats once.
- Layer: unit for `editor-copy/serialization.ts` (pure conversion);
  black-box E2E (web) only if clipboard reading works. Likely owned by the
  agent-chat plan.
- Real data needed: a real captured assistant message.
- Blockers: clipboard in headless runner; seeding a chat thread.
- Priority: P2

---

## clipboard (client/src/features/clipboard)

Surfaces: none of its own.
Stability: not-applicable (a browser clipboard Service with a fake for
tests; exercised by export-notes-to-clipboard, copy share links and
copy-chat-message-formats).

## cancellation (client/src/features/cancellation)

Surfaces: none of its own.
Stability: not-applicable (`latest-request.ts`, one `LatestRequest` helper that
aborts superseded requests; no UI; its risk — an old response overwriting a
newer one — belongs in UI Logic integration of its users, e.g. the
auto-tagging library scan count `auto-tagging/ui/auto-tagging-manager-logic.ts`
`countFullLibraryScanItems`).

## emoji-picker (client/src/features/emoji-picker)

Surfaces: web/ext — inside the views editor ("favicon" emoji,
`views/ui/index.tsx:975`) and prompt templates.
Stability: not-applicable (a wrapper around the `frimousse` picker; its only
user outcome — the chosen view icon — is a views workflow).

---

## tag-picker (client/src/features/tag-picker)

Surfaces: web (result card tag button `search/ui/result-cards/index.tsx:4261`,
multi-select action bar `search/ui/search-container/index.tsx:1864`, filter
sidebar tag section, Add content overlay, content actions overlay), ext
(sidebar `in-page-ui/ui/sidebar/index.tsx`, save notification), mobile
(full-screen sheet `handleOpenMobileTagPicker`).
Stability: stable but busy (25 commits since Sept: cache reconcile
`b6765ced2`, vertical scroll `bb1ca8fe5`, mobile speed/order `e612ae918` —
regression candidates). Persistence goes through
`tag-picker/logic-plugin/index.ts` (`addTagForContentEntity`,
`removeTagForContentEntity`, `createTagOrFolder`, `renameTagOrFolder`,
`deleteTagOrFolder`, `moveTagOrFolder`) and folders through
`tag-picker/background/index.ts`.

### Workflow: add-and-remove-tag-on-item

- Intent: tag a saved item and untag it.
- Entry point(s): result card tag button → picker "Search or add tags"
  (`tag-picker/ui/index.tsx:1384`) → select row; ext sidebar tags section.
- Starting state: one real saved page, two existing tags (fixture).
- Steps: open picker → select tag A → close → reload → reopen → deselect A.
- Acceptance: tag A chip on the card after reload; gone after removal.
  Persisted: one `user_content_entity_tags` row (user, item, A) created, then
  deleted; tag B untouched.
- Cases: add; remove; add twice (idempotent: one row); offline add → error
  shown, chip rolled back, row absent; works for an unsaved page in ext
  (tagging saves it — TAG-LINK-02 in `testing/test-flows/04-tagging.md`).
- Layer: black-box E2E (web) + black-box E2E (ext) for unsaved page.
- Real data needed: real public page(s).
- Blockers: none on web.
- Priority: P0

### Workflow: create-tag-from-picker

- Intent: make a new tag while tagging.
- Entry point(s): type a new name in the picker search → "add" row/Enter
  (`typeSearchText`, `confirmNewEntry` `tag-picker/ui/logic.ts:2414`).
- Starting state: saved page, no tag with that name.
- Steps: type name → Enter → reload.
- Acceptance: new tag shown on the item and in picker lists. Persisted: one
  new `user_tags` row (type tag) + one `user_content_entity_tags` row.
- Cases: new name; name equal to existing tag in different case (must select
  existing, not create duplicate); leading/trailing spaces trimmed; empty
  input (no create).
- Layer: black-box E2E (web).
- Real data needed: real page.
- Blockers: none.
- Priority: P0

### Workflow: search-tags-in-picker

- Intent: find a tag among many.
- Entry point(s): picker search field; list mode "Last Used" / "Favourites"
  (`tag-picker/ui/index.tsx:1425-1438`); keyboard arrows + Enter
  (`handleKeyboardEvent` `logic.ts:2575`).
- Starting state: ~15 tags (fixture).
- Steps: type a fragment → arrow down → Enter.
- Acceptance: only matching tags listed; "No tags found" for no match
  (`index.tsx:1173`); Enter applies the focused tag. Persistence as
  add-and-remove-tag-on-item.
- Cases: match; no match; keyboard selection; switch list modes.
- Layer: black-box E2E (web).
- Real data needed: tag names are user input (allowed).
- Blockers: none.
- Priority: P1

### Workflow: rename-tag-in-picker

- Intent: rename a tag where it is used.
- Entry point(s): row menu "Edit" (`tag-picker/ui/index.tsx:826/855`,
  `setEditingTag` → `confirmRename` `logic.ts:1445`).
- Starting state: tag A on one item.
- Steps: Edit → new name → Enter → reload.
- Acceptance: item chip and lists show the new name. Persisted: same
  `user_tags.id`, new name; relationships unchanged.
- Cases: rename; rename to existing name (refused, message); empty (refused);
  Escape cancels; protected tag (X "Like", "Bookmark", … from
  `common/src/features/page-interactions/constants.ts:3`) offers no Edit.
- Layer: black-box E2E (web).
- Real data needed: none beyond a real page.
- Blockers: protected-tag case needs a fixture that creates an X special tag
  without an X account (trusted backend setup).
- Priority: P1

### Workflow: delete-tag-in-picker

- Intent: delete a tag everywhere.
- Entry point(s): row menu "Delete" → confirm (`requestDeleteItem`,
  `confirmPendingDeleteItem` `logic.ts:2505/2543`).
- Starting state: tag A on two items, tag B on one.
- Steps: Delete A → confirm → reload; second run: Delete → cancel.
- Acceptance: A gone from items and lists; cancel keeps it. Persisted:
  `user_tags` row A deleted, its `user_content_entity_tags` rows gone, B
  untouched; rules that output A — check the product contract (TAG-STORE-05).
- Cases: confirm; cancel; protected tag (no Delete).
- Layer: black-box E2E (web).
- Real data needed: real pages.
- Blockers: none.
- Priority: P1

### Workflow: organize-tags-in-folders

- Intent: group tags (and views) into folders, reorder them, favourite them.
- Entry point(s): picker "Tag | Folder | View" modes (`index.tsx:392`),
  `initiateChildCreation`, drag and drop (`handleDragStart`…`handleDrop`,
  `tag-picker/drag-drop.ts`), "Add favourite" (`index.tsx:1405`), "Remove
  from favourites", "Remove member", mobile reorder (`startMobileReorder`).
- Starting state: several tags, one view.
- Steps: create folder → drag tag into folder → reload; add view to folder;
  favourite a tag; remove from folder.
- Acceptance: tree shows the structure after reload. Persisted: folder row in
  `user_tags` (type folder), parent/position of the moved tag; favourites in
  browser storage only (must survive reload, not a second browser).
- Cases: create/rename/delete folder; move; remove member; favourite.
- Layer: black-box E2E (web) for create + move + reload; drag ordering edge
  cases in UI Logic integration (`tag-picker/ui/tree-model.ts`).
- Real data needed: none.
- Blockers: drag-and-drop support in the runner.
- Priority: P2

### Workflow: bulk-tag-selected-items

- Intent: tag many results at once.
- Entry point(s): dashboard multi-select action bar → tag picker
  (`search/ui/search-container/index.tsx:1864`).
- Starting state: three saved real pages.
- Steps: select two → open tag picker → pick tag → reload.
- Acceptance: both selected cards show the tag, the third does not.
  Persisted: exactly two new `user_content_entity_tags` rows.
- Cases: add to selection; remove from selection.
- Layer: black-box E2E (web). May overlap the search/dashboard plan.
- Real data needed: three real pages.
- Blockers: none.
- Priority: P1

---

## manage-tags (client/src/features/manage-tags)

Surfaces: web/ext dashboard — `ManageTagsOverlay` opened by
`search/ui/search-container/logic.ts:4621` (`openManageTags`), dialog
"Manage tags" (`manage-tags/ui/index.tsx:552`); mobile via the same dashboard
(bottom sheet).
Stability: stable (9 commits, mostly layout; auto-tag fields were added
`64782f6ad`).

### Workflow: create-tag-in-manager

- Intent: create a tag up front, optionally with a simple auto-tag rule.
- Entry point(s): "Add Tag" (`manage-tags/ui/index.tsx:561`) or "Search and
  add tags" field → create from search (`startCreatingTagFromSearch`), "Tag
  name" input, Save menu "Only future saves" / "Apply to existing items too"
  (`index.tsx:619/626`, `saveCurrentTag` `logic.ts:779`).
- Starting state: signed-in user with no tags.
- Steps: Add Tag → name → Save → reopen manager.
- Acceptance: tag listed; available in tag pickers without reload.
  Persisted: one `user_tags` row with the trimmed name.
- Cases: valid; duplicate name in other case → "A tag named "X" already
  exists." (`logic.ts:800`) and no row; empty name (Save disabled); with
  keywords (see auto-tagging workflows).
- Layer: black-box E2E (web).
- Real data needed: none.
- Blockers: none.
- Priority: P1

### Workflow: rename-tag-in-manager

- Intent: rename a tag from the manager.
- Entry point(s): select tag row → edit name → Save.
- Starting state: tag A on one item.
- Steps: rename → Save → reload dashboard.
- Acceptance: new name everywhere; persisted same id new name.
- Cases: rename; duplicate (error); protected tag → "This protected tag
  cannot be renamed." (`logic.ts:788`).
- Layer: black-box E2E (web).
- Real data needed: real page for the item.
- Blockers: protected tag fixture (see rename-tag-in-picker).
- Priority: P1

### Workflow: delete-tag-in-manager

- Intent: delete a tag from the manager.
- Entry point(s): row "Delete <name>" (`index.tsx:359`) → "Delete tag" dialog
  (`index.tsx:517`) → confirm/cancel (`confirmPendingDeleteTag` `logic.ts:305`).
- Starting state: tag A with an item and an auto-tag rule.
- Steps: delete → confirm → reload; cancel run.
- Acceptance and persistence as delete-tag-in-picker, plus the rule's fate.
- Cases: confirm; cancel; delete failure shows `deleteTagError`.
- Layer: black-box E2E (web).
- Real data needed: real page.
- Blockers: none.
- Priority: P1

(Tag merge: no user-facing merge exists. `server/src/features/page-interactions/utils/merge-tag-entities-by-id.ts`
only merges tag lists in payloads. Nothing to cover.)

---

## auto-tagging (client/src/features/auto-tagging)

Surfaces: web/ext — rule designer opened from manage tags
("Auto-tagging enabled" badge `manage-tags/ui/index.tsx:319`,
`openAutoTaggingManager*`), tag picker row "Add Rule"
(`tag-picker/ui/index.tsx:525/842`), dialog "Auto-tagging rules"
(`auto-tagging/ui/index.tsx:338/859`), queue "Auto-tagging queue"
(`auto-tagging/ui/backfill.tsx`); mobile via dashboard sheets.
Server: `server/src/features/auto-tagging/` (`functions/auto-tagging-rules.ts`,
`get-auto-tagging-backfill-estimate.ts`, `enqueue-auto-tagging-backfill.ts`,
`list-auto-tagging-backfill-queue.ts`, `auto-tag-content.ts`). New saves are
scheduled by `server/src/features/page-interactions/utils/schedule-auto-tag-content-invocation.ts`
and keywords match whole words in order, in-process (`logic/keyword-match.ts`).
"Apply to full library" shows "Scans N items" (library size) and queues each
untagged item that type and tag conditions allow; only matches get tagged.
Condition types: contentType, tag, keyword, aiPrompt,
group (AND/OR), not (`common/src/features/auto-tagging/types.ts`).
Stability: stable for keyword/contentType/tag rules; AI-prompt rules
unstable-ish (provider fallback rewritten `7f9ed5c6b`, needs a connected AI
subscription).

### Workflow: create-keyword-rule-for-future-saves

- Intent: have new saves containing a word tagged automatically.
- Entry point(s): manage tags → tag → keywords field / rule designer
  "Set Rules" (`auto-tagging/ui/index.tsx:818`) → Save → "Only future saves".
- Starting state: tag T exists; no items.
- Steps: create rule "keyword = <word from a real page>" → save → save that
  real page through Add content → wait for processing.
- Acceptance: the saved card shows tag T (no reload trick: wait for the
  visible chip); a second real page without the word gets no T. Persisted:
  `user_auto_tagging_rules` row with the keyword expression and
  `enabled = true`; exactly one automatic `user_content_entity_tags` row on
  the matching item, none on the other.
- Cases: match; no match; disabled rule (no tag); content-type scope
  mismatch; keyword phrase (whole words, in order, adjacent).
- Layer: black-box E2E (web) for match/no-match; backend entry for disabled,
  scope and phrase semantics.
- Real data needed: two real public pages, one containing a distinctive word;
  local content fetch + processing workers; network.
- Blockers: content processing workers must run in the namespace.
- Priority: P0

### Workflow: apply-rule-to-existing-items

- Intent: tag the items already in the library that match.
- Entry point(s): rule Save menu "Apply to full library" with "Scans N items"
  (`auto-tagging/ui/index.tsx:750-763`, `applyToFullLibrary`
  `logic.ts:1166`), manage tags "Apply to existing items too".
- Starting state: three real saved, indexed pages, two containing the
  keyword (fixture saves them through the trusted save API and waits for
  indexing).
- Steps: create rule → open Save menu → read count → apply → open
  "Auto-tagging queue" → wait until done.
- Acceptance: "Scans 3 items"; both matching cards show the tag, the third
  not; queue done. Persisted: two automatic `user_content_entity_tags` rows;
  backfill `content_processing_requests` rows done.
- Cases: matches; no match; count failing → "Could not count the library
  items", no apply.
- Layer: black-box E2E (web).
- Real data needed: real pages; indexing into local Qdrant.
- Blockers: Qdrant + embedding/indexing in the test namespace (embedding
  provider may need a key); background worker for backfill sweep.
- Priority: P1

### Workflow: edit-enable-disable-delete-rule

- Intent: maintain rules.
- Entry point(s): rule list "Select auto-tagging rule", "Rule enabled"
  switch (`index.tsx:226/250`, `setRuleEnabled` `logic.ts:1003`), edit
  (`editRule`), delete (`confirmDeleteCurrentRule` `logic.ts:1349`), unsaved
  changes guard (`requestClose`, `isEditorDirty`).
- Starting state: tag with two rules (fixture).
- Steps: toggle one off → reload; edit keyword → save; delete one.
- Acceptance: list reflects changes after reload; sibling rule untouched.
  Persisted: only the targeted `user_auto_tagging_rules` row changes/deletes.
- Cases: toggle; edit; delete confirm/cancel; close with unsaved changes.
- Layer: black-box E2E (web).
- Real data needed: none.
- Blockers: none.
- Priority: P1

### Workflow: compound-rule-conditions

- Intent: build AND/OR/NOT rules with tags and content types.
- Entry point(s): rule designer (shared with views, `978e00616`).
- Starting state: tags and real saved items of two content types.
- Steps: build "type = article AND NOT tag X" → save → reopen.
- Acceptance: reopened rule shows the same tree; matching applies as
  expected. Persisted: condition expression unchanged after round trip.
- Cases: group, not, tag, contentType each once.
- Layer: backend entry for evaluation semantics
  (`server/src/features/auto-tagging/logic/index.ts`); UI Logic integration
  for designer round trip; black-box only one compound save + reopen.
- Real data needed: real items.
- Blockers: none.
- Priority: P2

### Workflow: ai-prompt-rule

- Intent: tag by an AI judgement ("articles about cooking").
- Entry point(s): rule kind "ai" (`canUseRuleKind` `logic.ts:1048`), manage
  tags "Describe what you want to auto-tag" (`manage-tags/ui/index.tsx:457`),
  AI backfill confirm + "Auto-tagging model" select (`index.tsx:908`).
- Starting state: (a) no AI subscription; (b) connected AI subscription.
- Steps: (a) choose AI condition; (b) save rule + apply to existing.
- Acceptance: (a) "Connect your AI subscription to use auto-tagging" overlay,
  no rule saved; (b) matching item tagged.
- Cases: (a) refused; (b) success; provider failure → visible failure, no
  silent success (TAG-AUTO-12).
- Layer: (a) black-box E2E (web); (b) provider adapter replay of a real
  classification capture + backend entry; live run only opt-in
  (TAG-LIVE-01/02 in `testing/test-flows/04-tagging.md`).
- Real data needed: real captured provider response for (b).
- Blockers: AI subscription (OAuth to a provider) not available on
  localhost; credits.
- Priority: P1 for (a), P2 for (b)

### Workflow: auto-tagging-help-chat

- Intent: ask support for help with a rule.
- Entry point(s): "Need help" (`auto-tagging/ui/index.tsx:678`,
  `openSupportChat`; commit `34af69d1d`).
- Acceptance: loading then chat opens or a visible error.
- Layer: black-box E2E (web) for the error path only; live chat needs AI.
- Blockers: AI provider.
- Priority: P2

---

## sharing (client/src/features/sharing)

Surfaces: web — view share dialog (`views/ui/index.tsx:213` `ViewShareModal`,
menu "Share" `views/ui/view-options-list.tsx:477`), search share
(`sharing/ui/search-share-modal.tsx`, opened from the dashboard search
container), page-notes share ("Share my Notes" / "Share"
`notes-list/ui/index.tsx`, `notes-list/share-logic.ts`), single note
"Share Note" (`search/ui/result-cards/index.tsx:2877`), chat thread "Share
thread" (`agent-chat/ui/index.tsx:1993`), recipient routes `/invite`
(`sharing/ui/shared-invite-route.tsx`), shared read/ask/views paths parsed by
`common/src/features/sharing/shared-link-url.ts`, shared resource page with
"visited shared links" (`sharing/ui/shared-resource-page.tsx`,
`visited-shared-links-section.tsx`); ext — sidebar notes share; mobile — same
web routes.
Server: `server/src/features/sharing/functions/*` (create/ensure link,
invite, claim, resolve, list/delete grants and links, visited links).
Stability: stable (8 client commits, cosmetic; server hardened in
`5eab6564e`). Keyless view access moved into the share dialog with the public
library removal (uncommitted work noted in project memory; verify the dialog
on the branch under test).

### Workflow: share-view-link

- Intent: give others a link to a view (read or contribute).
- Entry point(s): view options "Share" → `ViewShareModal` access mode
  "Read" / "Contribute" (`public_link`, `public_link_contribute`) → create
  link → copy (`createSharedViewLinkWithDisplayNameGate`,
  `views/ui/logic.ts:1032`); display-name gate
  (`user-profile/ui/share-display-name-gate`).
- Starting state: owner with a view containing real saved pages; owner
  without a display name for the gate case.
- Steps: Share → choose Read → Create link → copy → open link in a second
  browser context (signed out / other account).
- Acceptance: link listed under the view's links; recipient sees the view's
  items read-only. Persisted: `shared_resources` row for the view +
  `shared_resource_invites` row with the access mode; recipient
  `shared_resource_grants` / `shared_resource_visits` row after opening.
- Cases: read; contribute (recipient can add an item); display-name gate
  shown when the name is missing; copy existing link.
- Layer: black-box E2E (web, two contexts).
- Real data needed: real saved pages in the view.
- Blockers: second account (`openSignUp`) or anonymous invite user
  (`auth/background` `ensureAnonymousUserForSharedInvite`).
- Priority: P0

### Workflow: revoke-view-link

- Intent: stop a shared link from working.
- Entry point(s): share dialog link row delete (`deleteSharedViewLink`
  `views/ui/logic.ts:1094`).
- Starting state: view with one link already opened by a recipient (fixture
  creates link + claim through trusted APIs).
- Steps: revoke → recipient reloads the link.
- Acceptance: link gone from the dialog; recipient sees "Shared invite
  unavailable" / "This shared content could not be opened."
  (`shared-invite-route.tsx:239`, `shared-resource-page-logic.ts:60`).
  Persisted: invite row deleted; grant state per contract.
- Cases: revoke; revoke failure shows `deleteSharedViewLinkError`.
- Layer: black-box E2E (web, two contexts).
- Real data needed: real pages.
- Blockers: second context.
- Priority: P0

### Workflow: keyless-view-access

- Intent: let anyone open a view by its plain URL without signing in.
- Entry point(s): share dialog switch "When on, anyone with <url> can open
  this View without signing in." (`views/ui/index.tsx:489-491`,
  `setSharingViewPublic` `views/ui/logic.ts:925`).
- Starting state: owner view with real saved pages.
- Steps: turn on → signed-out context opens `buildSharedViewPath({viewId})`
  → turn off → signed-out context reloads.
- Acceptance: on: items visible signed out; off: refused/unavailable.
  Persisted: `shared_resources` public row inserted then deleted by
  `set_view_public`.
- Cases: on; off; non-owner sees no switch (`accessRole !== 'owner'`);
  failure rolls the switch back and shows `sharePublicAccessError`.
- Layer: black-box E2E (web, two contexts).
- Real data needed: real pages.
- Blockers: none beyond second context.
- Priority: P0

### Workflow: share-page-notes

- Intent: share my notes on a page with collaborators.
- Entry point(s): notes list "Share" dropdown (`notes-list/ui/index.tsx`),
  "Anyone with link" (`:1065`), permission "Can view" / "Can collaborate" /
  "Needs invite" (`:1078-1086`), "Choose invite access", "Optional link
  title" (`:1218`), copy link (`copyShareInviteLink`), remove grant
  "Remove <name>" (`:1309`, `removeShareGrant`).
- Starting state: real saved page with two notes.
- Steps: Share → Can view → copy link → recipient opens `/invite?key=…` →
  sees the notes; owner switches to Needs invite / removes the recipient.
- Acceptance: recipient sees notes (and cannot edit with Can view; can add
  with Can collaborate); after removal, recipient is refused. Persisted:
  `shared_resources` (library entry), `shared_resource_invites` with
  permission, recipient `shared_resource_grants` row created then deleted.
- Cases: view; collaborate; needs invite; title edit; remove grant; private
  notes excluded (see set-note-privacy).
- Layer: black-box E2E (web, two contexts); ext sidebar as smoke.
- Real data needed: real page.
- Blockers: second account.
- Priority: P1

### Workflow: claim-invite-link

- Intent: open an invite link as a recipient.
- Entry point(s): `/invite?key=…` (`sharing/ui/shared-invite-route.tsx`,
  `invite-route-logic.ts`), shared read/ask paths that redirect to `/invite`
  (`app-routes.tsx:628`).
- Starting state: an invite created by the owner through trusted setup.
- Steps: open link signed out; open signed in as other user; open with a
  bad key.
- Acceptance: signed out → anonymous access or sign-in per permission;
  signed in → content opens and appears in visited shared links; bad/missing
  key → "Shared invite key is required." / "Shared invite unavailable".
  Persisted: `shared_resource_grants` + `shared_resource_visits` for the
  recipient.
- Cases: anonymous; signed in; invalid key; revoked key.
- Layer: black-box E2E (web).
- Real data needed: real shared content.
- Blockers: none beyond fixture for invite creation.
- Priority: P0

### Workflow: manage-visited-shared-links

- Intent: find, rename or forget links others shared with me.
- Entry point(s): shared resource page section
  (`sharing/ui/visited-shared-links-section.tsx`: "Edit visited shared link
  alias", "Save alias", "Remove visited shared link").
- Starting state: recipient who visited two shared links.
- Steps: rename one alias → reload; remove the other.
- Acceptance: alias shown after reload; removed link gone. Persisted:
  `shared_resource_visits` alias updated / row deleted.
- Cases: rename; cancel edit; remove; failure messages
  ("Failed to save visited shared link alias").
- Layer: black-box E2E (web).
- Real data needed: real shared content.
- Blockers: needs visits created by trusted setup.
- Priority: P2

### Workflow: share-search-link

- Intent: share the current search (query + filters) as a public link.
- Entry point(s): dashboard search → share → "Share Search" dialog
  (`search-share-modal.tsx:176-295`): "Optional title", "Optional
  description", "Create Link"/"Link copied", "Your Public Links" with Edit
  title/description, Copy, Revoke (`:733-760`).
- Starting state: library with real pages; a search with a query and a tag.
- Steps: create link → open in signed-out context → edit title → revoke →
  reload recipient.
- Acceptance: recipient sees the same result set; title change visible in
  the list; revoked link unavailable. Persisted: `shared_resources` (search
  scope) + invite rows; metadata update; delete.
- Cases: create; edit title (Enter saves, Escape cancels); revoke; empty list
  "No public links created yet."
- Layer: black-box E2E (web, two contexts).
- Real data needed: real pages; search index (Qdrant) for executing the
  shared search (`server/src/features/sharing/functions/execute-shared-search.ts`).
- Blockers: Qdrant in namespace.
- Priority: P1

### Workflow: share-chat-thread

- Intent: share an Ask/chat thread.
- Entry point(s): chat "Share thread" (`agent-chat/ui/index.tsx:1993`) →
  `sharing/ui/chat-thread-share-modal.tsx`.
- Starting state: an existing thread (seeded from a real captured run).
- Steps: share → recipient opens the shared ask path.
- Acceptance: recipient sees the thread read-only. Persisted: thread
  `shared_resources` row.
- Layer: black-box E2E (web). Likely owned by the agent-chat plan.
- Real data needed: real captured thread.
- Blockers: seeding a thread without a live AI call.
- Priority: P2

### Workflow: share-single-note

- Intent: share one note.
- Entry point(s): result card menu "Share Note"
  (`search/ui/result-cards/index.tsx:2877`).
- Starting state: one note on a real page.
- Steps: Share Note → copy → recipient opens.
- Acceptance: recipient sees that note only. Persisted: share rows.
- Layer: black-box E2E (web).
- Real data needed: real page.
- Blockers: second context.
- Priority: P2

---

## black-box-coverage.json fragment

```json
{
    "features": {
        "annotations": {
            "workflows": {
                "highlight-selection": { "status": "planned" },
                "annotate-selection": { "status": "planned" },
                "add-page-note": { "status": "planned" },
                "edit-note": { "status": "planned" },
                "delete-note": { "status": "planned" },
                "delete-highlight-and-undo": { "status": "planned" },
                "change-highlight-color": { "status": "planned" },
                "set-note-privacy": { "status": "planned" },
                "youtube-timestamp-note": { "status": "planned" },
                "youtube-snapshot-note": { "status": "planned" },
                "pdf-area-screenshot-note": { "status": "planned" },
                "export-notes-to-clipboard": { "status": "planned" },
                "open-note-route": { "status": "planned" }
            }
        },
        "editor": {
            "workflows": {
                "mention-content-reference": { "status": "planned" },
                "tag-reference-in-note": { "status": "planned" },
                "paste-or-drop-image-in-note": { "status": "planned" }
            }
        },
        "editor-copy": {
            "workflows": {
                "copy-chat-message-formats": { "status": "planned" }
            }
        },
        "clipboard": {
            "status": "not-applicable",
            "reason": "Browser clipboard Service with no UI; exercised by note export, share-link copy and chat copy workflows."
        },
        "cancellation": {
            "status": "not-applicable",
            "reason": "One LatestRequest helper that aborts superseded requests; no UI. Covered by UI Logic integration of its users."
        },
        "emoji-picker": {
            "status": "not-applicable",
            "reason": "Wrapper around the frimousse picker; its only user outcome, the view icon, is a views workflow."
        },
        "tag-picker": {
            "workflows": {
                "add-and-remove-tag-on-item": { "status": "planned" },
                "create-tag-from-picker": { "status": "planned" },
                "search-tags-in-picker": { "status": "planned" },
                "rename-tag-in-picker": { "status": "planned" },
                "delete-tag-in-picker": { "status": "planned" },
                "organize-tags-in-folders": { "status": "planned" },
                "bulk-tag-selected-items": { "status": "planned" }
            }
        },
        "manage-tags": {
            "workflows": {
                "create-tag-in-manager": { "status": "planned" },
                "rename-tag-in-manager": { "status": "planned" },
                "delete-tag-in-manager": { "status": "planned" }
            }
        },
        "auto-tagging": {
            "workflows": {
                "create-keyword-rule-for-future-saves": { "status": "planned" },
                "apply-rule-to-existing-items": { "status": "planned" },
                "edit-enable-disable-delete-rule": { "status": "planned" },
                "compound-rule-conditions": { "status": "planned" },
                "ai-prompt-rule": {
                    "status": "unstable",
                    "issue": "TBD",
                    "note": "Refusal path without an AI subscription is testable now; the success path needs a connected provider subscription or a replay-level test."
                }
            }
        },
        "sharing": {
            "workflows": {
                "share-view-link": { "status": "planned" },
                "revoke-view-link": { "status": "planned" },
                "keyless-view-access": { "status": "planned" },
                "share-page-notes": { "status": "planned" },
                "claim-invite-link": { "status": "planned" },
                "manage-visited-shared-links": { "status": "planned" },
                "share-search-link": { "status": "planned" },
                "share-chat-thread": { "status": "planned" },
                "share-single-note": { "status": "planned" }
            }
        }
    }
}
```

Not in the manifest (no black-box test planned; lower layer instead):
`filter-notes-sources` (UI Logic), `rich-text-formatting` (UI Logic
serialization + smoke inside add-page-note), `auto-tagging-help-chat` (needs
AI; error path folded into ai-prompt-rule).

## Shared page objects and fixtures needed

Page objects (`testing/e2e/page-objects/`):

- `webpage-in-page-ui-page-object.ts` — selection, "Highlight selection
  actions" toolbar (Highlight, Add note, Ask AI, Delete highlight, colour
  picker, Highlight options), highlight marks, undo toast. Shared by ext and
  web reader.
- `notes-sidebar-page-object.ts` — note field, Save note / Cancel Edit /
  Delete Note, Note privacy, Add reference, Add current video timestamp,
  Export notes, Share dropdown, Retry saving note, note list items.
- `note-editor-page-object.ts` — typing, `@` and `#` suggestion popups,
  reference chips, image drop.
- `reader-page-object.ts` — `/read/<url>`, PDF screenshot.
- `youtube-page-object.ts` — injected Add note / Snapshot buttons.
- `tag-picker-page-object.ts` — "Search or add tags", rows, row menu (Edit,
  Delete, Add Rule, Add to AI, favourites), list modes, folder tree.
- `manage-tags-page-object.ts` — "Manage tags" dialog, Add Tag, Tag name,
  Save menu, Delete tag dialog.
- `auto-tagging-page-object.ts` — rules dialog, rule list, Rule enabled
  switch, designer, Apply Rule to… menu with count, queue dialog.
- `view-share-dialog-page-object.ts`, `search-share-dialog-page-object.ts`,
  `invite-page-object.ts`, `shared-resource-page-object.ts` (visited links).
- Reuse dashboard/result-card page objects from the search plan (tag chips,
  card menu "Share Note", "Copy", multi-select bar).

Fixtures (`testing/e2e/fixtures.ts`):

- `saveRealPage(url)` through the trusted save API, waiting for processing
  and indexing (pages from a provenance list of real public URLs).
- `createTag(name)`, `tagItem(itemId, tagId)`, `createTagFolder`,
  `createSpecialXTag(type)` (protected-tag cases; trusted backend op).
- `createNote(pageId, text, { quote? })` through the trusted annotation API.
- `createAutoTagRule(tagId, expression, { enabled })`.
- `createView(...)`, `createSharedLink(resource, mode)`,
  `claimInvite(asUser)` for revoke/visited-links starting states.
- `secondAccount()` / signed-out browser context helper; `goOffline()` /
  `goOnline()` (boilerplate helpers).
- Read-only DB probes for action-scoped persisted assertions (rows above),
  kept in fixtures, never in scenarios.

## Open questions for Oliver

1. Empty note on "Add note": should saving with no text keep a plain
   highlight, or be refused? And deleting a highlight that has a note — note
   deleted too?
2. Deleting a tag that an auto-tag rule outputs: delete the rule, keep it
   disabled, or refuse the tag delete?
3. Clipboard: is reading the clipboard in the headless `@e2e-dev/web` runner
   acceptable (permission grant), or should copy/export be covered only by
   unit tests of the formatters?
4. YouTube in headless Chromium (consent page, playback, ads): accept
   flakiness as a recorded source failure, or keep YouTube note workflows out
   of the scheduled suite?
5. AI-prompt auto-tag success path: is there a local way to connect an AI
   subscription for tests, or does it stay replay-level (TAG-LIVE-01/02 stay
   opt-in)?

---

## Implemented black-box scenarios (web, 2026-12-08)

Namespace `notes`, offset 1600. Fixtures added to `testing/e2e/fixtures.ts`:
`addNote`, `switchAccount` (second account or signed-out visitor in the same
browser), `enablePrivateBetaFeature` (view sharing is behind the private-beta
flag `sharingViews`), `deleteView`, `createKeywordRule`. Page objects:
`notes-sidebar`, `tag-picker`, `tag-filter-list`, `auto-tagging`,
`view-share-dialog`, `invite`; `library` got `cardTag`, `cardNotesButton`,
`openCardNotes`.

| Workflow                                                       | Scenario file                                  | Cases                                                                                                                                                                         |
| -------------------------------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| add-page-note, edit-note, delete-note                          | `annotations/page-notes.e2e.ts`                | add + reload; edit keeps the id + reload; cancel edit; delete one of two after confirmation + reload; cancel delete                                                           |
| (reader notes, desktop)                                        | `annotations/reader-notes-sidebar.e2e.ts`      | marked fail: notes column collapses (product bug 1)                                                                                                                           |
| mention-content-reference                                      | `editor/mention-content-reference.e2e.ts`      | `@` → "Find a reference" → pick → chip + stored link + reload                                                                                                                 |
| add-and-remove-tag-on-item                                     | `tag-picker/add-and-remove-tag-on-item.e2e.ts` | add + reload, remove + reload, other tag untouched                                                                                                                            |
| create-tag-from-picker                                         | `tag-picker/create-tag-from-picker.e2e.ts`     | new name with Enter + reload; trimmed spaces; other case selects existing (no duplicate); empty search creates nothing                                                        |
| rename-tag-in-picker, delete-tag-in-picker                     | `tag-picker/rename-and-delete-tag.e2e.ts`      | rename keeps id + reload; Escape cancels; duplicate name refused; delete removes links, keeps other tag + reload; cancel delete; card-picker menu marked fail (product bug 4) |
| create-keyword-rule-for-future-saves, ai-prompt-rule (refusal) | `auto-tagging/keyword-rule.e2e.ts`             | keyword rule tags a matching new save, not a non-matching one; switching to AI prompt is refused; saving the default AI prompt rule is refused (fixed, product bug 5)         |
| apply-rule-to-existing-items                                   | `auto-tagging/apply-rule-to-existing.e2e.ts`   | menu scans 3 of 3 real pages, apply tags only the 2 matching                                                                                                                  |
| edit-enable-disable-delete-rule                                | `auto-tagging/maintain-rules.e2e.ts`           | switch one of two off + reload; edit keyword keeps id; delete one of two after confirmation                                                                                   |
| share-view-link, revoke-view-link                              | `sharing/share-view-link.e2e.ts`               | read link opened by a second account; collaboration link; revoke after confirmation refuses the link; cancel keeps it; link list after reload marked fail (product bug 3)     |
| keyless-view-access                                            | `sharing/keyless-view-access.e2e.ts`           | owner switch on/off + reload; signed-out visit marked fail (product bug 2)                                                                                                    |
| claim-invite-link                                              | `sharing/claim-invite-link.e2e.ts`             | missing key; unknown key                                                                                                                                                      |

Product bugs found (evidence in the scenarios' comments):

1. Reader (desktop, built web app): notes column collapses to the 58 px rail;
   `editor-wrapper-class-name.utilities.css` loads after `page.utilities.css`
   and redefines `.grid-cols-[minmax(0,1fr)]`, overriding
   `[grid-template-columns:var(--viewer-columns)]`.
2. Keyless view access: a signed-out visitor gets "Stream function failed: 500
   Internal Server Error User not authenticated".
3. `list_library_resources` returns `links: []` for every view, so the share
   dialog lists no links after a reload (they still work and cannot be
   revoked from the UI).
4. The row menu of the tag picker opened from a result card does nothing
   (Edit, Delete, Add Rule, Add to AI); the same menu works in Filters → Tags.
5. Fixed: the rule designer starts with an AI prompt condition, and saving it
   stored an enabled AI rule without an AI subscription.
6. Deleting an account that owns a view fails (500): the trigger
   `prevent_direct_view_ai_lifecycle_mutation` refuses the cascade delete.
7. `resolve-shared-invite` answers 500 for an unknown or revoked key; the UI
   shows the raw service error.
8. Manage tags dialog has no entry point (`openManageTags` is never called).

Deferred: extension in-page UI workflows, clipboard copy/export (the web
target grants no clipboard permission), manage-tags (no entry point),
set-note-privacy, share-page-notes, share-search-link, share-single-note,
visited links, search/folders/bulk tagging in the picker, compound rules,
image drop, `#` tag references, open-note-route.

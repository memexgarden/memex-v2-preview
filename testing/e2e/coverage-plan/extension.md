# Coverage plan: browser extension (Chrome MV3)

Scope: the extension as a touchpoint. Feature folders `in-page-ui`,
`context-sidebar`, `page-interactions`, `web-extension-api`,
`web-extension-rpc`, `offscreen-runtime`, `indexed-db`, `local-storage`,
`app-entry-points`, `app-runtime`, `api`, plus every extension entry point in
`client/touchpoints/extension/` (manifest, background, content scripts,
options page, PDF probe, offscreen document).

Harness assumption: Playwright `launchPersistentContext` on Chromium (new
headless, `--load-extension` of a namespace-scoped build), driven only by
role/label/text locators, including inside the in-page shadow root
(`#memex-in-page-ui-host`, Playwright pierces open shadow roots). Backend: one
isolated native-launcher namespace per worker.

## What the extension exposes (from the manifest and entry points)

Source: `client/touchpoints/extension/manifest.json`.

| Entry point                  | Exists?                                                                                                                                                                                                                                                                    | Where                                                                                                                                                                         | Drivable by Playwright as a user?                                                                                                                    |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Toolbar action click         | yes, no popup                                                                                                                                                                                                                                                              | `features/onboarding/background/index.ts:645` `handleActionClick`: signed out → opens `/auth`; PDF tab → redirects to Memex reader; else `ui.toggleSidebar({forceOpen})`      | **No.** Browser toolbar is native UI. Only reachable by dispatching from the service worker, which is not black-box.                                 |
| Popup                        | no                                                                                                                                                                                                                                                                         | —                                                                                                                                                                             | —                                                                                                                                                    |
| Side panel                   | no                                                                                                                                                                                                                                                                         | —                                                                                                                                                                             | —                                                                                                                                                    |
| Omnibox                      | no                                                                                                                                                                                                                                                                         | —                                                                                                                                                                             | —                                                                                                                                                    |
| Options page                 | yes                                                                                                                                                                                                                                                                        | `options.html` (`client/touchpoints/extension/options.tsx`): `#auth` (AuthPage), `#instances` (Memex servers), default Help page, permission prompt (`?permission=auto-update | video-transcription`), `#viewer?url=` redirect                                                                                                       | Yes: `chrome-extension://<id>/options.html#…` |
| Manifest `commands`          | only `reload` (Ctrl/Cmd+Shift+E), dev builds only (`setupEasyExtReload`)                                                                                                                                                                                                   | `onboarding/background/index.ts:900`                                                                                                                                          | No (browser-level shortcut) and dev-only: out of scope.                                                                                              |
| In-page hotkeys              | yes, content-script key handlers; defaults `common/src/features/users/types.ts:405-490`: Alt+S save, Alt+H highlight, Alt+A annotate, Alt+T tag, Alt+K ask AI, Alt+F search, Alt+N notes, Alt+G transcript, Alt+R recording (voice removed)                                | in-page UI / highlighting tooltip `handleShortcutTriggered`                                                                                                                   | Yes (`keyboard.press` on the host page).                                                                                                             |
| Context menus                | `Add highlight`, `Add Note`, `Ask AI` (selection), `Save Image` (image/selection) at `onboarding/background/index.ts:981`; `Memex server settings` on the action (`self-hosting/extension/backend-profiles.ts:546`)                                                        |                                                                                                                                                                               | **No.** Native context menus are not drivable; mark as integration-level (content-script RPC `contextMenu.*` handlers).                              |
| Content script on every page | ribbon trigger ("Open Memex actions"), action ribbon, sidebar, highlighting tooltip, save notification, error box, full-screen overlays                                                                                                                                    | `content-script.tsx` → `content-script-ui.js` → `content-script-shared.ts:main`                                                                                               | Yes                                                                                                                                                  |
| Site injections              | YouTube action bar (`in-page-ui/ui/youtube-injections`), X, Instagram, TikTok, Facebook, LinkedIn, Reddit save hooks, X video summary, Kindle (read.amazon.com)                                                                                                            | `content-script-shared.ts:520-560`                                                                                                                                            | Partly; most need a logged-in third-party account (see each workflow).                                                                               |
| PDF                          | `pdf-probe.js` in all frames adds a "Memex" button to Chrome's PDF viewer toolbar (`browser-pdf-viewer/content-script/index.ts:279`) — the click handler only logs (dummy). Real PDF path = toolbar action on a PDF tab → Memex reader `/…?url=` (web app content-viewer). |                                                                                                                                                                               | Toolbar button: drivable only if headless Chromium renders the PDF viewer (verify). Action click: not drivable.                                      |
| Memex web-app pages          | content script mounts only bridges there: `#memex-installed` marker, command bridge, self-uninstall bridge, self-hosted pairing bridge                                                                                                                                     | `content-script-shared.ts:208-270`                                                                                                                                            | Indirectly (web app detects the extension).                                                                                                          |
| Install / update             | `runtime.onInstalled` install → opens `/auth?<onboarding>=1`; update → `simulateUpdate`; old tabs show "Reload / Enable Auto Mode" notice (`in-page-ui/ui/sidebar/index.tsx:1414`)                                                                                         |                                                                                                                                                                               | Install: yes (first launch of a fresh profile). Update: harness reloads the extension (`chrome.runtime.reload()` from the worker) as a prerequisite. |
| Offscreen document           | `offscreen-latex.html`: LaTeX render + OAuth start (`MEMEX_OFFSCREEN_AUTH_START`)                                                                                                                                                                                          | `offscreen-runtime/background/index.ts`                                                                                                                                       | Not user-facing; covered through LaTeX/OAuth consumers.                                                                                              |

### Accessible-name gaps found (product fix needed before black-box tests)

- Ribbon buttons `blockSite`, `settings` and `hide` have `label: ''` and no
  `ariaLabel` (`in-page-ui/ui/sidebar/index.tsx:1145-1180`), and the button
  renders `aria-label={config.ariaLabel ?? config.label}` (`:1566`, `:2170`),
  so they have an empty accessible name. Add `ariaLabel` = their tooltip text
  ("Block this site", "Settings & help", "Hide Memex for this session").
- The "Saved" / "Delete" state of the save button has no explicit
  `ariaLabel` (falls back to the visible label; fine as long as the label
  renders).

### Real host pages (non-political, stable)

Reuse the removed harness' list where it fits:

- Plain article: `https://en.wikipedia.org/wiki/Memex`,
  `https://en.wikipedia.org/wiki/As_We_May_Think`,
  `https://en.wikipedia.org/wiki/Hypertext`,
  `https://en.wikipedia.org/wiki/Vannevar_Bush`,
  `https://en.wikipedia.org/wiki/World_Wide_Web`. Wikipedia text changes
  slowly; select passages from the lead paragraph and read the expected text
  from the live page at run time (never hardcode it).
- SPA navigation: `https://react.dev/learn` → in-app link to
  `https://react.dev/learn/thinking-in-react` (client-side route change).
- Hash navigation: Wikipedia `#History` anchor on the same article.
- PDF: `https://arxiv.org/pdf/1706.03762` (stable arXiv PDF; `arxiv.org/pdf/`
  path is special-cased in `resolvePdfSourceUrlFromTabUrl`).
- Image for Save Image / drag image: the lead image of
  `https://en.wikipedia.org/wiki/Vannevar_Bush`.
- YouTube: `https://www.youtube.com/watch?v=QUHrntlfPo4` (old harness).
  Headless runs from an EU IP can land on the consent wall; the fixture must
  accept it as a prerequisite or the case records a source failure.
- Substack (no login): `https://www.lennysnewsletter.com/p/how-duolingo-reignited-user-growth`.
- Reddit, X, Instagram, LinkedIn, Facebook, TikTok: need a logged-in or
  bot-tolerant session; see blockers.

## Old harness comparison (removed in e9ad7cca6, OpenHands routes)

| Old route / case                                                                                                              | Covered then                   | Planned here                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `save-website-extension-ribbon`, `save-website-extension-hotkey` (Alt+S) on Wikipedia                                         | yes                            | `save-page-from-ribbon`, `save-page-by-hotkey`                                                                                                                                                                                                                                                                                                                                                                                  |
| `save-content-types` (every Add-URL content type through the ribbon)                                                          | yes, 19 URLs                   | `save-page-content-types` (P1, split by login need)                                                                                                                                                                                                                                                                                                                                                                             |
| `tag-pages-extension-new-and-existing-tag` (+ hotkey opens picker)                                                            | yes                            | `tag-page-from-ribbon`, `tag-page-by-hotkey`                                                                                                                                                                                                                                                                                                                                                                                    |
| `extension-youtube-save-video-action-bar`, `extension-youtube-screenshot-note-action-bar`                                     | yes                            | `youtube-action-bar-save`, `youtube-screenshot-note`                                                                                                                                                                                                                                                                                                                                                                            |
| `x-native-save` (like/bookmark/retweet), `x-video-transcript`, `x-image-ai-summary`, `linkedin-save-post`, `reddit-save-post` | yes, with logged-in profile    | listed, blocked on third-party accounts                                                                                                                                                                                                                                                                                                                                                                                         |
| `ask-ai-content-entity`, `ask-ai-content-types`, `ask-ai-social-media`                                                        | yes                            | `ask-ai-page-summary`, `ask-ai-selection`                                                                                                                                                                                                                                                                                                                                                                                       |
| `auth-boot-01..04`, `auth-oauth-01`, `auth-signout-01` (extension variants)                                                   | yes                            | `sign-in-from-options`, `signed-out-action-opens-auth`, `session-restored-after-restart`, `sign-out`                                                                                                                                                                                                                                                                                                                            |
| —                                                                                                                             | **gaps (never tested before)** | highlighting + annotating text, highlight re-anchoring after reload, notes tab, page delete, sidebar modes/resize, hide for session, blocklist, tooltip disable, auto-highlighter, highlight colours, undo/redo, image save, tab import (Shift+Save), SPA/hash navigation, service-worker restart, extension update notice, offline save queue, server connect (#instances), install onboarding, options permission prompt, PDF |

---

## in-page-ui (client/src/features/in-page-ui)

Surfaces: extension (content script on every allowed page: ribbon trigger, action ribbon, sidebar, highlighting tooltip, save notification, overlays, YouTube injections); mobile (same UI inside the in-app browser WebView, not in this plan)
Stability: stable for the desktop extension workflows below; the phone layout (`mobile-browser` footer, bottom sheet, `isMobile` "More" menu) is unstable (redesigned 2026-11-29/30, 42 commits in 30 days) and belongs to the mobile plan.

### Workflow: open-ribbon-and-sidebar

- Intent: open Memex on any page and see its actions.
- Entry point(s): hover/click "Open Memex actions" trigger (`ui/sidebar/index.tsx:1370`); tooltip/sidebar routes via ribbon buttons "Notes", "Search", "Ask"; "Close sidebar" (`:2215`).
- Starting state: signed-in extension, fresh page (fixture signs in through the auth adapter).
- Steps: open Wikipedia/Memex → hover the trigger → ribbon shows Save Page / Add Tags / Search / Ask / Notes → click Notes → sidebar opens on the notes route → Close sidebar.
- Acceptance: ribbon buttons visible by name; sidebar region visible with notes route; after close the ribbon trigger is back. No persistence.
- Cases: main path; Escape/close; page with existing notes shows "Notes (n)" name.
- Layer: black-box E2E (extension)
- Real data needed: Wikipedia, network.
- Blockers: ribbon icon-only buttons lack accessible names (see gaps).
- Priority: P0

### Workflow: save-page-from-ribbon

- Intent: save the current page to the library.
- Entry point(s): ribbon "Save Page" (`ui/sidebar/index.tsx:986`, `view-logic.ts:456` → `sidebarLogic.savePage` → `pageInteractions.saveCurrentPage`).
- Starting state: signed in, page not in library.
- Steps: open article → open ribbon → click Save Page.
- Acceptance: button turns to "Saved"; save notification appears with "Add tags to saved content"; persisted: one `content_entities`/user library row for the canonical URL created after the click (before/after probe), with the live page title; reload the tab → still "Saved"; open the web dashboard → item is listed.
- Cases: main path + reload; already-saved page shows "Saved" without a second row; missing session → signed-out handling (see auth); backend unreachable → error shown and request queued (see `offline-save-queued-and-replayed`).
- Layer: black-box E2E (extension)
- Real data needed: Wikipedia `Memex`; title read from the live page.
- Blockers: none on localhost (content extraction runs in the local stack).
- Priority: P0

### Workflow: save-page-by-hotkey

- Intent: save with the keyboard.
- Entry point(s): Alt+S (default `savePage` shortcut).
- Starting state: signed in, unsaved page.
- Steps: open article → press Alt+S.
- Acceptance: as save-page-from-ribbon (Saved state + action-scoped row).
- Cases: main path; hotkey while focus is in a page text input does not save (editor detection, `keyboard-shortcuts/utils/editor-detection.ts`); disabled shortcut (settings) does nothing.
- Layer: black-box E2E (extension)
- Real data needed: Wikipedia `As_We_May_Think`.
- Blockers: none.
- Priority: P0

### Workflow: delete-saved-page

- Intent: remove the page and its notes from the library.
- Entry point(s): hover "Saved" → "Delete" → confirmation ("Delete page and all notes", `ui/sidebar/index.tsx:1721`; `logic.ts:1068-1086`).
- Starting state: page saved by fixture (not by this action).
- Steps: open ribbon → hover save → click Delete → confirm; also Escape cancels.
- Acceptance: button returns to "Save Page"; persisted: the library row for that URL is gone (and its annotations); reload keeps "Save Page".
- Cases: confirm; cancel with Escape (row stays).
- Layer: black-box E2E (extension)
- Real data needed: Wikipedia.
- Priority: P1

### Workflow: save-current-window-tabs

- Intent: save all open tabs of the window at once.
- Entry point(s): Shift+click Save Page → current-window tab import overlay (`ui/full-screen-overlay/current-window-tab-import`, `pageInteractions.saveCurrentWindowTabs`).
- Starting state: three Wikipedia tabs open, none saved.
- Steps: Shift+click Save Page → overlay lists tabs → confirm.
- Acceptance: progress shown; persisted: one library row per tab URL created by this run.
- Cases: main path; deselect one tab → that URL not saved.
- Layer: black-box E2E (extension)
- Real data needed: three Wikipedia articles.
- Priority: P2

### Workflow: tag-page-from-ribbon

- Intent: tag the current page with a new and an existing tag.
- Entry point(s): ribbon "Add Tags" (`ui/sidebar/index.tsx:1044`) → tag picker; save notification "Add tags to saved content".
- Starting state: signed in; for the "existing tag" case the fixture creates the tag.
- Steps: page 1: Add Tags → type new tag → create → select; page 2: Add Tags → pick the existing tag.
- Acceptance: tag count shown on the button; persisted: tag row created once, tag–content relationship for both pages, page saved as side effect; reload shows the count.
- Cases: new tag; existing tag; remove tag (relationship deleted); empty name refused.
- Layer: black-box E2E (extension)
- Real data needed: Wikipedia `Hypertext`, `Vannevar_Bush`, `World_Wide_Web` (old harness).
- Priority: P0

### Workflow: tag-page-by-hotkey

- Intent: open the tag picker by keyboard.
- Entry point(s): Alt+T.
- Starting state: tag exists (fixture).
- Steps: press Alt+T → picker opens showing the existing tag (not selected).
- Acceptance: picker visible with the tag; no relationship written until selection.
- Layer: black-box E2E (extension)
- Priority: P1

### Workflow: auto-tagging-rules-from-ribbon

- Intent: open auto-tagging rules for the page.
- Entry point(s): Shift+click Add Tags (`openAutoTaggingManager`).
- Starting state: signed in.
- Acceptance: auto-tagging manager opens; rule persistence belongs to the `auto-tagging` plan.
- Layer: black-box E2E (extension), open-only; rule logic in its own plan.
- Blockers: auto-tagging needs an AI provider.
- Priority: P2

### Workflow: highlight-selected-text

- Intent: highlight a passage on a page.
- Entry point(s): select text → highlighting tooltip "Highlight selection actions" → "Highlight" (`ui/highlighting-tooltip/index.tsx:306,378`); Alt+H with a selection.
- Starting state: signed in, page unsaved.
- Steps: select a sentence of the live lead paragraph → click Highlight.
- Acceptance: the passage is visibly highlighted in the page; persisted: a selector/annotation row with the exact selected text (read from the page at run time) and the page saved as parent; reload → the highlight is re-anchored and visible.
- Cases: tooltip button; Alt+H; selection across two inline elements; reload re-anchoring; page reached via hash anchor.
- Layer: black-box E2E (extension)
- Real data needed: Wikipedia `Memex` lead paragraph.
- Priority: P0

### Workflow: annotate-selected-text

- Intent: add a note to a passage.
- Entry point(s): tooltip "Note" / "Add Note"; Alt+A.
- Starting state: signed in.
- Steps: select text → Note → sidebar notes editor opens with the quote → type note → save.
- Acceptance: note visible in the sidebar notes list with the quote; persisted: annotation row with the note text and a reference to the selector; Notes button shows "Notes (1)"; reload keeps both.
- Cases: main path; edit the note; delete the note; empty note not saved.
- Layer: black-box E2E (extension)
- Real data needed: Wikipedia.
- Priority: P0

### Workflow: highlight-colour-and-delete

- Intent: change a highlight's colour or delete it.
- Entry point(s): click a highlight → tooltip → colour picker (`highlight-color-picker.tsx`) / "Delete highlight" (`index.tsx:592`) / "Delete immediately" in "Highlight options".
- Starting state: a highlight created by fixture through the API (not the tested action).
- Steps: click highlight → pick colour; click highlight → Delete highlight.
- Acceptance: colour changes visibly and persists after reload (row colour); deletion removes the mark and the row.
- Cases: colour change; delete; undo after delete (Alt+Z style `undo` shortcut) restores it.
- Layer: black-box E2E (extension)
- Priority: P1

### Workflow: highlight-undo-redo

- Intent: undo/redo a highlight action.
- Entry point(s): `undo`/`redo` shortcuts and the undo tooltip (`handleUndo`/`handleRedo`).
- Acceptance: highlight disappears/reappears; row deleted/recreated.
- Layer: black-box E2E (extension)
- Priority: P2

### Workflow: auto-highlighter

- Intent: every selection becomes a highlight automatically.
- Entry point(s): ribbon "Auto-Highlighter" toggle + colour (`ui/sidebar/index.tsx:1215`), "Deactivate auto-highlighter".
- Steps: enable → select text → highlight created without clicking; deactivate → selection shows the tooltip again.
- Acceptance: visible highlight; selector row; setting state survives reload (`in-page-ui/storage/auto-mode.ts`).
- Layer: black-box E2E (extension)
- Priority: P2

### Workflow: ask-ai-page-summary

- Intent: summarise the current page in the sidebar.
- Entry point(s): ribbon "Ask" (`openAskAI` → `sidebarOpen` route `agent-chat`, tab `summarize`, `instantExecute`); Alt+K; Shift+Ask opens the composer with the page referenced for a custom prompt.
- Starting state: signed in; AI provider available in the local stack.
- Steps: open article → Ask → sidebar chat starts a summary.
- Acceptance: a streamed answer appears in the sidebar chat referencing the page; persisted: chat thread + messages rows linked to the page; asking again while the page stays open (same page load) reuses the thread (`skipIfAgentThreadExists` checks the open sidebar's chat session; after a reload Ask starts a new summary).
- Cases: main path; Shift+Ask custom prompt; no AI provider connected → "AI provider connection required" overlay (`ui/full-screen-overlay/ai-provider-connection-required.tsx`); out of credits overlay (hosted only).
- Layer: black-box E2E (extension); assert presence and linkage of the answer, never its wording.
- Real data needed: Wikipedia; a real AI model.
- Blockers: needs a real provider key in the local stack or a connected provider account; costs money per run.
- Priority: P1

### Workflow: ask-ai-selection

- Intent: ask about a selected passage.
- Entry point(s): tooltip "Ask AI" / "Add to Ask"; context menu "Ask AI" (not drivable).
- Acceptance: sidebar chat composer contains the passage reference; after sending, the request carries the selector; thread row references the selector.
- Layer: black-box E2E (extension); context-menu variant → UI Logic integration (`handleContextMenuAskAI`).
- Blockers: AI provider as above.
- Priority: P1

### Workflow: search-from-ribbon

- Intent: search the library without leaving the page.
- Entry point(s): ribbon "Search"; Alt+F; Shift+Search opens the dashboard; selection → `openSearchWithSelection`.
- Starting state: library contains a page saved by fixture.
- Acceptance: sidebar search route shows the saved item for a term from its live title. No persistence.
- Layer: black-box E2E (extension). Search ranking belongs to the search plan.
- Priority: P1

### Workflow: notes-tab-lists-page-notes

- Intent: see all notes for this page.
- Entry point(s): ribbon "Notes" / Alt+N (`current-page-notes-logic.ts`).
- Starting state: two annotations on the page created by fixture.
- Acceptance: both notes listed with their quotes; clicking a note scrolls the page to the highlight.
- Layer: black-box E2E (extension)
- Priority: P1

### Workflow: open-highlight-from-dashboard

- Intent: from a note in the web app, jump to the highlight on the live page.
- Entry point(s): dashboard note → open source (`pageInteractions.openPageAndScrollToSelector`).
- Starting state: highlight created by fixture.
- Acceptance: new tab opens the page, the highlight is visible and scrolled into view.
- Layer: black-box E2E (extension + web)
- Priority: P2

### Workflow: sidebar-mode-and-resize

- Intent: switch overlay / side-by-side and resize the sidebar.
- Entry point(s): sidebar settings ("Overlay" / "Side-by-side", `settings/ui/pages/in-page.tsx:623`), "Resize locked sidebar" handle (`context-sidebar/ui`).
- Acceptance: page content shifts in side-by-side mode; setting persists across reload and new tab.
- Layer: black-box E2E (extension)
- Priority: P2

### Workflow: ribbon-appearance-settings

- Intent: move the ribbon (Top/Bottom), size (Small/Medium/Large), reorder ribbon buttons by drag.
- Entry point(s): in-page settings; drag in ribbon (`logic.ts:238-510`).
- Acceptance: visible placement/order; persisted setting (`DEFAULT_ACTION_RIBBON_ORDER` override) after reload.
- Layer: black-box E2E (extension) for position/size; drag reorder → UI Logic integration (pointer-capture timing).
- Priority: P2

### Workflow: hide-for-session-and-block-site

- Intent: hide Memex on this page or block the site.
- Entry point(s): ribbon "Hide Memex for this session" (`hideForSession`), "Block this site" → settings blocklist; highlighting tooltip "blockHighlightTooltipOnCurrentPage"; save notification "Highlight tooltip disabled".
- Acceptance: hide → ribbon gone until reload; block → site in blocklist, ribbon (or tooltip) absent on that domain after reload, present on another domain; remove from blocklist restores it.
- Layer: black-box E2E (extension)
- Blockers: missing accessible names (see gaps).
- Priority: P1

### Workflow: save-image

- Intent: save an image from a page.
- Entry point(s): drag an image onto the sidebar drop zone (`saveDraggedImage`); context menu "Save Image" (not drivable).
- Acceptance: "Error saving image" absent; image item in library with the source URL; stored object exists.
- Layer: black-box E2E (extension) for drag-and-drop; context menu → UI Logic integration.
- Real data needed: Wikipedia lead image.
- Priority: P2

### Workflow: youtube-action-bar-save

- Intent: save a YouTube video from the injected action bar.
- Entry point(s): `ui/youtube-injections` bar under the player ("Memex: Add Note", "Snapshot", "Transcript", speed controls).
- Acceptance: video saved (library row with the video id); "Transcript" opens the reader route with the live transcript.
- Layer: black-box E2E (extension)
- Blockers: consent wall/bot checks in headless; transcript fetch may need provider access.
- Priority: P1

### Workflow: youtube-screenshot-note

- Intent: take a frame snapshot as a note.
- Entry point(s): "Snapshot" in the YouTube bar.
- Acceptance: note with image + timestamp in the sidebar; annotation row and stored image object (old route verified this).
- Layer: black-box E2E (extension)
- Blockers: as above; headless video decoding (proprietary codecs absent in Chromium builds — verify).
- Priority: P2

### Workflow: social-site-save-hooks

- Intent: save a post through the site's own like/bookmark/menu actions (X like/bookmark/retweet, Instagram, LinkedIn menu, Reddit post action, TikTok, Facebook reels).
- Entry point(s): `content-script-shared.ts:520-560` and the per-site feature folders.
- Acceptance: post saved with the right external id.
- Layer: black-box E2E (extension) when a logged-in test account exists; otherwise provider adapter replay in each site's plan.
- Blockers: third-party login required, bot detection, liking real posts writes to a third-party account. Covered in detail by the social/site plans; listed here only as extension entry points.
- Priority: P2

### Workflow: extension-update-notice

- Intent: after the extension updates, old tabs tell the user to reload.
- Entry point(s): notice with "Reload" and "Enable Auto Mode" (`ui/sidebar/index.tsx:1414-1460`, `extensionInvalidated`), "Close update notice".
- Starting state: page open; harness reloads the extension (prerequisite).
- Steps: open ribbon on the old tab → notice → Reload.
- Acceptance: page reloads and the ribbon works again (save succeeds with a row); "Enable Auto Mode" opens the options permission prompt (`?permission=auto-update`) and, once granted, existing tabs are re-injected after the next reload.
- Layer: black-box E2E (extension)
- Priority: P1

### Workflow: full-screen-overlays

- Intent: user-facing refusal overlays (read-only demo account, out of credits, AI provider required, AI subscription setup, extension-only feature).
- Layer: UI Logic integration for most (they need hosted billing state); AI-provider-required is reachable black-box (no provider connected).
- Priority: P2

## context-sidebar (client/src/features/context-sidebar)

Surfaces: extension (in-page sidebar shell), web (dashboard context sidebar)
Stability: stable

### Workflow: context-sidebar-shell

- Intent: the shell around sidebar routes: close, side-by-side toggle, resize.
- Entry point(s): `context-sidebar/ui/index.tsx` (BookOpen/Columns2/X icons), "Resize locked sidebar".
- Acceptance: covered through `open-ribbon-and-sidebar` and `sidebar-mode-and-resize`; no own workflow.
- Layer: black-box E2E via the in-page-ui workflows.
- Priority: P2

## page-interactions (client/src/features/page-interactions)

Surfaces: extension background (all page writes), web (shared by dashboard)
Stability: stable (writes); 18 commits in 30 days, mostly realtime and storage moves (content bodies to object storage on 2026-12-02 — regression risk for saved HTML).

### Workflow: offline-save-queued-and-replayed

- Intent: a save while the backend is unreachable is not lost.
- Entry point(s): any save; `enqueueFailedSaveRequest` → `saveOutbox` (IndexedDB) → replay on alarm or on `refreshForCurrentUser` (`page-interactions/background/index.ts:951-1066`).
- Starting state: signed in; fixture makes the namespace backend unreachable (pause its proxy) — prerequisite, not the tested action.
- Steps: Save Page → error/queued state shown → backend back → restart the service worker (or wait for the alarm) .
- Acceptance: visible error at the place of the save; after recovery, library row for the URL exists exactly once; outbox empty.
- Cases: main path; insufficient-credits error is NOT queued (hosted only, integration).
- Layer: black-box E2E (extension) for the main path; credit case UI Logic integration.
- Blockers: `context.setOffline()` may not apply to the extension service worker; use a namespace-owned network cut instead (needs a fixture hook). Chrome alarms have a 1-minute minimum.
- Priority: P1

### Workflow: saved-page-body-stored

- Intent: the saved page's text/HTML is stored (reader and search work).
- Entry point(s): save → `getHtmlFromTab` → upload to object storage.
- Acceptance: open the saved page in the web reader → body text from the live page visible; stored object exists for the entity.
- Layer: black-box E2E (extension + web)
- Priority: P1

### Workflow: realtime-update-across-tabs

- Intent: a change in one tab shows up in another tab/dashboard.
- Entry point(s): `services/content-changes-realtime.ts` (subscriptions paused on inactive tabs, cleaned on close since b2b5b8441/716dc44f2).
- Steps: page open in tab A and B; save in A → switch to B.
- Acceptance: B shows "Saved" without reload; dashboard tab lists the item.
- Layer: black-box E2E (extension)
- Blockers: local Realtime must run in the namespace (slim-services).
- Priority: P1 (recently changed: regressions likely)

## web-extension-api (client/src/features/web-extension-api)

Surfaces: extension (background + content-script command bridge used by Memex web pages)
Stability: stable

### Workflow: web-app-detects-extension

- Intent: the web app knows the extension is installed and can send it commands.
- Entry point(s): `#memex-installed` marker and command bridge on Memex pages (`content-script-shared.ts:208-270`, `background/command-bridge.ts` origin check).
- Acceptance: web app hides "install the extension" prompts and an extension-only action (e.g. open page with highlight) works from the dashboard.
- Cases: command from a non-configured origin is refused (integration).
- Layer: black-box E2E (extension + web) main path; origin refusal → UI Logic/background integration.
- Priority: P1

## web-extension-rpc (client/src/features/web-extension-rpc)

Surfaces: not user-facing (transport)
Stability: not-applicable (internal transport; protected by every extension workflow and by `service-worker-restart`)

### Workflow: service-worker-restart (extension-level, recorded here)

- Intent: Memex keeps working after Chrome stops the idle MV3 worker.
- Entry point(s): RPC transport + fatal-channel circuit breaker (`WebExtensionRpcTransport`), session restore in `background.ts:main`.
- Starting state: signed in, page open with the ribbon loaded.
- Steps: harness stops the service worker (CDP `ServiceWorker.stopWorker`) → user clicks Save Page / highlights text.
- Acceptance: action succeeds (Saved state + row); user still signed in; no "unknown error" toast.
- Cases: stop during idle; stop with a pending outbox entry (replays on start).
- Layer: black-box E2E (extension)
- Priority: P0

## offscreen-runtime (client/src/features/offscreen-runtime)

Surfaces: not user-facing (offscreen document for LaTeX rendering and OAuth start)
Stability: not-applicable (covered by its consumers: LaTeX in notes/AI chat and OAuth sign-in)

## indexed-db (client/src/features/indexed-db)

Not-applicable: storage adapter; protected by `offline-save-queued-and-replayed`.

## local-storage (client/src/features/local-storage)

Not-applicable: storage adapter for device-local settings; protected by persistence checks in sidebar/ribbon setting workflows (survive reload/new tab/worker restart).

## app-entry-points (client/src/features/app-entry-points)

Not-applicable: path constants for entry bundles; a broken entry fails every extension workflow at load.

## app-runtime (client/src/features/app-runtime)

Not-applicable: frontend app factory; covered by every UI workflow.

## api (client/src/features/api)

Not-applicable: write-event plumbing for the API client; covered by write workflows.

## Extension entry points outside the listed folders

(For the coverage manifest these belong to `auth`, `onboarding`, `self-hosting`, `settings`, `browser-pdf-viewer`, `content-viewer`; recorded here because the extension is the surface. The owners of those plans should merge them.)

### Workflow: sign-in-from-options

- Intent: sign the extension in.
- Entry point(s): `options.html#auth` (`options.tsx:231`, AuthPage, `auth/background` `signInWithPasswordOrChallenge`).
- Starting state: fresh profile, account exists (fixture creates it through the API).
- Steps: open options #auth → email + password → sign in.
- Acceptance: signed-in state shown; a Wikipedia page then shows the ribbon and Save works (row owned by that user); worker restart keeps the session.
- Cases: wrong password error; unknown email; second-factor challenge if enabled for the account.
- Layer: black-box E2E (extension)
- Blockers: on localhost the web app (port 3002+offset) and the API are different origins, so the web↔extension sign-in link cookie is off (`auth/background/index.ts:2139-2152`); the "sign in on the web app and the extension follows" path is only testable when web and API share an origin. Google/Apple OAuth not runnable on localhost.
- Priority: P0

### Workflow: web-sign-in-syncs-extension

- Intent: signing in on the instance web app signs the extension in.
- Entry point(s): `extension-session-link-navigation.ts` + `setupExtensionSessionLink`.
- Layer: black-box E2E (extension + web) only with a same-origin local setup; otherwise UI Logic integration.
- Blockers: see above (open question).
- Priority: P1

### Workflow: signed-out-action-opens-auth

- Intent: a signed-out user is sent to sign in.
- Entry point(s): toolbar action (not drivable); ribbon actions while signed out.
- Acceptance: ribbon Save while signed out shows the sign-in prompt / opens `/auth`; no row written.
- Layer: black-box E2E (ribbon path); toolbar path → background integration (`handleActionClick`).
- Priority: P1

### Workflow: install-opens-onboarding

- Intent: first install opens the get-started/auth page.
- Entry point(s): `setupExtensionInstallAuthNavigation` (`onboarding/background/index.ts:42`).
- Acceptance: a fresh persistent profile with the extension opens `/auth?<onboarding>=1` (or reuses an open get-started tab).
- Layer: black-box E2E (extension)
- Priority: P1

### Workflow: sign-out

- Intent: sign out from the extension.
- Entry point(s): sidebar "Account menu" (`ui/sidebar/index.tsx:2445`).
- Acceptance: ribbon actions require sign-in again; worker restart stays signed out.
- Layer: black-box E2E (extension)
- Priority: P1

### Workflow: connect-self-hosted-server

- Intent: point the extension at another Memex server.
- Entry point(s): `options.html#instances` "Memex servers" (`self-hosting/extension/backend-profiles-page.tsx`): "Self-hosted Memex address", "Add server", per-server "Sign in", "Check", "Remove"; action context menu "Memex server settings" (not drivable).
- Starting state: extension built for the default profile; a second local namespace stack running.
- Steps: add the second namespace's address → Check → Sign in → save a page.
- Acceptance: server listed and active; the saved row lands in the second namespace's database, not the first; Remove returns to the default.
- Cases: invalid address error; unreachable server error; incompatible server → "Server update required" (needs a version mismatch: integration).
- Layer: black-box E2E (extension) for add/check/sign-in/remove; compatibility states → UI Logic integration.
- Priority: P1

### Workflow: options-permission-prompt

- Intent: grant host permission for auto re-injection / video transcription.
- Entry point(s): `options.html?permission=auto-update` card "Enable Automatic Re-injection" with "Grant Permission"/"Cancel".
- Layer: black-box E2E for Cancel; the Chrome permission dialog itself is native (not drivable) → integration.
- Priority: P2

### Workflow: spa-and-hash-navigation

- Intent: the in-page UI follows client-side navigation.
- Entry point(s): history patch + `handleLocationChange` (`content-script-shared.ts:310-330`).
- Steps: react.dev/learn → click in-app link → open ribbon → Save.
- Acceptance: the saved row has the new URL and title; notes tab shows notes of the new URL only.
- Cases: pushState route; hash change on Wikipedia; back button.
- Layer: black-box E2E (extension)
- Priority: P1

### Workflow: blocked-url-recovery

- Intent: on default-blocked URLs (`x.com/i/oauth2`, Google sign-in) Memex does not run, and it resumes after an SPA navigation away.
- Layer: unit/integration (`content-script-url-policy.ts`, `content-script-blocked-url-recovery.ts`); the real URLs need X/Google accounts.
- Priority: P2

### Workflow: pdf-open-in-memex-reader

- Intent: annotate a PDF found on the web.
- Entry point(s): toolbar action on a PDF tab → `resolvePdfViewerRedirectUrlForAction` → Memex reader `notes` mode; options `#viewer?url=` redirect; PDF viewer toolbar "Memex" button (currently a dummy that only logs).
- Steps (drivable variant): open `options.html#viewer?url=https://arxiv.org/pdf/1706.03762` → lands in the web reader → highlight text in the PDF → save.
- Acceptance: reader shows the live PDF; highlight row with the selected text; PDF source stored (`uploadPdfSourceForIngestion`).
- Layer: black-box E2E (extension + web) via the options redirect; the toolbar-action redirect → background integration. Highlighting inside the reader belongs to the content-viewer plan.
- Blockers: Chrome's native PDF viewer may not render in headless (verify); the toolbar "Memex" button has no behaviour to test yet.
- Priority: P1

### Workflow: kindle-import (extension entry only)

- Entry point(s): read.amazon.com overlays.
- Blockers: Amazon account; out of scope for localhost E2E (kindle-import plan).
- Priority: P2

### Workflow: tutorial-page

- Intent: the onboarding tutorial page runs Memex as a demo session.
- Entry point(s): `isMemexTutorialPage` (`content-script-shared.ts:420`).
- Layer: belongs to the onboarding/tutorial plan; listed for completeness.
- Priority: P2

---

## black-box-coverage.json fragment

```json
{
    "features": {
        "in-page-ui": {
            "workflows": {
                "open-ribbon-and-sidebar": { "status": "planned" },
                "save-page-from-ribbon": { "status": "planned" },
                "save-page-by-hotkey": { "status": "planned" },
                "delete-saved-page": { "status": "planned" },
                "save-current-window-tabs": { "status": "planned" },
                "tag-page-from-ribbon": { "status": "planned" },
                "tag-page-by-hotkey": { "status": "planned" },
                "auto-tagging-rules-from-ribbon": { "status": "planned" },
                "highlight-selected-text": { "status": "planned" },
                "annotate-selected-text": { "status": "planned" },
                "highlight-colour-and-delete": { "status": "planned" },
                "highlight-undo-redo": { "status": "planned" },
                "auto-highlighter": { "status": "planned" },
                "ask-ai-page-summary": { "status": "planned" },
                "ask-ai-selection": { "status": "planned" },
                "search-from-ribbon": { "status": "planned" },
                "notes-tab-lists-page-notes": { "status": "planned" },
                "open-highlight-from-dashboard": { "status": "planned" },
                "sidebar-mode-and-resize": { "status": "planned" },
                "ribbon-appearance-settings": { "status": "planned" },
                "hide-for-session-and-block-site": { "status": "planned" },
                "save-image": { "status": "planned" },
                "youtube-action-bar-save": { "status": "planned" },
                "youtube-screenshot-note": { "status": "planned" },
                "social-site-save-hooks": {
                    "status": "unstable",
                    "note": "Needs logged-in third-party accounts; covered per site plan."
                },
                "extension-update-notice": { "status": "planned" },
                "full-screen-overlays": { "status": "planned" },
                "spa-and-hash-navigation": { "status": "planned" },
                "service-worker-restart": { "status": "planned" },
                "mobile-browser-layout": {
                    "status": "unstable",
                    "note": "Phone in-app browser chrome redesigned 2026-11-29/30; mobile plan."
                }
            }
        },
        "context-sidebar": {
            "workflows": {
                "context-sidebar-shell": { "status": "planned" }
            }
        },
        "page-interactions": {
            "workflows": {
                "offline-save-queued-and-replayed": { "status": "planned" },
                "saved-page-body-stored": { "status": "planned" },
                "realtime-update-across-tabs": { "status": "planned" }
            }
        },
        "web-extension-api": {
            "workflows": {
                "web-app-detects-extension": { "status": "planned" }
            }
        },
        "web-extension-rpc": {
            "status": "not-applicable",
            "reason": "Internal RPC transport; protected by every extension workflow and service-worker-restart."
        },
        "offscreen-runtime": {
            "status": "not-applicable",
            "reason": "Offscreen document for LaTeX and OAuth start; covered by its consumers."
        },
        "indexed-db": {
            "status": "not-applicable",
            "reason": "Storage adapter; covered by offline-save-queued-and-replayed."
        },
        "local-storage": {
            "status": "not-applicable",
            "reason": "Device-local settings adapter; covered by settings persistence in sidebar workflows."
        },
        "app-entry-points": {
            "status": "not-applicable",
            "reason": "Entry bundle paths; every extension workflow loads them."
        },
        "app-runtime": {
            "status": "not-applicable",
            "reason": "Frontend app factory; covered by every UI workflow."
        },
        "api": {
            "status": "not-applicable",
            "reason": "API client write-event plumbing; covered by write workflows."
        }
    }
}
```

Workflows for `auth`, `onboarding`, `self-hosting`, `browser-pdf-viewer` (extension variants: `sign-in-from-options`, `web-sign-in-syncs-extension`, `signed-out-action-opens-auth`, `install-opens-onboarding`, `sign-out`, `connect-self-hosted-server`, `options-permission-prompt`, `pdf-open-in-memex-reader`, `blocked-url-recovery`) go into those features' entries; the coordinator merges them. `service-worker-restart` and `spa-and-hash-navigation` are listed under `in-page-ui` because the user sees them there.

## Shared page objects and fixtures

Page objects (`testing/e2e/page-objects/`):

- `extension-host-page-object.ts`: a real host page; select a passage by its live text, press hotkeys, read highlight marks.
- `action-ribbon-page-object.ts`: trigger, Save Page/Saved/Delete, Add Tags, Search, Ask, Notes, Block, Settings, Hide, Auto-Highlighter.
- `in-page-sidebar-page-object.ts`: routes (notes, search, agent chat, reader, settings), Close sidebar, Account menu, resize handle.
- `highlighting-tooltip-page-object.ts`: Highlight, Note, Ask AI, Add to Ask, colour picker, Delete highlight, Highlight options.
- `save-notification-page-object.ts`, `tag-picker-page-object.ts` (shared with web), `tab-import-overlay-page-object.ts`, `update-notice-page-object.ts`.
- `extension-options-page-object.ts`: `#auth`, `#instances` (Memex servers), permission card, `#viewer` redirect.
- `youtube-action-bar-page-object.ts`.

Fixtures (`testing/e2e/fixtures.ts`, extension variant):

- launch a persistent Chromium context with the namespace-scoped extension build; expose extension id and worker.
- point the extension at the namespace backend (build-time env or backend profile) without using the UI under test.
- `signInExtension(user)` for non-auth scenarios (through the options auth page once per profile, or a trusted adapter), reuse the profile between cases.
- `seedSavedPage(url)`, `seedHighlight(url, liveText)`, `seedTag(name)` through the API (prerequisites only).
- `stopServiceWorker()`, `reloadExtension()` (update simulation), `cutBackend()`/`restoreBackend()` (namespace network cut for the outbox case).
- DB probes: library row by URL and user, selector/annotation rows by entity, tag relationships, outbox entries, stored objects.

## Open questions for Oliver

1. Extension sign-in in tests: sign in through `options.html#auth` (works on localhost), or run the web app same-origin with the API so the web→extension sign-in link can be tested too? Today the local web app and API are on different ports, so the link cookie path is off.
2. AI workflows (Ask/summary, auto-tagging): which provider key may the local test stack use, and is the per-run cost acceptable?
3. Social save hooks (X, Instagram, LinkedIn, Reddit, Facebook, TikTok): do you want dedicated third-party test accounts for extension E2E, or leave these to provider replay tests?
4. The PDF viewer toolbar "Memex" button only logs a message. Is it meant to stay a placeholder (no test), or should it open the Memex reader like the toolbar action?

## Implemented follow-up scenarios (2026-12-08, extension follow-up implementer)

| Workflow                                                                      | Scenario                                                                                                                                         | State                                                                                                                                                                                   |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| highlight-colour-and-delete, highlight-undo-redo                              | `signed-in/highlight-colour-and-delete.e2e.ts` (colour change + reload, toolbar delete + reload, undo then "Delete immediately", undo then redo) | undo/redo pass; colour and delete marked fail (product bugs: shared text selectors have no owner, so RLS refuses the colour update and the toolbar never offers "Delete highlight")     |
| auto-highlighter                                                              | `signed-in/auto-highlighter.e2e.ts` (Alt+H,H on, selection highlights by itself, switch off, selection shows toolbar only)                       | pass                                                                                                                                                                                    |
| sidebar-mode-and-resize                                                       | `signed-in/sidebar-mode-and-resize.e2e.ts` (side-by-side + resize survive reload; overlay after reload kept)                                     | first passes; second marked fail (SidebarLogic displayMode not synced to the stored mode)                                                                                               |
| ribbon-appearance-settings                                                    | `signed-in/ribbon-appearance.e2e.ts` (trigger Top + Large via Settings › In-page UI, takes effect, survives reload, defaults restored)           | pass; drag reorder stays UI Logic integration                                                                                                                                           |
| spa-and-hash-navigation (hash part)                                           | `signed-in/hash-navigation.e2e.ts`                                                                                                               | marked fail pending Oliver's decision: a #section jump saves/highlights a separate "<url>#section" page                                                                                 |
| realtime-update-across-tabs                                                   | `signed-in/realtime-across-tabs.e2e.ts` (save in tab B, tab A's open sidebar shows Saved)                                                        | pass. The in-page UI follows changes only while its sidebar is open; an open dashboard does not add a page saved elsewhere until reload (open question)                                 |
| web-app-detects-extension                                                     | `signed-in/web-app-detects-extension.e2e.ts` (dashboard "Save content on the go", no install button)                                             | pass                                                                                                                                                                                    |
| save-image                                                                    | —                                                                                                                                                | not drivable: native context menu only; the sidebar drop-zone save has no rendered drop zone                                                                                            |
| connect-self-hosted-server (second reachable server), extension-update-notice | —                                                                                                                                                | blocked: chrome.runtime.reload() (called by "Add server", needed for an update) unloads the extension in Chrome for Testing, with --load-extension and with CDP Extensions.loadUnpacked |

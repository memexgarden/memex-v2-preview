# Mobile app coverage plan (Dec 2026 test round)

Scope: the web feature folders `mobile-bottom-sheet`, `mobile-browser`,
`mobile-saved-page`, `mobile-share`, `mobile-sidebar-page`, and the native
Expo package `client/touchpoints/mobile` (package `mobile`).

The app is a native shell: a dashboard WebView (the web app), an in-app browser
(a "child" WebView for third-party pages plus a trusted sidebar WebView at
`/mobile-sidebar/`), the saved screen WebView (`/mobile-saved-page/`), an auth
WebView and an OAuth overlay. All native-to-web traffic goes through
`client/touchpoints/mobile/src/features/welcome/ui/logic.ts` (`WelcomeLogic`,
~5.7k lines: `handleWebViewMessage`, `handleChildWebViewMessage`,
`handleSidebarWebViewMessage`, saved-page host).

## How the three layers split

1. **Web at phone width (web black-box, `@e2e-dev/web`).** Everything the web
   app renders by itself. Important: the phone layout (`viewType:
'mobilePhone'`, bottom sheets instead of menus) needs a touch device or
   `?mobilePreview=1` (`client/src/utils/dashboard-view-state.ts:53`,
   `client/src/features/ui-environment/device-info.ts:55`). `@e2e-dev/web`
   only narrows the viewport and does not emulate touch
   (`node_modules/e2e/docs/web.mdx` "Limits"), so web scenarios must open
   routes with `?mobilePreview=1` at a 390×844 viewport. Both
   `/mobile-saved-page/` and `/mobile-sidebar/` cannot be tested on the web:
   they only work with the native bridge (`window.ReactNativeWebView`) and
   host environment the shell injects.
2. **Native shell (`@e2e-dev/mobile` on a simulator or emulator).** Share
   intent, the shell's WebViews and their bridge, native sign-in, the saved
   screen, the in-app browser chrome, the Android back button, instance
   switching, update overlays. Scenarios live in `testing/e2e/mobile/` (the
   template config `testing/e2e/mobile.config.ts` globs
   `testing/e2e/mobile/**/*.e2e.ts`).
3. **Integration (`vitest`, mobile workspace or client).** Bridge message
   correlation, trust checks (which WebView may send which message), deep-link
   normalization, save-queue state machine, update decision logic. These are
   timing- and message-shape risks a device run cannot pin down cheaply.

## What runs on this Mac (checked 2026-12-08, read-only)

- Xcode 27.2. Available simulators (all shut down): iOS 26.5 ("Memex iPhone
  17 Pro iOS 26.5", "Memex Back Test", "Memex Runtime Split", "Memex Scroll
  Repro", iPad Pro 13-inch M5) and iOS 27.0 (iPhone 18 Pro / Pro Max, 17, 17e,
  Air, "Memex TestFlight check iOS 27", several iPads).
- Android SDK at `~/Library/Android/sdk` with `adb`; AVDs `memex_android_36`
  and `memex_google_play_36` (the Play image has Chrome and Play Services,
  which the share-from-Chrome and Google sign-in cases need).
- Existing builds: `~/Library/Developer/Xcode/DerivedData/Memex-afttugpthlqpcyabibkcmqatkodq/Build/Products/Release-iphonesimulator/Memex.app`
  (2026-11-30) and `client/touchpoints/mobile/android/app/build/outputs/apk/release/app-release.apk`
  (2026-12-01). Both predate later shell commits; rebuild for the round.
- `@e2e-dev/mobile` is **not installed** in Memex (`node_modules/@e2e-dev/`
  holds only `web`), and there is no `test:e2e:mobile` script. The template
  has both (`@e2e-dev/mobile` 0.13.1, `"test:e2e:mobile": "e2e run --config
e2e.mobile.config.ts"`); Memex has the template's `e2e.mobile.config.ts`
  and `testing/e2e/mobile.config.ts` but not the dependency. This is a
  template-sync gap; adding the devDependency is the first prerequisite.
  `agent-device` is not on PATH (it comes with `@e2e-dev/mobile`).
- The template config throws unless `E2E_MOBILE_PLATFORM`,
  `E2E_MOBILE_PROVIDER` and `E2E_MOBILE_APP_ID` are set. For local runs we
  need a project-owned `DeviceProvider` module (for example
  `testing/e2e/mobile/local-device-provider.ts`, not `*.e2e.ts`) whose
  `acquire` returns `{ id, deviceId: <simulator UDID or emulator serial> }`
  with no lease scope, which makes agent-device use the local device.
  App ids: iOS `garden.memex.go.main`, Android `garden.memex.mobile`
  (`client/touchpoints/mobile/app.base.json`). `E2E_MOBILE_APP_PATH` points
  at the built `.app` / `.apk`.

### Producing a local build that talks to an isolated test stack

- Release simulator build against a local backend:
  `pnpm --dir client/touchpoints/mobile run ios:build:local-backend`
  (`expo run:ios --configuration Release` with the `local-backend` env profile,
  `scripts/env-profile.mjs`: reads `.env`/`.env.local`,
  `EXPO_PUBLIC_USE_PRODUCTION_BACKEND=0`). Android has no ready script; the
  equivalent is `node scripts/run-expo-command.mjs --local-backend run:android
--variant release`. A release build bundles its JS, so no Metro server is
  needed during the run, which suits black-box runs better than a dev-client
  build.
- The baked-in web origin is `http://<host>:<EXPO_PUBLIC_MEMEX_WEB_PORT or
default>` (`src/features/welcome/ui/mobile-web-app-url.ts:131`). An isolated
  stack runs on `--port-offset`, so either build with
  `EXPO_PUBLIC_MEMEX_WEB_PORT` set to the test stack's web port, or (better,
  no rebuild per namespace) point the app at the stack through the
  **self-hosted instance picker** on the sign-in page: the shell accepts
  `http://localhost:<port>` and `http://127.0.0.1:<port>`
  (`common/src/features/self-hosting/endpoints.ts:77`), stores it in boot KV
  (`src/storage/backend-instance.ts`) and reloads. The instance picker itself
  is a workflow under test (see `instance-switch`), so for other scenarios the
  fixture may only use it as setup once per run, never inside the test that
  asserts it.
- iOS simulators share the Mac's network, so `localhost:<port>` works.
  Android emulators need `adb reverse tcp:<port> tcp:<port>` for each stack
  port (web, API, auth) so `localhost` resolves; that belongs in the local
  provider's `acquire`, not in scenarios.
- A simulator has no portable session snapshot (`mobile.mdx`, "What differs
  from the web"): each native test signs in, or the fixture signs in once
  per worker and the scenarios rely on the app staying where it was left.
- `device.setNetwork('offline')` / `setAirplaneMode` work on Android only;
  offline cases are Android-only.
- Whether agent-device sees inside the WebViews (WKWebView, Android WebView)
  through the accessibility tree is the main unknown. All P0 native
  scenarios depend on it. First task of the implementation: a one-test spike
  that launches the app, reads the web sign-in form by role, and taps a
  button inside the dashboard WebView. If WebView content is not reachable,
  stop and report before writing more native scenarios.

---

## mobile-bottom-sheet (client/src/features/mobile-bottom-sheet)

Surfaces: web (phone layout, `?mobilePreview=1` or touch), mobile (every
WebView: dashboard, sidebar view, saved screen). Used by
`core/ui/components/responsive-menu/surface.tsx`, `responsive-select`,
`responsive-list-menu`, `search/ui/result-cards/mobile-action-sheet.tsx`,
`content-entity-actions/ui/overlays.tsx`, `external-agent-handoff/ui/agent-plugin-setup`.
Stability: stable (stock coss `Drawer` since 2026-11-24; 11 commits since
2026-10-15, last 2026-11-30 "Keep the mobile model picker open while selecting").

The sheet is a presentation shell. The actions inside it belong to the
features that open it (search result actions, tag picker, filters, model
picker); those features' plans should run their phone-width variants with
`?mobilePreview=1`. Here only the sheet behaviour itself.

### Workflow: menu-opens-as-bottom-sheet

- Intent: on a phone, a menu (result card actions, dashboard filters) opens as
  a sheet the user can act in and dismiss.
- Entry point(s): web dashboard `/?mobilePreview=1` at 390 px → a result card's
  actions button (`MobileSheetButton` rows in `search/ui/result-cards/index.tsx`).
- Starting state: signed-in owner with one saved page (fixture saves a real
  public article through the API; the sheet is not the tested action of the save).
- Steps: tap actions → sheet with title row and close button appears → choose
  an action (e.g. copy link) → sheet closes; reopen → dismiss with the close
  button (`XIcon`, accessible name from `ariaLabel`/title) and with Escape.
- Acceptance: visible: the sheet (dialog role with the menu title) appears
  instead of a popover; it closes after an action and after the close button.
  Persisted: none for the sheet itself (the chosen action's persistence is the
  owning feature's assertion).
- Cases: main path; dismiss by close button; dismiss by Escape; desktop width
  (no `mobilePreview`) shows a popover, not a sheet (one case, guards the
  view-type switch); sheet opened by a press in the top quarter slides from
  the top (`position` default) — visual only, P2.
- Layer: black-box E2E (web).
- Real data needed: one real public article URL saved by fixture (network to
  fetch the page).
- Blockers: web engine has no swipe gesture on a non-touch page, so
  swipe-to-dismiss is native-only (covered in `native-sheet-swipe-dismiss`).
- Priority: P1

### Workflow: native-sheet-swipe-dismiss

- Intent: swipe a sheet down to close it in the app.
- Entry point(s): mobile app dashboard → any result card's actions.
- Starting state: signed-in app with one saved page.
- Steps: open sheet → swipe down on it.
- Acceptance: sheet gone, dashboard list visible again; no state change.
- Cases: main path only.
- Layer: black-box E2E (mobile).
- Real data needed: one real public article.
- Blockers: WebView accessibility spike; swipe inside a WebView.
- Priority: P2

---

## mobile-share (client/src/features/mobile-share)

Surfaces: mobile (dashboard WebView and sidebar view call it; the shell runs
the native share sheet via `runNativeShare`); web falls back.
Stability: stable (2 commits since 2026-10-15, both moves).

### Workflow: share-note-or-link-native-sheet

- Intent: share a saved item or a note's text to another app.
- Entry point(s): mobile app → result card actions → Share; editor copy
  "share" in notes (`editor-copy/serialization.ts:356`).
- Starting state: signed-in app with one saved page.
- Steps: tap Share → the system share sheet opens with the item's link/text →
  cancel.
- Acceptance: visible: iOS/Android share sheet shows (system UI); after
  cancel the app is back on the dashboard with no error. Persisted: none.
- Cases: main path; cancel; share completed to a target that exists on a
  fresh simulator (Copy on iOS) → clipboard holds the link (iOS only;
  Android 16 emulator has no clipboard shell command per `mobile.mdx`).
- Layer: black-box E2E (mobile).
- Real data needed: one real public article.
- Blockers: WebView accessibility spike.
- Priority: P2

### Workflow: share-falls-back-on-web

- Intent: on the website the same action still does something useful.
- Entry point(s): web `/?mobilePreview=1` → result card actions → Share.
- Starting state: signed-in owner with one saved page.
- Steps: tap Share.
- Acceptance: `requestShareFlow` returns `unsupported` without a native
  bridge, and the caller copies instead (`editor-copy/serialization.ts:362`);
  visible "copied" feedback of the owning feature.
- Cases: main path only.
- Layer: black-box E2E (web) if the owning feature's plan does not already
  cover its copy action; otherwise UI Logic integration of the 2 s bridge wait
  (`MOBILE_BRIDGE_WAIT_TIMEOUT_MS`) — risk: a slow bridge injection makes
  native Share silently fall back to copy.
- Real data needed: one real public article.
- Blockers: none.
- Priority: P2

---

## mobile-browser (client/src/features/mobile-browser)

Surfaces: mobile only (in-app browser: child WebView for third-party pages,
sidebar view, chrome rendered by `in-page-ui/ui/sidebar/index.tsx` in
`renderMode="mobile-browser"`: top bar `nav aria-label="Browser"` with
`Back` and `Settings`, footer `nav aria-label="Page actions"` with Tags,
Search, Ask, Transcript, Notes, More, Open Settings). Folder holds the
message contracts, native RPC/fetch/WebSocket transports, asset proxy,
vibration and hotkey diagnostics.
Stability: unstable (11 commits since 2026-10-15; 2026-11-29 chrome redesign,
2026-11-30 sidebar moved out of third-party pages and page bridge bound to
documents, 2026-12-01 back-button and Android nav-bar fixes). Oliver decides;
the plan treats the workflows below as planned but expect churn.

### Workflow: open-saved-page-in-in-app-browser

- Intent: tap a saved item and read the live page inside the app.
- Entry point(s): mobile dashboard → tap a result card
  (`search/ui/result-cards/utils/mobile-open.ts` → `MOBILE_BROWSER_OPEN_URL`
  → `openUrlInChildWebView`).
- Starting state: signed-in app; one real public article saved by fixture.
- Steps: tap the card → page loads → top bar shows the page title → tap Back.
- Acceptance: visible: the article's real title in the top bar and its text
  in the page; Back returns to the dashboard with the same list. Persisted:
  none.
- Cases: main path; reopen after Back (regression "Reinject the in-app
  browser UI after going back", 2026-11-30: chrome must reappear); a page
  that fails to load (unreachable host) shows "Site failed to load" with
  "Try again" and an open-in-browser action
  (`welcome/ui/components/webview-failure`) — use a real non-resolving
  host such as a reserved `.invalid` domain saved by fixture; Android
  airplane mode then recovery with "Try again".
- Layer: black-box E2E (mobile).
- Real data needed: one real public article (network).
- Blockers: WebView accessibility spike.
- Priority: P0

### Workflow: in-app-browser-link-navigation

- Intent: follow links on the page and go back through them.
- Entry point(s): in-app browser page → tap a link; top-bar Back; Android
  hardware back.
- Starting state: in-app browser open on a real article with an internal link.
- Steps: tap link → new page → Back → previous page → Back → dashboard.
- Acceptance: visible titles change in order; last Back lands on the
  dashboard; on Android a further hardware back on the dashboard exits the
  app (2026-12-01 "Exit the Android app on back when nothing is left").
  Persisted: none.
- Cases: main path; Android hardware back closes the topmost overlay first
  (2026-11-29 "Close the topmost overlay with the Android back button"):
  open a sheet in the page → back → sheet closes, page stays; external
  `target=_blank` / non-http link opens outside the app
  (`MOBILE_BROWSER_OPEN_EXTERNAL_URL`), P2.
- Layer: black-box E2E (mobile); Android-only cases tagged `platforms:
['android']`.
- Real data needed: a real article with in-site links.
- Blockers: WebView accessibility spike.
- Priority: P1

### Workflow: in-app-browser-footer-panels

- Intent: open the Memex panels for the current page from the footer.
- Entry point(s): footer buttons Tags, Notes, Search, Ask, More.
- Starting state: in-app browser on a saved real article.
- Steps: tap Notes → sidebar sheet opens on the notes panel
  (`aria-pressed` true) → close (`Close sidebar`) → tap Tags → tag panel.
- Acceptance: visible: the right panel opens in the sidebar view
  (phone: overlay sheet; iPad: side panel, `mobile-sidebar-main.tsx` layout
  rule); the pressed footer button reflects it. Persisted: none (actions in
  the panels are covered by `mobile-sidebar-page` workflows).
- Cases: phone layout; iPad layout (side panel) once; Transcript button only
  appears on a YouTube page (use a real YouTube video, P2).
- Layer: black-box E2E (mobile).
- Real data needed: a real article; a real YouTube video for Transcript.
- Blockers: WebView accessibility spike.
- Priority: P1

### Workflow: native-transports-contract

- Intent (internal): web code in WebViews reaches the backend and sockets
  through the shell (`mobile-native-rpc-transport.ts`, `native-websocket.ts`,
  `ui/mobile-native-fetch-messages.ts`, `ui/mobile-asset-proxy-client.ts`).
- Entry point(s): none for the user; exercised by every sidebar action.
- Starting state: n/a.
- Steps: request/response correlation, timeouts, error mapping, event
  fan-out, asset proxy for icons.
- Acceptance: each request resolves once with its own id; an unknown or stale
  id is ignored; a native error rejects with the error the caller shows;
  timeouts reject instead of hanging (regression: 2026-11-25 stale watch
  build → silent 30 s timeout).
- Cases: success; error; timeout; duplicate/stale response; message from an
  untrusted frame ignored.
- Layer: UI Logic / unit integration — risk: message correlation and timeout
  races that a device run cannot provoke deterministically.
- Real data needed: none beyond captured real response shapes from a local
  backend.
- Blockers: no `setupLogicTest` fixture in Memex yet (`client/src/features/core/tests/`
  holds only `external-http-replay.ts`); depends on the harness agent.
- Priority: P1

---

## mobile-sidebar-page (client/src/features/mobile-sidebar-page)

Surfaces: mobile only (`/mobile-sidebar/`, entry
`client/touchpoints/web/mobile-sidebar-main.tsx`): the full in-page sidebar in
its own trusted WebView next to/over the third-party page; the page side is a
scoped page helper (`page-bridge/`: `page-scope.ts`, `scoped-modules.ts`,
`state-sync.ts`).
Stability: unstable (all 6 commits on 2026-11-30: moved out of third-party
pages, page bridge bound to documents, review findings closed; merged into
the release branch 2026-12-01).

### Workflow: highlight-and-annotate-page-in-app

- Intent: select text on a page in the in-app browser and save a highlight
  with a note.
- Entry point(s): in-app browser → long-press/select text → highlighting
  tooltip → Highlight / Add note.
- Starting state: in-app browser on a real saved article.
- Steps: select a sentence → Highlight → open Notes panel → the highlight is
  listed → add a note to it → close → reload the page (Back + reopen).
- Acceptance: visible: highlight painted on the page and listed in Notes
  with the note text; after reopen it is still painted. Persisted: a new
  annotation `content_entities` row (type annotation) linked to the page in
  `content_entities_relationships`, matched by the id the write returned /
  before-after count for this page; its text equals the selected real text.
- Cases: main path + reopen; highlight on a page that was not saved yet
  (saves the page first); selection inside an iframe is out of scope.
- Layer: black-box E2E (mobile).
- Real data needed: real public article (expected quote taken from the live
  page text).
- Blockers: WebView accessibility spike; text selection by long-press in a
  WebView through agent-device may be unreliable — fall back to the
  in-page integration layer and mark the native case unstable if so.
- Priority: P0

### Workflow: tag-page-from-sidebar

- Intent: add and remove tags on the current page in the app.
- Entry point(s): in-app browser footer → Tags.
- Starting state: in-app browser on a real saved article; owner has one tag
  (fixture creates it via API).
- Steps: open Tags → select existing tag → create a new tag by typing →
  close → reopen Tags.
- Acceptance: visible: both tags selected after reopen. Persisted: two tag
  relationships for this page in `content_entities_relationships`, the new
  tag row created by this action.
- Cases: main path + reopen; remove a tag; empty tag name rejected (owning
  tag-picker rule).
- Layer: black-box E2E (mobile).
- Real data needed: real article.
- Blockers: WebView accessibility spike.
- Priority: P1

### Workflow: ask-ai-about-page-in-app

- Intent: ask a question about the page from the in-app sidebar.
- Entry point(s): footer → Ask.
- Starting state: in-app browser on a saved real article; account with an AI
  provider connected or credits.
- Steps: type a question → send → answer streams in.
- Acceptance: visible answer referencing the page; chat persisted (owning
  agent-chat tables).
- Cases: main path; out of credits shows the full-screen credits overlay
  (`DashboardFullScreenOverlayHost` lazy-loaded in the sidebar view).
- Layer: black-box E2E (mobile) — thin; the chat itself is covered by the
  web agent-chat plan. Only the in-app wiring needs a native case.
- Real data needed: real AI provider call (API key or credits on local stack).
- Blockers: paid provider; WebView accessibility spike.
- Priority: P2

### Workflow: page-bridge-scope-and-trust

- Intent (internal): the third-party page can only call the scoped helper
  calls for its own document; the sidebar view accepts messages only from
  the trusted origin (`isTrustedSidebarViewMessage`,
  `isChildMessageFromMainFrame`, `relaySidebarMessageToChild`).
- Entry point(s): n/a.
- Acceptance: calls bound to a stale document after navigation are refused;
  an iframe or a page-origin message cannot open URLs, save, or read the
  session; state sync carries page context to the sidebar after navigation.
- Cases: same-document call allowed; after navigation old document refused;
  subframe refused; unknown message type ignored.
- Layer: UI Logic integration (client `page-bridge/` + mobile `WelcomeLogic`
  handlers) — risk: security boundary; a device run cannot forge hostile
  frames.
- Real data needed: none (message shapes from real captures).
- Blockers: `WelcomeLogic` has no test fixture (mobile `setupMobileAppTest` in
  `src/features/testing/setup.ts` builds only `GlobalUILogic`); needs a fixture
  with fake WebView refs, decided with the harness agent.
- Priority: P0

---

## mobile-saved-page (client/src/features/mobile-saved-page)

Surfaces: mobile only (`/mobile-saved-page/`, entry
`client/touchpoints/web/mobile-saved-page-main.tsx`, served from the
app-shell service worker cache). Hosted by
`welcome/ui/components/saved-page/` in the shell.
Stability: unstable (one commit, 2026-11-29 "Serve the mobile saved screen as
a web page instead of an Expo DOM component"; memory notes it was not yet run
on device when written).

### Workflow: share-url-from-other-app-saves-it

- Intent: share a link from Safari/Chrome to Memex and have it saved.
- Entry point(s): iOS: Safari → Share → Memex (share extension via
  `expo-share-intent`). Android: Chrome → Share → Memex
  (`with-android-share-intent-filters.js`).
- Starting state: signed-in app, run once so the share target exists; the
  page is not yet saved.
- Steps: open a real public article in Safari/Chrome → Share → Memex → the
  app opens the saved screen.
- Acceptance: visible: "Saved!" header, page title, buttons "Add note",
  "Add tags", "Annotate page". Persisted: exactly one new
  `content_entities` row for that URL for the owner (before/after count for
  the URL) and its `content_processing_requests` row tied to the
  `processingRequestId` the screen loaded.
- Cases: main path; share the same URL twice (no duplicate row, screen
  still shows Saved!); share plain text with a URL inside (Android
  `EXTRA_TEXT`); share while signed out → app asks to sign in and the share
  is not lost (save queue resumes after sign-in); share while offline
  (Android airplane mode) → "Saving failed" with "Retry save", then online →
  retry → Saved! and one row; out of credits → "Top up!" / "Add credits"
  feedback (`welcome/ui/components/save-feedback`); image share →
  dashboard opens with the image save (`saveSharedImageUrlForDashboard`),
  P2.
- Layer: black-box E2E (mobile).
- Real data needed: real public article URL (network); local backend fetches
  the page.
- Blockers: driving Safari/Chrome's share sheet through agent-device (system
  UI, should be reachable; spike); share extension on iOS simulator needs the
  app group entitlement in a local build; WebView accessibility spike.
- Priority: P0

### Workflow: add-note-on-saved-screen

- Intent: add a note to the page right after sharing.
- Entry point(s): saved screen → "Add note".
- Starting state: saved screen open after a share (fixture cannot create the
  screen without a share, so this runs after `share-url-from-other-app-saves-it`
  in the same test or with a fixture that sends the share intent link).
- Steps: Add note → type → "Save note" → back.
- Acceptance: visible: note saved, screen back to Saved!; on the dashboard
  the page card shows the note. Persisted: a new annotation row linked to the
  page, text equals the typed note, id from the `savePageNote` response.
- Cases: main path + reopen on dashboard; empty note (Save disabled or
  ignored — confirm rule); save failure (Android offline) shows error and
  keeps the typed text.
- Layer: black-box E2E (mobile).
- Real data needed: real article; note text is user input (allowed).
- Blockers: WebView accessibility spike.
- Priority: P1

### Workflow: add-tags-on-saved-screen

- Intent: tag the page right after sharing.
- Entry point(s): saved screen → "Add tags" → search box "Search", list
  "Tags", rows "<tag>, selected/not selected" → "Save tags".
- Starting state: as above; owner has two tags (fixture via API).
- Steps: Add tags → filter by typing → select one → Save tags.
- Acceptance: visible: "Add tags" button shows the tag; dashboard card shows
  it. Persisted: one tag relationship for the page.
- Cases: main path; no matching tags ("No matching tags"); account with no
  tags ("No tags yet"); deselect a preselected tag (removedTagIds).
- Layer: black-box E2E (mobile).
- Real data needed: real article.
- Blockers: WebView accessibility spike.
- Priority: P1

### Workflow: annotate-from-saved-screen

- Intent: jump from the saved screen into the page to highlight it.
- Entry point(s): saved screen → "Annotate page" (shows "Loading annotator"
  until the reader is ready).
- Starting state: as above.
- Steps: tap Annotate page → in-app browser opens the page with the sidebar.
- Acceptance: visible: in-app browser on the shared URL with footer; Back
  returns to the saved screen ("Back to saved page") or the dashboard.
- Cases: main path; reader failed (`readerError`) shows "Try again".
- Layer: black-box E2E (mobile).
- Real data needed: real article.
- Blockers: WebView accessibility spike.
- Priority: P1

### Workflow: failed-saves-queue

- Intent: see and retry saves that failed.
- Entry point(s): saved screen header "Failed saves: N" → list → "Retry
  saving <url>"; "No failed saves" when empty.
- Starting state: one failed save in the native save queue (Android: share
  while in airplane mode).
- Steps: open Failed saves → go online → Retry saving.
- Acceptance: visible: item leaves the list, count drops, "No failed saves";
  Persisted: one `content_entities` row for the URL.
- Cases: main path; retry while still offline keeps the item with its
  error; queue survives an app restart (`app.restart()`) — save queue is
  stored in native storage (`welcome/storage/save-queue.ts`).
- Layer: black-box E2E (mobile, Android only for offline); queue state
  machine (pending → sending → failed → retry, timeout via
  `armSaveUrlRequestTimeout`) in mobile vitest integration — risk: timing and
  restart ordering.
- Real data needed: real article.
- Blockers: iOS cannot go offline in the simulator.
- Priority: P1

### Workflow: saved-screen-bridge-contract

- Intent (internal): `bridge-protocol.ts` + `services/native-bridge.ts` +
  shell host (`saved-page/host-logic.ts`, `renderer-logic.ts`).
- Acceptance: page READY → shell sends STATE; RPC calls only for the listed
  action names (`isMobileSavedPageActionName`); PRESENTED carries the current
  screenId; a stale screenId does not dismiss a new share; BACK from the
  shell triggers `back()`.
- Cases: each action name round trip; unknown action refused; two quick
  shares (second replaces first).
- Layer: UI Logic integration (client `MobileSavedPageLogic` with a bridge
  fixture) + mobile host logic — risk: message ordering between two
  processes.
- Real data needed: none beyond captured shapes.
- Blockers: no client `setupLogicTest` yet.
- Priority: P1

---

## Native shell (client/touchpoints/mobile)

Not a `client/src/features/` folder, so it has no `black-box-coverage.json`
entry; listed here so the mobile scenarios have a home. Native features:
`welcome` (shell, WebViews, share intent, save queue, app links, OAuth,
instance), `auth`, `entitlements` (RevenueCat), `mobile-app-update` (OTA +
store update), `native-app-update`, `mobile-content-script-cache`,
`global-ui-state`, `ui-theme`, `error-handling`.
Stability: unstable (33 commits in `welcome` since 2026-10-15; Expo SDK 58 /
RN 0.88 upgrade 2026-12-01; expo-router replaced by direct root mounting
2026-11-29).

### Workflow: first-launch-sign-in-email

- Intent: open the app for the first time and sign in.
- Entry point(s): app launch → dashboard WebView redirects to `/auth`.
- Starting state: fresh install (`device.installApp(..., { reinstall: true })`,
  iOS `device.clearKeychain()`), local stack with an existing account
  (fixture creates it via API).
- Steps: launch → sign-in form → email + password → submit.
- Acceptance: visible: dashboard with the account's empty state; relaunch
  (`app.restart()`) stays signed in. Persisted: the native session
  (`auth/storage/native-auth-session.ts`) survives restart — asserted by the
  relaunch landing on the dashboard without the form.
- Cases: main path + restart; wrong password shows the web form's error;
  sign out from settings → relaunch shows the sign-in form (AUTH-MOBILE-05).
- Layer: black-box E2E (mobile).
- Real data needed: none (account credentials are user input).
- Blockers: WebView accessibility spike; secrets via `type_secret`.
- Priority: P0

### Workflow: native-google-apple-sign-in

- Intent: sign in with Google (native SDK) or Apple.
- Entry point(s): sign-in page → Google / Apple → native sheet / OAuth overlay
  (`runNativeOAuth`, `oauth-overlay-modal`, callback `memex://auth/callback`).
- Starting state: fresh install.
- Acceptance: dashboard signed in as the provider identity.
- Cases: main path; user cancels → back on sign-in page, no error loop
  (AUTH-MOBILE-03).
- Layer: black-box E2E (mobile) **not runnable on localhost**: needs real
  Google/Apple accounts, OAuth client ids for a local origin, Play Services.
  Callback parsing and session handoff (AUTH-MOBILE-02/04) go to mobile vitest
  integration (`auth-callback-routing.ts`, `handleIncomingOAuthCallbackUrl`,
  `completeNativeOAuthSession`) — risk: callback shapes and duplicate
  callbacks applying two sessions.
- Real data needed: real OAuth provider (blocked); captured real callback
  URLs for integration.
- Blockers: OAuth providers, accounts, client ids.
- Priority: P1 (integration), native case unstable/manual.

### Workflow: instance-switch

- Intent: point the app at a self-hosted Memex server.
- Entry point(s): app sign-in page → instance offer button → "Self-hosted
  instance" field (placeholder `memex.example.com`) → confirm
  (`self-hosting/ui/mobile-instance-selection.tsx`; native
  `runInstanceSelection`, only allowed from `/auth`).
- Starting state: fresh install on the default origin; second local stack
  running (its own `--port-offset`).
- Steps: open picker → enter `http://localhost:<port>` → confirm → app reloads
  on the new server → sign in there → restart.
- Acceptance: visible: the sign-in page of the second stack; after restart
  still on it. Persisted: boot KV `SELECTED_MOBILE_ORIGIN_KEY` — asserted by
  restart behaviour. Return to default instance → back to the first stack.
- Cases: main path + restart; `http://` on a non-local host refused with
  "Self-hosted instances must use HTTPS"; unreachable server → error shown,
  app stays usable (`dispatchInstanceSelectionFailure`); second switch while
  one runs refused ("Another server switch is already in progress", P2,
  integration).
- Layer: black-box E2E (mobile); web part of the form at 390 px is not
  testable on web (needs `nativeShell` capability).
- Real data needed: two local stacks.
- Blockers: WebView accessibility spike; Android `adb reverse` per stack.
- Priority: P1

### Workflow: deep-links

- Intent: `memex://` links open the right place.
- Entry point(s): `device.openLink('memex://…')`; legacy share payloads
  `memex://dataUrl=…`; Android launch share path `/?dataUrl=memexShareKey`;
  auth callback `memex://auth/callback?...` (`mobile-app-link-routing.ts`,
  `mobile-app-link-logic.ts`).
- Acceptance: a route link opens that dashboard route; a dev-client launch
  link is ignored; cold-start link waits for `hasResolvedInitialAppLink`
  before the dashboard mounts.
- Cases: cold start with link; warm link; malformed link → dashboard root.
- Layer: unit/integration for normalization (existing
  `src/features/welcome/services/native-app-links.test.ts` — extend) +
  one black-box E2E (mobile) cold-start link.
- Real data needed: none.
- Blockers: none beyond the spike.
- Priority: P2

### Workflow: purchases-and-restore

- Intent: buy or restore a subscription/credits in the app.
- Entry point(s): web upgrade/credits UI in the dashboard WebView →
  `MOBILE_UPGRADE_REQUEST` → RevenueCat paywall (`RevenueCatUI.presentPaywall`);
  `MOBILE_RESTORE_PURCHASE_REQUEST` → `restorePurchases`
  (`src/features/entitlements/services/index.ts`); store sync
  (`app-store-sync.ts`).
- Layer: not runnable locally as black-box: needs StoreKit sandbox /
  Play Billing test accounts and a RevenueCat project wired to a local
  backend webhook. Integration: entitlement sync after a purchase result
  (mobile vitest with a captured real RevenueCat customer-info response,
  `createExternalHttpReplay` style) — risk: paid user not unlocked.
- Blockers: store sandbox, RevenueCat keys; pricing is being reworked to
  credits-only packs (memory: credits-only pricing plan 2026-11-21, not
  built) — likely unstable.
- Priority: P2 (unstable until pricing settles)

### Workflow: ota-and-store-update-overlay

- Intent: the app tells the user when an update is ready and reloads.
- Entry point(s): app launch/foreground → `MobileAppUpdateLogic`
  (`src/features/mobile-app-update/ui/logic.ts`, `view-state.ts`): overlay
  "New Update Available" / "Reload App", or "App Update Required" /
  "Update App" opening the App/Play Store.
- Layer: mobile vitest integration of `deriveMobileAppUpdateViewState` and
  the check scheduling (deferred/coalesced checks, 2026-11-28/29 commits)
  with a fake `ExpoUpdatesSnapshot` service — risk: overlay shown during
  first paint, or never shown. Black-box not runnable locally: a release
  build with `checkAutomatically: NEVER` against EAS Update needs a published
  update on a channel (production only).
- Blockers: EAS Update channel; production.
- Priority: P2

### Workflow: theme-follows-system-and-setting

- Intent: app chrome and all WebViews follow the chosen/system theme.
- Entry point(s): `device.setAppearance('dark')`; web settings theme switch.
- Acceptance: dashboard, in-app browser chrome and saved screen render dark;
  switching back to light updates without restart
  (`syncShellThemeToWebViews`).
- Layer: black-box E2E (mobile), visual assertion of a named control state is
  weak — keep as screenshot check, P2.
- Priority: P2

### Workflow: image-fullscreen

- Intent: tap an image in a note/page to see it fullscreen.
- Entry point(s): `MOBILE_IMAGE_FULLSCREEN_REQUEST` → native
  `image-fullscreen-modal` with "Close fullscreen image".
- Layer: black-box E2E (mobile).
- Real data needed: a real page with an image saved by fixture.
- Priority: P2

### Workflow: dashboard-offline-cache

- Intent: the dashboard opens when the phone is offline.
- Entry point(s): app launch offline (Android); service worker
  `/mobile-dashboard-offline-service-worker.js` registered only in the
  dashboard WebView (`client/touchpoints/web/mobile-dashboard-offline-cache.ts:33`).
- Acceptance: cached dashboard renders with already-loaded items; going
  online refreshes.
- Layer: black-box E2E (mobile, Android only).
- Priority: P2

---

## Web at phone width: cross-check for other plans

Not owned here, but every web plan should run its core phone variants with
`?mobilePreview=1` at 390×844, because that is what the app's dashboard
WebView renders: dashboard list and search, result card action sheet, add
content sheet (`dashboard/action-bar/add-content-overlay.tsx`), filters sheet,
tag picker sheet (`manage-tags`), notes list, settings, credits overlay,
auth page (`auth/ui/auth-page-logic.ts` has mobile branches). The web
black-box layer cannot prove the bridge parts (open in in-app browser,
native share, instance switch, upgrade).

---

## black-box-coverage.json fragment

```json
{
    "mobile-bottom-sheet": {
        "workflows": {
            "menu-opens-as-bottom-sheet": { "status": "planned" },
            "native-sheet-swipe-dismiss": { "status": "planned" }
        }
    },
    "mobile-share": {
        "workflows": {
            "share-note-or-link-native-sheet": { "status": "planned" },
            "share-falls-back-on-web": { "status": "planned" }
        }
    },
    "mobile-browser": {
        "status": "unstable",
        "note": "In-app browser chrome redesigned 2026-11-29, sidebar moved out of third-party pages 2026-11-30, back-button fixes 2026-12-01. Planned workflows: open-saved-page-in-in-app-browser, in-app-browser-link-navigation, in-app-browser-footer-panels. Native scenarios in testing/e2e/mobile/."
    },
    "mobile-sidebar-page": {
        "status": "unstable",
        "note": "Separate sidebar WebView and scoped page bridge landed 2026-11-30/12-01. Planned workflows: highlight-and-annotate-page-in-app, tag-page-from-sidebar, ask-ai-about-page-in-app. Native scenarios in testing/e2e/mobile/."
    },
    "mobile-saved-page": {
        "status": "unstable",
        "note": "Saved screen moved from Expo DOM to a web page on 2026-11-29. Planned workflows: share-url-from-other-app-saves-it, add-note-on-saved-screen, add-tags-on-saved-screen, annotate-from-saved-screen, failed-saves-queue. Native scenarios in testing/e2e/mobile/."
    }
}
```

The boilerplate manifest has no `planned` status yet (allowed: `covered`,
`unstable` with `issue`). The coordinator converts `planned` when
scenarios land; feature-level `unstable` needs a beads `issue` id per the
boilerplate format, which this repo does not use yet.

## Shared page objects / fixtures needed

Web (`testing/e2e/page-objects/`):

- `dashboard-page-object.ts` with a phone mode (opens routes with
  `?mobilePreview=1`) and `result-card-actions-sheet` getters.
- `bottom-sheet-page-object.ts` (dialog by title, close button, rows).

Native (`testing/e2e/mobile/`, page objects under
`testing/e2e/page-objects/mobile/` so they stay shared):

- `mobile-app-page-object.ts`: launch, sign-in form (inside WebView), instance
  picker, sign out.
- `mobile-dashboard-page-object.ts`: list, result card tap, actions sheet.
- `in-app-browser-page-object.ts`: top bar (`Browser` nav: Back, Settings,
  title), footer (`Page actions` nav: Tags, Search, Ask, Transcript, Notes,
  More), failure screen ("Site failed to load", "Try again").
- `sidebar-view-page-object.ts`: notes panel, tag panel, "Close sidebar".
- `saved-screen-page-object.ts`: "Saved!"/"Saving failed", "Add note",
  "Save note", "Add tags", "Search", "Tags", "Save tags", "Annotate page",
  "Failed saves: N", "Retry saving <url>", "Retry save", "Top up!".
- `system-share-sheet-page-object.ts`: Safari/Chrome share → Memex target.

Fixtures (`testing/e2e/fixtures.ts`):

- create account + sign in via API for web; for native: create account, then
  either sign in through the app once per worker or a fixture deep link.
- save a real public article for the owner via API (not for workflows where
  saving is the tested action).
- create tags via API.
- local `DeviceProvider` (`testing/e2e/mobile/local-device-provider.ts`):
  picks the simulator UDID / emulator serial from env, runs `adb reverse`
  for the stack ports on Android.
- point the app at the namespace's stack (instance picker once per run, or a
  build with `EXPO_PUBLIC_MEMEX_WEB_PORT`).

Integration fixtures:

- a `WelcomeLogic` test fixture with fake WebView refs that records injected
  scripts and feeds `onMessage` events (none exists;
  `src/features/testing/setup.ts` builds only `GlobalUILogic`).
- client `setupLogicTest` (missing in Memex; harness agent).

## Open questions for Oliver

1. Stability sign-off: `mobile-browser`, `mobile-sidebar-page` and
   `mobile-saved-page` changed heavily between 2026-11-29 and 2026-12-01. Mark
   them `unstable` for now, or treat them as stable and cover them in this
   round?
2. May we add `@e2e-dev/mobile` (devDependency, same version line as the
   template, 0.13.x) and a `test:e2e:mobile` script? It is the template's
   tool, but it is missing here and nothing native can run without it.
3. Native sign-in (Google/Apple) and RevenueCat purchases cannot run against
   localhost. Is integration coverage plus a manual device check enough, or
   do you want a gated smoke against a staging origin later?

## Implementation status (2026-12-08, web at 390 px)

- `mobile-bottom-sheet/menu-opens-as-bottom-sheet`: covered by
  `testing/e2e/scenarios/mobile-bottom-sheet/menu-opens-as-bottom-sheet.e2e.ts`
  (7 cases: card actions sheet + action closes it, Escape, delete with
  confirmation and reload, sort sheet, swipe-to-close from top and bottom by a
  pointer drag, filters and account menu sheets, desktop menu guard).
- `dashboard/mobile-dashboard-shell` (library plan): web part in
  `testing/e2e/scenarios/dashboard/phone-dashboard-shell.e2e.ts` (2 cases:
  library + bottom bar + search + reload; Annotate opens the page in a new tab
  and leaves the dashboard). Pull-to-refresh is native only.
- Not web-reachable: `mobile-saved-page`, `mobile-sidebar-page`,
  `mobile-browser`, fullscreen images, offline dashboard (service worker is
  registered only in the app's dashboard WebView; the web runner has no
  offline switch), theme-follows-system (native appearance).
- `mobile-share/share-falls-back-on-web`: not written, see the open question
  in black-box-coverage.json.

## Implementation status (2026-12-08, native round 2: iOS 27 simulator + Android 16 emulator)

Namespace `mobile` (offset 1200) under env isolation v3. iOS build
`.cache/e2e/mobile-app/ios/Memex.app`, Android build
`.cache/e2e/mobile-app/android/memex.apk` (`build-app.mjs mobile android`).

| Scenario (testing/e2e/mobile/)                                 | iOS                                         | Android                                              |
| -------------------------------------------------------------- | ------------------------------------------- | ---------------------------------------------------- |
| auth/first-launch-sign-in (2 cases)                            | pass                                        | pass (relaunch case lost the session once in 4 runs) |
| mobile-browser/open-saved-page                                 | pass                                        | expected fail: chrome not in a11y tree               |
| mobile-browser/in-app-browser-navigation                       | pass                                        | expected fail: chrome not in a11y tree               |
| mobile-sidebar-page/highlight-page-in-app                      | expected fail: iOS edit menu covers tooltip | expected fail: chrome not in a11y tree               |
| mobile-sidebar-page/tag-page-from-sidebar                      | pass                                        | expected fail: chrome not in a11y tree               |
| mobile-saved-page/share-url-from-browser                       | pass (Safari → Share → Memex)               | expected fail: save queue issuer defect              |
| mobile-saved-page/saved-screen-actions (note + tags; annotate) | pass                                        | expected fail: save queue issuer defect              |

Not written yet: footer Notes/Search/Ask panels, Android hardware back,
failed-saves queue (needs Android offline + the issuer fix), native share
sheet, instance switch (needs a second namespace), the integration-layer
workflows.

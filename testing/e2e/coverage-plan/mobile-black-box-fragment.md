# Coverage plan: black-box-coverage.json fragment of mobile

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

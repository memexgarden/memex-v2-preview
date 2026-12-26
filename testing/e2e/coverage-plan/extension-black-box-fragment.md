# Coverage plan: black-box-coverage.json fragment of extension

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

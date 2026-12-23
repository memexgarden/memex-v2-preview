# Coverage plan: black-box-coverage.json fragment of notes-tags-sharing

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

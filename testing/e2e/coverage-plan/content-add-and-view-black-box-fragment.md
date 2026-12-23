# Coverage plan: black-box-coverage.json fragment of content-add-and-view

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

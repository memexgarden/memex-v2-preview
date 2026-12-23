# Coverage plan: black-box-coverage.json fragment of imports-and-social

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

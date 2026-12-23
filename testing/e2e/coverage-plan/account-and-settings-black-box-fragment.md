# Coverage plan: black-box-coverage.json fragment of account-and-settings

## black-box-coverage.json fragment

```json
{
  "features": {
    "auth": {
      "workflows": {
        "sign-up-email-password": { "status": "planned" },
        "sign-in-email-password": { "status": "planned" },
        "sign-out": { "status": "planned" },
        "session-restore-and-signed-out-gate": { "status": "planned" },
        "password-recovery": { "status": "planned" },
        "anonymous-to-account-conversion": { "status": "planned" },
        "reject-unrequested-sign-in-callback": { "status": "planned" },
        "extension-session-link": { "status": "planned" },
        "mcp-connector-oauth-consent": { "status": "planned" },
        "social-oauth-sign-in": {
          "status": "unstable",
          "note": "needs real Google/Apple/X provider apps"
        },
        "ai-subscription-sign-in": {
          "status": "unstable",
          "note": "needs real ChatGPT/Claude/Grok accounts to complete"
        },
        "native-mobile-sign-in": {
          "status": "unstable",
          "note": "mobile runner and native provider accounts"
        },
        "v1-migration-screen": {
          "status": "unstable",
          "note": "needs Memex v1 source data"
        }
      }
    },
    "onboarding": {
      "workflows": {
        "new-user-get-started": { "status": "planned" },
        "get-started-with-extension": { "status": "planned" },
        "onboarding-resume-overlay": { "status": "planned" },
        "extension-tutorial-steps": {
          "status": "unstable",
          "note": "social steps need third-party logins; flows deferred in a8c9770db"
        },
        "mobile-onboarding": { "status": "planned" }
      }
    },
    "users": {
      "status": "not-applicable",
      "reason": "Internal current-user boot loader; covered by auth session-restore-and-signed-out-gate."
    },
    "user-profile": {
      "workflows": {
        "share-display-name-gate": { "status": "planned" }
      }
    },
    "profile-card": {
      "status": "not-applicable",
      "reason": "Presentational card for profile content types; covered by search content-type scenarios."
    },
    "settings": {
      "workflows": {
        "open-and-search-settings": { "status": "planned" },
        "appearance-highlight-colors": { "status": "planned" },
        "appearance-date-format": { "status": "planned" },
        "hide-scrollbars": { "status": "planned" },
        "keyboard-shortcuts": { "status": "planned" },
        "in-page-ui-settings": { "status": "planned" },
        "blocklist": { "status": "planned" },
        "ai-master-prompt": { "status": "planned" },
        "ai-openrouter-api-key": { "status": "planned" },
        "ai-provider-connections-and-model-choices": {
          "status": "planned"
        },
        "mcp-api-key": { "status": "planned" },
        "integrations-save-type-toggles": { "status": "planned" },
        "x-sync-and-developer-credentials": {
          "status": "unstable",
          "note": "flagged; real X API keys"
        },
        "kindle-import": {
          "status": "unstable",
          "note": "flagged; needs Amazon session"
        },
        "beta-feature-flags": { "status": "planned" },
        "search-activity-page": { "status": "planned" },
        "delete-account": { "status": "planned" },
        "settings-save-failure": { "status": "planned" }
      }
    },
    "entitlements": {
      "workflows": {
        "billing-overview": { "status": "planned" },
        "add-credits-new-card-checkout": { "status": "planned" },
        "add-credits-saved-card": {
          "status": "unstable",
          "note": "needs Stripe test customer with saved card and webhook forwarding"
        },
        "billing-portal-manage": { "status": "planned" },
        "pricing-overlay-and-checkout-route": {
          "status": "unstable",
          "note": "credits-only pricing rework pending"
        },
        "mobile-in-app-purchase-and-restore": {
          "status": "unstable",
          "note": "App Store/Play sandbox and RevenueCat; not localhost"
        },
        "onboarding-offer": {
          "status": "unstable",
          "note": "Stripe coupon not configured locally"
        }
      }
    },
    "self-hosting": {
      "workflows": {
        "extension-add-self-hosted-server": { "status": "planned" },
        "extension-pairing-link": { "status": "planned" },
        "instance-admin-page": { "status": "planned" },
        "performance-preset": {
          "status": "unstable",
          "note": "recent churn; applying restarts services"
        },
        "server-update-required-notice": { "status": "planned" },
        "server-update-overlay": {
          "status": "unstable",
          "note": "needs release channel"
        },
        "mobile-instance-selection": { "status": "planned" }
      }
    },
    "admin": {
      "status": "not-applicable",
      "reason": "Removed in 67d6c7191; only empty folders remain."
    },
    "website-session": {
      "status": "not-applicable",
      "reason": "Internal redirect markers; covered by auth session and sign-in redirect cases."
    },
    "connection": {
      "status": "not-applicable",
      "reason": "Online listener service; covered by settings-save-failure."
    },
    "feature-flags": {
      "status": "not-applicable",
      "reason": "Hook only; covered by settings beta-feature-flags."
    },
    "permissions": {
      "status": "not-applicable",
      "reason": "Extension capability checks; covered by extension onboarding and self-hosted server scenarios."
    },
    "help": {
      "workflows": {
        "account-menu": { "status": "planned" },
        "help-center": { "status": "planned" }
      }
    },
    "tutorial": {
      "status": "not-applicable",
      "reason": "Background helper for the anonymous tutorial session; covered by onboarding extension-tutorial-steps."
    },
    "demo-mode": {
      "status": "unstable",
      "note": "landing demo owner content and id resolution not available locally"
    },
    "error-handling": {
      "workflows": {
        "route-load-failure-fallback": { "status": "planned" }
      }
    },
    "ui-theme": {
      "workflows": {
        "theme-switch": { "status": "planned" }
      }
    },
    "ui-environment": {
      "status": "not-applicable",
      "reason": "Host and device detection; covered by 390 px and mobile runs."
    }
  }
}
```

Note: the boilerplate format has no `planned` status (only `covered` or
`unstable` per workflow). Until scenarios exist, the coordinator should leave
these workflows out of the committed manifest or mark them `unstable` with an
issue id; `planned` is this round's working marker as the mapping brief asked.
The boilerplate also requires an `issue` beads id on `unstable` items.

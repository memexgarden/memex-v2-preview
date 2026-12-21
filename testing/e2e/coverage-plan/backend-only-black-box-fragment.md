# Coverage plan: black-box-coverage.json fragment of backend-only

## black-box-coverage.json fragment

Backend-only areas have no black-box workflow. If the manifest checks server
features, mark them not-applicable:

```json
{
  "features": {
    "agent-actions": {
      "status": "not-applicable",
      "reason": "Agent/API-only actions; covered by backend entry tests (coverage-plan/backend-only.md)."
    },
    "ai-billing": {
      "status": "not-applicable",
      "reason": "Server-side credit accounting; covered by backend entry tests."
    },
    "entitlements-webhooks": {
      "status": "not-applicable",
      "reason": "Stripe and RevenueCat webhooks have no UI; covered by backend entry tests with captured events."
    },
    "mcp-server": {
      "status": "not-applicable",
      "reason": "MCP protocol endpoints; consent screen is covered under auth. Protocol and storage covered by backend entry tests."
    },
    "content-processing": {
      "status": "unstable",
      "note": "Indexing resume and direct embedding changed 2026-12-07/08; backend entry tests after it settles."
    },
    "background-workers": {
      "status": "not-applicable",
      "reason": "Worker runners have no UI; covered by backend entry tests."
    },
    "self-hosting-launcher": {
      "status": "unstable",
      "note": "Sleep-when-idle and core grouping changed 2026-11/12; process-level backend tests."
    },
    "edge-router": {
      "status": "not-applicable",
      "reason": "Hosted gateway routing; covered by backend entry tests in Node."
    },
    "provider-runtime": {
      "status": "unstable",
      "note": "Subscription refresh work uncommitted on 2026-12-08."
    },
    "migrations": {
      "status": "not-applicable",
      "reason": "Operator command; covered by backend entry tests."
    },
    "realtime-change-feed": {
      "status": "unstable",
      "note": "Subscription lifecycle changed 2026-12; visible sync asserted in UI plans, topic auth in backend tests."
    },
    "public-api-sdk": {
      "status": "not-applicable",
      "reason": "No UI; covered by backend entry tests through memex-sdk."
    }
  }
}
```

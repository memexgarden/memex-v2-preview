# Coverage plan: account, identity, settings and app shell

Scope: `client/src/features/` auth, onboarding, users, user-profile,
profile-card, settings, entitlements, self-hosting, admin, website-session,
connection, feature-flags, permissions, help, tutorial, demo-mode,
error-handling, ui-theme, ui-environment, plus their web touchpoints in
`client/touchpoints/web/` (auth wrapper, get-started, checkout, upgrade
success), the extension options page (`client/touchpoints/extension/options.tsx`,
hash routes `#auth`, `#instances`, `#help`) and the mobile shell
(`client/touchpoints/mobile/src/features/{welcome,auth,entitlements}`).

Written 2026-12-08 for the Dec 2026 test round (Oliver approved implementation
without a review stop). Mapping only; no tests written here.

## Facts the scenarios rest on (checked in code)

- Accounts live in Memex Auth (Better Auth, `server/services/railway/auth/`,
  schema `memex_auth`: `user`, `session`, `account`). The product row is
  `public.user_profiles` (`email`, `settings` jsonb, `entitlements` jsonb,
  `onboarding_path` jsonb). Public identity: `public.user_public_profiles`
  (`display_name`, `memex_handle`, `bio`).
- Password length: Better Auth default 8–128 (`session-account.mjs:58`), so the
  boundary cases are 7 and 8 characters.
- Password reset on localhost: Memex Auth has no email sender configured, so
  `/recover` returns `email_delivery_disabled` "Password reset email is
  unavailable on this instance. Contact your Memex administrator."
  (`server/services/railway/auth/sessions.mjs:200`). The success path cannot run
  locally without an email sender.
- All user settings (highlight colours, date format, shortcuts, in-page UI,
  integrations toggles, AI master prompt, feature flags, MCP API key, mobile
  app seen) persist in `user_profiles.settings` through
  `SettingsBackground.updateSettings` →
  `storage.user.setUserSettings` (`client/src/features/settings/background/index.ts:321,369`).
  The MCP API key is `settings.mcpServer.config.apiKey`
  (`settings/background/index.ts:718`). OpenRouter key and X developer
  credentials go through cloud functions `manage-openrouter-key`,
  `manage-x-developer-credentials`.
- Theme is per browser origin: localStorage keys `memex-ext-ui-theme` and
  `ui-theme` (`client/src/utils/ui-theme-bootstrap.ts:12-13`); not stored on
  the server.
- Settings is a dashboard overlay route (`DashboardRoute 'settings'` with
  optional `settingsSearchQuery`, `client/src/features/dashboard/event-router.ts`),
  opened from the account menu. Pages: General (empty, hidden), Appearance,
  Keyboard shortcuts, In-page UI, AI Models, MCP server, Integrations, Account,
  Billing, Search & activity, Beta Features
  (`settings/ui/navigation.ts`). A page shows only when it has search items
  (`settings/ui/search.ts`): Billing needs a user or entitlements, Beta Features
  needs a dev build or `user_profiles.is_admin`, Kindle needs its flag.
- The local launcher runs the self-hosted runtime (`MEMEX_SELF_HOSTED_RUNTIME:
'native'`, `server/launcher/services.mjs:501`), so `/admin` and
  `/api/admin/*` exist on localhost. Admin access needs the user's email in
  `MEMEX_ADMIN_EMAILS` (`server/src/features/self-hosting/admin-runtime.ts:83`).
- Stripe: `server/.env.local` holds a Stripe test-mode key and webhook secret;
  CI/test env files hold `dummy`. Whether an e2e namespace loads `.env.local`
  is for the harness agent to confirm.
- Anonymous users are created by `ensureAnonymousUser` on the `/read`,
  `/summarize`, `/transcribe` tool routes, shared invites, and the extension
  tutorial (`tutorial/background/index.ts:26`). The auth page then offers
  "Sign up to keep your notes".
- Recent regressions worth a test: callbacks accepting sign-ins this browser
  did not start (`a26748569`, `2c1822a47`), hosted popup origin (`df16cc3a9`),
  OAuth connector consent and denial (`9939a6956`), mobile auth
  (`bec6e6f03`), Beta Features visibility for admins (`8d99a4706`).

---

## auth (client/src/features/auth)

Surfaces: web `/auth`, `/login` (`client/touchpoints/web/app-routes.tsx:1306,1341`,
wrapper `client/touchpoints/web/auth-page-wrapper.tsx`); extension options
`options.html#auth` (`client/touchpoints/extension/options.tsx`); mobile: native
welcome screen plus the same web auth page in the WebView
(`client/touchpoints/mobile/src/features/welcome/`).
Stability: stable for email/password, sign-out, session restore; unstable for
native mobile OAuth (`bec6e6f03`, recent churn) and the v1 migration screen.

### Workflow: sign-up-email-password

- Intent: create a Memex account with email and password.
- Entry point(s): web `/auth` → "Sign up with email"; extension `options.html#auth`; mobile WebView auth page.
- Starting state: fresh database copy, signed-out browser, unused email.
- Steps: open `/auth`, choose "Sign up with email", fill Email, Password, Confirm password, submit.
- Acceptance: visible "Signing up" then routing to `/get-started` (new-user onboarding, `auth/utils/new-user-onboarding-url.ts`); persisted `memex_auth.user` row with the entered email (created after the action) and a `public.user_profiles` row with the same id.
- Cases: main path + reload stays signed in; password 7 chars rejected, 8 accepted; confirm empty → "Please confirm your password."; mismatch → "Passwords do not match."; submit disabled with empty email; malformed email rejected; email already registered → error and no second user row; "Already have an account? Log in" switches mode.
- Layer: black-box E2E (web); one extension run of the main path.
- Real data needed: none (identity input only; use a run-owned email).
- Blockers: none on localhost.
- Priority: P0

### Workflow: sign-in-email-password

- Intent: sign back in to an existing account.
- Entry point(s): web `/auth` → "Log in with email"; extension `#auth`; mobile WebView.
- Starting state: fixture creates the account (Memex Auth admin/sign-up API in `fixtures.ts`), browser signed out.
- Steps: open `/auth`, "Log in with email", fill Email and Password, submit.
- Acceptance: "Login successful"/dashboard visible with the account email in the account menu; new `memex_auth.session` row for that user created after the action.
- Cases: main path + reload; wrong password → error, no session row; unknown email → same generic error; empty fields keep submit disabled; deep link (e.g. `/dashboard/search`) while signed out returns there after sign-in if the post-auth path contract says so (`auth/utils/post-auth-path.ts`).
- Layer: black-box E2E (web), main path also in extension.
- Real data needed: none.
- Blockers: none.
- Priority: P0

### Workflow: sign-out

- Intent: end the session on this browser.
- Entry point(s): account menu "Log out" (`help/ui/memex-menu-content.tsx`, desktop menu and phone bottom sheet).
- Starting state: signed-in fixture user.
- Steps: open account menu, Log out.
- Acceptance: auth/website entry visible; reload stays signed out; opening `/dashboard` asks for sign-in; the session row is revoked/removed.
- Cases: main path; sign-out at 390 px (bottom sheet); sign-out while the extension is installed signs the extension out too, or not, per the extension-session-link contract (see open questions).
- Layer: black-box E2E (web, mobile width).
- Real data needed: none.
- Blockers: none.
- Priority: P0

### Workflow: session-restore-and-signed-out-gate

- Intent: stay signed in across reloads; see the sign-in entry when signed out.
- Entry point(s): any app route.
- Starting state: (a) signed-in fixture user; (b) signed-out browser.
- Steps: (a) reload `/dashboard`; (b) open `/dashboard`.
- Acceptance: (a) dashboard renders for the same account without the auth page flashing; (b) auth entry shown, no account data rendered. No persistent mutation.
- Cases: expired/revoked session (fixture revokes the session row) → signed-out state, no reload loop.
- Layer: black-box E2E (web).
- Real data needed: none.
- Blockers: none.
- Priority: P0

### Workflow: password-recovery

- Intent: reset a forgotten password.
- Entry point(s): `/auth` forgot-password mode ("Enter your email to receive a reset link.", "Send reset link"); recovery completion `/auth?mode=recovery` ("Update password").
- Starting state: existing account.
- Steps: switch to forgot password, enter email, Send reset link.
- Acceptance (localhost): visible "Password reset email is unavailable on this instance…" error, no state change; "Back to Login" returns to login.
- Cases: empty email keeps submit disabled; recovery completion with a valid token → "Password updated" and old password stops working (needs an email sender or a token from Memex Auth's storage).
- Layer: black-box E2E for the request and its localhost failure; backend entry test for token reset (Better Auth `/reset-password` via the `/recover` wrapper).
- Real data needed: none.
- Blockers: no email delivery on localhost; success path needs a mail catcher or the reset token read from `memex_auth.verification`.
- Priority: P1

### Workflow: anonymous-to-account-conversion

- Intent: keep notes made without an account by signing up.
- Entry point(s): web tool routes `/read/<url>`, `/summarize/<url>` (anonymous user via `ensureAnonymousUser`), then "Sign up to keep your notes" on `/auth`.
- Starting state: signed-out browser.
- Steps: open `/read/<real public URL>`, add a note, open sign-up, sign up with email.
- Acceptance: account visible as signed in; the note still shows in the dashboard; `memex_auth.user` row keeps the same id with `isAnonymous` false; the note's `user_content_entities.user_id` is that id.
- Cases: conversion with an email already registered → "This account is already registered with a different sign-in method…" or the provider error, anonymous session kept.
- Layer: black-box E2E (web).
- Real data needed: one real, neutral public article URL (network).
- Blockers: depends on the read route importing the live page.
- Priority: P1

### Workflow: reject-unrequested-sign-in-callback

- Intent: a callback link that this browser did not start must not sign anyone in (regressions `a26748569`, `2c1822a47`).
- Entry point(s): `/auth` with OAuth callback hash/query.
- Starting state: signed-out browser; fixture creates user B and a valid callback token for B outside this browser.
- Steps: open the callback URL directly.
- Acceptance: still signed out, no B data visible; no new session row bound to this browser.
- Cases: callback with provider error → pending state clears, recoverable message; hosted popup `postMessage` from a foreign origin ignored (UI Logic integration).
- Layer: black-box E2E (web) for the direct callback; UI Logic integration for popup messaging (`auth/ui/hosted-oauth-popup.ts`).
- Real data needed: none.
- Blockers: needs a way to mint a callback token for B in `fixtures.ts`.
- Priority: P1

### Workflow: extension-session-link

- Intent: one sign-in covers the web app and the extension.
- Entry point(s): web `/auth` ("Checking for extension session...") and extension `options.html#auth`; extension sidebar on a real page.
- Starting state: extension installed in the test browser, signed out everywhere.
- Steps: (a) sign in on the web app, then open a real page and the extension sidebar; (b) sign in in the extension options page, then open `/auth` on the web app.
- Acceptance: the other surface shows the same account without a second login; action-scoped evidence: `memex_auth.session` rows for the user created after the action (one per surface per contract in `server/services/railway/auth/extension-session-link.mjs`).
- Cases: anonymous web session is not linked into the extension (`extension-session-link.mjs:49`); sign-out on one surface per contract.
- Layer: black-box E2E (extension).
- Real data needed: one real public page for the sidebar.
- Blockers: extension harness (headless Chromium with the built extension).
- Priority: P0

### Workflow: mcp-connector-oauth-consent

- Intent: approve or deny an MCP client (Claude, Codex) that asks for Memex access.
- Entry point(s): web `/auth` with OAuth authorize params (`client/touchpoints/web/auth-page-wrapper.tsx`, `features/auth/ui/oauth-connector-consent.tsx`).
- Starting state: signed-in user; fixture registers an OAuth client through the server's dynamic client registration endpoint (protocol setup, not the tested action).
- Steps: open the authorize URL, review "Authorize connector", approve or Cancel.
- Acceptance: approve → "Memex account connected." and redirect to the client's redirect URI with a code; new `mcp_oauth_consents` and `mcp_oauth_authorization_codes` rows for this client; Cancel → denial redirect, no consent row.
- Cases: unknown client → "This connector request is invalid or no longer registered."; malformed request → "Invalid connector authorization request."; approval link to another origin → "This approval link points to a server outside this Memex instance."; signed out → sign-in first, then consent.
- Layer: black-box E2E (web).
- Real data needed: none.
- Blockers: the redirect URI must be a local listener the fixture owns.
- Priority: P1

### Workflow: social-oauth-sign-in

- Intent: sign in with Google, Apple or X.
- Entry point(s): "Continue with Google/Apple", "Login with X" (web, extension); native buttons on mobile.
- Starting state: signed out.
- Steps: click provider button.
- Acceptance: browser leaves for the provider authorize URL with Memex's callback; completion needs the live provider.
- Cases: provider error/cancel callback → pending clears, error visible (covered by reject-unrequested-sign-in-callback).
- Layer: provider adapter replay for the callback/code exchange; black-box only up to the redirect.
- Real data needed: provider client credentials.
- Blockers: real Google/Apple/X apps and test accounts; not runnable on localhost.
- Priority: P2

### Workflow: ai-subscription-sign-in

- Intent: sign up or log in with a ChatGPT, Claude or Grok subscription.
- Entry point(s): "Continue with ChatGPT/Claude/Grok" on `/auth` (shown when provider runtime is configured, `auth/ui/auth-page-logic.ts:101`).
- Starting state: signed out, provider runtime running in the namespace.
- Steps: choose provider; ChatGPT/Grok show a device code ("Copy code & open …"), Claude asks for a pasted code.
- Acceptance: code screen visible; Cancel/"Back to sign-in" returns without a Memex session.
- Cases: provider ends sign-in → "<Provider> sign-in ended. Go back and try again."
- Layer: black-box E2E up to the external boundary.
- Real data needed: live provider device-code endpoints (network).
- Blockers: real subscription accounts for completion.
- Priority: P2

### Workflow: native-mobile-sign-in

- Intent: sign in from the mobile app with Google/Apple or email.
- Entry point(s): mobile welcome screen (`client/touchpoints/mobile/src/features/welcome/ui/native-mobile-oauth.ts`).
- Starting state: fresh app install in simulator.
- Steps: email path in the WebView; native provider path.
- Acceptance: WebView dashboard shows the account; session synced into the WebView once.
- Cases: cancel native sheet → no session; app restart keeps session.
- Layer: black-box E2E (mobile, email path only); native provider path gated device check.
- Real data needed: none for email.
- Blockers: simulator runner; native Google/Apple accounts.
- Priority: P2

### Workflow: v1-migration-screen

- Intent: move a Memex v1 account to the new system on first sign-in (`/migrate`, "Migrating to new system...").
- Layer: backend entry test (`auth/utils/orchestrate-migration.ts`); black-box needs real v1 data.
- Blockers: v1 source data not available locally.
- Priority: P2 (unstable)

## onboarding (client/src/features/onboarding)

Surfaces: web `/get-started` (`/onboarding` redirects there; `client/touchpoints/web/features/get-started/`), dashboard resume overlay (`onboarding/ui/resume-overlay.tsx`), extension tutorial highlights on real pages (`onboarding/ui/step-highlight/`), mobile onboarding bridge.
Stability: stable for the questionnaire; unstable for the extension tutorial steps (flows deferred in `a8c9770db`).

### Workflow: new-user-get-started

- Intent: answer the welcome questionnaire and reach the dashboard.
- Entry point(s): automatic after sign-up; `/get-started`.
- Starting state: freshly signed-up account (fixture or the sign-up scenario), extension not installed.
- Steps: "Choose your goals" (pick options, optional "Other goal"), Continue, "What do you want to save in Memex?" (content types, optional "Other content type"), Continue, extension step "Continue without extension", mobile step, integrations step, Finish.
- Acceptance: dashboard visible; `user_profiles.onboarding_path` holds the chosen goals/content types and completion written by this run (before/after probe).
- Cases: Previous returns with answers kept; reload mid-flow resumes the same step; Continue with nothing selected per rule; at 390 px.
- Layer: black-box E2E (web).
- Real data needed: none.
- Blockers: none.
- Priority: P0

### Workflow: get-started-with-extension

- Intent: install the extension during onboarding.
- Entry point(s): `/get-started` extension step ("Install extension", "I installed it", "Browser extension installed").
- Starting state: new account; extension present in the test browser.
- Acceptance: step shows "Browser extension installed" and advances; progress written to `onboarding_path`.
- Layer: black-box E2E (extension).
- Blockers: extension harness.
- Priority: P1

### Workflow: onboarding-resume-overlay

- Intent: continue or dismiss unfinished onboarding from the dashboard.
- Entry point(s): dashboard resume overlay.
- Starting state: account with partial `onboarding_path` (fixture writes progress as a prerequisite).
- Steps: open dashboard, use the overlay's continue or dismiss.
- Acceptance: continue opens the right step; dismiss hides it and stays hidden after reload; `onboarding_path` change (dismiss) persisted.
- Layer: black-box E2E (web).
- Priority: P1

### Workflow: extension-tutorial-steps

- Intent: learn saving, tagging, highlighting and asking AI on real pages.
- Entry point(s): onboarding "Next feature" → tutorial URL; extension step highlights (`common/src/features/onboarding/flow-definitions.ts`: save-page-web, tag-page-web, annotation-web-highlight, ask-ai-about-sections-web, summarize-youtube, save-tweet …).
- Starting state: new account, extension installed.
- Acceptance: each completed step disappears and is recorded in `onboarding_path.progress`; saved page row exists (overlaps add-content area).
- Layer: black-box E2E (extension) for web page steps; social steps belong to the social area.
- Real data needed: real public article and YouTube video; X/Reddit/TikTok/LinkedIn need logged-in sessions.
- Blockers: social steps need third-party logins.
- Priority: P1 (web page steps), P2 (social)

### Workflow: mobile-onboarding

- Intent: onboarding inside the mobile app (`client/touchpoints/web/features/mobile-onboarding/`, `onboarding/ui/mobile-onboarding-bridge.ts`).
- Layer: black-box E2E (mobile runner).
- Blockers: mobile runner.
- Priority: P2

## users (client/src/features/users)

Surfaces: none directly (current-user boot RPC).
Stability: not-applicable (internal boot loader; covered by session-restore-and-signed-out-gate).

## user-profile (client/src/features/user-profile)

Surfaces: web/mobile notes-list share flow (`notes-list/share-logic.ts:235` opens `ShareDisplayNameGateOverlay`).
Stability: stable for the share gate. `ProfileEditForm` and `MemexHandleField` have no mount point outside the folder (see open questions).

### Workflow: share-display-name-gate

- Intent: give a display name the first time a note is shared.
- Entry point(s): share action on a note in the notes list.
- Starting state: signed-in user without `user_public_profiles.display_name`; one note created through the UI in the same scenario or by the notes area fixture.
- Steps: share the note, the gate asks for a display name, enter it, confirm.
- Acceptance: share continues and the name shows; `user_public_profiles.display_name` set by this action.
- Cases: empty name keeps confirm disabled; cancel leaves the note unshared; second share skips the gate.
- Layer: black-box E2E (web).
- Real data needed: note text written in the scenario (user input, not content fixture).
- Priority: P1

## profile-card (client/src/features/profile-card)

Surfaces: result cards for profile content types (X, YouTube channel, LinkedIn, Instagram, Rumble, subreddit) in search.
Stability: not-applicable (presentational card; covered by the search/content-type scenarios that save real profile URLs).

## settings (client/src/features/settings)

Surfaces: web and mobile dashboard Settings overlay (account menu → Settings; phone: bottom sheet and horizontal categories); extension uses the web settings for configuration and applies in-page settings in content scripts.
Stability: stable; Integrations X sync and Kindle parts are unstable (flagged features).

### Workflow: open-and-search-settings

- Intent: find and open a setting.
- Entry point(s): account menu → Settings; deep link with `settingsSearchQuery` (from in-page UI).
- Starting state: signed-in user.
- Steps: open Settings, click each visible category, type "Delete account" into settings search, open the result.
- Acceptance: each page renders its heading; the search result jumps to Account with the delete control focused; General is not listed; Billing listed; Beta Features only for a dev build or `is_admin`. No mutation.
- Cases: 390 px (horizontal category scroll), search with no match shows empty state, Escape/close returns to the dashboard.
- Layer: black-box E2E (web, mobile width).
- Priority: P0

### Workflow: appearance-highlight-colors

- Intent: rename/recolour highlight colours and choose the default.
- Entry point(s): Settings → Appearance.
- Starting state: signed-in user.
- Steps: change a colour label and value, set it as default.
- Acceptance: new label visible after reload; `user_profiles.settings` highlightColors updated; in the extension a new highlight on a real page uses the new default.
- Cases: invalid colour value rejected; reset to defaults if offered.
- Layer: black-box E2E (web); extension check P1.
- Real data needed: real public page for the extension part.
- Priority: P1

### Workflow: appearance-date-format

- Intent: choose how result dates show ("Date format under 1 year ago", "Date format 1 year ago or older").
- Acceptance: setting persisted in `settings.searchResultDateFormat`; reload keeps it; search cards render with the pattern.
- Cases: invalid pattern blocked or flagged.
- Layer: black-box E2E (web).
- Priority: P2

### Workflow: hide-scrollbars

- Intent: hide scrollbars in the UI (`view-logic.ts:204`).
- Acceptance: persisted in `settings` (hideScrollbars), survives reload.
- Layer: black-box E2E (web).
- Priority: P2

### Workflow: keyboard-shortcuts

- Intent: enable, disable and rebind shortcuts.
- Entry point(s): Settings → Keyboard shortcuts (`settings/ui/keyboard-shortcut-input/`).
- Steps: disable one action, rebind another.
- Acceptance: persisted `settings.shortcuts`; in the extension on a real page the new key triggers the action and the disabled one does nothing.
- Cases: conflicting shortcut rejected; modifier-only input ignored.
- Layer: black-box E2E (web for persistence, extension for effect).
- Real data needed: real public page.
- Priority: P1

### Workflow: in-page-ui-settings

- Intent: place and size the sidebar trigger, choose sidebar mode and width, toggle in-page UI parts.
- Entry point(s): Settings → In-page UI.
- Acceptance: persisted `settings.inpageUi`/`sidebarMode`; on a real page the trigger sits at the chosen position/size and the sidebar opens in the chosen mode/width.
- Cases: width at min/max boundary and one outside; each mode once.
- Layer: black-box E2E (extension).
- Real data needed: real public page.
- Priority: P1

### Workflow: blocklist

- Intent: keep Memex's in-page UI off chosen sites.
- Entry point(s): Settings → In-page UI → Blocklist (`settings/ui/blocklist-logic.ts`).
- Steps: add a domain, edit it, delete it.
- Acceptance: list updates and survives reload; persisted in settings; the extension shows no in-page UI on the blocked real domain and shows it again after deletion.
- Cases: duplicate entry, invalid entry, several entries at once (`addEntries`), Enter/Escape in the edit field.
- Layer: black-box E2E (web + extension).
- Real data needed: a real public domain.
- Priority: P1

### Workflow: ai-master-prompt

- Intent: set the master prompt used by AI chat.
- Entry point(s): Settings → AI Models → Master prompt.
- Acceptance: text persisted in `settings.aiChat`; survives reload. (Use in chat: AI area.)
- Layer: black-box E2E (web).
- Priority: P1

### Workflow: ai-openrouter-api-key

- Intent: add or remove an OpenRouter API key.
- Entry point(s): Settings → AI Models → "Your AI subscriptions and API keys".
- Acceptance: saved key shows masked; removal clears it; server-side key record changes (via `manage-openrouter-key`).
- Cases: invalid key → error shown, nothing stored.
- Layer: black-box E2E (web).
- Real data needed: a real OpenRouter key for the success path.
- Blockers: real key (and credits if validated by a call).
- Priority: P2

### Workflow: ai-provider-connections-and-model-choices

- Intent: connect ChatGPT/Claude/Grok subscriptions, pick models per task and the Ask button provider.
- Layer: owned by the AI runtime area plan; here only "model choice persists after reload" (black-box web).
- Blockers: real subscription accounts for connections.
- Priority: P2

### Workflow: mcp-api-key

- Intent: get an API key for the Memex MCP server.
- Entry point(s): Settings → MCP server ("Generate Key", "Reset Key", "Visit Docs").
- Starting state: signed-in user without a key.
- Steps: Generate Key, copy it; later Reset Key.
- Acceptance: key visible; `settings.mcpServer.config.apiKey` equals the shown key; after Reset the stored key changes and the old key is refused by the MCP endpoint (fixture-side post-action probe).
- Cases: reload shows the same key.
- Layer: black-box E2E (web).
- Priority: P1

### Workflow: integrations-save-type-toggles

- Intent: choose which X/Instagram/TikTok/Facebook Reels interactions save to Memex.
- Entry point(s): Settings → Integrations.
- Acceptance: toggles persist in `settings.*Integration`, survive reload. Effect on the social sites: social area plan.
- Layer: black-box E2E (web).
- Priority: P1

### Workflow: x-sync-and-developer-credentials

- Intent: connect X sync, enter own X developer keys.
- Layer: owned by x-sync area; here only the credential form's visible validation.
- Blockers: real X API keys, paid API.
- Priority: P2 (unstable, flagged)

### Workflow: kindle-import

- Intent: set up and sync Kindle highlights (flag `kindle-import`).
- Blockers: Amazon session in the extension.
- Priority: P2 (unstable, flagged)

### Workflow: beta-feature-flags

- Intent: turn experimental features on or off.
- Entry point(s): Settings → Beta Features (dev build or `is_admin`, `settings/ui/index.tsx:209`).
- Steps: turn on "Kindle import".
- Acceptance: switch on after reload; `settings.featureFlags` updated; "Kindle" appears under Integrations.
- Cases: non-admin user on a production build does not see Beta Features (needs a production-mode web build in the harness).
- Layer: black-box E2E (web).
- Priority: P2

### Workflow: search-activity-page

- Intent: see search speed and recent searches.
- Entry point(s): Settings → Search & activity.
- Starting state: user who ran searches through the UI earlier in the scenario.
- Acceptance: recent searches list shows those queries; speed chart switches period/mode; "load more" pages. Read-only.
- Layer: black-box E2E (web).
- Real data needed: searches over real saved pages (search area fixtures).
- Priority: P2

### Workflow: delete-account

- Intent: permanently delete the account.
- Entry point(s): Settings → Account → "Delete account" (`settings/ui/pages/account.tsx`).
- Starting state: signed-in user with at least one saved page (saved through the UI in-scenario or by the add-content fixture path).
- Steps: Delete account, type the confirmation, confirm.
- Acceptance: signed out and on the auth/website entry; signing in with the old credentials fails; `memex_auth.user`, `user_profiles` and the user's `user_content_entities` rows are gone (`server/src/features/users/logic/delete-user-account-logic.ts`).
- Cases: confirm disabled for "", "delete", "Delete " vs enabled for "Delete"; Enter submits only when valid; Cancel keeps the account; in the extension, deletion uninstalls the extension (`uninstallSelf`, extension E2E).
- Layer: black-box E2E (web); extension uninstall P1.
- Priority: P0

### Workflow: settings-save-failure

- Intent: see when a setting did not save.
- Entry point(s): any setting toggle.
- Starting state: signed-in user; backend request blocked by the browser's offline mode during the change.
- Acceptance: error shown at the control, value rolls back, retry after reconnect saves (`connection/services/browser-connection-service.ts` online listener).
- Layer: black-box E2E (web) if the runner can toggle offline; else UI Logic integration.
- Priority: P1

## entitlements (client/src/features/entitlements)

Surfaces: web/mobile Settings → Billing (`settings/ui/pages/billing.tsx`), account menu credits row → Add Credits view (`entitlements/ui/add-credits/`), pricing overlay (`entitlements/ui/pricing-table/`), web `/checkout` and `/upgradeSuccessful` (`client/touchpoints/web/features/entitlements/`), mobile RevenueCat purchase and iOS restore (`client/touchpoints/mobile/src/features/entitlements/services/`).
Stability: unstable for pricing/plans (credits-only pricing planned Nov 2026, not built); stable for billing overview and Add Credits.

Localhost-testable: billing overview with credits granted by fixture; Add Credits up to the Stripe Checkout page (test key, network); Stripe webhook handling as a backend entry test with a real captured test-mode event signed with the local secret. Not localhost-testable: completing Stripe Checkout end to end (needs Stripe hosted page plus `stripe listen` forwarding), saved-card off-session purchase, billing portal, RevenueCat/App Store purchases and restore.

### Workflow: billing-overview

- Intent: see remaining credits and where they come from.
- Entry point(s): Settings → Billing; account menu credits row.
- Starting state: (a) new signup (trial credits); (b) fixture adds a credit pack lot in `model_credit_funding_lots` as prerequisite.
- Acceptance: "Credits left", "From your plan", "From credit packs and trial", "Never expire" show values equal to the user's `model_credit_accounts`/lots read back; "What credits buy" table renders; "Free trial ended" when trial is used up.
- Cases: 390 px; reload.
- Layer: black-box E2E (web).
- Priority: P0

### Workflow: add-credits-new-card-checkout

- Intent: buy a credit pack with a new card.
- Entry point(s): account menu credits → Add Credits; Billing "Add credits".
- Starting state: user without a saved card.
- Steps: choose a pack, confirm.
- Acceptance (localhost): new tab opens a Stripe test-mode Checkout URL; view shows "Finish the payment in the Stripe tab. Your credits show here once it is done."; a Stripe customer id stored for the user. Full completion: new funding lot and ledger entry for the pack.
- Cases: popup blocked → checkout step with a button to open Stripe; checkout creation failure → "Could not open the payment page. Please try again."; waiting stopped → "We stopped waiting for the payment…".
- Layer: black-box E2E (web) to the Stripe boundary; UI Logic integration for failure/timeout branches.
- Real data needed: Stripe test mode (network).
- Blockers: namespace must load Stripe test keys; completion needs Stripe CLI webhook forwarding.
- Priority: P1

### Workflow: add-credits-saved-card

- Intent: one-click pack purchase with the saved card.
- Acceptance: confirm step shows "BRAND •••• last4"; after confirm credits rise; funding lot row.
- Cases: card declined → "The payment did not go through. Please try again."; bank asks for authentication → checkout step with reason.
- Layer: backend entry + UI Logic integration.
- Blockers: Stripe test customer with saved payment method; `payment_intent.succeeded` webhook.
- Priority: P2

### Workflow: stripe-webhook-credit-grant

- Intent: paid packs turn into credits exactly once.
- Entry point(s): `server/src/features/entitlements/functions/stripe-webhook.ts`.
- Acceptance: signed real test-mode event → one funding lot + ledger entry; replay → no duplicate; bad signature → rejected.
- Layer: backend entry / provider adapter replay (captured Stripe test events).
- Real data needed: captured Stripe test-mode events.
- Priority: P0

### Workflow: billing-portal-manage

- Intent: manage payment methods/invoices ("Manage").
- Blockers: Stripe customer and portal config; ends at Stripe.
- Layer: black-box up to the Stripe portal URL.
- Priority: P2

### Workflow: pricing-overlay-and-checkout-route

- Intent: see plans and upgrade (pricing overlay, `/checkout`, `/upgradeSuccessful`).
- Layer: black-box E2E (web) up to Stripe.
- Blockers: pricing model about to change.
- Priority: P2 (unstable)

### Workflow: mobile-in-app-purchase-and-restore

- Intent: buy or restore on iOS/Android.
- Acceptance: web shows "Restore purchase is only available in the iOS mobile app" outside iOS; iOS sandbox purchase updates entitlements.
- Layer: backend entry with captured RevenueCat events; native gated device check.
- Blockers: App Store/Play sandbox, RevenueCat keys; not localhost.
- Priority: P2

### Workflow: onboarding-offer

- Intent: discounted first purchase (`entitlements/background/onboarding-offer.ts`).
- Blockers: Stripe coupon ids empty locally.
- Priority: P2 (unstable)

## self-hosting (client/src/features/self-hosting)

Surfaces: web `/admin` (`self-hosting/web/admin-page.tsx`) and `/auth/extension-pairing` (`self-hosting/web/extension-pairing-page.tsx`); extension options `#instances` "Memex servers" (`self-hosting/extension/backend-profiles-page.tsx`) and server-update notice; mobile welcome "Self-hosted instance" (`self-hosting/ui/mobile-instance-selection.tsx`).
Stability: unstable for performance presets and update overlay (`d46503bf1`, `52cf09eac` recent); stable for server profiles and pairing.

### Workflow: extension-add-self-hosted-server

- Intent: point the extension at a self-hosted Memex.
- Entry point(s): extension `options.html#instances` → "Self-hosted Memex address", "Add server", "Check", "Sign in", "Remove".
- Starting state: extension installed; the namespace backend's origin acts as the self-hosted server.
- Steps: enter the origin, Add server, Sign in, then Remove.
- Acceptance: server listed and survives reopening the options page; after Sign in the extension works against that origin (sidebar shows that account); Remove drops it.
- Cases: malformed address; unreachable origin → "The extension did not respond"; host permission denied → "Origin access was not granted".
- Layer: black-box E2E (extension).
- Blockers: Chrome's host-permission prompt cannot be clicked headlessly; needs a pre-granted permission policy in the harness.
- Priority: P1

### Workflow: extension-pairing-link

- Intent: connect the extension to an instance from a pairing link.
- Entry point(s): web `/auth/extension-pairing?...` → "Connect extension".
- Acceptance: "Connecting…" then success; extension profile added (visible in `#instances`).
- Cases: invalid/expired link → "This pairing link is invalid or expired"; no extension → "The Memex extension did not respond. Check that it is installed and enabled."
- Layer: black-box E2E (extension); no-extension case in web.
- Priority: P1

### Workflow: instance-admin-page

- Intent: an instance admin checks status, updates and backups.
- Entry point(s): web `/admin`.
- Starting state: user email in `MEMEX_ADMIN_EMAILS` of the namespace.
- Steps: open `/admin`, Refresh, Create backup, check updates.
- Acceptance: status shows "Operational"; non-admin is refused; backup appears in the list (file in the operations directory).
- Layer: black-box E2E (web).
- Blockers: update check needs the release channel (network); backups/performance need the operations runner in local mode (confirm with harness).
- Priority: P1 (status/access), P2 (updates, backups)

### Workflow: performance-preset

- Intent: apply a performance preset ("Performance preset", "Brief downtime").
- Blockers: operations runner applies and restarts services; would disturb a shared namespace.
- Layer: backend entry for validation; black-box only for "Fix the highlighted values before applying."
- Priority: P2 (unstable)

### Workflow: server-update-required-notice

- Intent: learn the server is too old for the extension.
- Acceptance: "Server update required" with the admin/non-admin variant text.
- Layer: UI Logic integration (needs a version mismatch).
- Priority: P2

### Workflow: server-update-overlay

- Intent: accept or skip an available server update ("Update now", "Continue without", "Auto updates").
- Blockers: release channel.
- Priority: P2 (unstable)

### Workflow: mobile-instance-selection

- Intent: use the mobile app with a self-hosted instance.
- Entry point(s): mobile welcome → "Self-hosted instance".
- Acceptance: WebView loads the instance; "return to default" goes back to hosted.
- Cases: invalid origin.
- Layer: black-box E2E (mobile runner).
- Blockers: simulator reaching the namespace origin.
- Priority: P2

## admin (client/src/features/admin)

Surfaces: none (folder holds only empty `background/`, `ui/`, `storage/`; removed in `67d6c7191`).
Stability: not-applicable (removed feature; the folder should be deleted, see open questions).

## website-session (client/src/features/website-session)

Surfaces: none directly (dashboard auth-redirect and tutorial-redirect markers).
Stability: not-applicable (internal session markers; covered by session-restore and sign-in redirect cases).

## connection (client/src/features/connection)

Stability: not-applicable (online listener service; covered by settings-save-failure).

## feature-flags (client/src/features/feature-flags)

Stability: not-applicable (hook only; behaviour covered by settings beta-feature-flags).

## permissions (client/src/features/permissions)

Surfaces: extension (host/scripting access checks used by onboarding and media transcription; options page permission prompt).
Stability: not-applicable (capability checks; covered by extension onboarding and self-hosted server scenarios).

## help (client/src/features/help)

Surfaces: account menu on web, extension sidebar and mobile (bottom sheet); extension `options.html#help`.

### Workflow: account-menu

- Intent: reach credits, settings, help, feedback, downloads and log out.
- Entry point(s): account menu button (desktop menu, 390 px bottom sheet).
- Acceptance: menu lists credits row, Settings, "Report Bugs & Features", Help, docs link, "Install Chrome extension", "Download for iOS/Android", Obsidian/Codex/Claude plugin links, Log out; each opens its view or a new tab with the expected URL. No mutation.
- Cases: support chat blocked → "support chat unavailable" notification (`help/ui/support-chat-unavailable-notification.tsx`).
- Layer: black-box E2E (web, mobile width).
- Real data needed: Featurebase (network) for embedded views.
- Priority: P1

### Workflow: help-center

- Intent: read help inside Memex ("Memex Help").
- Layer: black-box E2E (web) asserting the view opens; content is third party.
- Priority: P2

## tutorial (client/src/features/tutorial)

Stability: not-applicable (background helper that creates the anonymous tutorial session; covered by onboarding extension-tutorial-steps).

## demo-mode (client/src/features/demo-mode)

Surfaces: web `/landing-sidebar-demo`, `/landing-youtube-demo` (app-routes 1279–1286), landing conversion to sign-up.

### Workflow: landing-demo-try-and-convert

- Intent: try Memex on the landing demo without an account, then sign up.
- Acceptance: demo renders the demo owner's library in a session-only shadow store (no writes to the owner); conversion carries the handoff into sign-up.
- Layer: black-box E2E (web).
- Real data needed: demo owner account with real saved pages in the namespace.
- Blockers: demo owner id resolution per API URL (`resolveLandingDemoOwnerUserIdForApiUrl`) and its content locally.
- Priority: P2 (unstable)

## error-handling (client/src/features/error-handling)

Surfaces: Sentry plumbing; the user sees `core/ui/error-fallbacks.tsx` ("Something went wrong", "This page failed to load", "An unexpected error occurred.") and toasts at the place of change.

### Workflow: route-load-failure-fallback

- Intent: recover when a part of the app fails to load.
- Steps: block a lazy chunk request (offline) and open Settings.
- Acceptance: "This page failed to load" with a working retry after reconnect.
- Layer: black-box E2E (web) if the runner can block requests; else UI Logic integration.
- Priority: P2

## ui-theme (client/src/features/ui-theme)

Surfaces: "Theme preference" switch (Light/Dark/System theme) in the account menu, auth page, dashboard action bar, extension sidebar, content viewer.
Stability: stable.

### Workflow: theme-switch

- Intent: choose light, dark or system theme.
- Entry point(s): account menu theme switch; auth page; extension sidebar.
- Steps: pick Dark, reload; pick System with emulated `prefers-color-scheme` dark then light; pick Light.
- Acceptance: document switches theme immediately and keeps it after reload; System follows the emulated scheme live; localStorage `memex-ext-ui-theme` holds the choice (browser-session mutation: visible after reload).
- Cases: signed-out auth page; 390 px; extension sidebar on a real page.
- Layer: black-box E2E (web; extension P1).
- Priority: P1

## ui-environment (client/src/features/ui-environment)

Stability: not-applicable (host/device detection; covered by 390 px and mobile runs).

---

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

## Shared page objects and fixtures

Page objects (`testing/e2e/page-objects/`):

- `auth-page-object.ts`: mode switches, email/password/confirm fields, provider buttons, error text, forgot-password, recovery.
- `account-menu-page-object.ts`: desktop menu and phone bottom sheet (credits row, Settings, Help, Feedback, Log out, theme switch).
- `settings-page-object.ts`: category nav, settings search, one section helper per page (Appearance, Shortcuts, In-page UI with blocklist, AI, MCP, Integrations, Account delete dialog, Billing, Activity, Beta Features).
- `add-credits-page-object.ts`: pack list, confirm, checkout/waiting states.
- `get-started-page-object.ts`: questionnaire steps, Previous/Continue/Finish.
- `oauth-consent-page-object.ts`: Authorize connector / Cancel and error states.
- `admin-page-object.ts`, `extension-pairing-page-object.ts`.
- Extension: `extension-options-page-object.ts` (`#auth`, `#instances`, `#help`), `extension-sidebar-page-object.ts` (signed-in identity, trigger position, theme) shared with other areas.
- `theme-switch-page-object.ts` (Theme preference radio group).

Fixtures (`testing/e2e/fixtures.ts`):

- `createAccount({ email, password })` through Memex Auth (not through the UI) for scenarios that do not test sign-up; `signInAs(browser, account)` through the UI once per worker when the scenario is not about auth.
- `revokeSessions(userId)`, `mintCallbackTokenFor(userId)` for the callback regression.
- DB readers: `memex_auth.user/session`, `user_profiles.settings/onboarding_path`, `user_public_profiles`, `model_credit_*`, `mcp_oauth_*`, `user_content_entities` (post-action evidence only).
- `grantCreditPack(userId, planId)` (prerequisite lot for billing overview).
- `setOnboardingProgress(userId, progress)` for the resume overlay.
- `registerOAuthClient({ redirectUri })` via the server's registration endpoint and a local redirect listener.
- `adminEmails` in the namespace env; Stripe test keys loaded into the namespace (harness).
- Extension harness: built extension loaded in Chromium with host permissions pre-granted for the namespace origin.
- Browser offline toggle for failure cases, if `@e2e-dev/web` exposes it.

## Open questions for Oliver

1. `user-profile/ui/profile-edit-form` and `memex-handle-field` are not mounted anywhere, yet settings logic still has profile edit, avatar/banner upload and "fetch profile from X" methods. Is profile editing gone on purpose (delete the dead code later) or should it come back and be covered?
2. Signing out on the web app: should the extension sign out too, and the other way round? The test needs the intended contract.
3. Billing on self-hosted instances: Billing and Add Credits show whenever a user exists. Should a self-hosted instance show them (memory says self-hosted pays fetch)?
4. Stripe end to end: may the e2e harness run `stripe listen` with the test key in `server/.env.local` to complete a test-mode purchase, or keep completion at the backend-entry level with captured events?
5. `client/src/features/admin/` contains only empty folders; can it be removed so the coverage check stops expecting it?

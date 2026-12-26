# Coverage plan: Kindle import

Part of [Imports and social](imports-and-social.md).

## kindle-import (client/src/features/kindle-import)

Surfaces: web + extension Settings → Integrations → "Kindle" section ("Kindle highlights" sync button), only when the user has feature flag `kindleImport` (`settings/ui/pages/integrations.tsx:806`); dashboard action bar alerts and overlays ("Install Kindle importer", "Kindle import is starting", `dashboard/action-bar/integration-overlays.tsx`); extension content scripts on Amazon Kindle Notebook (`read.amazon.*/notebook`): sync button, login-complete overlay with "Sync frequency" and "Start first sync" (`kindle-import/ui/content-script/*`); background alarm `memex-kindle-import-sync` for periodic syncs.
Stability: stable in code; depends on Amazon's notebook DOM (`notebook-dom-parser.ts`) which changes without notice.

### Workflow: kindle-setup-without-extension

- Intent: a web user who clicks Kindle setup learns they need the extension.
- Entry point(s): `/settings` Integrations → Kindle → set-up button (`logic.syncOrSetUpKindleImport`).
- Starting state: signed-in user with `kindleImport` flag on (fixture writes the flag into `user_profiles.settings.featureFlags`), no extension.
- Acceptance: visible: dialog "Install the Memex extension" explains; closes. Persisted: none.
- Cases: flag off → no Kindle section.
- Layer: black-box E2E (web). Localhost black-box: yes.
- Real data needed: none.
- Priority: P2

### Workflow: kindle-first-sync

- Intent: connect the Amazon session and import all Kindle books, highlights and notes.
- Entry point(s): extension Settings → Kindle → set up → extension opens Kindle Notebook tab → login-complete overlay → "Sync frequency" → "Start first sync".
- Starting state: extension installed, `kindleImport` flag, a real Amazon account with Kindle highlights.
- Acceptance: visible: overlay progress, then books on the dashboard. Persisted: `content_entities` type `book` + annotations; `user_profiles.settings.kindleImport.config.lastSyncAt` set; alarm `memex-kindle-import-sync` exists with period `1440/syncsPerDay`.
- Layer: not black-box on localhost. Localhost black-box: no (Amazon sign-in, 2FA, bot checks). Use: (a) unit/replay on `notebook-dom-parser.ts` with real saved Kindle Notebook HTML captured from a real account; (b) background integration for `KindleImportBackgroundLogic` (`updateSettings`, `pause`, `resume`, alarm reconcile) with `setupBackgroundTestServices`.
- Real data needed: a captured real Kindle Notebook page (HTML) and Amazon book list response.
- Blockers: Amazon account for capture; captures contain personal reading data (store a non-political test account's captures only).
- Priority: P1 (feature-flagged)

### Workflow: kindle-sync-frequency-and-pause

- Intent: change how often Kindle syncs, pause and resume.
- Entry point(s): login-complete overlay "Update Syncing Frequency"; Settings Kindle section.
- Acceptance: persisted `settings.kindleImport.config.syncsPerDay` (normalized), status paused/active; alarm cleared on pause.
- Layer: background integration (needs extension alarms; Amazon page for the overlay). Localhost black-box: no.
- Priority: P2

### Workflow: kindle-sync-needs-attention

- Intent: user sees that Kindle sync needs a new Amazon sign-in.
- Entry point(s): dashboard action bar alert (`dashboard/action-bar/logic.ts:396` `getKindleImportAttention`).
- Starting state: fixture writes `settings.kindleImport` with `status:'error'` and an error message containing "login" (prerequisite, not the tested action).
- Acceptance: visible message "Kindle sync needs you to sign in to Amazon again before we can continue importing highlights."; dismiss hides it and stays dismissed after reload for the same alert key. Persisted: dismissal key (check where it is stored before writing the assertion).
- Cases: `status:'error'` without auth words → "unreachable" message; healthy status → no alert.
- Layer: black-box E2E (web). Localhost black-box: yes.
- Priority: P2

### Workflow: kindle-sync-left-out-highlights

- Intent: user sees that a Kindle sync did not save the highlights that have no matching book.
- Entry point(s): dashboard Integrations menu (`dashboard/utils/kindle-import-status.ts` `getKindleImportAttention`).
- Starting state: fixture writes `settings.kindleImport` with `status:'success'` and the message of the importer (prerequisite, not the tested action).
- Acceptance: visible: the message, no "Reconnect"; Dismiss hides it.
- Cases: the kept sync time, the next sync, a changed highlight and the stored settings → background integration (`kindle-import-background-logic-held-highlights.test.ts`).
- Layer: black-box E2E (web). Localhost black-box: yes.
- Priority: P2

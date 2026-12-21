# Coverage plan: AI chat, providers and agents

Area owner: mapping subagent, Dec 2026 test round. Scope: `agent-chat`,
`agent-runs`, `ai-chat`, `ai-runtime`, `prompt-templates`, `chatgpt-composer`,
`shared-composer`, `voice-input`, `external-agent-handoff`, `webmcp`,
`twitter-video-summary` (all under `client/src/features/`), plus the provider
runtime service `server/services/railway/provider-runtime` (connections,
subscription auth, credentials, keep-alive, executions) and the "provider
connection required" flow (`client/src/features/ai-runtime/ui/provider-connection-required.ts`).

Older notes: `testing/test-flows/02-ask-ai.md` (reference-addition and
reference-processing matrix). Its IDs `ASK-CHAT-*`, `ASK-REF-UI-*`,
`ASK-REF-PROC-*` are mapped below where they still apply. Its "fake
`streamChat` boundary" no longer exists: chat now goes through
`bgModules.aiExecutions.startExecution/streamExecution` to the provider
runtime (`client/src/features/ai-runtime/background/index.ts`,
`server/services/railway/provider-runtime/src/server.ts`).

## How the AI path works today (facts the tests depend on)

- Send: `agent-chat/ui/ai-chat-logic.ts` → `aiExecutions.startExecution` →
  provider runtime `POST /executions` → the runtime spawns a provider CLI as a
  child process (`codex`, `claude`, `grok`, `muse`, `kimi`, `qwen`; OpenRouter
  runs through the Codex CLI, `adapters/openrouter-codex-adapter.ts`) →
  NDJSON events on `GET /executions/:id/stream?after=<seq>` → UI timeline.
- Stop: `stopStream` → `aiExecutions.cancelExecution` → `POST /executions/:id/cancel`.
  Steering: `POST /executions/:id/steer`. Approvals:
  `POST /executions/:id/approvals/:approvalId/decision`.
- Persistence (all action-scoped by the new ids):
    - thread: `content_entities` row with `type = 'chatThread'` + `user_content_entities` link;
    - messages: `chat_thread_messages` (`thread_id, id, role, type, content, sequence, agent_run_id, visibility, is_draft`), written by RPC `persist_ai_runtime_chat_messages`;
    - run: `chat_thread_executions` (`thread_id, run_id, status, state`) and `ai_runtime_executions` (`status, input, result, error, connection_id, task_kind, completed_at`), events in `ai_runtime_events`;
    - references: `content_entities_relationships` from the thread to referenced content (`agent-chat/background/thread-persistence.ts`), unsaved pages saved through `save-content-entity`;
    - connections: `ai_runtime_connections` (`provider, auth_mode, status, credential_ciphertext, credential_hint, last_error, validated_at`); task model choices: `ai_runtime_task_preferences`;
    - OpenRouter key: settings (`bgModules.settings.saveOpenRouterApiKey/removeOpenRouterApiKey`);
    - prompt templates: `user_prompt_templates` (`id, user_id, data, deleted_at`), mirrored in IndexedDB `memex-prompt-templates`.
- Credits: Memex does not pay for chat models. A custom model needs the user's
  own subscription or OpenRouter key
  (`server/src/features/ai-billing/logic/provider-gateway-contract.ts`).
- The PGlite E2E app (`testing/e2e/pglite/start-app.ts`) has no provider
  runtime (`PROVIDER_RUNTIME_URL` = app origin) and rejects every outbound
  request (`External E2E request`). **No AI chat workflow can run there.** AI
  black-box scenarios need the native launcher stack
  (`server/launcher/services.mjs:738` starts `provider-runtime`) in an
  isolated namespace, with outbound network to the provider.
- Locally installed: `codex` (also bundled via `@openai/codex` in the runtime
  package) and `claude`; `grok`, `kimi`, `qwen` are not on this Mac.

## Live LLM strategy (real-data rule)

`testing/e2e/AGENTS.md` forbids provider replay and fabricated responses in
product E2E. The boilerplate (`docs/agents/testing.md`, "Rules") allows a fake
provider only in app business-logic integration tests and requires real
captures for provider adapter tests. Three layers, each with its tradeoff:

| Option                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | What it proves                                                                                 | Cost / risk                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. Live provider in black-box E2E. A real API key from an untracked local env file (proposal: `.env.e2e.local` → `E2E_OPENROUTER_API_KEY`, cheapest model; optional `E2E_ANTHROPIC_API_KEY`). The key is entered through the "Connect your AI provider" UI by a fixture-free test step or by a fixture when the connection is not under test.                                                                                                                                                        | The whole user path, real wire format, real persistence.                                       | Costs money per run, needs network, answer text is non-deterministic, provider outages fail the run (recorded as provider failure, never retried into green). Assert structure, not wording.                                             |
| B. Provider adapter replay (integration, no browser). Capture real NDJSON stdout of the Codex/Claude CLIs and real HTTP of the runtime control plane once, redact, replay into the real adapter (`adapters/*-adapter.ts`) and the real client service (`client/src/features/ai-runtime/services/index.ts`) with `client/src/features/core/tests/external-http-replay.ts`. CLI output needs a process-replay helper (the boilerplate says process replay follows the same rules; Memex has none yet). | Event normalisation, terminal events, auth-failure classification, cancel/steer request shape. | Needs one capture session per provider/CLI version; captures go stale when a CLI is upgraded (`package.json` pins `@openai/codex 0.159.0`, `@anthropic-ai/claude-code 2.1.220`).                                                         |
| C. Fake provider for app business logic (integration). A test-composition-root adapter that emits scripted `AiExecutionEvent`s, used to test thread persistence, reference resolution (`ASK-REF-PROC-*`), cancel/queue rules, error display.                                                                                                                                                                                                                                                         | Deterministic app rules: exact rows, ordering, reference identity, error states.               | Memex has no `FakeAIService` or test adapter registry hook; adding one touches the runtime's composition root (architecture change → Oliver decides). Its events are synthetic, so it may only assert app rules, never provider content. |

Recommendation: A for a small P0 smoke set (one Ask per surface, stop, error
when no provider), B for every provider adapter and the subscription token
refresh, C only if Oliver approves the composition-root hook; until then the
deterministic chat rules ride on A with structural assertions.

What is deterministic under A (assert exactly): new `chatThread` entity and
link; `chat_thread_messages` user row with the typed prompt text and
`sequence` order; one assistant row for the run with non-empty `content`;
`chat_thread_executions.status` and `ai_runtime_executions.status`
terminal value (`completed` / `cancelled` / `failed`); `ai_runtime_executions.input`
contains the submitted reference ids; `content_entities_relationships` thread
→ reference; visible thread title in history after reload. Not deterministic:
assistant wording, length, citations, timing, which tools the agent calls.
Allowed soft content check: the answer about a real page mentions a proper
noun taken from that page's real title (record as warning, not failure, if
the model paraphrases).

---

## agent-chat (client/src/features/agent-chat)

Surfaces: web (dashboard Ask mode, `features/dashboard/ui/routes/dashboard-route-layout.ts` 'ask' column; search page side column `features/search/ui/search-container`), extension (in-page sidebar `features/in-page-ui/ui/sidebar/logic.ts:1561` 'askAi', highlight tooltip "Ask AI" `features/in-page-ui/ui/highlighting-tooltip/index.tsx:501`), mobile (phone dashboard Ask, mobile sidebar runtime)
Stability: unstable in parts (chat renderer replacement planned — see memory "Agent chat T3-style replacement"; restyle 0460292cd; mobile model picker fix 23d7f962f). Core send/persist/history is stable enough to protect now.

### Workflow: ask-library-new-thread

- Intent: ask a question about my library and get an answer in a new chat.
- Entry point(s): web dashboard → "Ask mode" switch (`shared-composer/ui/ask-search-mode-switch.tsx:37`) → composer → "Send" (`agent-chat/ui/index.tsx:627`); mobile phone dashboard Ask.
- Starting state: signed-in user with a connected provider (fixture creates the `ai_runtime_connections` row through the runtime API with the real key from local env — the connection is not under test here) and 2–3 real saved pages (saved via fixture from real public URLs).
- Steps: switch to Ask, type a question naming a saved page's topic, Send, wait for the answer to finish (Stop button disappears).
- Acceptance: user bubble with the exact prompt, assistant bubble with non-empty text, thread appears in "History"; persisted: new `content_entities` (`type='chatThread'`) + `chat_thread_messages` user row (prompt text) and assistant row, `ai_runtime_executions.status='completed'` for the run id. Reload → thread reopens with both messages.
- Cases: main path + reload; empty prompt (Send disabled); very long prompt (boundary: accepted); missing session (signed out → sign-in screen, nothing persisted); offline at send (error shown at composer, no assistant row; back online → resend works).
- Layer: black-box E2E (web), plus mobile smoke.
- Real data needed: real public article URLs; live provider (OpenRouter key or Claude key); network; costs per run.
- Blockers: needs native launcher stack with provider-runtime (PGlite app has none); provider key in local env.
- Priority: P0
- Old ID: ASK-CHAT-01.

### Workflow: ask-about-current-page-in-extension

- Intent: ask about the page I am reading.
- Entry point(s): extension in-page sidebar → Ask AI tab (`in-page-ui/ui/sidebar/logic.ts:1561`); mobile in-app browser sidebar.
- Starting state: extension installed, signed in, provider connected; real public article open in a tab (not yet saved).
- Steps: open sidebar, Ask, type "Summarise this page", Send.
- Acceptance: page reference chip visible in the sent message; answer streams; persisted: page saved through `save-content-entity` (new `content_entities` row for the URL if it was unsaved), thread → page relationship in `content_entities_relationships`, `ai_runtime_executions.input` names that content id.
- Cases: unsaved page (gets saved), already saved page (no duplicate entity), YouTube page (transcript reference, `agent-chat/utils/get-youtube-transcript-sections.ts`), page whose processing is still running (UI shows "preparing reference" state from `prepareProviderRuntimeReferences`, `agent-chat/background/index.ts:140`).
- Layer: black-box E2E (extension). Reference resolution exactness (ASK-REF-PROC-01/02/03) → UI Logic integration (option C) when approved.
- Real data needed: real article URL, real YouTube video with captions; live provider.
- Blockers: headless extension harness; provider key; YouTube transcript fetch needs network.
- Priority: P0

### Workflow: ask-about-selection

- Intent: ask about a passage I highlighted.
- Entry point(s): extension highlight tooltip "Ask AI" (`in-page-ui/ui/highlighting-tooltip/logic.ts:2774`); page helper bridge `askAi` (`in-page-ui/page-helper/bridge.ts:362`).
- Starting state: extension, signed in, provider connected, real article open.
- Steps: select a sentence, click "Ask AI", type a question, Send.
- Acceptance: selection reference chip with the selected text in the composer before send; persisted: selector/annotation entity for the passage (`thread-persistence.ts:195 upsertSummarySelector`) related to the thread; execution input carries the selector id. Answer non-empty.
- Cases: add the same selection twice (no duplicate chip); remove chip before send (not in request); two selections in one message.
- Layer: black-box E2E (extension) — reference chip and persisted selector are deterministic; answer live.
- Real data needed: real article text; live provider.
- Blockers: as above.
- Priority: P0
- Old ID: ASK-REF-UI-02.

### Workflow: add-reference-from-search-result

- Intent: send a search result into the chat.
- Entry point(s): web result card action "Ask AI" (`search/ui/result-cards/index.tsx:2805`, action id `askAi`, hotkey from `getConfiguredActionHotkey('askAi')`).
- Starting state: saved real pages that match a search query.
- Steps: search, open result actions, "Ask AI"; composer opens with chip; Send.
- Acceptance: chip shows the result title; persisted relationship thread → that content id; no new duplicate `content_entities`.
- Cases: two results added (two chips); same result twice (one chip); hotkey path.
- Layer: black-box E2E (web). The pre-send part (chip present, removable) needs no provider and can run first.
- Real data needed: real saved pages; live provider for the send.
- Blockers: provider for the send half only.
- Priority: P0
- Old ID: ASK-REF-UI-03.

### Workflow: add-reference-from-composer-picker

- Intent: mention a saved item or tag while writing.
- Entry point(s): composer "Add reference" (`agent-chat/ui/index.tsx:370`) → search popover (`insertReference`, `logic.ts:6505`); tag picker (`handleTagSelect`).
- Starting state: real saved pages and a tag.
- Steps: Add reference → search → pick item; pick a tag; edit the prompt text around the chips.
- Acceptance: chips persist while editing; after Send the references are on the user message after reload (`getThreadReferences`).
- Cases: page, tag, note reference; remove chip; reference counter (`ui/reference-counters-logic.ts`).
- Layer: black-box E2E (web).
- Real data needed: real pages; live provider for send.
- Blockers: provider.
- Priority: P1
- Old ID: ASK-REF-UI-01.

### Workflow: continue-and-reopen-thread

- Intent: follow up in an existing chat, also after reopening it later.
- Entry point(s): "History" button (`index.tsx:1961`) → thread list (`Tree aria-label="Chats"`, `index.tsx:3097`) → open → composer.
- Starting state: an existing thread created by an earlier step in the same scenario (setup must not create the outcome; a fixture-made thread is acceptable only when reopening is the thing under test and its messages come from a real earlier run in the same namespace).
- Steps: open thread, send follow-up, reload, reopen.
- Acceptance: old messages remain above, new pair appended; persisted: new rows share `thread_id`, `sequence` increases, same `ai_runtime_sessions` session (native resume) — or, for legacy threads without a session binding, the README's rule: history readable, continuing blocked with a visible "start a new chat" message.
- Cases: follow-up; legacy thread (no session binding) → refused with message; provider switched between turns.
- Layer: black-box E2E (web); legacy-thread refusal → backend entry test (needs a real legacy row).
- Real data needed: live provider.
- Blockers: provider; legacy row needs a real old thread shape (read from Oliver's prod account by the coordinator, copied locally).
- Priority: P0
- Old ID: ASK-CHAT-02.

### Workflow: thread-history-search-and-delete

- Intent: find an old chat and delete chats I no longer want.
- Entry point(s): History sidebar: search field (`setThreadHistorySearchQuery`), sections (`toggleThreadHistorySection`), sidebar lock/overlay (`lockThreadHistorySidebar`), delete (`deleteThread`, `logic.ts:3938`).
- Starting state: several threads from real runs.
- Steps: search by a word from a thread; delete a thread; reload.
- Acceptance: filtered list; deleted thread gone after reload; persisted: thread entity soft-deleted/removed and its `chat_thread_messages` no longer returned; search uses Qdrant chat index (dd3dfc8ee) → new thread findable after indexing (`chat_thread_indexing_queue` drained).
- Cases: no match → empty state; delete the open thread → composer resets to new chat.
- Layer: black-box E2E (web).
- Real data needed: threads from live runs.
- Blockers: Qdrant + indexing worker in the namespace.
- Priority: P1

### Workflow: new-chat

- Intent: start over.
- Entry point(s): "New Chat" (`index.tsx:1977`, `createNewThreadWithConfirmation`).
- Starting state: open thread with a draft in the composer.
- Steps: New Chat → confirm dialog when a draft would be lost.
- Acceptance: empty timeline, previous thread still in History; no new `chatThread` row until first send.
- Cases: with draft (confirmation), without draft (immediate), disabled while streaming (`getIsNewThreadDisabledFor`).
- Layer: black-box E2E (web). No provider needed for the draft case.
- Real data needed: none beyond account.
- Blockers: none.
- Priority: P1

### Workflow: stop-generating

- Intent: stop a long answer.
- Entry point(s): "Stop generating" (`index.tsx:601`, `stopStream` `logic.ts:7234`).
- Starting state: provider connected.
- Steps: ask for a long answer, click Stop while streaming.
- Acceptance: streaming stops, partial answer stays visible, composer usable; persisted: `ai_runtime_executions.status='cancelled'` (or provider's cooperative-cancel terminal state) for that run, `chat_thread_executions.status` terminal, no second assistant row after reload.
- Cases: stop then send again in same thread; provider with `cancellationMode='unsupported'` shows the product's message.
- Layer: black-box E2E (web) for the main path; cancel semantics per provider → provider adapter replay.
- Real data needed: live provider.
- Blockers: timing: needs a prompt that reliably streams long enough (ask for a 1,000-word essay on a neutral topic).
- Priority: P0

### Workflow: queue-and-steer-follow-up

- Intent: type a follow-up while the agent is still working.
- Entry point(s): composer while streaming → queued list ("Queued follow-up messages", `index.tsx:650`), reorder ("Reorder queued message"), steer (`steerQueuedFollowUpMessage`).
- Starting state: streaming run.
- Acceptance: queued items visible; after the run the queued message sends as next turn (new user row); steering sends `POST /executions/:id/steer`.
- Cases: reorder two; steer on a provider without `supportsSteering` → error at the queued item (`handleQueuedFollowUpSteeringError`).
- Layer: UI Logic integration (timing race; black-box only for "queued then sent").
- Real data needed: live provider for E2E part.
- Blockers: timing sensitivity.
- Priority: P2

### Workflow: edit-and-resend-message

- Intent: fix my question and rerun.
- Entry point(s): "Edit message" (`index.tsx:2808`), `setEditMode`/`cancelMessageEdit`.
- Acceptance: edited text replaces the user message; new run; persisted: user row content updated or a new branch row (confirm product rule), new execution id.
- Cases: cancel edit (no change); empty edit (blocked).
- Layer: black-box E2E (web).
- Real data needed: live provider.
- Blockers: product rule for history after edit unclear (question below).
- Priority: P1

### Workflow: use-an-answer

- Intent: keep or reuse an answer.
- Entry point(s): copy menu (`setCopyMenuOpen`, `copyMessage`), "create note from message" (`createNoteFromMessage`, `logic.ts:4036`), open response note (`openResponseNote`), tag message (`setTagPickerOpen`).
- Acceptance: clipboard has the markdown text; note created — persisted annotation/note entity linked to the thread; tag applied persisted.
- Cases: copy as markdown vs plain (menu options).
- Layer: black-box E2E (web).
- Real data needed: an answer from a live run.
- Blockers: clipboard permission in headless browser.
- Priority: P2

### Workflow: share-thread

- Intent: send a chat to someone.
- Entry point(s): "Share thread" (`index.tsx:1993`, `createSharedThreadLink` `logic.ts:1175`, `search.ensureSharedLibraryEntryLink`).
- Acceptance: link shown/copied; opening it signed out shows the thread read-only (`features/sharing/ui/shared-resource-page.tsx`); persisted `shared_resources` + grant row for the thread.
- Cases: open link signed out; revoke (if offered) → link refused.
- Layer: black-box E2E (web) — overlaps the sharing area; keep only the chat-specific entry here.
- Real data needed: thread from a live run.
- Blockers: provider (for the thread).
- Priority: P1

### Workflow: approve-or-reject-agent-action

- Intent: decide on an action the agent asks permission for.
- Entry point(s): approval card in the run activity (`ui/timeline/agent-run-activity.tsx`, `approveSelectedAgentActions`, `rejectAgentApproval`, `toggleAgentApprovalAction`).
- Acceptance: approved action runs and the run continues; rejected → run ends or continues without it; persisted `ai_runtime_approvals` decision row.
- Layer: provider adapter replay (approval events are provider-specific: `approvalMode` native_resume/live_process) + black-box only if a provider asks reliably.
- Real data needed: real captured approval event per provider.
- Blockers: provider tools that run on the runtime server are turned off (1772fa7e3); which prompts still trigger approvals is unclear.
- Priority: P2

### Workflow: chat-error-states

- Intent: understand why an answer failed and recover.
- Entry point(s): send error banner + "Dismiss error" (`index.tsx:1663`, `dismissSendMessageError`); reconnect action (`requestProviderReconnect`, `logic.ts:5298`); insufficient-credits actions (`requestUpgradeForInsufficientCredits`, `requestProviderForInsufficientCredits`).
- Starting state per case: (a) no connected provider; (b) connection with a revoked/invalid real key (a real key that was revoked, or a syntactically valid wrong key); (c) connection marked `reauthentication_required` by fixture (state, not the action under test); (d) offline; (e) OpenRouter key without credit ("your openrouter key is out of credits", `logic.ts:5326`).
- Acceptance: (a) "Connect your AI provider" overlay instead of a send, nothing persisted; (b) error at the composer, `ai_runtime_executions.status='failed'` with `error`, `ai_runtime_connections.status` updated to `invalid`/`reauthentication_required`; (c) reconnect overlay `ai-provider-connection-required` in `connection-failed` mode; (d) error + recovery after `goOnline()`; (e) out-of-credit message with "use another provider".
- Layer: black-box E2E (web) for a, b, d; c and e via fixture state + E2E; classification of provider error text → provider adapter replay of real error captures.
- Real data needed: a real wrong key's real provider error response; OpenRouter account with zero balance (real) for (e).
- Blockers: (e) needs a real zero-balance OpenRouter key.
- Priority: P0 (a, b, d), P1 (c, e)
- Old ID: ASK-CHAT-03.

### Workflow: choose-model-and-thinking-level

- Intent: pick which model answers and how hard it thinks.
- Entry point(s): model button in composer (`index.tsx:473`, `model-controls.tsx`, `model-picker-overlay.tsx`): search (`setModelSearchQuery`), "free only" (`setShowOnlyFreeModels`), select (`setSelectedModelId` `logic.ts:5756`), thinking level (`setSelectedThinkingLevel`), add/remove favourites (`addSelectedModel`/`removeSelectedModel`).
- Starting state: provider connected (model list comes from `GET /connections/:id/models`, OpenRouter list from `settings.fetchOpenRouterModels`).
- Acceptance: chosen model label shows on the button; next execution uses it — persisted `ai_runtime_executions.input` model id and settings `selectedModelId`; survives reload.
- Cases: provider default model (`__provider_account_default__`); OpenRouter model without a key → model access setup opens instead (`logic.ts:5812`); mobile picker stays open while selecting (regression 23d7f962f, mobile).
- Layer: black-box E2E (web + mobile regression).
- Real data needed: real provider model catalog (live).
- Blockers: provider key.
- Priority: P1

### Workflow: manage-openrouter-key-in-chat

- Intent: use my OpenRouter key for chat models.
- Entry point(s): model access setup in the picker (`setOpenRouterKeyDraft`, `saveOpenRouterKeyAndLoadModels` `logic.ts:5395`, `removeOpenRouterKey`).
- Acceptance: valid key → model list loads, key status valid; persisted in settings (key hint only, never the raw key visible after reload); remove → models gone.
- Cases: empty key (button disabled); invalid key → error at the field; valid key.
- Layer: black-box E2E (web).
- Real data needed: real OpenRouter key (local env), real invalid-key response.
- Blockers: key.
- Priority: P1

---

## ai-runtime (client/src/features/ai-runtime) + provider connection gate (agent-chat/ui/provider-connection-gate) + settings AI page

Surfaces: web (Settings → AI `features/settings/ui/pages/ai.tsx`; Ask overlay "Connect your AI provider" `agent-chat/ui/provider-connection-gate/index.tsx:503`), extension (same overlay in sidebar), mobile (phone sheet from Ask, 750d34fda)
Stability: unstable in details (connector modal rebuilt d4df64e01, phone sheet 750d34fda, uncommitted changes in `provider-connection-required.ts` and runtime auth files right now); API-key connect and delete are stable.

### Workflow: connect-provider-with-api-key

- Intent: let Memex use my own API key.
- Entry point(s): overlay "Connect your AI provider" → "Available AI providers" list (`index.tsx:314`) → provider → "<Provider> API key" field (`index.tsx:251/421`) → Enter/Connect (`connectApiKey`, `logic.ts:180`); Settings → AI → "Your AI subscriptions and API keys" (`ai.tsx:173`).
- Starting state: signed-in user with no connections.
- Steps: open Ask, send → overlay appears; choose OpenRouter (or Claude), paste key, connect.
- Acceptance: overlay closes, provider listed as connected in Settings; persisted `ai_runtime_connections` row (`provider`, `auth_mode='api_key'`, `status='connected'`, `credential_hint` set, `credential_ciphertext` not equal to the key; `GET /connections` never returns the raw key). OpenRouter goes to settings key instead (`saveOpenRouterApiKey`).
- Cases: empty key (blocked, `logic.ts:185`); wrong key → visible error, no `connected` row; valid key; "Choose another AI provider" back navigation.
- Layer: black-box E2E (web); credential encryption → backend entry test in provider-runtime (`security/encryption.ts`, `auth/api-key-credential.ts`).
- Real data needed: real API key + real invalid-key response; network.
- Blockers: key.
- Priority: P0

### Workflow: connect-provider-with-subscription

- Intent: use my Claude / ChatGPT subscription.
- Entry point(s): overlay → provider → subscription → sign-in (`ai-runtime/ui/subscription-login.tsx`, "Claude authorization code" field; "<Provider> temporary login code"); `startSubscription` → ceremony stream → `submitSubscriptionCode`; cancel (`cancelSubscription`).
- Starting state: no connections.
- Acceptance (automatable part): ceremony starts, login URL/temporary code shown, cancel returns to provider list and leaves no `connected` row. Completion (real OAuth at claude.ai / chatgpt.com) is not automatable.
- Cases: start + cancel; wrong authorization code → error from runtime; login capacity reached (`auth/login-capacity.ts`) → visible message.
- Layer: black-box E2E (web) up to the external login; completion → manual check by Oliver; login bridges (`auth/claude-login-bridge.ts`, `chatgpt-login-bridge.ts`) → provider adapter replay with real captured ceremony output.
- Real data needed: real ceremony output from the CLIs (captured once).
- Blockers: OAuth needs a human and real accounts; CLIs must be installed in the namespace runtime.
- Priority: P1

### Workflow: reconnect-after-auth-failure

- Intent: fix a provider that stopped working.
- Entry point(s): chat error → reconnect (`requestProviderReconnect`); overlay `ai-provider-connection-required` mode `connection-failed`; auto-tagging also opens it (`features/auto-tagging/ui/logic.ts`).
- Starting state: connection with `status='reauthentication_required'` (fixture state).
- Acceptance: overlay names the provider; after reconnecting with a valid key the chat retries/refreshes (`handleProviderReconnected`) and the row is `connected`.
- Layer: black-box E2E (web).
- Real data needed: real key.
- Blockers: key.
- Priority: P1

### Workflow: manage-connections-in-settings

- Intent: see, validate and remove my AI connections.
- Entry point(s): Settings → AI (`settings/ui/logic.ts:859` delete, `:893` validate).
- Acceptance: delete → row gone from list and `ai_runtime_connections` (or `revoked`); validate → status/`validated_at` updated, failure shows `last_error`.
- Cases: delete the connection the chat uses → next send shows connect overlay.
- Layer: black-box E2E (web).
- Real data needed: real key.
- Blockers: key.
- Priority: P1

### Workflow: choose-model-per-task

- Intent: pick which connection/model runs each AI task (chat, auto-tagging, …).
- Entry point(s): Settings → AI → "Model Choices" (`ai.tsx:319`, per-task select `ai.tsx:575`, `updateTaskPreference` `settings/ui/logic.ts:927`); "Master prompt" (`ai.tsx:673`).
- Acceptance: choice persisted in `ai_runtime_task_preferences` (`task_kind, connection_id, model_id`) and shown after reload; master prompt persisted in settings and present in the next execution `input`.
- Layer: black-box E2E (web).
- Real data needed: connected provider (live catalog).
- Blockers: key.
- Priority: P1

## provider-runtime (server/services/railway/provider-runtime)

Surfaces: none directly (HTTP control plane used by the app)
Stability: unstable (uncommitted work right now in `auth/subscription-*`, `execution-coordinator.ts`, `server.ts`, new migration `20261208000000_claim_ai_runtime_subscription_refresh.sql`). Not a `client/src/features` folder, so it has no manifest entry; listed for the integration layer.

### Workflow: execution-lifecycle-and-stream

- Intent (system): run a turn, stream events, resume a stream, cancel, steer.
- Entry point(s): `POST /executions`, `GET /executions/:id/stream?after=`, `/cancel`, `/steer`, `/approvals/:id/decision` (`src/server.ts:1035–1144`).
- Acceptance: contiguous event sequence with one terminal event; resume with `after=n` returns only later events; cancel → terminal `cancelled`; rows in `ai_runtime_executions`, `ai_runtime_events`, session checkpoint in `ai_runtime_session_checkpoints`; `persist_ai_runtime_chat_messages` writes chat rows.
- Layer: provider adapter replay (real CLI captures per provider) + backend entry against local Postgres.
- Real data needed: captured NDJSON from `codex` and `claude` CLIs.
- Blockers: no process-replay helper yet.
- Priority: P0

### Workflow: subscription-token-refresh-and-keep-alive

- Intent (system): keep subscription logins alive and mark revoked ones.
- Entry point(s): `auth/subscription-token-refresh.ts` (Claude token URL `https://platform.claude.com/v1/oauth/token`), `auth/subscription-keep-alive-logic.ts` (daily sweep, Claude + Codex only, refresh after 20 h), `claim_ai_runtime_subscription_refresh` single-flight lease.
- Acceptance: refresh writes a new credential version; two concurrent refreshes → one claims, the other waits/reuses (lease 5–300 s); revoked refresh token → `status='reauthentication_required'` and the app shows reconnect.
- Layer: provider adapter replay (real redacted token responses incl. `invalid_grant`) + backend entry for the SQL claim on local Postgres.
- Real data needed: real captured token-endpoint responses (redacted).
- Blockers: capturing a real refresh needs a real subscription login once.
- Priority: P1

### Workflow: control-plane-access

- Intent (system): refuse other users and other origins.
- Entry point(s): all routes; internal token, CORS (`PROVIDER_RUNTIME_ALLOWED_ORIGIN`, `MEMEX_CORS_ALLOWED_ORIGINS`).
- Acceptance: user B cannot read/cancel user A's execution or connection (404/403); disallowed origin refused; raw key never in responses or `ai_runtime_raw_events` (`security/raw-event-redaction.ts`).
- Layer: backend entry.
- Real data needed: none external.
- Blockers: none.
- Priority: P0

## prompt-templates (client/src/features/prompt-templates)

Surfaces: web, extension, mobile — inside the Ask composer (`agent-chat/ui/index.tsx` imports `prompt-templates/ui`)
Stability: stable logic; UI restyled with Ask (0460292cd).

### Workflow: prompt-templates-crud

- Intent: save prompts I reuse, edit, reorder, favourite and delete them.
- Entry point(s): templates list in Ask (`prompt-templates/ui/index.tsx`): add (`addTemplateAndOpenEditor`), edit + save (`saveEditingTemplate`), emoji icon, favourite (`toggleTemplateFavorite`), drag reorder (`handleTemplateDragStart`), search (`setTemplateSearchQuery`), delete (`deleteTemplate`).
- Starting state: new account (defaults from `prompt-templates/storage/constants.ts`: "Summarize page", "Brainstorm follow-ups", "Extract facts", …).
- Acceptance: defaults visible on first open; created template visible and persisted as a `user_prompt_templates` row (`data.title`, `data.promptText`); edit updates `updated_at`/data; delete sets `deleted_at`; order and favourite survive reload and show on a second device/surface (extension after web).
- Cases: empty title/text (blocked or defaulted — confirm); search no match; reorder first↔last; offline edit then online sync (IndexedDB mirror `memex-prompt-templates`).
- Layer: black-box E2E (web); cross-surface sync (web → extension) E2E extension.
- Real data needed: none (user-typed text is user input, not content expectations).
- Blockers: none — runs without a provider. Good first scenario.
- Priority: P1

### Workflow: apply-prompt-template

- Intent: run a saved prompt.
- Entry point(s): click template → `applyPromptTemplate` (`agent-chat/ui/ai-chat-logic.ts:6321`) / `appendPromptToActiveEditor`.
- Acceptance: composer filled with the template text (and mentions it contains, `addMention`); with the template's `model` set, model switches; after Send the user row content equals the template text.
- Layer: black-box E2E (web); fill-in part needs no provider.
- Real data needed: live provider only for the send.
- Priority: P1

## shared-composer (client/src/features/shared-composer)

Surfaces: web dashboard, mobile phone dashboard (unified ask/search surface)
Stability: unstable (mobile keyboard/navigation-bar fixes 6dfcdf5a6, 63c9439a3, 2234abb99)

### Workflow: switch-ask-and-search

- Intent: move between searching and asking from one box.
- Entry point(s): "Search mode" / "Ask mode" toggle (`ui/ask-search-mode-switch.tsx:37`).
- Acceptance: mode switches; typed text carries over (confirm rule); route reflects mode after reload (`dashboard-route-layout.ts` `askSearchMode`).
- Cases: keyboard toggle; mobile 390 px keeps top bar above keyboard (regression 6dfcdf5a6) — mobile E2E.
- Layer: black-box E2E (web + mobile).
- Real data needed: none.
- Blockers: none.
- Priority: P1

## voice-input (client/src/features/voice-input)

Surfaces: web/extension/mobile — chat composer voice footer (`agent-chat/ui/composer-voice-footer.tsx`), annotation editor (`ui/annotation-voice-input.tsx`)
Stability: stable

### Workflow: dictate-into-composer-or-note

- Intent: speak instead of typing.
- Entry point(s): recording trigger (`ui/recording-trigger.tsx`) → stop → `mediaTranscription.processVoiceInput` (`ui/editor-voice-input/logic.ts:~220`), states `transcribing` / `transcribing-and-cleaning`.
- Acceptance: transcribed text inserted at the cursor; nothing persisted until the user saves/sends.
- Cases: microphone permission denied → visible message; empty recording; transcription failure → error at the editor.
- Layer: black-box E2E with Chromium `--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=<real public-domain speech wav>`; expected text from the recording's real transcript.
- Real data needed: real public-domain speech clip (e.g. LibriVox) and its published text; transcription runtime.
- Blockers: is a transcription runtime available locally (`MEMEX_TRANSCRIPTION_RUNTIME_URL`) and does it cost credits? Fuzzy match needed (ASR wording).
- Priority: P2

## external-agent-handoff (client/src/features/external-agent-handoff)

Surfaces: web (search container handoff `search/ui/search-container/logic.ts:3818`; agent plugin setup modal `ui/agent-plugin-setup`), extension
Stability: unstable (modal rebuilt d4df64e01, phone sheet 750d34fda)

### Workflow: hand-off-ask-to-external-agent

- Intent: continue my question in ChatGPT / Claude / Codex / Grok.
- Entry point(s): handoff action in search/Ask → `buildExternalAgentLaunchUrl` (`logic.ts`), e.g. `https://chatgpt.com/?q=<prompt>`.
- Acceptance: a new tab opens with the expected host and the prompt (built by `buildMemexAskHandoffPrompt`) in the query; preference remembered.
- Layer: black-box E2E (web) asserting the opened URL only (do not load the third-party page).
- Real data needed: none.
- Blockers: none.
- Priority: P2

### Workflow: set-up-agent-plugin

- Intent: connect an outside agent to my Memex.
- Entry point(s): agent plugin setup modal ("Back", "Close"; `ui/agent-plugin-setup/logic.ts` — runs an install execution via `aiExecutions.startExecution` and launch URLs).
- Acceptance: steps render per provider; install prompt URL correct; persisted connection/settings refresh.
- Layer: black-box E2E (web) for the modal navigation; the install execution needs a live provider.
- Blockers: overlaps the MCP area (Settings → MCP); coordinate ownership.
- Priority: P2

## webmcp (client/src/features/webmcp)

Surfaces: extension content script (site tools `memex_get_current_content`, `memex_save_current_page`, `memex_get_current_transcript`, `memex_highlight_passages`; `services/native-tool-registration.ts`)
Stability: stable (no changes since the rename)

### Workflow: browser-agent-uses-memex-site-tools

- Intent: a browser AI agent calls Memex tools on the current page.
- Acceptance: tools registered on a real page; `memex_save_current_page` saves it (new `content_entities` row); `memex_highlight_passages` creates highlights.
- Layer: extension integration test (content script logic against a real page) — black-box needs Chrome's WebMCP (`navigator.modelContext`) which headless Chromium may not expose.
- Real data needed: real article page, real YouTube page for transcript.
- Blockers: WebMCP availability in the test Chromium.
- Priority: P2

## twitter-video-summary (client/src/features/twitter-video-summary)

Surfaces: extension on x.com (Memex button beside the video play button, `content-script/index.ts`)
Stability: unstable (button placement fixes ca17648f8, 6a86f1383)

### Workflow: summarise-x-video

- Intent: get a transcript/summary of a video in an X post.
- Acceptance: Memex button appears next to play; "transcript" action saves the post and shows the transcript (`media-transcription`), timestamp selector notes.
- Layer: black-box E2E (extension) on a real public X post with video.
- Real data needed: real public X video post; transcription runtime.
- Blockers: x.com blocks logged-out/headless viewing often; X account in the test browser not allowed to be Oliver's; transcription cost.
- Priority: P2

## chatgpt-composer (client/src/features/chatgpt-composer)

Surfaces: Memex UI embedded as a ChatGPT app (iframe; `services/index.ts` posts to `window.parent`)
Stability: stable

### Workflow: add-memex-item-to-chatgpt-composer

- Intent: from Memex inside ChatGPT, put an item into ChatGPT's composer.
- Entry point(s): result card action when `chatgptComposer.isAvailable()` (`search/ui/result-cards/logic-state.ts:82`).
- Acceptance: message posted to parent with the item's text/transcript/summary; timeout message "The composer did not respond. Reopen Memex and try again."
- Layer: unit/integration of the postMessage protocol only; black-box needs the real ChatGPT host (not on localhost, and a fabricated host page is forbidden for E2E).
- Blockers: ChatGPT apps host.
- Priority: P2

## ai-chat (client/src/features/ai-chat)

Stability: not-applicable (internal: model catalog storage/service, model search, provider display, markdown utils; exercised through `choose-model-and-thinking-level` and the chat timeline).

## agent-runs (client/src/features/agent-runs)

Stability: not-applicable (one constant: `MEMEX_AI_CHAT_BEHAVIOR_INSTRUCTIONS`, sent with executions; its effect is LLM behaviour, not assertable).

---

## black-box-coverage.json fragment

```json
{
    "features": {
        "agent-chat": {
            "workflows": {
                "ask-library-new-thread": { "status": "planned" },
                "ask-about-current-page-in-extension": { "status": "planned" },
                "ask-about-selection": { "status": "planned" },
                "add-reference-from-search-result": { "status": "planned" },
                "add-reference-from-composer-picker": { "status": "planned" },
                "continue-and-reopen-thread": { "status": "planned" },
                "thread-history-search-and-delete": { "status": "planned" },
                "new-chat": { "status": "planned" },
                "stop-generating": { "status": "planned" },
                "chat-error-states": { "status": "planned" },
                "choose-model-and-thinking-level": { "status": "planned" },
                "manage-openrouter-key-in-chat": { "status": "planned" },
                "edit-and-resend-message": { "status": "planned" },
                "share-thread": { "status": "planned" },
                "use-an-answer": { "status": "planned" },
                "queue-and-steer-follow-up": {
                    "status": "unstable",
                    "note": "Timing race; UI Logic integration test instead of black box."
                },
                "approve-or-reject-agent-action": {
                    "status": "unstable",
                    "note": "Depends on provider approval events; runtime-side tools are off."
                }
            }
        },
        "ai-runtime": {
            "workflows": {
                "connect-provider-with-api-key": { "status": "planned" },
                "connect-provider-with-subscription": {
                    "status": "planned",
                    "note": "Automatable up to the external OAuth login; completion is manual."
                },
                "reconnect-after-auth-failure": { "status": "planned" },
                "manage-connections-in-settings": { "status": "planned" },
                "choose-model-per-task": { "status": "planned" }
            }
        },
        "prompt-templates": {
            "workflows": {
                "prompt-templates-crud": { "status": "planned" },
                "apply-prompt-template": { "status": "planned" }
            }
        },
        "shared-composer": {
            "workflows": {
                "switch-ask-and-search": { "status": "planned" }
            }
        },
        "voice-input": {
            "workflows": {
                "dictate-into-composer-or-note": { "status": "planned" }
            }
        },
        "external-agent-handoff": {
            "workflows": {
                "hand-off-ask-to-external-agent": { "status": "planned" },
                "set-up-agent-plugin": {
                    "status": "unstable",
                    "note": "Modal rebuilt Nov 2026; overlaps the MCP settings area."
                }
            }
        },
        "webmcp": {
            "workflows": {
                "browser-agent-uses-memex-site-tools": {
                    "status": "unstable",
                    "note": "Needs WebMCP (navigator.modelContext) in the test Chromium; extension integration test until then."
                }
            }
        },
        "twitter-video-summary": {
            "status": "unstable",
            "note": "Button placement still changing; x.com blocks headless logged-out viewing."
        },
        "chatgpt-composer": {
            "status": "not-applicable",
            "reason": "Only runs inside the ChatGPT apps host iframe; protocol covered by an integration test."
        },
        "ai-chat": {
            "status": "not-applicable",
            "reason": "Internal model catalog and formatting utilities, exercised through agent-chat workflows."
        },
        "agent-runs": {
            "status": "not-applicable",
            "reason": "Single behaviour-instructions constant sent to the provider; effect is model behaviour."
        }
    }
}
```

## Shared page objects and fixtures needed

Page objects (`testing/e2e/page-objects/`):

- `ask-chat-page-object.ts` — composer (Send, Stop generating, Add reference, model button, Dismiss error), timeline (user/assistant messages, Edit message, copy menu), History (`Tree` "Chats", search, delete), New Chat, Share thread, queued messages.
- `model-picker-page-object.ts` — search, free-only toggle, model options, thinking level, OpenRouter key field.
- `provider-connection-page-object.ts` — "Connect your AI provider" overlay, "Available AI providers", "<Provider> API key", "Choose another AI provider", subscription login code fields.
- `settings-ai-page-object.ts` — "Your AI subscriptions and API keys", "Model Choices", per-task model selects, "Master prompt".
- `prompt-templates-page-object.ts` — list, add, editor, favourite, drag handle, search, delete.
- `dashboard-shell-page-object.ts` — "Search mode" / "Ask mode" switch (shared with search area).
- Extension: `extension-sidebar-page-object.ts` (Ask tab), `highlight-tooltip-page-object.ts` ("Ask AI") — shared with the extension/annotations areas.

Fixtures (`testing/e2e/fixtures.ts`):

- `withNativeAiStack()` — namespace with provider-runtime (not the PGlite app) and outbound network allowed to the provider.
- `connectProviderFromEnv(provider)` — creates the `ai_runtime_connections` row through the runtime API with the key from `.env.e2e.local`; skips the scenario with a recorded "provider key missing" failure when absent (never green).
- `markConnectionNeedsReauth(connectionId)` — state for reconnect tests.
- `saveRealPages(urls)` — prerequisite saved content from real public URLs (shared with add-content area).
- Persisted-state readers: `readChatThread(threadId)` (entity + `chat_thread_messages` ordered by `sequence`), `readExecution(runId)`, `readConnections(userId)`, `readPromptTemplates(userId)`, `readThreadReferences(threadId)`.
- Integration helpers (not E2E): process-replay helper for provider CLIs; capture metadata format reused from `client/src/features/core/tests/external-http-replay.ts`.

## Open questions for Oliver

1. Decided 2026-12-13: Memex-funded model credits are gone from the app.
2. Live provider for E2E: may the test round spend on a real key, and which one — an OpenRouter key with a small budget (cheapest model) as the default, plus a Claude API key for the Claude adapter? Where should it live (`.env.e2e.local`, untracked)?
3. Fake provider (option C): may we add a test-only provider adapter to the runtime's composition root for deterministic app-logic integration tests (reference resolution, persistence, cancel rules), or should those ride on the live provider with structural assertions only?
4. Edit-and-resend: does editing a user message replace history after it or branch? The persisted assertion depends on it.
5. Subscription sign-in: is a manual check of the OAuth completion acceptable as the coverage for that step, with automation stopping at the external login?

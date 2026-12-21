## Flow 6: Settings persistence and state synchronization

### Coverage model

Settings tests must prove the complete propagation contract, not only that a control changes or a storage method is called:

1. **Interaction layer:** a settings control produces the correct typed setting update and immediate local UI state.
2. **Persistence layer:** the update is serialized to the correct device-local, origin-local, or account-scoped store and can be read back after the writer is gone.
3. **Synchronization layer:** an accepted update or external storage change updates the owning global state exactly once and reaches every subscribed runtime that shares that setting's scope.
4. **Application layer:** consumers apply the new value to behavior, not merely to a settings object.

Keep interaction tests fast by stopping at the settings/background interface. Test serialization, durable storage, background events, global-state hydration, and subscriber propagation separately. Retain a small real-browser suite that crosses all boundaries.

```text
settings control
    -> feature-local/optimistic state
    -> typed settings interface
    -> scope-specific persistence adapter
    -> durable value
    -> settingsChanged or storage-change notification
    -> SettingsGlobalLogicPlugin / owning global state
    -> every in-scope subscriber applies the value
```

The persisted value is the authority after a successful write. A locally optimistic value must be reconciled with the returned normalized value, rolled back or marked failed when persistence fails, and must never overwrite a newer external value through a write-back loop.

### Exhaustive settings registry

Build a test registry from the production settings definitions rather than maintaining a hand-selected list. Every `SETTINGS_CONFIG` entry and every separately keyed local preference must map to exactly one registry row. CI should fail when a production setting has no row or a stale row refers to a removed setting.

Each row must record:

- stable setting ID and storage key or backend field
- production type, parser/normalizer, default, and reset/unset behavior
- value shape: boolean, enum, scalar, optional value, ordered list, or nested/versioned object
- authority and scope: component/session, tab, origin, browser profile/device, or authenticated account
- persistence adapter and storage area
- global-state owner and all consuming runtimes
- write strategy: optimistic or persisted-response-first
- notification path used for same-context and cross-context updates
- sensitive-data handling and the client-visible sanitized form
- migration/version behavior and the representative non-default fixture
- current unit, integration, and browser coverage status

The account-scoped registry must enumerate all current `SETTINGS_CONFIG` families, including shortcuts, highlight colors, search-result date format, X and Instagram integrations, Ask AI, product theme, feature flags, Kindle import, result templates, in-page UI, and MCP server configuration. The device/local registry must independently inventory keys owned by settings local storage, UI/product theme bootstrapping, dashboard state cache, Ask AI debug preference, tag-picker preferences, PDF native-menu preference, Instagram video mute preference, benchmark preference, and any future feature-local preference store.

Do not infer scope from a setting's UI location. An account setting shown in a local settings screen remains account-scoped; a browser preference shown beside it remains device- or origin-scoped.

### Scope and propagation matrix

| Scope                  | Source of truth                                         | Expected propagation                                                                                             | Must not propagate to                                 | Required restart assertion                                  |
| ---------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------- |
| Component/session      | owning logic state                                      | mounted subscribers in the same flow                                                                             | another tab, runtime, device, or new session          | resets to the documented default                            |
| Tab                    | tab-scoped background/UI state                          | all consumers in that tab                                                                                        | other tabs and devices                                | resets unless explicitly persisted                          |
| Origin-local           | `window.localStorage` for that origin                   | same-origin documents receiving the production notification path                                                 | extension origins, other browser profiles, or devices | survives an origin reload                                   |
| Browser profile/device | `chrome.storage.local` through the owning storage class | dashboard, options, content scripts, and background contexts in the same profile when declared as consumers      | another profile/device or account-only consumers      | survives extension-context restart                          |
| Authenticated account  | persisted user settings through `SettingsBackground`    | every active runtime for that signed-in user through `settingsChanged`, plus a fresh session/device after reload | another user, signed-out state, or local-only keys    | survives sign-out/sign-in and a fresh authenticated session |

For settings mirrored into more than one store, identify the canonical authority and test the reconciliation order explicitly. Theme is an important sentinel because account product-theme settings are also normalized into a local bootstrap value, while UI theme preference has local bootstrap storage behavior.

### Value-shape fixture matrix

Use real production setting IDs and serializers for each of these shapes:

| Shape                  | Minimum transitions                                                                                                                   |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Boolean                | default -> enabled -> disabled; explicit `false` must not be treated as absent                                                        |
| Enum                   | default -> every supported value -> reset; unknown stored value follows the declared normalization/error contract                     |
| Number                 | minimum, typical, maximum, zero where valid, and invalid/out-of-range stored value                                                    |
| Optional string/secret | absent -> set -> replace -> remove; client-visible state is sanitized while durable state follows the credential contract             |
| Ordered list           | add, remove, reorder, duplicate attempt, and empty list                                                                               |
| Nested object          | update one leaf without losing siblings; replace/reset the whole object; preserve explicitly protected fields                         |
| Versioned record       | hydrate the current shape, migrate a real legacy fixture, and reject or normalize malformed data according to the production contract |

Persisted fixtures must use the exact serialized shapes emitted by production code. Keep representative legacy values captured from real application storage when available, scrubbed of credentials and user data.

### Initial hydration and reset flows

| ID               | Scenario                                           | Required result                                                                                                                             | Status  |
| ---------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `SET-HYDRATE-01` | Start with a valid non-default value in each store | The owning global state reaches `ready` with the normalized value before dependent UI is considered ready; all consumers render/apply it    | Planned |
| `SET-HYDRATE-02` | Setting is absent                                  | The production default is used without writing an unnecessary value or masking a required migration                                         | Planned |
| `SET-HYDRATE-03` | Stored value is legacy but supported               | The production migration/normalizer yields the expected current value and persists a migrated representation only when that is the contract | Planned |
| `SET-HYDRATE-04` | Stored value is malformed or unsupported           | The declared error/default behavior occurs, the UI remains operable, and unrelated settings still hydrate                                   | Planned |
| `SET-HYDRATE-05` | Local and account-mirrored values disagree         | The documented authority wins deterministically and both global state and bootstrap cache converge without oscillation                      | Planned |
| `SET-HYDRATE-06` | User signs out, switches account, or signs back in | Account state and listeners are cleared/rebound; the next user's settings hydrate with no value leaked from the prior user                  | Planned |
| `SET-RESET-01`   | Reset one setting                                  | The correct field/key is removed or set to its canonical default, persisted state reads back correctly, and consumers apply the default     | Planned |
| `SET-RESET-02`   | Reset a nested setting group                       | Protected/sensitive fields follow their preservation contract and unrelated groups remain byte-for-byte/semantically unchanged              | Planned |

### Save and apply flows

| ID            | Scenario                                                      | Fast interaction boundary                                                            | Required persistence and applied-state result                                                                                                  | Status  |
| ------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `SET-SAVE-01` | Change every registered setting through its actual UI control | Exact typed update, including setting ID, normalized value, and unchanged siblings   | The durable value reads back; returned normalized settings replace optimistic state; the visible and behavioral consumer both update           | Planned |
| `SET-SAVE-02` | Update one nested field                                       | Update contains the intended patch/full object according to the production interface | No sibling configuration, preserved key, or unrelated setting is lost                                                                          | Planned |
| `SET-SAVE-03` | Save the same value again                                     | At most one well-formed request and no duplicate UI transition                       | No notification/write-back loop and no repeated expensive side effect                                                                          | Planned |
| `SET-SAVE-04` | Persistence returns a normalized value different from input   | UI exposes the user action at the typed boundary                                     | Local/global state converges on the persisted response, not the pre-normalized input                                                           | Planned |
| `SET-SAVE-05` | Persistence fails                                             | Control enters the documented pending/error state                                    | Durable and global state remain unchanged or optimistic state is rolled back; retry writes once and succeeds                                   | Planned |
| `SET-SAVE-06` | Two setting changes are made rapidly                          | Both intended mutations are captured in order                                        | Mutation serialization/merge semantics preserve both changes and the final durable, global, and applied states agree                           | Planned |
| `SET-SAVE-07` | Sensitive credential is added, changed, or removed            | UI sends it only through the dedicated credential interface                          | Raw secret is never emitted to ordinary global/client state, logs, snapshots, or profile cache; status/masked state propagates correctly       | Planned |
| `SET-SAVE-08` | Change a setting with a behavioral side effect                | Typed update is correct                                                              | The real consumer changes behavior: for example shortcut binding, highlight palette, theme application, integration save action, or AI default | Planned |

For account-scoped settings, persistence tests must assert the stored user-settings representation, the read-after-write verification, the sanitized cached profile, the emitted `settingsChanged` payload, and the final `SettingsGlobalLogicPlugin` state. Method-call assertions alone are insufficient.

### X and Instagram interaction-setting application

The `xIntegration.config.enabledSaveTypes` and `instagramIntegration.config.enabledSaveTypes` lists need dedicated application tests because a successfully saved setting is only useful when it gates the corresponding content-script interaction. Generate the cases from `SPECIAL_TAG_TYPES` and `INSTAGRAM_SAVE_TYPES`; do not duplicate those values in test-only enums.

| ID                       | Settings flow                                                               | Required persisted and applied result                                                                                                                                                                      | Status  |
| ------------------------ | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `SET-ACTION-X-01`        | Toggle each X `like`/`retweet`/`bookmark` option on through the settings UI | The requested type appears once in canonical production order in `xIntegration.config.enabledSaveTypes`; persistence, `settingsChanged`, global state, and the next X interaction all use the updated list | Planned |
| `SET-ACTION-X-02`        | Toggle each X option off                                                    | Only that type is removed; sibling choices and unrelated settings survive, and the next matching X interaction sends no Memex save request                                                                 | Planned |
| `SET-ACTION-IG-01`       | Toggle each Instagram `like`/`repost`/`share`/`save` option on              | The requested type appears once in canonical production order in `instagramIntegration.config.enabledSaveTypes`; persistence, global state, and the next Instagram interaction agree                       | Planned |
| `SET-ACTION-IG-02`       | Toggle each Instagram option off                                            | Only that type is removed, and the next matching Instagram interaction sends no Memex save request while enabled siblings still save                                                                       | Planned |
| `SET-ACTION-ALL-01`      | Disable every X or Instagram action                                         | The persisted list is explicitly empty rather than replaced by defaults; all native actions continue and none creates Memex content                                                                        | Planned |
| `SET-ACTION-LIVE-01`     | Change an action setting with existing X/Instagram tabs open                | The new value reaches the authoritative settings reader/global state, and the first click after save follows it without tab reload or stale cached policy                                                  | Planned |
| `SET-ACTION-ROLLBACK-01` | Action-setting persistence fails                                            | The control and global state revert/remain at the prior value, and interactions continue following the last durable policy rather than the failed optimistic value                                         | Planned |
| `SET-ACTION-SWITCH-01`   | Switch between users with different action policies                         | Existing listeners/readers rebind to the active user; each click follows only that user's policy and no setting leaks between accounts                                                                     | Planned |

The fast settings-control tests stop at `updateSettingConfig` and assert the complete canonical list. The application tests mount the real settings background/logic path with X or Instagram interaction logic and assert both the allowed call and the forbidden call. A compact real-browser test then proves the same contract against production-shaped X and Instagram DOM fixtures.

### Storage-change and cross-runtime synchronization

| ID            | Scenario                                                                                       | Required result                                                                                                                                        | Status  |
| ------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| `SET-SYNC-01` | Account setting is changed in one active runtime                                               | `SettingsBackground` emits one `settingsChanged` event after persistence; every listener for that user backfills/normalizes and applies the same value | Planned |
| `SET-SYNC-02` | An in-scope device/origin key changes outside the mounted UI                                   | The production storage-change adapter updates the owning global state exactly once and active consumers apply the new value without reload             | Planned |
| `SET-SYNC-03` | Open dashboard/options plus two supported content-script tabs, then change a shared preference | Every declared same-profile consumer updates; a newly opened tab starts with the same value                                                            | Planned |
| `SET-SYNC-04` | Change a local-only preference                                                                 | Only consumers in the registry's declared local scope update; no account update or unrelated runtime event is emitted                                  | Planned |
| `SET-SYNC-05` | Storage event contains several keys or an unrelated key                                        | Relevant keys are applied from one consistent snapshot; unrelated keys and storage areas are ignored                                                   | Planned |
| `SET-SYNC-06` | Storage reports deletion with `oldValue` and no `newValue`                                     | Global state applies the canonical reset/default behavior and consumers do not retain stale state                                                      | Planned |
| `SET-SYNC-07` | Existing global state is newer than a delayed notification                                     | Revision/order policy prevents regression to stale state; all consumers converge on the winner                                                         | Planned |
| `SET-SYNC-08` | Initialize, clean up, and reinitialize settings/global logic                                   | Listeners are installed once, removed on cleanup, rebound to the current user, and a single change causes a single transition                          | Planned |
| `SET-SYNC-09` | One subscriber throws or unmounts during propagation                                           | Other subscribers still receive the update; failure is observable and stale listeners are removed                                                      | Planned |
| `SET-SYNC-10` | Setting changes on another authenticated device/session                                        | Next refresh/realtime event, according to the production contract, updates this session without crossing user boundaries                               | Planned |

`SET-SYNC-02` is a required product contract, not an assumption that `chrome.storage.onChanged` is already wired everywhere. The current inventory did not find a direct production `chrome.storage.onChanged` listener. When implementation begins, either link the existing notification adapter that owns this behavior or record the missing adapter as an infrastructure gap before marking the scenario covered.

### Real-browser settings suite

Use the persistent Playwright/Puppeteer extension profile described in the infrastructure section and run a compact sentinel suite:

1. open the dashboard/settings route, an extension surface, and two host pages with content scripts
2. sign in as fixture user A and seed non-default account and local settings through production storage interfaces
3. verify initial hydration and the behavioral effect in every declared consumer
4. change an account setting through its real control and observe the persisted user record plus all active contexts
5. change a device-local key through a second extension context or the background storage interface and observe only same-profile consumers
6. reload one page, open a new tab, and restart the persistent extension context to prove durable hydration
7. switch to fixture user B and prove user A's account values are absent while device-local values follow their declared ownership

Use declarative selectors on each settings control and applied consumer: `data-testid` for stable element identity plus `role`, accessible name, `aria-checked`/`aria-selected`, and visible status text. Each control should expose its setting ID, pending state, applied value, and error state without requiring timing guesses or CSS-structure selectors.

### Shared settings test infrastructure to extract

- a generated account-settings manifest from `SETTINGS_CONFIG` plus an explicit manifest for separately keyed local preferences
- a scope-aware in-memory browser storage fake that implements production-shaped `get`, `set`, `remove`, and change events with `oldValue`, `newValue`, and storage-area metadata
- real serialized current and legacy setting fixtures, scrubbed of credentials and user data
- a settings harness that mounts the actual background interface, `SettingsGlobalLogicPlugin`, and multiple lightweight subscribers
- exact assertions for durable value, emitted event count/payload, normalized global state, parent user cache, and applied consumer behavior
- a multi-context browser helper that reads/writes through extension APIs and waits on observable state instead of arbitrary delays
- listener lifecycle and event-loop detection helpers
- authenticated user A/user B fixtures plus a signed-out state for account-isolation tests
- mutation gates for deterministic slow, failed, reordered, and concurrent persistence responses
- dedicated secret-leak assertions for events, caches, logs, snapshots, and browser-accessible storage
- an exhaustive action-policy matrix builder derived from `SPECIAL_TAG_TYPES` and `INSTAGRAM_SAVE_TYPES`, shared by settings, X, Instagram, and browser suites

Current implementation anchors are `client/src/features/settings/background/index.ts` (`SettingsBackground` persistence and `settingsChanged` events), `client/src/features/settings/logic-plugin/index.ts` (`SettingsGlobalLogicPlugin` hydration and global-state updates), `client/src/features/settings/ui/logic.ts` (X/Instagram settings toggles), `client/src/features/settings/storage/local-settings.ts` (`chrome.storage.local` settings), `common/src/features/users/settings-storage.ts` (account-setting serialization/hydration/sanitization), `common/src/features/page-interactions/constants.ts` (exhaustive interaction types), `client/src/features/twitter/ui/logic.ts` and `client/src/features/instagram/ui/logic.ts` (settings gates), both site content scripts (native-action detection), `client/src/features/global-ui-state/ui/base-logic.ts` (global state and mirrored theme handling), and the other feature-specific preference/storage classes listed in the registry above. Existing focused tests cover pieces of these classes; the registry and scenario IDs define the missing exhaustive, cross-store, cross-context contract.

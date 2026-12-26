## Flow 9: Authentication and session management

### Coverage model

Authentication coverage is split between deterministic application/session behavior and separately gated identity-provider or device contracts:

1. **Runtime and UI coverage:** Exercise sign-in, sign-up, recovery, account conversion, sign-out, session restoration, and cross-runtime propagation through the typed authentication boundary. Use deterministic fixture users and provider-shaped results. Verify visible state, redirect/routing behavior, stored session state, and the authenticated identity supplied to product services without relying on a live identity provider.
2. **Identity-provider and native boundary coverage:** Exercise the Memex Auth integration, OAuth callback/code exchange, native Google ID-token exchange, and provider-specific scopes with isolated credentials or captured responses. These checks must be gated: they may require provider configuration, a native development build, and externally controlled redirects.

The deterministic layer owns Memex behavior after an authentication result is supplied. The gated layer owns compatibility with external provider and native SDK contracts. Neither replaces the other.

```mermaid
flowchart LR
    A["Email/password UI"] --> B["Typed auth boundary"]
    C["Browser OAuth or hosted popup"] --> B
    D["Native mobile OAuth"] --> B
    B --> E["Auth session"]
    E --> F["Auth background/runtime state"]
    F --> G["Web, extension, and WebView session consumers"]
    G --> H["Authenticated product requests"]

    U["Deterministic UI/session tests"] -. "assert state and identity" .-> B
    P["Gated provider/device checks"] -. "assert provider compatibility" .-> E
```

### Bootstrap and session-restoration flows

Every runtime must distinguish “authentication state is still loading,” “signed out,” and “signed in as this identity.” A stale cached user or failed session lookup must not briefly authorize product work or expose another user’s state.

| ID             | Runtime and scenario                                                | Required proof                                                                                                                                                                                           | Status  |
| -------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `AUTH-BOOT-01` | Web app, extension, and mobile WebView start with no stored session | The runtime reaches a stable signed-out state, renders the expected authentication entry point, and does not issue authenticated product requests or reuse cached account data                           | Planned |
| `AUTH-BOOT-02` | A valid stored session is restored                                  | The runtime waits for auth bootstrap, exposes the correct user exactly once, restores only that user's supported state, and makes authenticated requests with the current session access token           | Planned |
| `AUTH-BOOT-03` | Session lookup, refresh, or auth bootstrap times out or fails       | Loading ends in the documented recoverable signed-out/error state; stale user data and stale tokens are not treated as valid, and the user can retry or sign in without a reload loop                    | Planned |
| `AUTH-BOOT-04` | Stored session changes or expires while a runtime is active         | The auth-state event updates the active runtime once, protected work stops or follows the explicit refresh/retry contract, and the UI does not continue to present the expired identity as authenticated | Planned |

### Email, password, and anonymous-account flows

| ID                 | User flow                                                          | Required deterministic assertion                                                                                                                                                                             | Status    |
| ------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- |
| `AUTH-EMAIL-01`    | Create an account with email and password                          | The typed sign-up request contains the entered credentials and supported client metadata, the resulting identity/session is applied once, and post-auth routing follows the new-user contract                | Automated |
| `AUTH-EMAIL-02`    | Sign in with valid email and password                              | The sign-in request is issued once, the authenticated user becomes visible across the active runtime, and the intended return/post-auth route opens without exposing the prior signed-out state              | Planned   |
| `AUTH-EMAIL-03`    | Submit invalid, incomplete, or rejected email/password credentials | The product exposes the expected validation or provider error, does not create an authenticated state, does not leak whether an account exists beyond the documented behavior, and allows a corrected retry  | Planned   |
| `AUTH-ANON-01`     | Start as an anonymous user and create an email/password account    | The existing anonymous identity is converted rather than replaced, supported user-owned data remains associated with that identity, and the resulting account/session is available to every active runtime   | Planned   |
| `AUTH-ANON-02`     | Anonymous-account conversion fails or is interrupted               | The existing anonymous session and its supported local/product state remain usable, no partial authenticated account is presented, and the user can retry or choose another sign-in path                     | Planned   |
| `AUTH-RECOVERY-01` | Request a password-reset email                                     | The request uses the approved recovery callback URL, confirmation/error state is visible without disclosing secrets, and duplicate submission follows the product's idempotency/rate-limit behavior          | Planned   |
| `AUTH-RECOVERY-02` | Complete password recovery and set a new password                  | A valid recovery session can update the password once, reaches the documented post-recovery state, and expired, malformed, or reused recovery input cannot update credentials or leave a false success state | Planned   |

### Post-authentication entitlement activation

| ID               | User flow                                                                                        | Required deterministic assertion                                                                                                                                                                                                                                                                                      | Status  |
| ---------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `AUTH-ACCESS-01` | Create an account through the complete UI flow, then grant the test user's required entitlements | Authentication and account creation happen entirely through the product UI; only after signup succeeds does the runner apply the reviewed entitlement fixture; the active session then observes the entitled state and can enter and use the app without another login or a manually pre-seeded authenticated session | Planned |

### Browser OAuth and callback flows

OAuth tests must preserve the boundary between Memex-controlled request/callback handling and provider-controlled consent UI. Deterministic tests use provider-shaped URLs, callbacks, and errors; live provider checks stay separately gated.

| ID              | Runtime and scenario                                                               | Required deterministic assertion                                                                                                                                                                                                | Status    |
| --------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `AUTH-OAUTH-01` | Start browser OAuth from a web app or extension auth surface                       | The requested provider is normalized correctly, supported scopes and redirect URL are passed through once, and the UI enters a visible pending state without treating the request URL itself as a successful sign-in            | Planned   |
| `AUTH-OAUTH-02` | Complete a valid browser OAuth callback/code exchange                              | Only the expected callback result is accepted, the resulting session/user is applied once, post-auth routing is correct, and the requested product action resumes only after authentication is ready                            | Planned   |
| `AUTH-OAUTH-03` | Callback is cancelled, malformed, from an unexpected origin, or has provider error | The pending state clears, no session or user state is changed, the popup/callback listener is cleaned up, and the product shows the documented recoverable error or cancellation state                                          | Planned   |
| `AUTH-OAUTH-04` | Hosted OAuth popup flow                                                            | The opener associates the response with the active request ID and trusted hosted origin, closes/replaces stale popups safely, and rejects unrelated `postMessage` payloads without authenticating or redirecting the user       | Planned   |
| `AUTH-OAUTH-05` | An anonymous user links an OAuth identity                                          | Linking follows the authenticated identity path rather than creating a second user, supported pre-existing state is retained, and cancellation/failure leaves the anonymous session intact                                      | Planned   |
| `AUTH-OAUTH-06` | OAuth provider or consent configuration is unsupported or fails before redirect    | The error is visible and recoverable, no stale pending state remains, and no partially initialized provider token/session is persisted                                                                                          | Planned   |
| `AUTH-OAUTH-07` | Start ChatGPT, Claude, or Grok subscription sign-up from a signed-out web profile  | Each provider-specific sign-up entry completes the Memex Auth and provider-runtime roundtrip, scrubs the temporary browser capability, reaches the real external account boundary, and cancels without creating a Memex session | Automated |
| `AUTH-OAUTH-08` | Start ChatGPT, Claude, or Grok subscription login from a signed-out web profile    | Login mode remains explicit while each provider-specific entry completes the Memex Auth and provider-runtime roundtrip, reaches the real external account boundary, and cancels without creating a Memex session                | Automated |

Run a separately gated provider smoke for every enabled provider and required scope. It must verify the configured redirect URL, consent return, and a basic authenticated product request, but it must not be the only coverage of routing, callback validation, or session synchronization.

### Native mobile OAuth and WebView bridge flows

The native mobile flow must test the bridge as a real boundary. A browser-only OAuth result does not prove that the iOS/Android native SDK, callback handoff, or WebView session sync works.

| ID               | Runtime and scenario                                                                | Required proof                                                                                                                                                                                                          | Status  |
| ---------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `AUTH-MOBILE-01` | Native Google sign-in on iOS and Android                                            | The native SDK is configured for the current platform, the obtained ID token is exchanged for an auth session, and the resulting session is synchronized to the WebView before authenticated UI reports success         | Planned |
| `AUTH-MOBILE-02` | Native OAuth authorize URL and callback completion for a supported provider         | The authorize URL uses the intended provider, callback URL, and scopes; a valid callback yields one session; and query/hash callback shapes are handled according to the production contract                            | Planned |
| `AUTH-MOBILE-03` | Native provider cancellation, missing ID token, unsupported Expo Go, or SDK failure | The native and WebView UI leave pending state, expose the expected recoverable error, keep any existing session intact, and never synchronize an empty or failed session as authenticated                               | Planned |
| `AUTH-MOBILE-04` | WebView receives a mobile OAuth result or session-sync message                      | The bridge accepts only the expected request/result correlation, applies the matching session once, ignores stale or unrelated messages, and tears down listeners after completion or timeout                           | Planned |
| `AUTH-MOBILE-05` | Native sign-out or user switch                                                      | The native and WebView session state converge on signed out or the new identity, cached authenticated UI/data is cleared according to the product contract, and no requests continue under the prior user's credentials | Planned |

Use protocol-faithful native-service and bridge fakes for deterministic tests. Maintain a small simulator/device matrix for native SDK configuration, Google Play Services on Android, iOS callback behavior, and actual WebView session handoff.

### Sign-out, identity isolation, and runtime synchronization

| ID                | Scenario                                                                    | Required proof                                                                                                                                                                                                             | Status  |
| ----------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `AUTH-SIGNOUT-01` | Sign out from a web, extension, or mobile-owned surface                     | The local session is cleared through the typed auth boundary, the active runtime reaches signed-out UI/state, and future protected requests do not carry the prior access token                                            | Planned |
| `AUTH-SIGNOUT-02` | Sign out while product work, a popup, or a callback is pending              | Pending auth/product work follows its explicit cancellation or failure contract, listeners/popups are cleaned up, and late callbacks cannot restore the signed-out identity                                                | Planned |
| `AUTH-SYNC-01`    | A session is established in one active runtime                              | Web page, extension page/background/content script, and mobile WebView consumers that are expected to share the session receive the same authenticated identity once and only after their own readiness conditions are met | Planned |
| `AUTH-SYNC-02`    | Authentication changes on another tab, browser context, or supported device | The receiving runtime applies the new authenticated/signed-out state according to its synchronization contract, does not create feedback loops, and never transiently exposes one user's data to another user              | Planned |
| `AUTH-ISOLATE-01` | Switch from fixture user A to fixture user B                                | User A's cached settings, content, search/chat state, and pending session data are not reused for user B; every authenticated request, persisted result, and visible identity belongs only to the current user             | Planned |
| `AUTH-ISOLATE-02` | Use an invalid, revoked, or wrong-user token against a protected boundary   | The boundary rejects the request, no protected data or metadata leaks through response/UI state, stale local state is invalidated according to contract, and retry/sign-in handling remains recoverable                    | Planned |

### Shared authentication test infrastructure to extract

- fixture users for signed-out, anonymous, new, existing, and two-user isolation cases
- production-shaped session, access-token refresh, OAuth callback, and provider-error builders with redacted values
- typed auth-boundary spies that expose final requests without replacing product routing or session propagation
- helpers for deterministic browser OAuth popup/message simulation with trusted-origin and request-ID controls
- local Memex Auth setup for direct session, callback/code exchange, password recovery, and protected-boundary verification
- Git-owned state fixtures that can create an authenticated base state before a scenario or apply reviewed database changes, including post-signup entitlements, at an explicit point between UI actions
- extension/web/mobile runtime fixtures that can observe session readiness, auth-state events, and authenticated request headers without sharing user profiles
- native OAuth and WebView bridge fakes plus a separately gated iOS/Android simulator/device smoke matrix
- reusable assertions for signed-out cleanup, identity isolation, callback validation, session propagation, and absence of stale-token requests

Current implementation anchors include `client/src/features/auth/`, `client/src/services/auth-boundaries.ts`, `client/touchpoints/web/auth-page-wrapper.tsx`, `client/touchpoints/web/app/auth-sync-config.test.ts`, `client/touchpoints/web/website/features/auth/`, and `client/touchpoints/mobile/src/features/welcome/`. Keep flow IDs stable if ownership moves.

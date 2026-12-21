# Product test-flow map

## Purpose

This living document maps the product-critical user flows that the test suite must cover. It describes behavior and test boundaries, not individual test implementation details. Extend it as more flows are identified and keep each entry aligned with the current product behavior.

The initial scope is the **add content** flow.

## Coverage model

Every add-content entry point eventually invokes the `save-content-entity` cloud function through the typed `saveContentEntity` application boundary. Coverage is intentionally split into two layers:

1. **Entry-point coverage:** Exercise the UI or application flow with the remote save boundary replaced by a fake or spy. Verify that the interaction reaches `saveContentEntity` once with the complete, correctly normalized request for that entry point. These tests must remain fast and must not execute the cloud function or depend on the backend.
2. **Save-function coverage:** Invoke the `save-content-entity` backend handler directly with representative requests. Verify the function's processing and persistence behavior independently of the UI that produced each request.

The entry-point layer owns interaction-to-request translation. The save-function layer owns request-to-persisted-result behavior. Do not duplicate backend assertions in every UI flow, and do not rely only on backend coverage to prove that a user action sends the correct request.

```mermaid
flowchart LR
    A["Web dashboard actions"] --> S["Typed saveContentEntity boundary"]
    B["Extension heart, tag, and annotation actions"] --> S
    C["Site-specific extension actions"] --> S
    S --> F["save-content-entity cloud function"]
    F --> P["Processing and persistence"]

    U["Fast entry-point tests"] -. "assert final request" .-> S
    V["Direct backend tests"] -. "assert processing and persistence" .-> F
```

## Cross-cutting infrastructure considerations

### Browser automation direction

Use **Playwright** as the default browser automation layer. It is already a root dependency, while the repository does not currently have an extension-focused Playwright or Puppeteer harness. Adding Puppeteer would create a second browser automation stack without a demonstrated requirement.

The harness must launch a real Chromium persistent context with the built extension loaded as an unpacked extension. It should expose reusable fixtures for:

- the extension ID, background service worker, and extension-page URLs
- a normal browser tab with the content script loaded
- the web dashboard
- extension sidebar, popup, options, and other extension-owned surfaces when relevant
- deterministic authentication and product configuration
- an isolated local backend, database, and object-storage test environment
- resetting browser profile, database state, and service overrides between scenarios

The extension build used by tests must come from the normal extension build pipeline. The harness may inject test configuration at existing service boundaries, but it must not use an alternate implementation of product behavior.

### Test layers

Browser automation complements the faster application and backend suites; it should not absorb all coverage.

| Layer               | Purpose                                                                                         | Real components                                                                              | Replaced boundaries                                                          |
| ------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Logic/component     | Exercise state transitions and request construction quickly                                     | Feature logic and UI component under test                                                    | Browser, backend, and external services as appropriate                       |
| Browser interaction | Prove that critical controls can be found and operated in the dashboard and installed extension | Built UI, Chromium, extension background/content scripts, and routing between surfaces       | Typed backend or external-service boundary when the scenario stops there     |
| Local end-to-end    | Prove a small number of critical vertical slices across the installed extension or dashboard    | Built UI, Chromium, extension runtime, local backend, real test database, and object storage | Uncontrolled third-party APIs and AI providers replay deterministic fixtures |
| Live contract smoke | Detect breakage in selected external sites or providers                                         | Relevant external integration                                                                | Nothing at the contract being checked                                        |

Keep live contract smoke checks gated and separate from the deterministic suite. They may require credentials, mutate external state, encounter rate limits, or break when a third-party UI changes.

### Extension browser harness

The shared Playwright fixture should:

1. build or locate the unpacked production extension output
2. create a fresh temporary Chromium user-data directory
3. launch a persistent Chromium context with only that extension loaded
4. wait for the extension background service worker and derive the runtime extension ID
5. configure local service endpoints and establish an authenticated test user through supported application boundaries
6. open the requested dashboard, extension page, or host-page fixture
7. wait for an explicit Memex readiness signal before interacting
8. collect traces, screenshots, console errors, page errors, failed requests, and extension-background logs on failure
9. close the context and remove its temporary profile after the scenario

The harness must support both extension-owned pages and content-script UI injected into ordinary pages. Where Memex UI uses portals, iframes, or shadow roots, provide one shared locator helper for crossing that boundary rather than teaching every test the internal DOM structure.

Run independent scenarios with isolated users or storage namespaces. Parallel workers must not share a browser profile, user account state, database rows, or object keys unless a scenario explicitly tests shared-content behavior.

### Deterministic host-page fixtures

Content-script flows need realistic host pages without making the normal suite depend on live Instagram, LinkedIn, YouTube, X, or other sites.

- Capture sanitized HTML/DOM and relevant network payloads from the real supported site.
- Serve captures from a local fixture host with stable URLs and response timing.
- Preserve the semantic structure and upstream attributes used by the production content-script adapter.
- Record provenance and capture date alongside the fixture.
- Replay only the minimum external requests required by the production path.
- Keep separately gated live-site smoke checks for detecting when an upstream DOM or API has changed.

A local host-page fixture proves deterministic Memex behavior against a real captured shape. A live-site smoke check proves that the captured shape is still representative. Neither should be treated as a substitute for the other.

### Declarative UI automation contract

Critical UI must be discoverable through stable semantics. Refactor the controls touched by the mapped test flows as needed; do not perform a repository-wide UI rewrite before the first browser scenario.

Use locators in this priority order:

1. native element role and accessible name, such as a named button, textbox, menu item, dialog, or checkbox
2. associated label, placeholder, visible text, or another user-facing semantic attribute
3. a stable product action identifier when semantic locators are ambiguous or the control is injected into a third-party page

For the third case, use a consistent attribute such as `data-memex-action="ask-ai"` or `data-testid="ask-ai-submit"`. Name the product action or state, not its visual position or implementation component. Treat these identifiers as a maintained test contract.

Critical controls and surfaces should provide:

- native interactive elements wherever possible instead of clickable generic containers
- stable accessible names that do not depend on icon shape or tooltip timing
- correct roles for menus, menu items, dialogs, tabs, lists, and alerts
- explicit state through `aria-expanded`, `aria-pressed`, `aria-selected`, `aria-busy`, `aria-invalid`, or a stable data-state attribute as appropriate
- a deterministic readiness marker for mounted application, injected content-script UI, loaded user session, and completed async transitions
- visible or programmatically exposed success, empty, loading, and failure states
- unique action identifiers when the same label legitimately appears in multiple UI regions

Tests and agents must not locate controls through generated CSS class names, DOM ancestry, sibling order, pixel coordinates, icon SVG paths, or arbitrary sleeps. If a critical action cannot be located without those techniques, the UI needs a semantic/testability improvement.

### Agent-operable flows

An automated agent should be able to determine the available action, its current state, and the result of invoking it from the accessibility tree plus the stable UI contract. For each critical flow:

- the actionable control has a stable name or action identifier
- the target composer, content item, or result has a stable identity
- progress is exposed as a state that can be awaited
- success and failure are observable without reading implementation logs
- overlays and menus expose deterministic open/closed state
- submitting an action produces an observable boundary event or completed UI state

This contract improves accessibility and browser automation together. Test-only attributes are a last-mile tool for ambiguity, not a replacement for semantic HTML.

### Environment and service control

The browser harness needs one explicit test-environment configuration that points every Memex runtime—web page, extension page, background worker, and content script—to the same isolated services. It must support:

- deterministic user/session bootstrap without production credentials
- local backend and object-storage endpoints
- production-shaped service fakes for external APIs and AI providers
- fixture replay for host-page and network inputs
- time, UUID, and retry control where nondeterminism affects assertions
- database and stored-object inspection from the test process

Do not patch browser globals ad hoc inside individual scenarios when a typed service override already exists. Do not allow a missing test configuration to fall through to production services.

### Failure artifacts and debugging

On failure, retain enough evidence to reproduce the problem without rerunning blindly:

- Playwright trace and the final screenshot
- browser-page, content-script, and extension-background console errors
- uncaught page and service-worker errors
- failed or unexpected network requests with sensitive values redacted
- the active test user and fixture IDs
- relevant local backend logs and persisted-state assertion failures

Capture verbose artifacts on failure or retry rather than for every passing scenario. Keep secrets, auth tokens, private fixture content, and production user data out of artifacts.

### Suggested implementation sequence

1. Add the shared Playwright configuration, persistent-context extension launcher, artifact collection, and temporary-profile cleanup.
2. Add deterministic environment/auth bootstrap and a local host-page fixture server.
3. Establish the semantic locator/action-ID conventions in shared UI components.
4. Refactor only the controls needed for the first add-content browser slice until an agent can locate and await them reliably.
5. Implement one add-content extension slice and one Ask AI reference-addition slice through the typed backend boundary.
6. Add a minimal local end-to-end slice using the real backend and storage.
7. Expand across the remaining flow-map entries and add selected live-site/provider smoke checks separately.

The browser harness is ready for broader use when a test can install the real extension, authenticate an isolated user, open a deterministic host page, operate Memex through semantic locators, observe the expected typed request or persisted result, and emit useful failure artifacts without scenario-specific setup code.

## Feature-category documents

- [Flow 1: Add content](test-flows/01-add-content.md)
- [Flow 2: Ask AI](test-flows/02-ask-ai.md)
- [Flow 4: Tagging](test-flows/04-tagging.md)
- [Flow 5: Views and content filters](test-flows/05-views-and-content-filters.md)
- [Flow 6: Settings persistence and state synchronization](test-flows/06-settings-persistence-and-state-synchronization.md)
- [Flow 8: Comprehensive search](test-flows/08-comprehensive-search.md)
- [Flow 9: Authentication and session management](test-flows/09-authentication-and-session-management.md)

## Adding another flow

Add each product flow as a new numbered section. Record:

1. the shared system boundary, if the flow has one
2. the distinct user or system entry points
3. the action that initiates each entry point
4. the observable request or handoff at the fast-test boundary
5. the behavior covered separately beyond that boundary
6. any shared fixtures, fakes, or assertions that should be extracted
7. the implementation status of each entry

Use stable IDs so future implementation and coverage reports can refer back to this map without depending on test file names.

## Open inventory work

- Confirm the complete production request fields that each add-content entry point must supply.
- Locate or capture the real upstream fixture for every value in `PERSISTED_CONTENT_ENTITY_TYPES`.
- Record the applicable rows, relationships, objects, and derived artifacts for each content-type scenario.
- Link each entry to its current source location when the test-infrastructure implementation begins.
- Record existing coverage and gaps before replacing or removing tests.
- Define the exact success and failure UX assertions for each entry point where they differ.
- Complete the settings registry with every production key, scope, notification path, consumer, and current coverage status.
- Decide and document the canonical external storage-change adapter for device/origin settings that must update global state.
- Record a real, scrubbed X and Instagram DOM fixture for every native interaction type and keep its accessible action labels current as those sites evolve.
- Complete the exhaustive search manifest and decide the neutral/representative/edge values for every `SearchContentInput` and `SearchEntitiesFilters` dimension.
- Version the deterministic search query oracle and the separate human-judged AI/hybrid relevance corpus.

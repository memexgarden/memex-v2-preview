## Flow 2: Ask AI

### Coverage model

Ask AI coverage is split at the typed chat-request boundary:

1. **Interaction and reference-addition coverage:** Exercise the user-facing chat and every action that adds a reference. Replace the background `streamChat` boundary with a deterministic fake or spy. Verify the composer state and the final request sent by the app without running reference processing or an AI provider.
2. **Chat and reference-processing coverage:** Invoke the backend chat-thread builder and handler directly. Use real fixture-backed content and real test storage to verify saved and unsaved reference resolution, then inspect the final context sent to a deterministic AI service and the resulting stored/streamed chat output.

The first layer proves that the user's action creates and submits the right reference. The second layer proves that the submitted reference is resolved, processed, and injected into the AI context correctly.

```mermaid
flowchart LR
    A["Ask AI composer mention"] --> R["Composer references"]
    B["Extension text selection"] --> R
    C["Search-result action"] --> R
    R --> S["Typed streamChat request boundary"]
    S --> T["Chat-thread builder"]
    T --> U{"Reference type"}
    U -->|"Saved"| V["Load persisted content"]
    U -->|"Unsaved"| W["Persist and process supplied content"]
    V --> X["Inject reference context"]
    W --> X
    X --> Y["AI service and streamed response"]

    I["Fast interaction tests"] -. "assert references and request" .-> S
    P["Processing tests"] -. "assert resolution and final AI context" .-> T
```

### Base chat flow

| ID            | User flow                                                     | Required interaction-layer assertion                                                                                                              | Required processing-layer assertion                                                                                                                    | Status  |
| ------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| `ASK-CHAT-01` | Open Ask AI, enter a prompt, and submit it without references | The prompt is submitted once through `streamChat`; pending and streaming UI states render correctly; the completed response appears in the thread | The backend builds the expected provider request, consumes a deterministic streamed response, and returns/stores the user and assistant turns in order | Planned |
| `ASK-CHAT-02` | Continue an existing Ask AI conversation                      | The follow-up is attached to the active thread and prior visible turns remain intact                                                              | The backend includes the intended prior thread context exactly once and stores the new turn on the same chat thread                                    | Planned |
| `ASK-CHAT-03` | The chat request or stream fails                              | The active composer leaves its pending state and exposes the product's retry/error behavior without duplicating the user turn                     | The handler propagates the expected failure shape and does not persist a successful assistant turn or partial invalid reference state                  | Planned |

Normal tests should use a deterministic AI-service fake or replayed response so they can assert exact input context and stream behavior. A separately gated live-provider contract smoke test may verify credentials, provider compatibility, and basic streaming, but it must not replace deterministic chat-processing coverage.

### Reference-addition interaction flows

All interaction tests in this section stop at the typed `streamChat` request boundary. They verify both that the reference is visibly attached to the intended composer and that submitting the message carries the same reference identity and payload forward.

| ID              | Runtime and entry point                            | User action                                                                                | Required assertion at the chat boundary                                                                                                                                                    | Status  |
| --------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| `ASK-REF-UI-01` | Ask AI composer reference picker or mention flow   | Search for and select a content item while composing a message                             | Exactly the selected item is added to the active composer, remains removable before submission, and is submitted as the correct reference without being duplicated                         | Planned |
| `ASK-REF-UI-02` | Browser extension content script: highlighted text | Highlight text on a page and choose **Ask AI** / **Add to chat** from the selection action | A selector/reference for the highlighted passage is added to the intended active composer, retains its parent-content identity and selected text, and is included in the submitted request | Planned |
| `ASK-REF-UI-03` | Web app search results: result actions             | Open a result's actions and choose **Add to Ask AI**                                       | The selected result is added to the intended active composer and its saved content identity is included in the submitted request                                                           | Planned |

For every entry point, also cover routing to the correct composer when more than one chat/editor surface exists, adding multiple distinct references, avoiding duplicates when the same reference is added twice, removing a reference before submission, and preserving references while the user edits the prompt.

Add future reference entry points to this table rather than treating them as implicitly covered by the shared reference utility.

### Reference-processing matrix

The processing suite must cover the two reference classes independently. The same fixture corpus established for the add-content flow should be reused so reference processing is exercised with real production-shaped content.

| ID                | Reference class                              | Setup                                                                                                                                       | Required processing proof                                                                                                                                                                                                                        | Status  |
| ----------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| `ASK-REF-PROC-01` | Saved reference                              | Persist a real content fixture and its user-library link before invoking the chat handler; submit its saved content identity as a reference | The handler resolves the existing entity from storage, loads the intended usable content, injects it once into the final AI context, preserves the reference identity in the chat turn, and does not create a duplicate entity                   | Planned |
| `ASK-REF-PROC-02` | Unsaved reference                            | Submit a real content fixture through `unsavedReferences` with its `clientReferenceId`, without pre-seeding it in the user's library        | The handler saves and processes the supplied entity as required, resolves the client reference to the resulting persisted identity, injects the usable content once into the final AI context, and preserves the mapping in the stored chat turn | Planned |
| `ASK-REF-PROC-03` | Mixed saved and unsaved references           | Submit one already-persisted fixture and one unsaved fixture in the same message                                                            | Both references resolve to the correct entities, appear distinctly and once in the final AI context, and remain mapped to the correct references in the stored/streamed result                                                                   | Planned |
| `ASK-REF-PROC-04` | Multiple references with overlapping content | Submit multiple references whose source or parent relationships overlap                                                                     | The handler deduplicates only the redundant context, preserves every intentional user reference, and does not associate content with the wrong reference                                                                                         | Planned |
| `ASK-REF-PROC-05` | Missing, inaccessible, or failed reference   | Submit an invalid saved identity, a reference the user cannot access, or an unsaved reference whose required processing fails               | The handler neither injects unavailable content nor silently substitutes another entity; it returns the product's expected failure/partial-result behavior without leaving inconsistent storage                                                  | Planned |

### Reference-processing assertions

Processing tests must inspect the final input passed to the AI service, not only intermediate resolver calls. For each applicable scenario, assert:

- the reference identity in the submitted chat request
- saved-reference lookup and user access against the real test database
- unsaved-reference persistence, including the `clientReferenceId` to persisted-ID mapping
- any required wait for save, enrichment, media, transcript, or chunk processing before context construction
- the exact reference content included in the final provider messages, including the selected passage when the reference is a selector
- absence of unrelated, inaccessible, duplicated, or stale content in the provider messages
- stable association between provider context, stored user/assistant turns, and the references displayed back to the user
- database rows and relationships created as a side effect of processing an unsaved reference

AI output quality is outside this flow's deterministic assertions. These tests prove that the model receives the correct prompt, conversation, and reference context and that the application handles the response correctly.

### Shared Ask AI test infrastructure to extract

- a deterministic fake/spy for the typed `streamChat` application boundary
- a replayable AI-service stream fixture for success, partial stream, and failure cases
- composer helpers for adding, removing, and submitting references from each entry point
- builders for saved, unsaved, mixed, selector, and failed-reference requests using production types
- helpers that seed saved references and verify unsaved-reference persistence in the real test database
- a provider-input inspector that exposes the final messages/context after reference processing
- reusable assertions for reference identity, context inclusion, deduplication, access control, and stored chat-thread relationships

Current implementation anchors include the app chat logic under `client/src/features/agent-chat/`, the search result actions under `client/src/features/search/ui/result-cards/`, the selection action under `client/src/features/in-page-ui/ui/highlighting-tooltip/`, and backend reference processing under `server/src/functions/handlers/ai-chat/`. Update these anchors if ownership moves; do not make test-flow IDs depend on file names.

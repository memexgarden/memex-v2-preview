## Flow 4: Tagging

### Coverage model

Tagging coverage is split into three layers:

1. **Tag-management and picker interactions:** Prove that users can create, rename, delete, select, add, and remove tags through the relevant UI. Stop at the typed tag/application boundary and assert the requested operation.
2. **Tag and relationship persistence:** Invoke tag storage operations against the real test database and verify `user_tags`, `user_content_entity_tags`, related cache results, and ownership constraints independently of UI rendering.
3. **Auto-tagging rules and execution:** Test rule creation/editing separately from `auto-tag-content` execution. Then run saved content through the real processing path and verify that matching rules create the intended tag relationships.

```mermaid
flowchart LR
    A["Manage tags UI"] --> T["Typed tag boundary"]
    B["Content tag picker"] --> T
    T --> U["user_tags"]
    T --> R["user_content_entity_tags"]

    C["Auto-tag rule editor"] --> Q["user_auto_tagging_rules"]
    S["New content save or enrichment"] --> E["auto-tag-content"]
    Q --> E
    E --> R

    I["Interaction tests"] -. "assert requested operation" .-> T
    P["Persistence tests"] -. "assert rows and relationships" .-> U
    X["Processing tests"] -. "assert rule evaluation" .-> E
```

### Tag-management interaction flows

| ID          | User flow                                             | Required interaction-layer assertion                                                                                                           | Status  |
| ----------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `TAG-UI-01` | Create a tag from the manage-tags surface             | The normalized non-empty name is submitted once, the created tag appears in the list, and it becomes available to tag pickers without a reload | Planned |
| `TAG-UI-02` | Create a tag inline from a content tag picker         | The new tag is created and associated with the intended content only when the user selects/confirms it; unrelated content is unchanged         | Planned |
| `TAG-UI-03` | Attempt to create a duplicate normalized name         | The UI prevents or reports the duplicate according to the product contract and does not create a second visible tag                            | Planned |
| `TAG-UI-04` | Rename an ordinary tag                                | The update targets the stable tag ID, every visible occurrence refreshes to the new name, and existing selections/associations remain attached | Planned |
| `TAG-UI-05` | Attempt to rename to another existing normalized name | The conflict is reported and neither tag's identity, name, associations, nor rules change                                                      | Planned |
| `TAG-UI-06` | Delete an ordinary tag after confirmation             | The delete targets the intended stable tag ID, removes it from management and picker views, and no stale selected tag remains in open UI       | Planned |
| `TAG-UI-07` | Cancel tag deletion                                   | No delete operation is issued and the tag, its associations, and its rule configuration remain visible                                         | Planned |
| `TAG-UI-08` | Attempt to rename or delete a protected/special tag   | The action is unavailable or rejected with the expected explanation and the protected tag remains unchanged                                    | Planned |

Interaction tests should use semantic locators for the tag row, editor, confirmation dialog, and picker option. Tag names are user data, not safe unique locators by themselves; pair them with stable row/action identities where duplicate display text can occur.

### Tag persistence and lifecycle

These scenarios use the real test database. Ordinary tags are user-owned rows in `user_tags`; content associations are rows in `user_content_entity_tags`.

| ID             | Storage scenario                                         | Required persisted result                                                                                                                | Status  |
| -------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `TAG-STORE-01` | Create an ordinary tag                                   | One user-owned `user_tags` row exists with the normalized name and stable ID; another user may independently use the same name           | Planned |
| `TAG-STORE-02` | Concurrently create the same normalized tag for one user | The operation resolves to one ordinary tag identity and does not leave duplicate rows                                                    | Planned |
| `TAG-STORE-03` | Rename an ordinary tag                                   | The existing row changes name without changing ID; content relationships and auto-tagging rule references still point to that ID         | Planned |
| `TAG-STORE-04` | Rename into a normalized-name conflict                   | The update is rejected atomically and both original rows and all relationships remain unchanged                                          | Planned |
| `TAG-STORE-05` | Delete an ordinary tag                                   | The `user_tags` row is removed and database constraints/cascades leave no dangling content relationships or auto-tagging rule references | Planned |
| `TAG-STORE-06` | Delete or edit a protected/special tag                   | The operation is rejected and all protected-tag state remains unchanged                                                                  | Planned |
| `TAG-STORE-07` | Access another user's tag by ID                          | Read, update, delete, and association operations do not expose or mutate the other user's tag                                            | Planned |

Deletion tests must inspect tag rows, content-tag relationships, rules whose output includes the tag, and rules whose condition expression references the tag. They should assert the actual intended cascade/rejection behavior at every surface rather than only checking that the tag no longer appears in a list.

### Content association flows

| ID            | Association scenario                            | Required result                                                                                                                                                                        | Status  |
| ------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `TAG-LINK-01` | Add an existing tag to saved content            | One `user_content_entity_tags` relationship links the current user, content entity, user-library row when applicable, and tag; the updated content returned to the UI includes the tag | Planned |
| `TAG-LINK-02` | Add a tag to unsaved content                    | The add-content flow saves the content and creates the intended tag relationship as one operation; the tag is not attached to an unrelated or partial entity                           | Planned |
| `TAG-LINK-03` | Add the same tag to the same content repeatedly | The operation is idempotent and only one relationship exists                                                                                                                           | Planned |
| `TAG-LINK-04` | Add multiple distinct tags                      | Every intended relationship exists exactly once and no unspecified tag is added                                                                                                        | Planned |
| `TAG-LINK-05` | Remove a tag from content                       | Only the selected user's intended content-tag relationship is deleted; the content entity, tag, other tags, and other users' relationships remain                                      | Planned |
| `TAG-LINK-06` | Add or remove a tag without ownership/access    | The operation is rejected and no cross-user relationship or partial state is created                                                                                                   | Planned |
| `TAG-LINK-07` | Association storage fails                       | Optimistic UI state rolls back or reports failure according to the product contract and the database/cache converge on the same unchanged state                                        | Planned |

Reuse the real content fixtures from the add-content matrix so tag relationships are checked across representative content identities. At minimum, cover a regular page, a shared content entity saved by two users, an annotation/reference-bearing entity, and an unsaved item whose first tag triggers saving.

### Auto-tagging rule management

Auto-tagging rules are user-owned rows in `user_auto_tagging_rules`. The rule editor and rule storage must be covered separately from executing the rule on content.

| ID            | Rule-management scenario                                                                           | Required result                                                                                                                                          | Status  |
| ------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `TAG-RULE-01` | Create a rule for one output tag                                                                   | The rule persists with the selected output tag, enabled state, source scope, and normalized condition expression and appears only for the creating user  | Planned |
| `TAG-RULE-02` | Create a rule that adds multiple tags                                                              | `add_tag_ids` contains each selected tag once and `tag_id` remains the rule's valid primary/compatibility tag                                            | Planned |
| `TAG-RULE-03` | Configure content type, existing-tag, keyword, AI-prompt, `NOT`, and grouped `AND`/`OR` conditions | Saving and reloading the rule preserves the exact valid expression tree without flattening or reordering its meaning                                     | Planned |
| `TAG-RULE-04` | Configure library and content-type scopes                                                          | The persisted source fields match the user's selection and mutually incompatible scope state is rejected or normalized explicitly                        | Planned |
| `TAG-RULE-05` | Edit one of multiple rules for a tag                                                               | Only the selected stable rule ID changes; sibling rules and their output tags remain unchanged                                                           | Planned |
| `TAG-RULE-06` | Enable or disable a rule                                                                           | The persisted `enabled` state changes and subsequent processing uses the new state                                                                       | Planned |
| `TAG-RULE-07` | Delete a rule                                                                                      | Only the intended rule row is removed; tags, sibling rules, and tag relationships previously created on content remain according to the product contract | Planned |
| `TAG-RULE-08` | Reference a missing or another user's tag                                                          | Rule creation/update is rejected and no invalid cross-user rule is persisted                                                                             | Planned |

Rule validation tests should derive from `AutoTaggingConditionExpression` in `common/src/features/auto-tagging/types.ts`. Add an exhaustiveness guard so a new condition node type cannot be introduced without corresponding validation, persistence, and execution scenarios in this map and suite.

### Auto-tagging processing flow

Auto-tagging is part of content processing. For newly saved content with active library rules, the save/enrichment flow schedules `auto-tag-content`; content that is not yet ready waits for its required text, metadata, enrichment, or indexing input. If no active applicable rule exists, the stage should reach the intended skipped/terminal state without invoking unnecessary classification.

| ID            | Processing scenario                                                                                                                          | Required result                                                                                                                                                                                | Status  |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `TAG-AUTO-01` | A newly saved item matches a deterministic keyword/text rule                                                                                 | The active rule is evaluated once after usable content is available and each configured output tag relationship is persisted exactly once                                                      | Planned |
| `TAG-AUTO-02` | A user saves shared content that was already persisted/indexed by another user                                                               | The current user's active rule runs against the existing shared content and creates only the current user's tag relationship without duplicating the shared entity                             | Planned |
| `TAG-AUTO-03` | An item does not match a rule                                                                                                                | No output tag is added and the auto-tagging stage completes successfully rather than reporting a false processing failure                                                                      | Planned |
| `TAG-AUTO-04` | A rule is disabled, out of source scope, wrong content type, or belongs to another user                                                      | The rule is not evaluated/applied and no tag relationship is created                                                                                                                           | Planned |
| `TAG-AUTO-05` | Multiple rules match the same output tag                                                                                                     | The tag is associated once; processing and credit usage are not duplicated unnecessarily                                                                                                       | Planned |
| `TAG-AUTO-06` | One rule adds multiple output tags                                                                                                           | Every configured output tag is associated exactly once and a failure cannot silently produce an unreported partial result                                                                      | Planned |
| `TAG-AUTO-07` | Existing-tag and grouped `AND`/`OR`/`NOT` conditions are evaluated                                                                           | The result matches the production expression semantics using the current user's actual persisted tag relationships                                                                             | Planned |
| `TAG-AUTO-08` | An AI-prompt condition targets `summary`                                                                                                     | The exact available summary context is sent to the classifier once and the replayed classification result controls tag application                                                             | Planned |
| `TAG-AUTO-09` | An AI-prompt condition targets `fullContent`                                                                                                 | The exact production full-content context is sent to the classifier once and the replayed classification result controls tag application                                                       | Planned |
| `TAG-AUTO-10` | Content requires enrichment/transcript/PDF text before matching                                                                              | Auto-tagging does not classify incomplete placeholder content; it runs when the required context becomes ready and marks processing state correctly                                            | Planned |
| `TAG-AUTO-11` | Auto-tag processing is retried or scheduled twice                                                                                            | Evaluation and persistence are idempotent; no duplicate relationship, processing result, or billable AI classification is produced                                                             | Planned |
| `TAG-AUTO-12` | Classification, rule loading, or relationship persistence fails                                                                              | The stage records the correct failure/retry status, does not report success with missing tags, and does not leave unintended partial relationships                                             | Planned |
| `TAG-LIVE-01` | An isolated E2E user is provisioned with the production OpenAI subscription owner's ID and applies an AI rule to a saved item through the UI | The expected tag is visible on the result card and the local processing row exactly contains the expected `ruleId`, `taskId`, `confidence`, applied tag ID, and one automatic tag relationship | Planned |
| `TAG-LIVE-02` | An isolated E2E user without an agent subscription applies the same AI rule to a saved item through the UI                                   | Auto-tagging fails with the explicit agent-subscription requirement, the processing row is failed, and no automatic tag relationship is created                                                | Planned |

Use production-shaped saved-content fixtures with known matching and non-matching text. AI-prompt rule tests should replay a captured provider response and inspect the exact classifier input; they should not grade classification prose or call a live model in the deterministic suite.

`TAG-LIVE-01` and `TAG-LIVE-02` are explicit opt-in provider-runtime scenarios, not part of the deterministic replay suite. `TAG-LIVE-01` uses fresh local Memex login credentials and only reuses the opaque production owner UUID so the remote provider runtime can resolve the existing server-side OpenAI OAuth connection. `TAG-LIVE-02` uses a fresh generated owner UUID that has no remote connection and proves the flow fails closed. The runtime URL and internal service token must come from process environment variables and must never be copied into fixtures, browser storage, run values, or artifacts.

### Auto-tagging processing assertions

For every applicable scenario, assert:

- the active rules loaded for the authenticated user and requested source scope
- the normalized condition expression and exact content context evaluated
- whether deterministic conditions short-circuit or require AI classification
- the rule IDs and output tag IDs reported as matched
- the final `user_content_entity_tags` rows and absence of duplicates
- the content-processing stage status, error, retry, and completion behavior
- idempotency across repeated saves, enrichment callbacks, and explicit retries
- isolation between users sharing the same underlying content entity
- AI-service input and usage/credit accounting when an AI condition is evaluated

Checking only the classifier response or only a called storage method is insufficient. The processing test must prove that an eligible newly saved item ends with the correct persisted tag relationships.

### Shared tagging test infrastructure to extract

- production-typed builders for ordinary/special tags and normalized-name conflicts
- real database helpers for `user_tags`, `user_content_entity_tags`, and `user_auto_tagging_rules`
- tag-picker and manage-tags interaction helpers using the declarative UI contract
- content-association assertions covering user-library links, idempotency, cache refresh, and cross-user isolation
- exhaustive builders and validators for `AutoTaggingConditionExpression`
- saved-content fixtures with known keyword, existing-tag, content-type, summary, and full-content matches
- deterministic auto-tag classifier replays and exact-input inspection
- processing-stage helpers for scheduled, waiting, completed, skipped, failed, and retried auto-tagging

Current implementation anchors include tag management under `client/src/features/manage-tags/`, content selection under `client/src/features/tag-picker/`, rule UI under `client/src/features/auto-tagging/`, shared tag storage under `common/src/features/page-interactions/storage/`, rule types under `common/src/features/auto-tagging/`, and execution under `server/src/features/auto-tagging/`. The save/enrichment scheduling boundary lives in `server/src/features/page-interactions/` and `server/src/features/content-enrichment/`. Update these anchors if ownership moves; keep flow IDs stable.

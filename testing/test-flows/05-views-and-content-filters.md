## Flow 5: Views and content filters

### Coverage model

Views and filters need four complementary layers:

1. **View-management interactions:** Create, edit, select, share, and delete views through the UI, stopping at the typed views boundary.
2. **Configuration normalization and persistence:** Store and reload every supported `ViewScopeV1` expression/default without changing its meaning.
3. **View and filter execution:** Seed a compact synthetic content corpus in the real test database, execute saved scopes and transient filters, and assert exact ordered result IDs.
4. **Result presentation:** Render the same expected result set in supported list/grid and preview configurations without changing membership, order, or available actions.

Synthetic entities are appropriate here because the behavior under test is filtering over controlled attributes, not upstream ingestion. Use production entity types and real database/tag/search relationships; do not replace search/view storage with in-memory arrays.

```mermaid
flowchart LR
    U["View builder and filter UI"] --> C["Canonical view/filter configuration"]
    C --> P["Persisted saved view"]
    P --> E["View expression evaluator"]
    D["Synthetic content corpus"] --> E
    F["Transient dashboard filters"] --> E
    E --> R["Exact ordered result IDs"]
    R --> L["List view"]
    R --> G["Grid view"]

    I["Interaction tests"] -. "assert configuration" .-> C
    X["Execution tests"] -. "assert IDs and order" .-> R
    V["Presentation tests"] -. "assert rendering only" .-> L
```

### Canonical saved-view configuration matrix

The source of truth is `ViewExpression` and `ViewScopeV1` in `common/src/features/views/types.ts`. Add an exhaustiveness guard so a new expression family, operator, or default cannot be introduced without a registered fixture scenario.

| Configuration     | Supported values                                                | Required proof                                                                                               | Status  |
| ----------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------- |
| Query leaf        | non-empty `query.text`                                          | Only content matching the deterministic indexed token/phrase enters the scope                                | Planned |
| Tag leaf          | accessible `tagId`                                              | Only content with the owner's qualified tag relationship enters the scope                                    | Planned |
| Content-type leaf | every `PersistedContentEntityType` accepted by views            | Only entities with the selected persisted type enter the scope                                               | Planned |
| Time leaf         | `contentCreatedAt` with start-only, end-only, and bounded range | Boundary timestamps follow the production inclusive/exclusive contract and invalid empty ranges are rejected | Planned |
| Library leaf      | `library`                                                       | The owner's saved library universe is included without leaking another user's private entries                | Planned |
| Group             | `AND`, `OR`                                                     | Child expressions combine with exact set intersection/union semantics                                        | Planned |
| Negation          | `not` around a leaf or nested group                             | Matching entities are excluded from the correct base universe, including NOT-only views                      | Planned |
| Default sort      | `date-desc`, `date-asc`, or omitted                             | The same result membership is returned in deterministic expected order                                       | Planned |
| Notes default     | `includeNotes: true`, `false`, or omitted                       | Notes/annotations are included or excluded according to the normalized view default                          | Planned |

Cover same-family nested groups and mixed-family nesting. Required expression shapes include:

- `tag:A AND tag:B`
- `tag:A OR tag:B`
- `NOT tag:excluded`
- `(tag:A OR tag:B) AND NOT tag:excluded`
- `library AND contentType:web AND time:recent`
- `query:quartz OR contentType:tiktok`
- a NOT-only expression evaluated against the owner-library universe

Normalization tests must reject empty groups, blank query/tag identifiers, unsupported content types, unsupported time fields, and a time leaf with neither boundary.

### Dashboard and transient filter configuration matrix

Saved view scope establishes a result universe. Transient filters and query options may narrow that universe but must never broaden it beyond the accessible view.

| Dimension              | Values to cover                                                                                    | Required proof                                                                                          | Status  |
| ---------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------- |
| Search mode            | `lexical`, `hybrid`                                                                                | Both respect the same active view/filter scope; relevance differences do not leak out-of-scope entities | Planned |
| Search depth           | `fast`, `thorough`                                                                                 | Both preserve filter membership and expose the intended loading/completion behavior                     | Planned |
| Content scope          | `library`, `views`, `all`                                                                          | Each union contains exactly the selected accessible universes                                           | Planned |
| Selected view          | none or one accessible saved view in dashboard state; one or more `viewIds` at the search contract | Results remain inside every resolved view/access constraint using the production combination semantics  | Planned |
| Tag match              | `all`, `any`, `notAll`, `notAny`                                                                   | Results match the exact truth table for selected tag IDs                                                | Planned |
| Included content types | each value in `SEARCH_FILTER_CONTENT_TYPES`, plus multi-select                                     | Only included types remain                                                                              | Planned |
| Excluded content types | none, one, and multiple types                                                                      | Excluded types are absent even when another filter matches them                                         | Planned |
| Time preset            | `all-time`, `last-48h`, `last-week`, `last-month`, `last-year`                                     | Frozen-clock boundaries resolve to exact expected entity IDs                                            | Planned |
| Explicit time range    | start-only, end-only, bounded                                                                      | Results follow exact timestamp boundary semantics                                                       | Planned |
| Date basis             | `saved`, `published`                                                                               | The same entity can enter or leave based on the selected timestamp field                                | Planned |
| Named entities         | none, one, multiple IDs                                                                            | Only content related to the selected named entities remains                                             | Planned |
| Explicit content IDs   | one, multiple, missing/inaccessible IDs                                                            | Results are the accessible intersection and never reveal inaccessible IDs                               | Planned |
| X/Twitter media intent | has image, has video, both flags, neither                                                          | Media-bearing posts follow the production flag combination semantics                                    | Planned |
| Sort                   | `date-desc`, `date-asc`                                                                            | Stable order uses a deterministic tie-breaker and pagination does not duplicate/skip equal-date rows    | Planned |

`SEARCH_FILTER_CONTENT_TYPES` currently contains `web`, `substack`, `pdf`, `twitter`, `twitterProfile`, `instagram`, `instagramProfile`, `linkedin`, `linkedinProfile`, `reddit`, `youtube`, `youtubeShorts`, `youtubeChannel`, `book`, `tiktok`, `image`, `annotation`, and `chatThread`. The suite must enumerate the production constant and fail if a type is added or removed without updating the corpus and expectations.

### Result display configuration matrix

Display settings must not alter the underlying result set.

| Dimension           | Values to cover                                                      | Required proof                                                                                  | Status  |
| ------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------- |
| Result layout       | `list`, `grid`                                                       | Same IDs and sort order render in both modes; each supported content type has a usable card     | Planned |
| Grid columns        | automatic and each supported explicit maximum                        | Cards reflow without disappearing, overlapping, or changing pagination membership               | Planned |
| Result preview      | `chunks`, `original-content`                                         | Preview body changes while identity, rank/order, filters, and actions stay stable               | Planned |
| Sidebar mode        | `locked`, `overlay`                                                  | Filters remain operable and applied state is visible at supported viewport sizes                | Planned |
| Relative viewport   | phone, tablet, desktop dashboard layouts                             | The selected view and filters remain active and critical controls are semantically discoverable | Planned |
| Empty/loading/error | zero matches, initial loading, pagination loading, execution failure | Each state is explicit, accessible, and cannot be mistaken for a successful empty result        | Planned |

Use the declarative UI automation contract from the infrastructure section. Result cards need stable content identities so browser tests can compare membership without relying on card position, truncated title text, or generated CSS.

### Synthetic content corpus

Build the corpus from two coordinated clusters.

#### Type sentinels

Create exactly one searchable entity for every value in `SEARCH_FILTER_CONTENT_TYPES`. Give each a stable ID such as `view-fixture:type:web`, a unique indexed token such as `type_token_web`, a deterministic saved/published timestamp, and no incidental tag/named-entity relationships. These entities provide exhaustive single-type filter and list/grid card coverage.

#### Orthogonal truth-table entities

Seed the following additional entities. The labels below are fixture aliases; builders must create production-shaped rows, user-library links, search text/chunks, and relationships in the real test database.

| Alias      | Type/text                 | Tags             | Time                        | Universe/source                      | Extra dimensions                    |
| ---------- | ------------------------- | ---------------- | --------------------------- | ------------------------------------ | ----------------------------------- |
| `V-A`      | web; `quartz alpha`       | A                | recent saved; old published | owner library                        | named entity Person; no note        |
| `V-AB`     | web; `quartz beta`        | A + B            | recent saved/published      | owner library                        | attached note                       |
| `V-B`      | pdf; `nebula beta`        | B                | old saved; recent published | owner library                        | named entity Org                    |
| `V-ABC`    | tiktok; `quartz nebula`   | A + B + C        | recent saved/published      | owner library                        | attached note                       |
| `V-X`      | image; `control excluded` | excluded         | boundary timestamp          | owner library                        | no named entity                     |
| `V-NONE`   | book; `control neutral`   | none             | oldest timestamp            | owner library                        | no note                             |
| `V-TW-I`   | twitter; `media image`    | A                | recent saved/published      | owner library                        | image only                          |
| `V-TW-V`   | twitter; `media video`    | B                | recent saved/published      | owner library                        | video only                          |
| `V-TW-IV`  | twitter; `media both`     | A + B            | recent saved/published      | owner library                        | image and video                     |
| `V-SHARED` | linkedin; `shared quartz` | owner tag A      | recent                      | owner library shared to collaborator | collaborator has separate tag state |
| `V-OTHER`  | web; `private quartz`     | another user's A | recent                      | another user's private library       | inaccessible to owner               |

Use four frozen time points: outside all relative ranges, inside last year only, inside last month/week, and inside last 48 hours. Add exact boundary timestamps for start/end tests. Ensure at least one entity has different saved and published dates so `dateBasis` cannot pass accidentally.

The corpus should also create:

- tags A, B, C, and `excluded` for the owner, plus same-name tags owned by another user
- named entities Person and Org with one entity matching each and one matching both
- one annotation/note for `V-AB` and `V-ABC`, and a reference-bearing note for one type sentinel
- owner, collaborator, public-link visitor, and unrelated user access contexts
- view definitions for each required expression shape with precomputed exact expected ID sets

Keep fixture aliases stable and store expected result IDs next to each view/filter scenario. A test should compare full ordered IDs, not only result count or the presence of one example.

### View-management interaction flows

| ID           | User flow                                                                | Required result                                                                                                                    | Status  |
| ------------ | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `VIEW-UI-01` | Create a view with title, description, favicon, expression, and defaults | The typed create request contains the normalized configuration; the created view appears and can be selected without a full reload | Planned |
| `VIEW-UI-02` | Build nested tag/query/type/time/library conditions                      | The visible rule tree maps to the intended `ViewExpression` with correct group/negation                                            | Planned |
| `VIEW-UI-03` | Edit/rename an existing view                                             | The stable view ID is updated, reopening hydrates the same expression/defaults, and unrelated views do not change                  | Planned |
| `VIEW-UI-04` | Switch between views                                                     | The selected view, filter pills, expected result set, and persisted dashboard selection update together without stale results      | Planned |
| `VIEW-UI-05` | Delete a view after confirmation                                         | Only the selected view is removed; the dashboard falls back to the intended scope and no stale view filter remains                 | Planned |
| `VIEW-UI-06` | Cancel/discard a dirty create or edit form                               | Persisted view state remains unchanged and accidental navigation cannot silently lose unsaved changes                              | Planned |
| `VIEW-UI-07` | View list contains owned and shared views                                | Mine/shared grouping, owner identity, permissions, and available actions match the authenticated user's access                     | Planned |
| `VIEW-UI-08` | Open a public view preview and join with an allowed role                 | Preview does not create a grant; joining creates the intended grant and selects the view                                           | Planned |
| `VIEW-UI-09` | Attempt to edit/delete/join without permission                           | The operation is unavailable or rejected and no view, grant, tag, or content relationship changes                                  | Planned |

### View execution and persistence flows

| ID             | Scenario                                                                   | Required persisted/execution result                                                                                                             | Status  |
| -------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `VIEW-EXEC-01` | Create, load, and execute every canonical leaf expression                  | Reloaded scope is normalized but semantically identical; exact result IDs match the corpus expectation                                          | Planned |
| `VIEW-EXEC-02` | Execute every required nested `AND`/`OR`/`NOT` shape                       | Exact IDs equal the precomputed set algebra result, including NOT-only base-universe behavior                                                   | Planned |
| `VIEW-EXEC-03` | Apply transient filters on top of a saved view                             | Every transient dimension narrows the view result set and cannot introduce an entity outside the saved scope                                    | Planned |
| `VIEW-EXEC-04` | Search within a view                                                       | Lexical/hybrid search evaluates only accessible in-scope candidates and preserves filter constraints                                            | Planned |
| `VIEW-EXEC-05` | Sort and paginate a view                                                   | Full concatenated pages equal the expected stable ordered IDs with no duplicates or omissions                                                   | Planned |
| `VIEW-EXEC-06` | Add content to a writable tag-backed view                                  | The compatible view tag relationships are added once and the content subsequently enters the view                                               | Planned |
| `VIEW-EXEC-07` | Remove content from a writable tag-backed view                             | Only the intended view-defining tag relationships are removed and the content leaves the view without losing unrelated tags                     | Planned |
| `VIEW-EXEC-08` | Add/remove content for a non-writable or non-tag-addressable view          | The operation is rejected or returns no eligible tag mutation according to the contract; no unrelated relationship changes                      | Planned |
| `VIEW-EXEC-09` | Execute an owned, collaborator, public-link, and inaccessible private view | Each access role sees exactly its allowed universe; public preview/search does not grant private access                                         | Planned |
| `VIEW-EXEC-10` | Referenced tag is renamed, deleted, paused, or becomes inaccessible        | The view follows the explicit lifecycle contract, returns a clear invalid/empty state where appropriate, and never substitutes another resource | Planned |
| `VIEW-EXEC-11` | View/filter execution fails or returns stale pagination                    | The UI retains the selected configuration, identifies the error, and does not display stale results as current                                  | Planned |

### Filter truth-table assertions

At minimum, record exact expected aliases for:

- tag `all(A,B)`, `any(A,B)`, `notAll(A,B)`, and `notAny(A,B)`
- included type web; excluded type web; and web OR pdf with image excluded
- `(A OR B) AND NOT excluded`
- query `quartz` inside owner library and a saved view
- recent by saved date versus recent by published date
- library only, views only, and every combined content scope
- named entity Person, Org, and Person + Org
- X/Twitter image, video, both flags, and neither flag
- owner versus collaborator versus public visitor versus unrelated user
- date ascending and descending across at least one timestamp tie

Generate these expectations from declarative fixture metadata in one registry, but do not use the production filter implementation to calculate expected sets; doing so would reproduce the same bug in setup and assertion.

### Shared views/filter test infrastructure to extract

- an exhaustive `ViewExpression` builder/validator registry keyed by expression family and operator
- a synthetic-corpus seeder for production-shaped content, library, tag, note, named-entity, media, sharing, and search-index relationships
- stable fixture aliases and a hand-authored expected-result registry
- view create/update/delete/share/join and add/remove-content helpers using production types
- exact ordered-ID assertions shared by backend execution, app logic, and browser UI suites
- a frozen clock and date-boundary builders for saved/published and relative ranges
- filter-control helpers for content scope, tags, types, dates, named entities, view selection, sort, and display mode
- list/grid render assertions that enumerate every value in `SEARCH_FILTER_CONTENT_TYPES`
- access-context helpers for owner, collaborator, public visitor, and unrelated user

Current implementation anchors include saved-view types under `common/src/features/views/`, view UI under `client/src/features/views/`, dashboard state under `client/src/features/dashboard/state-cache.ts`, filter UI under `client/src/features/search/ui/search-filter-sidebar/`, search filters under `common/src/features/search/types.ts`, and execution/storage under `server/src/features/views/` and the shared search/storage layers. Update these anchors if ownership moves; keep flow IDs and fixture aliases stable.

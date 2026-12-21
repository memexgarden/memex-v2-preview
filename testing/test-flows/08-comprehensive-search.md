## Flow 8: Comprehensive search

### Coverage model

The comprehensive search suite owns query handling, retrieval, ranking, and the combination of queries with the filters defined in Flow 5. It needs five complementary layers:

1. **Search interaction:** typing/submitting a query and changing search controls produces the correct typed request, loading state, cancellation behavior, and result rendering.
2. **Lexical correctness:** regular full-text search returns exact expected IDs for deterministic terms and field matches through `lexical_search_v2`.
3. **AI/hybrid correctness:** the user-facing AI search mode maps to `searchMode: 'hybrid'`, combines lexical and vector retrieval without violating filters, and exposes controlled rewrite/embedding/rerank fallbacks.
4. **Combinatorial filtering:** every filter value works with both retrieval modes, and a generated covering set exercises interactions among multiple filter dimensions without attempting an unmaintainable full Cartesian product.
5. **Search quality evaluation:** a versioned relevance corpus measures AI/hybrid ranking separately from deterministic correctness tests.

```text
query + search mode + depth + filters
    -> dashboard/search logic
    -> SearchContentInput
    -> scope/access resolution
    -> query planning/rewrite
    -> lexical_search_v2 OR hybrid_search_v2
    -> deterministic filtering + ranking
    -> pagination/streaming/result hydration
    -> stable result identities and visible applied state
```

Flow 5 remains the source of truth for view/filter configuration and the synthetic filter corpus. Flow 8 extends that corpus with search text, chunks, embeddings, and relevance judgments, then proves that searching can narrow but never broaden the accessible filtered universe.

### Search-mode matrix

| ID                      | User-facing mode                                       | Production path                                                                                                                         | Deterministic proof                                                                                                                                    | Quality proof                                                                     | Status  |
| ----------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- | ------- |
| `SEARCH-MODE-LEX-01`    | Regular/full-text search                               | `searchMode: 'lexical'` -> `lexical_search_v2`                                                                                          | Exact ordered IDs/scores for indexed terms, phrases, fields, filters, sort, and pagination                                                             | Optional lexical baseline metrics on the relevance corpus                         | Planned |
| `SEARCH-MODE-AI-01`     | AI search                                              | `searchMode: 'hybrid'` -> query planning/rewrite, lexical plus vector retrieval, fusion, and optional rerank through `hybrid_search_v2` | Exact eligibility/filter/access membership using fixed embeddings and controlled rewrite/rerank fixtures; rank constraints rather than generated prose | Required recall/rank metrics on the versioned evaluation corpus                   | Planned |
| `SEARCH-MODE-SWITCH-01` | Switch lexical <-> AI with an active query and filters | One new request uses the selected mode while retaining the same query/filter scope                                                      | The old request is cancelled/ignored, no results mix across modes, and visible mode matches result metadata                                            | Not applicable                                                                    | Planned |
| `SEARCH-MODE-DEPTH-01`  | Fast and thorough search depth for each mode           | The UI maps depth to the current production rewrite/rerank/window policy                                                                | Both preserve exact membership constraints; thorough completion cannot be overwritten by a stale fast request or vice versa                            | Compare latency/quality budgets without making wall-clock timing a unit assertion | Planned |
| `SEARCH-MODE-BROWSE-01` | Empty/whitespace query with filters                    | Uses the documented browse/filter-only behavior or rejects the search explicitly                                                        | No accidental semantic embedding or unbounded cross-scope result leakage                                                                               | Not applicable                                                                    | Planned |

Do not call hybrid search “semantic-only” in assertions: its contract may include query intent/rewrite, lexical candidates, vectors, reciprocal-rank fusion, semantic anchors, lexical-coverage preservation, and reranking. Tests should name the observed stage they control.

### Search-term corpus

Create a checked-in query registry. Each row records the query, intended mode(s), expected searchable fields, exact eligible IDs, rank constraints, query-planner expectations where applicable, and filter-combination tags. Minimum families:

| ID family              | Query shape          | Required cases                                                                                                                                                                                  |
| ---------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SEARCH-TERM-TOKEN-*`  | Deterministic tokens | unique token, common token, repeated token, multiple terms in same field, and terms split across searchable units                                                                               |
| `SEARCH-TERM-PHRASE-*` | Phrase/order         | exact phrase, reversed terms, separated terms, quoted phrase, and phrase spanning fields/chunks                                                                                                 |
| `SEARCH-TERM-NORM-*`   | Normalization        | case, whitespace, punctuation, hyphen/apostrophe, diacritic, Unicode/non-Latin, numeric identifier, URL/domain, and emoji where supported                                                       |
| `SEARCH-TERM-LING-*`   | Linguistic behavior  | stop words, singular/plural, stemming/inflection, acronym, proper name, and a deliberate misspelling according to the production parser contract                                                |
| `SEARCH-TERM-FIELD-*`  | Searchable field     | title, text/body/full text, description, URL/domain, author/source metadata, transcript, annotation/note, and chunk-only occurrence where indexed for that content type                         |
| `SEARCH-TERM-NONE-*`   | Negative/control     | absent term, blank/whitespace, only punctuation, extremely long input, unsafe tsquery-like syntax, and control characters                                                                       |
| `SEARCH-TERM-AI-*`     | AI/hybrid intent     | paraphrase with no shared surface term, concept synonym, natural-language platform/type intent, multi-concept relation, referential phrasing, semantic anchor phrase, and ambiguous broad query |
| `SEARCH-TERM-ACCESS-*` | Access sentinel      | same token in owner, collaborator, public, and inaccessible private content so ranking cannot hide an access leak                                                                               |

Every value in `SEARCH_FILTER_CONTENT_TYPES` must have at least one entity whose primary searchable field contains a unique token and one whose relevant term occurs only in a secondary/chunk field. This links content-type ingestion coverage to search-index coverage and catches a type that saves correctly but is never searchable.

Expected result membership and order must be hand-authored from fixture metadata, not calculated by the production search implementation. Store raw indexed/search-vector inputs alongside the expected oracle so failures can distinguish indexing from retrieval.

### Canonical query and filter contract

Generate the request matrix from `SearchContentInput`, `SearchEntitiesFilters`, and the Flow 5 filter registry. At minimum, cross both search modes with:

- tags: none, one, many with `AND` and `OR`, Flow 5 exclusion forms, inaccessible tag IDs, and same-name tags owned by another user
- every content type, multiple included types, and included-plus-excluded type expressions
- explicit content entity IDs
- named entity IDs alone and in combinations
- views and nested `scopeExpression` constraints, including owned/shared/public/inaccessible views
- content scope/universe: user library, views, every supported union, and public/shared search scope
- time range: start-only, end-only, bounded, empty, and exact boundaries using both saved and published date basis
- media intent, including every supported X/Twitter image/video flag combination
- notes/annotations included and excluded
- relevance threshold, default/date sort, offset/limit, response/streaming mode, and result projection where exposed by the entry point

The typed-boundary tests assert only fields the UI owns. Backend contract tests cover API-only/debug/projection flags separately so UI tests do not become coupled to internal search tuning.

### Combinatorial coverage strategy

A literal Cartesian product of queries, modes, filters, scopes, sort, depth, and pagination would be too large and too redundant. Use a deterministic generated covering array plus mandatory exhaustive slices:

1. **Exhaustive single dimension:** each query family and every individual filter value runs in both lexical and AI/hybrid mode with all other dimensions at a neutral baseline.
2. **Exhaustive mode/filter pairs:** every filter value is crossed with `lexical` and `hybrid`; every mode-specific option is crossed with the filters that can constrain it.
3. **Three-way covering array:** every pair of filter dimensions appears together under each search mode at least once. Store generated case IDs and inputs so failures reproduce exactly.
4. **Full high-risk submatrices:** exhaustively cross the combinations below because their interactions enforce security or historically complex semantics.
5. **Seeded rotation:** a fixed versioned seed selects a small additional N-wise sample for CI; a scheduled exhaustive job can rotate/expand it without making PR feedback slow.

Required high-risk submatrices:

| ID                      | Dimensions to fully cross                                   | Required invariant                                                                                          |
| ----------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `SEARCH-COMB-ACCESS-01` | mode x query x user role x library/view/public scope        | No inaccessible entity may enter candidates, results, metadata, references, chunks, counts, or debug output |
| `SEARCH-COMB-TAG-01`    | mode x term x tag `AND`/`OR`/exclusion x content type       | Exact set algebra and order match the hand-authored oracle                                                  |
| `SEARCH-COMB-VIEW-01`   | mode x term x selected/nested view scope x transient filter | Search only narrows the resolved accessible view universe                                                   |
| `SEARCH-COMB-TIME-01`   | mode x term x date basis x range boundary x date sort       | Membership boundaries and stable order are correct for saved versus published time                          |
| `SEARCH-COMB-NOTES-01`  | mode x term location x include-notes setting x content type | Note/annotation-only matches appear exactly when allowed and parent/reference hydration is correct          |
| `SEARCH-COMB-MEDIA-01`  | mode x term x X/Twitter image/video flags x content type    | Media filters constrain the intended platform items and exclude near-match controls                         |
| `SEARCH-COMB-PAGE-01`   | mode x term-frequency/rank ties x page size x sort          | Concatenated pages equal the one-shot expected order with no duplicate, omission, or rank drift             |

Add an exhaustiveness guard: a new search mode, `SearchEntitiesFilters` field, Flow 5 filter value/operator, or content type must fail the manifest until assigned neutral, representative, and edge values plus combination tags.

### Deterministic search corpus extension

Extend the Flow 5 synthetic corpus rather than seeding a competing dataset:

- assign stable indexed tokens to every entity and every relevant searchable field
- add controlled token frequency, document length, exact-phrase, exact-anchor, and rank-tie entities for lexical score/order assertions
- create semantic pairs with deliberately low lexical overlap and fixed normalized embeddings for hybrid membership/fusion tests
- create lexical-only and vector-only candidates plus one candidate returned by both channels to prove deduplication and fusion
- include content with missing, stale, pending, and failed embeddings to test hybrid fallback without losing eligible lexical matches
- add multiple chunks per entity, including repeated terms and one chunk-only match, while asserting entity-level deduplication and chunk context
- include annotation/reference-bearing results so related notes, references, tags, and named entities hydrate without changing result membership/order
- reuse owner, collaborator, public visitor, and unrelated-user fixtures from Flow 5
- seed more entities than the largest test page across tied scores and timestamps

Persist through the real local database schema, search-vector triggers/functions, relationship tables, and embedding storage surface. In-memory array filtering or mocked RPC result lists are insufficient for database correctness tests.

### Search interaction flows

| ID             | User flow                                                    | Required result at the UI/background boundary                                                                                                            | Status  |
| -------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `SEARCH-UI-01` | Type and submit a regular search term                        | One lexical request contains normalized query, current filters/scope/depth, offset zero, and correct page size; loading and result states are accessible | Planned |
| `SEARCH-UI-02` | Submit the same term in AI search                            | One hybrid request retains the same scope/filter contract and exposes AI-specific progress/failure state without mutating the query                      | Planned |
| `SEARCH-UI-03` | Change a filter with active results                          | Offset resets, one replacement request includes the new normalized filters, visible chips/sidebar agree, and stale results are not presented as current  | Planned |
| `SEARCH-UI-04` | Rapidly type queries, switch mode, or change filters         | Debounce/cancellation policy executes correctly; only the latest request may commit results, metadata, counts, or errors                                 | Planned |
| `SEARCH-UI-05` | Load another page/infinite-scroll                            | Request uses the correct offset/cursor/session; existing results remain stable and new results append once in backend order                              | Planned |
| `SEARCH-UI-06` | Navigate away/back or restore dashboard state                | Query, mode, depth, filters, selected view, sort, and results/session restore according to the cache contract without firing duplicate searches          | Planned |
| `SEARCH-UI-07` | Zero results, recoverable error, auth/usage error, and retry | Each state is distinguishable; retry reuses current inputs once and stale prior results are not mislabeled as current                                    | Planned |
| `SEARCH-UI-08` | Render every content type in list/grid and open a result     | Stable entity ID/order, snippet/chunk context, note/reference indicators, tags, named entities, and viewer routing remain consistent across modes        | Planned |

UI tests use a typed search fake and deterministic streaming events; they do not run embeddings, RPC ranking, or live LLM rewrites. One browser sentinel per mode crosses the real local backend and database.

### Backend retrieval and ranking flows

| ID                  | Scenario                                                                  | Required result                                                                                                                                       | Status  |
| ------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `SEARCH-LEX-01`     | Execute every lexical term fixture                                        | Exact eligible IDs, order, lexical debug components where enabled, and snippets/chunk matches agree with the oracle                                   | Planned |
| `SEARCH-HYB-01`     | Execute hybrid with fixed rewrite and embeddings                          | Exact candidate membership, channel provenance, deduplication, fusion/rank constraints, and filters agree with the fixture                            | Planned |
| `SEARCH-HYB-02`     | Rewrite detects content type/required terms                               | Planned query and detected filters follow the recorded response but cannot override explicit user filters or broaden access scope                     | Planned |
| `SEARCH-HYB-03`     | Semantic query or anchor embedding fails                                  | Search follows the declared lexical/query-only fallback, reports debug/error metadata, and never returns an unfiltered or prior result set            | Planned |
| `SEARCH-HYB-04`     | Rerank disabled, enabled, malformed, timeout, and partial response        | Candidate membership remains fixed; accepted rerank only reorders its allowed window and fallback order is deterministic                              | Planned |
| `SEARCH-STREAM-01`  | Compare streamed and collected/non-streamed execution                     | Final ordered IDs, related content, metadata, usage, pagination/session data, and errors are semantically identical                                   | Planned |
| `SEARCH-SESSION-01` | Continue a search session across pages                                    | Session/query fingerprint matches the current inputs; changed query/filter/mode cannot reuse stale candidates or offsets                              | Planned |
| `SEARCH-INDEX-01`   | Insert/update/delete content, text, tags, notes, chunks, and embeddings   | The next search reflects every index-affecting mutation and removes deleted/inaccessible artifacts from both retrieval channels                       | Planned |
| `SEARCH-SEC-01`     | Search private/public/shared scopes with debug and related-content output | Authorization is enforced before and after retrieval; hidden IDs/text cannot leak through counts, scores, tags, chunks, references, or named entities | Planned |

### AI/hybrid relevance evaluation

Keep quality evaluation separate from deterministic correctness:

- extend `server/src/features/search/testing/query-intent-eval-set.json` with versioned query categories, expected detected types/required terms, and ambiguity labels
- maintain a versioned corpus of production-shaped, privacy-safe content with human relevance judgments per query
- report recall@K, precision@K, MRR/NDCG or the project-approved rank metric, zero-result rate, filter-violation count, and latency/usage distributions by query category
- compare lexical baseline, hybrid without rerank, and the production hybrid configuration
- define hard gates for access/filter violations and regression budgets for relevance/latency rather than asserting one exact rank for every semantic query
- record model, embedding model/dimension, prompt/planner version, ranking configuration/pipeline fingerprint, fixture revision, and environment with each run
- use frozen rewrite/embedding/rerank fixtures in PR correctness tests; run provider-backed quality evaluation only in the opt-in/scheduled eval workflow

No relevance score can excuse an incorrect filter, access leak, duplicate, or pagination error. Correctness gates run before quality metrics are interpreted.

### Shared search test infrastructure to extract

- one exhaustive search manifest generated from search modes, `SearchContentInput`, `SearchEntitiesFilters`, Flow 5 filters/operators, and `SEARCH_FILTER_CONTENT_TYPES`
- a checked-in query registry with hand-authored eligible IDs, rank constraints, planner expectations, and combination tags
- the extended Flow 5 corpus seeder for search units, chunks, index vectors, embeddings, notes, references, access scopes, and score ties
- fixed query rewrite, embedding, semantic-anchor, and rerank fixtures injected through the production backend test-service wrapper
- deterministic covering-array generation with stable case IDs, seed, shrink/reproduction output, and manifest exhaustiveness checks
- exact ordered-ID, filter-subset, access-no-leak, score/rank-tie, chunk-context, related-content, and pagination assertions
- search-session, streaming-event, slow/stale request, cancellation, and retry helpers
- database assertions for search vectors, chunks, embeddings, relationship updates, and deletion cleanup
- a versioned quality-eval runner/report distinct from the normal correctness suite
- a compact browser harness for lexical/hybrid mode switching, filter application, pagination, and result identity

Current implementation anchors are `common/src/features/cloud-functions/services/types.ts` (`SearchContentInput`), `common/src/features/search/types.ts` (`SearchEntitiesFilters` and content-type registry), `common/src/features/search/logic/`, `client/src/features/search/ui/search-container/`, `client/src/features/search/ui/search-filter-sidebar/`, `server/src/features/search/logic/`, `server/src/features/search/functions/search-content.ts` and `stream-search.ts`, `server/src/features/search/services/index.ts`, the `lexical_search_v2`/`hybrid_search_v2` database RPCs, and `server/src/features/search/testing/query-intent-eval-set.json`. Flow 5 remains authoritative for view/filter behavior; keep cross-references rather than duplicating its configuration registry.

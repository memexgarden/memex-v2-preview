# Durable Save Content Processing Pipeline

This file applies to backend feature code under `server/src/features`.
It is specifically here because the durable save-content pipeline crosses these
feature folders:

- `page-interactions/handlers/save-content-entity.ts`
- `content-processing/utils/processing-requests.ts`
- `content-enrichment/handlers/enrich-content.ts`
- `search/handlers/index-content.ts`
- search indexing and embedding job helpers under `search/`

Read this before changing save-content, enrichment, indexing, transcript fetches,
selector indexing, or embedding fan-out behavior.

For unrelated backend feature work, continue to follow the repo-wide feature
architecture rules. This file adds durable save-content pipeline rules; it does
not replace the normal `logic/`, `storage/`, and `services/` boundaries.

## Architecture

The save-content pipeline is a durable, observable wrapper around the existing
business flow:

```text
save-content-entity
  -> fetch and initial save
  -> enrich-content
  -> index-content
      -> selector/search chunk persistence
      -> Qdrant point writes and chunk embeddings, run directly in the same call
```

The functions process runs the main stages inline. A save that needs media
transcription can queue separate requests for the media transcription worker
and defer indexing until transcription completes.

The main durable state object is the
`public.content_processing_requests` table. Each call to
`save-content-entity` should create one row as early as possible, before doing
external API work. A new save of an item whose earlier save failed in the fetch
stage reuses that failed row instead: it stores the new payload and counts one
more `fetch_attempts`. The item is its payload's `type` plus its `url`,
`external_id` or `id`; a payload with none of them reuses only a row with the
identical payload.

That row stores:

- the parsed `save-content-entity` payload in `original_payload`
- caller/user context such as `user_id` and `source`
- `content_entity_id` and `content_type` once known
- the current linear stage: `fetch`, `enrichment`, `indexing`, or `completed`
- per-stage status, attempts, timestamps, and error text
- a small `result_payload` for IDs and summary metadata useful to callers
- enough replay context to rerun from the stored parsed payload

Do not store the raw HTTP body, auth headers, bearer tokens, or service secrets
in the processing row.

`processingRequestId` is internal orchestration plumbing. Do not add it to the
public save-content API contract unless the caller-facing contract is explicitly
changed. Preserve existing payload and response shapes for clients and other
cloud functions.

The main row is the arbiter of overall completion. A pipeline is complete only
when the main row has successful or intentionally skipped status for the linear
stages that apply to the content type. For indexed content, the `indexing` stage
is not complete until indexing-owned child work is also complete.

The durable row does not replace content-entity lifecycle status values such as
`enrichment-done` and `indexing-done`. These values live in
`content_entities.lifecycle_status` and still gate enrichment/indexing behavior
and storage assertions. Keep both layers consistent.

## Durable State and Recovery

One row per request records the linear content pipeline:

```text
content_processing_requests
  fetch/save status
  enrichment status
  indexing status
```

Embedding state lives on the existing `content_search_chunks` rows
(`embedding_status`, `embedding_last_error`). Do not create separate embedding
job rows. The PDF-specific pipeline retains its separate processing contract.

These rows record status and recovery state. Inline work uses process-wide
concurrency limits and short retries inside the call. Do not add job queues,
claims, leases, `pg_notify`/`LISTEN` wake-ups, sweeps or interval timers to
this pipeline.

The same rule holds for all background work: imports, PDFs, transcription,
named entities, auto-tagging, chats and the v1 migration. The code that causes
the work names the exact item. It calls the worker (`POST /run/<runner>`), or
for saves and chats it does the work in the functions process.

While a process works on an item, it holds the item's key with the
`workOwnership` service, which uses a Postgres session lock. Recovery runs when
a process starts, and never on a repeating timer. On Railway, the functions
server runs it a second time after the old process of a deploy has drained.
Recovery continues unfinished items of the last 24 hours (v1
migration: 7 days) whose key is free, so it never touches live work. For saves,
bulk imports, PDFs, media transcription and the v1 migration, it ends older
items as `failed` with a message for the user. There is one exception: an older
save that only misses its tags ends as `completed` with its tagging `skipped`,
and the user gets no message. For saves,
the functions process does this in
`content-processing/logic/content-processing-recovery-logic.ts`. A failure that
persists after the in-call retries marks the item `failed`; the user can retry
it, and no timer does.

Callers that wait for a stage poll compact database status for that one
request. Do not add a status cloud function just to wait for a stage.

Future database access should follow the repo architecture guide: put reusable
queue/status queries behind feature storage methods when adding new behavior.
Some current pipeline code calls the database/RPCs directly because it wraps
existing handler code; do not spread that pattern further without a narrow
reason.

## Stage Principles

### Fetch and Initial Save

Fetch/save lives in `save-content-entity`.

This stage should:

- create the `content_processing_requests` row immediately
- treat the initial row as the first `fetch` attempt already running
- preserve the existing public payload and response shapes
- run the current fetch and base persistence logic without changing storage
  semantics
- persist the same base content rows, user library rows, relationships, and
  initial metadata that the old flow persisted
- mark `fetch` completed only after those base rows are durably written
- record `content_entity_id`, `content_type`, and small result metadata when
  known
- mark `fetch` failed with stage/error details if validation, external fetch, or
  base persistence fails

Do not move enrich-only or index-only work into fetch just to make a caller wait
less. If a caller needs enriched data, use `waitForEnrichment`.

PDF is a special case today. The generic save path schedules the existing PDF
ingestion/indexing pipeline and marks the durable save-content row completed
with the enrichment/indexing stages skipped for this wrapper. Do not fold the
PDF processing internals into this queue unless the PDF pipeline itself is
intentionally redesigned.

### Enrichment

Enrichment is scheduled from `save-content-entity` and executed through
`content-enrichment/handlers/enrich-content.ts`.

This stage should:

- keep existing content-type enrichment internals intact
- fetch and persist metadata, transcripts, summaries, media metadata, and other
  enriched fields according to the existing content-type behavior
- receive and forward `processingRequestId` when the call is part of a durable
  pipeline
- mark `enrichment` running before the enrich operation starts
- mark `enrichment` completed only after the required enriched fields are
  persisted
- mark `enrichment` failed if the enrichment operation fails
- schedule indexing through the existing `index-content` handoff after
  enrichment succeeds, unless that content type intentionally skips indexing

When adding a new content type, put network-heavy or metadata-expanding work in
the content-type enrichment function, not in generic orchestration code.

If a content-type enricher returns a deferred result, be precise about which
promise contains the data required by `waitForEnrichment`. Required transcript,
metadata, or media fields must be persisted before the required result resolves.
Background-only work must not be necessary for the existing wait response shape
unless it is moved into the required result.

### Indexing

Indexing is scheduled from enrichment and executed through
`search/handlers/index-content.ts`.

This stage should:

- keep selector, chunk, search document, and embedding business logic in the
  existing indexing modules
- mark `indexing` running before index work starts
- persist selectors/search chunks exactly as the existing indexing logic expects
- write the entity's Qdrant points and embed its pending chunks in the same
  call, before the stage completes
- mark `indexing` completed only after selector/search-chunk work, the Qdrant
  writes and the required embeddings have completed
- roll embedding failures up into the main request's `indexing` status and
  retain the failure details on the chunk rows

The main processing row must not mark the overall pipeline completed just
because indexing was handed off. It may complete only after indexing and its
embeddings have actually succeeded or been intentionally skipped.

Chunk embedding work becomes `pending` on its own search-chunk row during
persistence. Embedding writes are fenced by the chunk's source text, so a
concurrent re-index that changed the text cannot be overwritten by a stale
vector. Cancelled chunks are not successful embedding work.

## Wait Flags

The save-content API supports realtime request patterns for both client calls
and cloud-function-to-cloud-function calls. These flags exist so callers can
trade latency for stronger availability of downstream data without changing the
public response contract.

### `waitForFetch`

Use `waitForFetch` when the caller needs the fastest possible return after the
external fetch and initial base save are done.

Typical cases:

- a client asks to fetch a transcript or save a URL and wants the fetched/base
  data immediately
- the caller does not need enrichment or indexing to finish before responding

Behavior:

- `save-content-entity` does the external fetch inline
- the response may return as soon as the fetched/base response data is available
  for fast-path compatibility
- the durable request's `fetch` stage completes only after the base rows are
  durably written, which may happen in the background tail for fast
  `waitForFetch` saves
- enrichment and indexing continue in the background unless the content type
  intentionally skips them

### `waitForEnrichment`

Use `waitForEnrichment` when the caller needs enriched metadata or transcripts
before continuing.

Typical cases:

- cloud-function-to-cloud-function calls for AI chat where every second matters
  but the chat needs transcript or enriched content metadata
- client flows that need the enriched entity in the existing response shape

Behavior:

- fetch/base save still happens first
- enrichment is invoked for this exact request
- the caller waits by polling compact database status for this request, not by
  calling extra status cloud functions
- the response shape must remain compatible with the old save-content response
- if the wait times out, throw or return a typed retryable pending signal with
  request id, current stage, and retry metadata

### `waitForIndexing`

Use `waitForIndexing` only when the caller must know that content is searchable
or embeddable before continuing.

Typical cases:

- a backend flow needs search chunks and embeddings before running retrieval
- a test needs deterministic completion of selector/chunk/embedding work

Behavior:

- enrichment completes first
- indexing is invoked for this exact request
- indexing waits for required selector/search-chunk and embedding fan-out
- completion means the main request's `indexing` stage is completed, not merely
  that indexing was scheduled

Prefer not to use `waitForIndexing` for ordinary client saves. It is the most
expensive wait mode and can be slower than the user-facing save experience
needs.

## Adding Pipeline-Compliant Content Types

When adding or changing a content type, preserve the step boundaries.

1. Fetch/save should identify the content, persist base rows, and return the
   existing response shape.
2. Enrichment should perform content-type-specific metadata expansion and
   transcript/media fetching.
3. Indexing should turn persisted content into selectors and search chunks.
   Store embedding state on the search chunk rows.
4. Embeddings and Qdrant writes run inside the indexing stage's own call.

Do not add content-type-specific branching to the durable processing helper
unless it is truly orchestration-level behavior. Prefer content-type modules for
content-type business rules.

Also follow the canonical content-type checklist in
`docs/for-agents-internal/adding-content-types-checklist.mdx`. At minimum, new
content types normally need updates to shared content types and URL detection,
`ENRICHABLE_CONTENT_TYPES`, the enrichment switch, `index-content-worker`
`loadHandler`, a search indexing handler, and search UI result rendering.

For new enrichment work:

- accept and forward `waitForEnrichment` according to existing conventions
- include the enriched entity only when the existing API contract requires it
- persist enriched fields before marking enrichment completed
- if the work can fail independently and should be replayable, record the
  failure on the enrichment stage rather than swallowing it

For new indexing or selector work:

- create selectors and search chunks through the established indexing paths
- make selector rows the provenance source for embeddings where applicable
- for large or transcript-like content, persist canonical `content_search_chunks`
  and attach embeddings with `search_chunk_id`
- use stable selector/search-chunk IDs based on source identity, not current text
- embed only unfinished chunks, directly in the indexing call
- make embedding completion determine indexing completion
- roll child job failures up to `content_processing_requests.indexing_status`

Do not generate embeddings from transient chunks that are never persisted. See
`docs/for-agents-internal/embedding-provenance.mdx` before changing chunking or
embedding provenance.

For replay:

- use the stored parsed `original_payload`
- create a new processing row linked with `parent_request_id`
- do not mutate the historical request row to pretend it is a new attempt
- preserve the original caller/user context where possible

## Error Handling

Every stage transition should be explicit:

- `running` before stage work starts
- `completed` after durable writes are done
- `skipped` when a stage intentionally does not apply
- `failed` with attempts and error text when a stage fails

Errors should remain investigable from the durable row. Avoid patterns that log
an error but leave the request in an ambiguous running state.

If a wait times out but processing may still finish, do not mark the stage
failed solely because of the timeout. Return a retryable pending signal that
includes the processing request id and current stage.

`ContentProcessingPendingError` represents an in-progress stage, not a failed
stage. Catch blocks should rethrow it without marking the current stage failed.

## Compatibility Rules

The durable processing layer is orchestration. It must not change business
storage outcomes.

When changing this architecture:

- preserve existing `save-content-entity` payloads and response shapes
- preserve existing `waitForFetch`, `waitForEnrichment`, and `waitForIndexing`
  semantics from the caller's perspective
- keep existing storage assertions valid for content rows, user library rows,
  relationships, selector rows, search chunks, and embeddings
- add tests for processing request rows, transitions, failures, replay, and
  pending timeout behavior separately from existing storage assertions
- avoid changing fetch, enrich, or index internals unless the content-type
  behavior itself requires it

If a test failure appears to require broad behavior changes to save, enrichment,
or indexing internals, stop and make the tradeoff explicit before changing the
pipeline boundary.

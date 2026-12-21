# Firestore -> Memex Database Per-User Migration Spec

## Scope

- Source: `users/{uid}/**`
- Exclude: `users/{uid}/searchIndex/**`
- Include: `sharedData/transcripts/YouTubetranscriptsandsummaries/{youtubeId}/languages/*` (YouTube transcript + summary backfill)
- The destination user ID comes from the authenticated Memex request. Memex stores auth users in `memex_auth."user"`. The migration resolves the source Firebase UID from the request or the Memex profile settings.

## Destination Tables

- `user_profiles`
- `user_public_profiles`
- `content_entities`
- `user_content_entities`
- `user_content_entity_tags`
- `user_content_entity_references`
- `user_tags`
- `user_folders`
- `user_prompt_templates`
- `user_profiles.entitlements` JSONB (from old `entitlements/current`)

## Core Rules

1. Idempotent upsert style wherever possible.
2. Preserve old timestamps when present.
3. Convert Firestore epoch millis to ISO timestamps for SQL timestamp columns.
4. Keep legacy/source-specific fields inside `content_entities.metadata`.
5. Do not store inline `tagIds` or `referenceContentIds` as source of truth; normalize to junction tables.

## ID Strategy

1. Maintain a per-run in-memory map: `legacyContentId -> newContentEntityUUID`.
2. For YouTube, Twitter, Reddit, and LinkedIn, generate a UUIDv5 from `shared-content:{legacyId}`. For web content, use `{userId}:{legacyId}`. These rules also apply when the legacy ID is already a UUID.
3. For other types, reuse a valid legacy UUID or generate a UUIDv5 from `{userId}:content:{legacyId}`. For images, use the parsed legacy image ID.
4. Keep `external_id = legacyContentId` for traceability.
5. Maintain map `contentEntityUUID -> userLibraryUUID` after `user_content_entities` inserts.
6. Apply same deterministic strategy for tags/folders if needed (or reuse if already UUID).

## Collection Mappings

### 1. `users/{uid}` -> `user_profiles` and `user_public_profiles`

- Map:
    - `user_profiles.id` is the authenticated Memex user ID.
    - `email`, `picture`, and legacy `featurebaseJwtToken` go in `user_profiles`. The token column is `featurebase_jwt_token`.
    - The legacy `name` goes in `user_public_profiles.display_name`.
    - `settings` JSON
    - `entitlements` set later from `entitlements/current`
    - `created_at`, `updated_at` from Firestore if present, else now

### 2. `users/{uid}/entitlements/current` -> `user_profiles.entitlements`

- Store entitlement payload as JSONB, preserving app-compatible shape.

### 3. `users/{uid}/contentEntities/{id}` (non-selector types) -> `content_entities` + `user_content_entities`

- Insert one `content_entities` row per doc:
    - `id = mapped UUID`
    - `type`
    - `user_id` for user-owned content types
    - `external_id = legacy id`
    - `metadata = doc minus structural fields`
- Insert one `user_content_entities` row linking this user to the content entity.
- Old `tagIds` are collected for later insertion into `user_content_entity_tags`.
- Old `referenceContentIds` are collected for later insertion into `user_content_entity_references`.

### 4. Embedded selectors in old annotation docs (`annotation.selectors`) -> selector rows

- Create separate `content_entities` rows with `type = 'selector'`.
- Store selector fields in `metadata`.
- Create corresponding `user_content_entities` rows.
- Store selector target as target `user_content_entities.id` in metadata (new model behavior).

### 5. `users/{uid}/contentSourceEntities/{id}` -> merge into `content_entities.metadata`

- For each content document, load the source document with the same Firestore ID.
- If the source document is within the migration window, normalize its fields and merge them into the metadata before writing the content row. Each overlapping key takes the normalized source value.

### 5a. `sharedData/transcripts/YouTubetranscriptsandsummaries/{youtubeId}/languages/*` -> localized YouTube metadata

- Lookup key: YouTube content entity `external_id` (`youtubeId`).
- Merge into `content_entities.metadata` under language-keyed maps:
    - `transcript: { "<lang>": TranscriptSegment[] }`
    - `summary: { "<lang>": string }`
- Legacy scalar transcript/summary metadata is coerced into the map form before merge.
- Malformed language docs are skipped with warnings; migration continues.

### 6. `users/{uid}/tags/{tagId}` -> `user_tags`

- Map `id`, `user_id`, `name`, timestamps.
- Relationships to content become `user_content_entity_tags` (from old `contentEntities[].tagIds`).

### 7. `users/{uid}/tagFolders/{folderId}` + `folderMembers` -> `user_folders`

- `user_folders`: `id`, `user_id`, `name`, `parent_id`, `members` JSON array, timestamps.
- `folderMembers` subcollection is folded into `user_folders.members`.
- Tag members in `user_folders.members` use the mapped tag ID.

### 8. `users/{uid}/aiChatThreads/{threadId}` + `/messages/{messageId}` -> `chatThread` content entities

- Represent each thread as `content_entities(type='chatThread')` + `user_content_entities`.
- Put thread fields and ordered messages array into `metadata.messages`.
- Thread content links map to `user_content_entity_references`.

### 9. `users/{uid}/promptTemplates/{templateId}` -> `user_prompt_templates`

- `id` is a UUID. Reuse a valid legacy UUID or generate a UUIDv5 from `{userId}:prompt:{legacyId}`. Store `user_id`, `data` JSON, and timestamps.

### 10. `users/{uid}/contentEntities/{id}/embeddings/{embeddingId}` -> SKIPPED

- Embeddings are intentionally **not** migrated.
- Rationale: old embeddings may be stale/incompatible; regenerate via the new Postgres/FTS + embedding pipeline after migration.
- Fixture payloads can still include old embeddings to assert they are ignored.

## Execution Order

Phases that process collections read and write one page at a time. After each step, the migration saves a checkpoint.

1. Upsert the private and public profiles.
2. Upsert tags, then folders.
3. Migrate assets before content so image references can resolve.
4. Build the content rows with source metadata and localized YouTube data. Upsert them with their library entries, selectors, and tag links.
5. Upsert chat threads and their messages, then prompt templates.
6. Write the remaining content references.
7. Update `user_profiles.entitlements`.
8. Rebuild annotation text, then run indexing if enabled for the migration mode.

## Conflict and Edge Handling

- Missing referenced content/tag: skip relation and log warning.
- Upsert tag relations on `(user_library_id, tag_id)` and content references on `(source_library_id, target_library_id)`.
- Missing timestamps: use current time.
- Empty collections: no-op.
- Partial rerun: safe via upsert + deterministic ID mapping.

## Validation Checklist

1. Count of migrated content docs vs old docs (excluding `searchIndex`).
2. Count of tags/folders/templates matches source.
3. For each content item, relation counts for tags/references match source.
4. Random sample of annotations confirms selectors + references resolve.
5. User can load library, tags, chat threads, and content views without runtime errors.

## Runtime Orchestration (Edge-safe)

- The edge function supports 3 actions:
    - `start`: initialize resumable migration state.
    - `status`: read current migration state/progress.
    - `process`: execute one bounded chunk and persist checkpoint.
- Checkpoints are stored in `user_profiles.settings.firestoreMigrationV1`.
- The process is resumable/idempotent:
    - The worker resumes from the last checkpoint independently of the app session.
    - Re-running `process` keeps progressing phase-by-phase until `complete`.
- Phases:
    - `profile -> tags -> folders -> assets -> content -> threads -> prompts -> relations -> entitlements -> recreateAnnotationText -> indexing -> complete`
- The migration worker calls `start` and `process`. The app can call `status` to read progress when it opens or resumes.

## Test Strategy

### Local integration testing

Ready-made assets:

- Fixture JSON:
    - `server/functions/migrate-user-data/fixtures/sample-user.json`
    - Includes representative `contentEntities` for: `web`, `youtube`, `twitter`, `reddit`, `linkedin`, `pdf`, `image`, `transcribedMedia`, and `annotation` (with nested selector).
    - Also includes sample legacy embeddings to verify they remain unmigrated.

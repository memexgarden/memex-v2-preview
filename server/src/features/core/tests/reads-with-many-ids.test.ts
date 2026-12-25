/**
 * Each query names IDs in its URL. The database repeats the URL in a header of
 * its answer, and Node refuses a header above 16 KB. Above about 800 IDs the
 * server refuses the request itself, and then a write fails too.
 */
import { Effect } from "effect";
import { expect, onTestFinished, test } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { AutoTaggingStorage } from "../../auto-tagging/storage/auto-tagging-storage";
import { MediaTranscriptionStorage } from "../../media-transcription/storage/media-transcription-storage";
import { deleteStaleReferences } from "../../memex-v1-migration/utils/annotation-import";
import { loadUserOwnedContentIds } from "../../memex-v1-migration/utils/user-owned-content-ids";
import { SearchViewKeywordsStorage } from "../../search/storage/search-view-keywords-storage";
import { setupDatabaseDeps } from "../live/setup-deps";
import { createTestBackend } from "./api";
import { createTestBackendServices } from "./test-services";
import { runBoundaryEffect } from "../utils/boundary-effect";

const COUNT = 850;

async function setup() {
  const backend = await createTestBackend();
  // The account goes with all its rows, which can take longer than 10 seconds.
  onTestFinished(() => backend.close(), 60_000);
  pointBackendCodeAtNamespace(backend);
  const user = await backend.createUser();
  const { storage } = setupDatabaseDeps({
    services: createTestBackendServices(),
  });
  /** `$1` is the user. The query returns the IDs of its rows. */
  const insert = async (sql: string, ...values: unknown[]) =>
    (
      await backend.db.query<{ id: string }>(sql, [user.id, ...values])
    ).rows.map(({ id }) => id);
  const addContent = (type: string, metadata: object, count = COUNT) =>
    insert(
      `insert into public.content_entities (type, user_id, external_id, metadata)
       select $2, $1, gen_random_uuid()::text, $3
         from generate_series(1, $4::int) returning id`,
      type,
      metadata,
      count,
    );
  return { addContent, backend, insert, storage, user };
}

/** The sorted IDs, or the text of the failure, so that one test shows all. */
const idsOf = (read: Effect.Effect<Iterable<string>, unknown>) =>
  runBoundaryEffect(read).then(
    (ids) => [...ids].toSorted(),
    (error: unknown) => `failed: ${String((error as Error).message ?? error)}`,
  );

test("reads the content, notes and selectors of a large page", async () => {
  const { addContent, backend, insert, storage, user } = await setup();
  const db = backend.serviceClient;
  const [threadId] = await addContent("chatThread", {}, 1);
  const selectorIds = await addContent("selector", {
    selector_type: "summary",
  });
  const noteIds = await addContent("annotation", { private: true });
  const link = (targetIds: string[], type: string) =>
    insert(
      `insert into public.content_entities_relationships
         (source_id, target_id, relationship_type)
       select $2, id, $4::public.content_entity_relationship_type
         from unnest($3::uuid[]) id where $1::uuid is not null returning id`,
      threadId,
      targetIds,
      type,
    );
  await link(selectorIds, "selector");
  await insert(
    `insert into public.user_content_entities (user_id, content_id, content_type)
     select $1, id, 'annotation' from unnest($2::uuid[]) id returning id`,
    noteIds,
  );
  const chunkIds = await insert(
    `with chunk as (
       insert into public.content_search_chunks
         (content_entity_id, chunk_type, ordinal, text, strategy_key, strategy_version)
       select $2, 'image_description', part, 'Image ' || part, 'canonical-chunks', 1
         from generate_series(0, $3::int - 1) part where $1::uuid is not null
       returning id, ordinal
     )
     insert into public.content_search_chunk_anchors
       (search_chunk_id, selector_content_entity_id, role)
     select id, ($4::uuid[])[ordinal + 1], 'primary' from chunk
     returning search_chunk_id as id`,
    threadId,
    COUNT,
    selectorIds,
  );
  const requestIds = await insert(
    `insert into public.content_processing_requests
       (source, user_id, original_payload)
     select 'media-transcription', $1, '{}' from generate_series(1, $2::int)
     returning id`,
    COUNT,
  );

  // Each selector and each chat also has a link to one saved page.
  const [pageId] = await addContent("web", {}, 1);
  const chatIds = await addContent("chatThread", {});
  await insert(
    `insert into public.content_entities_relationships
       (source_id, target_id, relationship_type)
     select id, $2, 'reference' from unnest($3::uuid[]) id
      where $1::uuid is not null returning id`,
    pageId,
    [...selectorIds, ...chatIds],
  );

  const { aiChat, pageInteractions, search, sharing } = storage;
  const autoTagging = new AutoTaggingStorage({ db });
  const rowIds = Effect.map((rows: { id: string }[]) =>
    rows.map(({ id }) => id),
  );
  expect({
    lookups: await idsOf(
      pageInteractions.listContentEntityLookupRows(noteIds).pipe(rowIds),
    ),
    summaries: await idsOf(
      pageInteractions.getThreadSummarySelectorIds({
        userId: user.id,
        threadId: threadId!,
      }),
    ),
    anchors: await idsOf(
      search
        .getPrimarySearchChunkAnchors(chunkIds)
        .pipe(
          Effect.map((rows) =>
            rows.map((row) => row.selector_content_entity_id),
          ),
        ),
    ),
    metadata: await idsOf(
      search.getContentEntityMetadataByIds(selectorIds).pipe(rowIds),
    ),
    privateNotes: await idsOf(sharing!.listPrivateAnnotationIds(noteIds)),
    imported: await idsOf(
      loadUserOwnedContentIds({ db }, { userId: user.id, contentIds: noteIds }),
    ),
    chunkTexts: await idsOf(search.getSearchChunkTexts(chunkIds).pipe(rowIds)),
    selectors: await idsOf(autoTagging.listSelectorIds(selectorIds)),
    selectorTargets: await idsOf(
      autoTagging.listRelationshipTargetIds(selectorIds),
    ),
    chats: await idsOf(aiChat!.getReferencingThreadIds(user.id, pageId!)),
    transcriptions: await idsOf(
      new MediaTranscriptionStorage({ db })
        .listProcessingRequestsByIds({
          source: "media-transcription",
          requestIds,
        })
        .pipe(rowIds),
    ),
  }).toEqual({
    lookups: noteIds.toSorted(),
    summaries: selectorIds.toSorted(),
    anchors: selectorIds.toSorted(),
    metadata: selectorIds.toSorted(),
    privateNotes: noteIds.toSorted(),
    imported: noteIds.toSorted(),
    chunkTexts: chunkIds.toSorted(),
    selectors: selectorIds.toSorted(),
    selectorTargets: [pageId],
    chats: chatIds.toSorted(),
    transcriptions: requestIds.toSorted(),
  });
}, 60_000);

test("reads many views, tags, connected clients and people", async () => {
  const { addContent, backend, insert, storage, user } = await setup();
  const guest = await backend.createUser();
  const viewIds = await insert(
    `with claims as materialized (
       select set_config('request.jwt.claims', '{"role":"service_role"}', true)
     )
     select public.create_view_with_ai($1, 'View ' || part, $3::jsonb) as id
       from claims, generate_series(1, $2::int) part`,
    COUNT,
    {
      version: 1,
      expression: { type: "group", operator: "AND", children: [] },
    },
  );
  const share = (sharedViewIds: string[]) =>
    insert(
      `with link as (
         insert into public.shared_resources
           (owner_user_id, resource_type, view_id, access_mode)
         select $1, 'view', id, 'granted' from unnest($2::uuid[]) id returning id
       )
       insert into public.shared_resource_grants
         (shared_resource_id, grantee_user_id, role)
       select id, $3, 'writer' from link returning id`,
      sharedViewIds,
      guest.id,
    );
  await share(viewIds);
  await share(Array.from({ length: COUNT }, () => viewIds[0]!));
  const tagIds = await insert(
    `insert into public.user_tags (id, user_id, type, name)
     select gen_random_uuid(), $1, 'tag', 'Tag ' || part
       from generate_series(1, $2::int) part returning id`,
    COUNT,
  );
  const ruleIds = await insert(
    `insert into public.user_auto_tagging_rules (user_id, tag_id, enabled, text_queries)
     select $1, id, true, '{memex}' from unnest($2::uuid[]) id returning id`,
    tagIds,
  );
  const [taggedId] = await addContent("web", {}, 1);
  await insert(
    `insert into public.user_content_entity_tags (user_id, content_entity_id, tag_id)
     values ($1, $2, $3) returning id`,
    taggedId,
    tagIds.at(-1),
  );
  const clientNames = await insert(
    `with client as (
       insert into public.mcp_oauth_clients (client_id, client_name, redirect_uris)
       select 'memex_' || gen_random_uuid(), 'Client ' || part, '{}'
         from generate_series(1, $2::int) part returning client_id, client_name
     ), token as (
       insert into public.mcp_oauth_refresh_tokens
         (token_hash, client_id, user_id, resource, scope, expires_at)
       select gen_random_uuid()::text, client_id, $1, 'mcp', 'api:read',
              now() + interval '1 day' from client returning client_id
     )
     select client_name as id from client`,
    COUNT,
  );
  const personIds = await insert(
    `with person as (
       insert into memex_auth."user" (id, name, email, "emailVerified")
       select id, 'Person', id || '@example.com', true
         from (select gen_random_uuid() id from generate_series(1, $2::int)
                where $1::uuid is not null) ids returning id
     ), profile as (
       insert into public.user_profiles (id, email)
       select id, id || '@example.com' from person
       on conflict (id) do update set email = excluded.email returning id
     )
     insert into public.user_public_profiles (user_id, display_name)
     select id, 'Person' from profile
     on conflict (user_id) do update set display_name = 'Person'
     returning user_id as id`,
    COUNT,
  );

  const keywords = new SearchViewKeywordsStorage({ db: backend.serviceClient });
  expect({
    views: await idsOf(
      keywords
        .listViewsByIds(viewIds)
        .pipe(Effect.map((rows) => rows.map(({ id }) => id))),
    ),
    sharedViews: await idsOf(
      keywords.listAccessibleSharedViewIds({ userId: guest.id, viewIds }),
    ),
    writers: await idsOf(keywords.listViewWriterUserIds(viewIds[0]!)),
    isTagged: await idsOf(
      keywords
        .hasAnyContentEntityTag({ contentEntityId: taggedId!, tagIds })
        .pipe(Effect.map((isTagged) => [String(isTagged)])),
    ),
    tags: await idsOf(
      storage
        .sharing!.getOwnerTagEntitiesByIds({ ownerUserId: user.id, tagIds })
        .pipe(Effect.map((tags) => tags.map(({ id }) => id))),
    ),
    rules: await idsOf(
      new AutoTaggingStorage({ db: backend.serviceClient })
        .getEnabledRulesByIds({ userId: user.id, ruleIds })
        .pipe(Effect.map((rules) => rules.map(({ id }) => id))),
    ),
    clients: await idsOf(
      storage
        .mcpServer!.listActiveClientsForUser(user.id)
        .pipe(
          Effect.map((clients) => clients.map((client) => client.client_name)),
        ),
    ),
    people: await idsOf(
      storage.user
        .getPublicUserProfilesByIds(personIds)
        .pipe(Effect.map((people) => people.map(({ userId }) => userId))),
    ),
  }).toEqual({
    views: viewIds.toSorted(),
    sharedViews: viewIds.toSorted(),
    writers: [guest.id],
    isTagged: ["true"],
    tags: tagIds.toSorted(),
    rules: ruleIds.toSorted(),
    clients: clientNames.toSorted(),
    people: personIds.toSorted(),
  });
}, 60_000);

test("removes the old references of an imported note, also at a second try", async () => {
  const { addContent, backend, insert } = await setup();
  const db = backend.serviceClient;
  const [noteId] = await addContent("annotation", {}, 1);
  const [keptId, ...staleIds] = await addContent("web", {}, COUNT + 1);
  await insert(
    `insert into public.content_entities_relationships
       (source_id, target_id, relationship_type)
     select $2, id, 'reference' from unnest($3::uuid[]) id
      where $1::uuid is not null returning id`,
    noteId,
    [keptId, ...staleIds],
  );
  let deletes = 0;
  let failsAt = 3;
  const failing = setupDatabaseDeps({
    services: createTestBackendServices(),
    fetch: async (input, init) => {
      const method = init?.method ?? (input as Request).method;
      if (method === "DELETE" && ++deletes === failsAt) {
        throw new TypeError("fetch failed");
      }
      return fetch(input, init);
    },
  });
  const cleanUp = () =>
    runBoundaryEffect(
      deleteStaleReferences(
        { db: failing.db },
        { annotationId: noteId!, expectedTargetIds: new Set([keptId!]) },
      ),
    );
  const left = async () =>
    (
      await db
        .from("content_entities_relationships")
        .select("target_id")
        .eq("source_id", noteId!)
    ).data!.map((row) => row.target_id);

  await expect(cleanUp()).rejects.toThrow("fetch failed");
  expect(await left()).toContain(keptId);
  expect(await left()).toHaveLength(COUNT + 1 - 400);

  failsAt = 0;
  await cleanUp();
  expect(await left()).toEqual([keptId]);
}, 60_000);

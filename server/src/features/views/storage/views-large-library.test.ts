/**
 * Reads that name each view, tag, link or page of a large library. The database
 * repeats the URL in a header of its answer, and Node refuses a header above
 * 16 KB, so one query cannot name all of them.
 */
import { Effect } from "effect";
import { expect, onTestFinished, test } from "vitest";
import {
  createAiPromptRulesKit,
  pointBackendCodeAtNamespace,
} from "../../auto-tagging/testing/test-ai-prompt-rules";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";

const COUNT = 450;

async function setup() {
  const backend = await createTestBackend();
  // The cleanup deletes each view with its own request.
  onTestFinished(() => backend.close(), 60_000);
  pointBackendCodeAtNamespace(backend);
  const user = await backend.createUser({ initialize: false });
  const { storage } = setupDatabaseDeps({
    services: createTestBackendServices(),
  });
  const insert = async (sql: string, ...values: unknown[]) =>
    (
      await backend.db.query<{ id: string }>(sql, [user.id, ...values])
    ).rows.map(({ id }) => id);
  const createViews = (count: number) =>
    insert(
      `with claims as materialized (
         select set_config('request.jwt.claims', '{"role":"service_role"}', true)
       )
       select public.create_view_with_ai($1, 'View ' || part, $3::jsonb) as id
         from claims, generate_series(1, $2::int) part`,
      count,
      {
        version: 1,
        expression: { type: "group", operator: "AND", children: [] },
      },
    );
  return { backend, createViews, insert, storage, user };
}

test("reads the links, access and tags of more than 420 views", async () => {
  const { backend, createViews, insert, storage } = await setup();
  const guest = await backend.createUser({ initialize: false });
  const viewIds = await createViews(COUNT);
  const linkIds = await insert(
    `insert into public.shared_resources
       (owner_user_id, resource_type, view_id, access_mode)
     select $1, 'view', id, 'granted' from unnest($2::uuid[]) id returning id`,
    viewIds,
  );
  const grantIds = await insert(
    `insert into public.shared_resource_grants
       (shared_resource_id, grantee_user_id, role)
     select link.id, $2, 'viewer' from public.shared_resources link
      where link.owner_user_id = $1 returning id`,
    guest.id,
  );
  const tagIds = await insert(
    `insert into public.user_tags (id, user_id, type, name)
     select gen_random_uuid(), $1, 'tag', 'Tag ' || part
       from generate_series(1, $2::int) part returning id`,
    COUNT,
  );

  const { sharing, views } = storage;
  const ids = (read: Effect.Effect<{ id: string }[], unknown>) =>
    Effect.runPromise(
      read.pipe(
        Effect.map((rows) => rows.map(({ id }) => id).toSorted()),
        Effect.catch((error) => Effect.succeed(String(error))),
      ),
    );
  expect({
    links: await ids(views!.listSharedResourcesForViews(viewIds)),
    grants: await ids(sharing!.listActiveGrantsForResources(linkIds)),
    tags: await ids(views!.listTagEntities(tagIds)),
    visited: await ids(sharing!.listSharedResourcesByIds(linkIds)),
  }).toEqual({
    links: linkIds.toSorted(),
    grants: grantIds.toSorted(),
    tags: tagIds.toSorted(),
    visited: linkIds.toSorted(),
  });
}, 60_000);

test("reads the relevance of more than 420 pages of a view", async () => {
  const { backend, createViews, insert, storage, user } = await setup();
  const kit = createAiPromptRulesKit(backend);
  const tagId = await kit.createTag(user, "Bread baking");
  const ruleId = await kit.createRule(user, {
    add_tag_ids: [tagId],
    ai_prompt: "Pages about baking bread",
  });
  const [viewId] = await createViews(1);
  const pageIds = await insert(
    `with page as (
       insert into public.content_entities (type, external_id, lifecycle_status, metadata)
       select 'web', 'https://example.com/' || gen_random_uuid(), 'enrichment-done', '{}'
         from generate_series(1, $2::int) returning id
     )
     insert into public.user_content_entities (user_id, content_id, content_type)
     select $1, id, 'web' from page returning content_id as id`,
    COUNT,
  );
  await insert(
    `insert into public.view_ai_filter_classifications
       (user_id, view_id, ai_filter_id, auto_tagging_rule_id, content_entity_id,
        classification_revision, relevance_score, explanation)
     select $1, $2, 'filter', $3, id, 1, 3, 'About bread'
       from unnest($4::uuid[]) id returning id`,
    viewId,
    ruleId,
    pageIds,
  );

  const relevance = await Effect.runPromise(
    storage.views!.listCurrentRelevanceClassifications({
      userId: user.id,
      viewId: viewId!,
      aiFilterId: "filter",
      revision: 1,
      contentEntityIds: pageIds,
    }),
  );
  expect([...relevance.keys()].toSorted()).toEqual(pageIds.toSorted());
}, 60_000);

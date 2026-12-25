import { Effect } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import {
  createAiPromptRulesKit,
  pointBackendCodeAtNamespace,
} from "../testing/test-ai-prompt-rules";
import { AutoTaggingStorage } from "./auto-tagging-storage";

const PAGE_COUNT = 1_050;
/** More than 1,000 rows for the pages of one query. */
const TAG_COUNT = 6;

it("reads all tags, matches and outcomes above the row limit of the database", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  const user = await backend.createUser({ initialize: false });
  const pages = await backend.db.query<{ id: string }>(
    `with page as (
       insert into public.content_entities (type, external_id, lifecycle_status, metadata)
       select 'web', 'https://example.com/' || gen_random_uuid(), 'enrichment-done', '{}'
         from generate_series(1, $2::int)
       returning id
     )
     insert into public.user_content_entities (user_id, content_id, content_type)
     select $1, id, 'web' from page returning content_id as id`,
    [user.id, PAGE_COUNT],
  );
  const contentEntityIds = pages.rows.map(({ id }) => id);
  const tags = await backend.db.query<{ id: string }>(
    `insert into public.user_tags (id, user_id, type, name)
     select gen_random_uuid(), $1, 'tag', 'Tag ' || tag
       from generate_series(1, $2::int) tag returning id`,
    [user.id, TAG_COUNT],
  );
  const tagIds = tags.rows.map(({ id }) => id);
  await backend.db.query(
    `insert into public.user_content_entity_tags (user_id, content_entity_id, tag_id)
     select $1, page, tag from unnest($2::uuid[]) page, unnest($3::uuid[]) tag`,
    [user.id, contentEntityIds, tagIds],
  );
  const otherUser = await backend.createUser({ initialize: false });
  await backend.db.query(
    `with tag as (
       insert into public.user_tags (id, user_id, type, name)
       values (gen_random_uuid(), $1, 'tag', 'Tag of another user') returning id
     )
     insert into public.user_content_entity_tags (user_id, content_entity_id, tag_id)
     select $1, $2, id from tag`,
    [otherUser.id, contentEntityIds[0]],
  );
  await backend.db.query(
    `insert into public.content_processing_requests
       (user_id, content_entity_id, original_payload, overall_status, source)
     select $1, page, '{}', 'completed', 'test-outcome'
       from unnest($2::uuid[]) page, generate_series(1, $3::int)`,
    [user.id, contentEntityIds, TAG_COUNT],
  );

  const { db } = setupDatabaseDeps({ services: createTestBackendServices() });
  const storage = new AutoTaggingStorage({ db });
  const query = { userId: user.id, contentEntityIds };

  const tagIdsByPage = await Effect.runPromise(
    storage.getTagIdsByContentEntityIds(query),
  );
  expect([...tagIdsByPage.values()].map(({ size }) => size)).toEqual(
    Array.from({ length: PAGE_COUNT }, () => TAG_COUNT),
  );
  const matches = await Effect.runPromise(
    storage.listViewExpressionContentEntityIds({
      expression: { type: "tag", tagId: tagIds[0]! },
      viewOwnerId: user.id,
      tagUserIds: [user.id],
      universeContentEntityIds: contentEntityIds,
    }),
  );
  expect(matches.toSorted()).toEqual(contentEntityIds.toSorted());
  const outcomes = await Effect.runPromise(
    storage.listAutoTaggingOutcomeRows(query),
  );
  expect(
    outcomes.filter(({ source }) => source === "test-outcome"),
  ).toHaveLength(PAGE_COUNT * TAG_COUNT);
}, 60_000);

it("reads the outcome and the newest relevance of a page", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  const user = await backend.createUser();
  const kit = createAiPromptRulesKit(backend);
  const pageId = await kit.addPage(user, "Sourdough");
  const tagId = await kit.createTag(user, "Bread baking");
  const ruleId = await kit.createRule(user, {
    add_tag_ids: [tagId],
    ai_prompt: "Pages about baking bread",
  });
  const finishedAt = "2026-12-01T10:00:00+00:00";
  await backend.db.query(
    `insert into public.content_processing_requests
       (user_id, content_entity_id, original_payload, overall_status, source,
        auto_tagging_status, auto_tagging_error, auto_tagging_finished_at,
        result_payload)
     values ($1, $2, '{}', 'failed', 'test-outcome', 'failed', 'No connection',
             $3, '{"aiConnectionUnavailable":{"auto_tagging":true}}')`,
    [user.id, pageId, finishedAt],
  );
  const view = await backend.callFunction<{ view: { id: string } }>(
    "create-view",
    {
      as: user,
      body: {
        title: "Bread",
        scope: { version: 1, expression: { type: "tag", tagId } },
      },
    },
  );
  expect(view.status).toBe(200);
  await backend.db.query(
    `insert into public.view_ai_filter_classifications
       (user_id, view_id, ai_filter_id, auto_tagging_rule_id, content_entity_id,
        classification_revision, relevance_score, explanation)
     select $1, $2, 'filter', $3, $4, revision, 6 - revision, 'About bread'
       from unnest(array[1, 3, 2]) revision`,
    [user.id, view.body.view.id, ruleId, pageId],
  );

  const { db } = setupDatabaseDeps({ services: createTestBackendServices() });
  const storage = new AutoTaggingStorage({ db });
  const outcomes = await Effect.runPromise(
    storage.listAutoTaggingOutcomeRows({
      userId: user.id,
      contentEntityIds: [pageId],
    }),
  );
  const [outcome] = outcomes.filter(({ source }) => source === "test-outcome");
  expect(outcome).toEqual({
    contentEntityId: pageId,
    source: "test-outcome",
    overallStatus: "failed",
    autoTaggingStatus: "failed",
    error: "No connection",
    connectionUnavailable: true,
    finishedAt: expect.any(String),
  });
  expect(new Date(outcome!.finishedAt)).toEqual(new Date(finishedAt));
  expect(
    await Effect.runPromise(
      storage.getRelevanceClassificationsByContentEntityIds({
        ruleId,
        contentEntityIds: [pageId],
      }),
    ),
  ).toEqual(new Map([[pageId, { revision: 3, relevanceScore: 3 }]]));
}, 60_000);

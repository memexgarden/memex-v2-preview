import { expect, it, onTestFinished } from "vitest";
import type { MemexActionId } from "@app/common/features/agent-actions/types";
import { pointBackendCodeAtNamespace } from "~/features/auto-tagging/testing/test-ai-prompt-rules";
import { runFunctionHandler } from "~/features/core/handlers/handler-effect";
import { setupDatabaseDeps } from "~/features/core/live/setup-deps";
import { createTestBackend } from "~/features/core/tests/api";
import { createTestBackendServices } from "~/features/core/tests/test-services";
import {
  executeAction,
  executeActionOptions,
} from "../handlers/execute-action";

it("finds a tag by its name in an account with more than 1,000 tags", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close(), 30_000);
  pointBackendCodeAtNamespace(backend);
  const user = await backend.createUser();
  const insert = async (sql: string) =>
    (await backend.db.query<{ id: string }>(sql, [user.id])).rows.map(
      ({ id }) => id,
    );
  await insert(
    `insert into public.user_tags (user_id, type, name)
     select $1, 'tag', 'Tag ' || part from generate_series(1, 1050) part returning id`,
  );
  const [tagId] = await insert(
    `insert into public.user_tags (id, user_id, type, name)
     select overlay(gen_random_uuid()::text placing 'ffff' from 1)::uuid, $1, 'tag', 'Reading list'
     returning id`,
  );
  const [contentId] = await insert(
    `with page as (
       insert into public.content_entities (type, user_id, external_id, metadata)
       values ('web', $1, gen_random_uuid()::text, '{}') returning id
     )
     insert into public.user_content_entities (user_id, content_id, content_type)
     select $1, id, 'web' from page returning content_id as id`,
  );
  const run = (actionId: MemexActionId, input: Record<string, unknown>) =>
    runFunctionHandler({
      handler: executeAction,
      input: { actionId, input },
      deps: {
        ...setupDatabaseDeps({ services: createTestBackendServices() }),
        request: new Request(backend.stack.apiUrl, { method: "POST" }),
        userId: user.id,
        getApiUrl: () => backend.stack.apiUrl,
      },
      options: executeActionOptions,
    });

  await run("tags.create", { name: "reading list" });
  await run("tags.ensure_on_contents", {
    contentIds: [contentId],
    tagName: "Reading List",
  });

  const { rows: tags } = await backend.db.query(
    `select t.id, array_agg(c.content_entity_id) as contents
       from public.user_tags t
       left join public.user_content_entity_tags c on c.tag_id = t.id
      where t.user_id = $1 and lower(t.name) = 'reading list' group by t.id`,
    [user.id],
  );
  expect(tags).toEqual([{ id: tagId, contents: [contentId] }]);
}, 60_000);

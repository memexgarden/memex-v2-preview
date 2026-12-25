import { Effect } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { describeRequest } from "../../core/tests/stop-point";
import { createTestBackendServices } from "../../core/tests/test-services";
import { pointBackendCodeAtNamespace } from "../testing/test-ai-prompt-rules";
import { AutoTaggingStorage } from "./auto-tagging-storage";

/** One page of the database, and two rows more. */
const ROW_COUNT = 1_002;

it.each([
  {
    name: "a row leaves the failed state",
    secondsBetweenRows: 1,
    change: "auto_tagging_status = 'completed'",
  },
  {
    name: "a row created at the same time as the others changes",
    secondsBetweenRows: 0,
    change: "auto_tagging_error = 'Failed again'",
  },
])(
  "reads every failed row when $name between two pages",
  async ({ secondsBetweenRows, change }) => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    pointBackendCodeAtNamespace(backend);
    const user = await backend.createUser({ initialize: false });
    const { rows } = await backend.db.query<{ content_entity_id: string }>(
      `insert into public.content_processing_requests
         (user_id, content_entity_id, original_payload, overall_status, auto_tagging_status, source, created_at)
       select $1, gen_random_uuid(), '{}', 'failed', 'failed', 'test-failure',
              timestamptz '2026-01-01' + $3::int * row * interval '1 second'
         from generate_series(1, $2::int) row
       returning content_entity_id`,
      [user.id, ROW_COUNT, secondsBetweenRows],
    );
    let isChanged = false;
    const { db } = setupDatabaseDeps({
      services: createTestBackendServices(),
      fetch: async (input, init) => {
        const response = await fetch(input, init);
        const request = describeRequest(input, init);
        if (isChanged || !request.includes("/content_processing_requests")) {
          return response;
        }
        isChanged = true;
        const page = (await response.clone().json()) as Array<{
          content_entity_id: string;
        }>;
        expect(page).toHaveLength(1_000);
        await backend.db.query(
          `update public.content_processing_requests set ${change}
            where user_id = $1 and content_entity_id = $2`,
          [user.id, page[0]!.content_entity_id],
        );
        return response;
      },
    });

    const failed = await Effect.runPromise(
      new AutoTaggingStorage({ db }).listFailedAutoTaggingRows({
        userId: user.id,
      }),
    );

    expect(failed.map((row) => row.contentEntityId).toSorted()).toEqual(
      rows.map((row) => row.content_entity_id).toSorted(),
    );
  },
  60_000,
);

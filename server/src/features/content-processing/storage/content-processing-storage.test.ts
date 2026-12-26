import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import { expect, onTestFinished, test } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import { ContentProcessingStorage } from "./content-processing-storage";

test("interrupted requests are all read, only recent and without excluded sources", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const ids: string[] = [];
  onTestFinished(async () => {
    await backend.db.query(
      "delete from public.content_processing_requests where id = any($1::uuid[])",
      [ids],
    );
  });
  // Far in the future, so that requests of other tests stay out of the result.
  const recent = "2999-01-02T00:00:00Z";
  const insert = async (
    count: number,
    values: {
      source?: string;
      status?: string;
      fetchStatus?: string;
      updatedAt?: string;
    } = {},
  ) => {
    const added = Array.from({ length: count }, () => randomUUID());
    ids.push(...added);
    await backend.db.query(
      `insert into public.content_processing_requests
         (id, source, original_payload, overall_status, fetch_status, updated_at)
       select id, $2, '{}'::jsonb, $3, $4, $5
         from unnest($1::uuid[]) as id`,
      [
        added,
        values.source ?? "save-content-entity",
        values.status ?? "running",
        values.fetchStatus ?? "completed",
        values.updatedAt ?? recent,
      ],
    );
    return added;
  };

  // More than one page of 500 rows.
  const expected = [
    ...(await insert(501)),
    ...(await insert(1, { source: "save-content-bulk-import-item" })),
  ];
  await insert(1, { updatedAt: "2998-12-31T00:00:00Z" });
  await insert(1, { status: "completed" });
  await insert(1, { source: "own-runner" });
  await insert(1, { source: "bulk-import" });
  await insert(1, { source: "memex-v1-migration" });
  await insert(1, {
    source: "save-content-bulk-import-item",
    fetchStatus: "running",
  });

  const result = await Effect.runPromise(
    new ContentProcessingStorage({
      db: backend.serviceClient,
    }).listInterruptedRequests({
      updatedSince: "2999-01-01T00:00:00Z",
      excludedSources: ["own-runner", "bulk-import"],
    }),
  );

  expect(result.map(({ id }) => id).sort()).toEqual(expected.sort());
});

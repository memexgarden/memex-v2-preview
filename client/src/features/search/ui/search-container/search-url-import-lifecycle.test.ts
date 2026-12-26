import { expect, it } from "vitest";
import { buildTestEntitlements } from "@/features/global-ui-state/ui/test-fixtures/content-script-harness";
import { holdCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { setupSearchApp } from "./test-search-app";

it("keeps and logs a failed URL import after the search closes", async () => {
  const { logic, cloud, logger, globalLogic, firstUser, sql } =
    await setupSearchApp({
      entitlements: buildTestEntitlements(),
    });
  const saves = holdCloudCalls(cloud, "save-content-entity");
  const url = "https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal";
  await logic.initialize();
  logic.setQuery(url);
  await expect(logic.submitQuery()).resolves.toBe("imported-urls");
  const { reply } = await saves.next();
  await logic.cleanup();
  reply.reject(new Error("Server unavailable"));

  await expect
    .poll(() => logger.entries)
    .toContainEqual({
      level: "error",
      message: "Failed to import shared URLs",
      fields: { error: new Error("Server unavailable") },
    });
  expect(Object.values(globalLogic.state.pendingSearchEntries)).toMatchObject([
    { url, loadState: "error", errorMessage: "Server unavailable" },
  ]);
  // The server never received the save, so it has no failed request to list.
  const { rows } = await sql.query(
    "select id from public.content_processing_requests where user_id = $1 and original_payload->'data'->>'url' = $2",
    [firstUser.id, url],
  );
  expect(rows).toEqual([]);
}, 30_000);

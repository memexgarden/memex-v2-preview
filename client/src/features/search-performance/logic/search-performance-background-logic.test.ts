import { expect, it } from "vitest";
import type { SearchPerformanceEvent } from "@app/common/features/search-performance/types";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { InMemoryErrorHandlingService } from "@/features/error-handling/services/in-memory-error-handling-service";

const buildRecord = (): SearchPerformanceEvent => ({
  id: crypto.randomUUID(),
  occurredAt: new Date().toISOString(),
  mode: "text",
  trigger: "submit",
  path: "edge-stream",
  outcome: "success",
  platform: "web",
  surface: "dashboard",
  pageOffset: 0,
  isFiltered: false,
  activeFilterKinds: [],
  changedFilterKinds: [],
  resultCount: 1,
  pageWasHidden: false,
  requestStartMs: 1,
  firstResultsMs: 2,
  resultsPaintedMs: 3,
  completeMs: 4,
  hydratedPaintedMs: 5,
  server: null,
});

it("stores what waits during a failed batch in the same flush and reports the failure one time", async () => {
  const { modules, services, firstUser, second, switchTo, holdNext, sql } =
    await setupSharedReadApp();
  const { searchPerformance } = modules;
  const { auth, errorHandling } = services;
  auth.getCurrentUserWithAccessToken = async () => {
    const user = await auth.getCurrentUser();
    const session = await auth.getCurrentSession();
    return user && session
      ? { ...user, accessToken: session.accessToken }
      : null;
  };
  const storedIds = async () => {
    const { rows } = await sql.query<{ id: string }>(
      "select id from public.search_performance_events where user_id = $1",
      [firstUser.id],
    );
    return rows.map((row) => row.id);
  };
  await searchPerformance.initialize();
  const firstBatch = holdNext("record_search_performance_events");

  await Promise.all(
    Array.from({ length: 20 }, () =>
      searchPerformance.recordSearchPerformanceEvent(buildRecord()),
    ),
  );
  await firstBatch.reached;
  const waiting = buildRecord();
  await searchPerformance.recordSearchPerformanceEvent(waiting);
  firstBatch.fail(new Error("Server unavailable"));
  await expect.poll(storedIds).toContain(waiting.id);

  // The records of an account do not go out with the token of the next one.
  const late = buildRecord();
  await searchPerformance.recordSearchPerformanceEvent(late);
  await switchTo(second);
  await searchPerformance.cleanup();
  const { rows } = await sql.query(
    "select id from public.search_performance_events where id = $1",
    [late.id],
  );
  expect(rows).toEqual([]);
  expect((errorHandling as InMemoryErrorHandlingService).errors).toHaveLength(
    1,
  );
}, 30_000);

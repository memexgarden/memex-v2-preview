import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { expect, it, onTestFinished, vi } from "vitest";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import type { SearchPerformanceBackgroundRemoteInterface } from "@/features/search-performance/logic/types";
import { SearchActivityLogic } from "./search-activity-logic";

const SUMMARY = "get_my_search_performance_summary";
const RECENT = "get_my_recent_searches";

/** The settings page over RPC, with the real Storage and an in-process database. */
async function setupPage() {
  const app = await setupSharedReadApp();
  await app.sql.query(
    "insert into public.user_query_events(user_id,type,query,created_at,applied_filters,search_result_count,search_result_content_entities) select $1,'search-fts','query '||n, now() - n * interval '1 hour','{}','0','[]' from generate_series(1,25) n",
    [app.first.user.id],
  );
  const requests: Request[] = [];
  vi.stubGlobal(
    "Request",
    class extends Request {
      constructor(input: RequestInfo | URL, init?: RequestInit) {
        super(input, init);
        requests.push(this);
      }
    },
  );
  const transport = new DirectRpcTransport();
  onTestFinished(() => transport.destroy());
  createRpcServer(transport, {
    searchPerformance: app.modules.searchPerformance,
  });
  const client = createRpcClient<{
    searchPerformance: SearchPerformanceBackgroundRemoteInterface;
  }>(transport);
  const reported: unknown[] = [];
  const page = new SearchActivityLogic({
    bgModules: {
      searchPerformance: client.searchPerformance,
      errorHandling: {
        events: { emitDetached: (event: unknown) => reported.push(event) },
      },
    } as never,
  });
  onTestFinished(() => page.cleanup());
  const sent = (name: string) =>
    requests.filter(({ url }) => url.endsWith(`/${name}`));
  return { ...app, page, reported, sent };
}

it("aborts both requests when the page closes and reports nothing", async () => {
  const { page, holdNext, sent, reported } = await setupPage();
  const gates = [holdNext(SUMMARY), holdNext(RECENT)];
  await page.initialize();
  await Promise.all(gates.map(({ reached }) => reached));
  await page.cleanup();
  expect(
    [...sent(SUMMARY), ...sent(RECENT)].map(({ signal }) => signal.aborted),
  ).toEqual([true, true]);
  for (const { release } of gates) release();
  expect(page.state).toMatchObject({ summary: null, recentSearches: [] });
  expect(reported).toEqual([]);
});

it("loads the data again when the page opens again", async () => {
  const { page, holdNext, sent } = await setupPage();
  const gate = holdNext(RECENT);
  await page.initialize();
  await gate.reached;
  await page.cleanup();
  await page.initialize();
  await vi.waitFor(() =>
    expect(page.state).toMatchObject({
      loadSummaryState: "success",
      loadRecentSearchesState: "success",
      hasMoreRecentSearches: true,
    }),
  );
  gate.release();
  expect(sent(RECENT)).toHaveLength(2);
  await page.loadMoreRecentSearches();
  expect(page.state.hasMoreRecentSearches).toBe(false);
  expect(page.state.recentSearches.map(({ query }) => query)).toEqual(
    Array.from({ length: 25 }, (_, index) => `query ${index + 1}`),
  );
});

it("shows and reports the database error", async () => {
  const { page, reported, sql } = await setupPage();
  const rename = (from: string, to: string) =>
    sql.query(
      `alter function public.${from}(integer, timestamptz) rename to ${to}`,
    );
  await rename(RECENT, "held_recent_searches");
  onTestFinished(async () => {
    await rename("held_recent_searches", RECENT);
  });
  await withExpectedConsoleCalls({
    expectations: [{ method: "error", messageIncludes: "does not exist" }],
    run: () => page.loadMoreRecentSearches(),
  });
  expect(page.state).toMatchObject({
    loadRecentSearchesState: "error",
    loadRecentSearchesError: expect.any(String),
  });
  expect(reported).toMatchObject([
    {
      type: "captureError",
      error: { code: expect.any(String) },
      options: { context: "settings-activity-load-recent-searches" },
    },
  ]);
});

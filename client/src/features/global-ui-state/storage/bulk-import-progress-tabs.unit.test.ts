import { Effect } from "effect";
import { Window } from "happy-dom";
import { expect, it } from "vitest";
import { WebChromeLocalStorage } from "@/features/local-storage/storage/web-chrome-local-storage";
import { GlobalUIStorage } from "./global-ui-storage";
import type { GlobalUICachedBulkImportProgressState } from "./types";

type Job = GlobalUICachedBulkImportProgressState["jobs"][number];

const job = (id: string, items: Partial<Job["items"][number]>[] = [{}]) =>
  ({
    id,
    trigger: "add-content",
    items: items.map((item, index) => ({
      processingRequestId: `${id}-${index}`,
      url: `https://example.com/${id}/${index}`,
      status: "queued",
      ...item,
    })),
    tagIds: [],
    isExpanded: false,
    createdAt: 1,
  }) satisfies Job;

/** Two tabs of the web app: each has its own storage object. */
function openTabs() {
  const userId = crypto.randomUUID();
  const { localStorage } = new Window({ url: "https://memex.example" });
  const open = () =>
    new GlobalUIStorage({
      storage: new WebChromeLocalStorage({ storage: localStorage }),
      locks: navigator.locks,
    });
  const [first, second] = [open(), open()];
  const set = (
    tab: GlobalUIStorage,
    jobs: Job[],
    change?: Parameters<
      GlobalUIStorage["setSaveContentBulkImportProgressCache"]
    >[0]["change"],
  ) =>
    Effect.runPromise(
      tab.setSaveContentBulkImportProgressCache({
        version: 1,
        userId,
        jobs,
        ...(change && { change }),
      }),
    );
  const clear = (tab: GlobalUIStorage, knownJobIds?: string[]) =>
    Effect.runPromise(
      tab.clearSaveContentBulkImportProgressCache(userId, knownJobIds),
    );
  const stored = () =>
    Effect.runPromise(first.getSaveContentBulkImportProgressCache(userId));
  return { userId, first, second, set, clear, stored };
}

it("keeps both jobs when two tabs store at the same time", async () => {
  const { userId, first, second, set, stored } = openTabs();
  await Promise.all([
    set(first, [job("a")], { knownJobIds: ["a"] }),
    set(second, [job("b")], { knownJobIds: ["b"] }),
  ]);
  expect(await stored()).toEqual({
    version: 1,
    userId,
    jobs: [job("b"), job("a")],
  });
});

it("removes only the jobs that the tab knows", async () => {
  const { first, second, set, clear, stored } = openTabs();
  await set(first, [job("a"), job("b"), job("c")]);
  await Promise.all([clear(first, ["a"]), clear(second, ["b"])]);
  expect(await stored()).toMatchObject({ jobs: [job("c")] });
  await clear(first, ["c"]);
  expect(await stored()).toBeNull();
});

it("keeps the finished links of both tabs and removes a finished job", async () => {
  const { first, second, set, stored } = openTabs();
  const succeeded = { status: "succeeded" as const };
  await set(first, [
    job("a", [succeeded, succeeded, {}]),
    job("b", [succeeded]),
  ]);
  await Promise.all([
    set(first, [], { fetchedRequestIds: ["a-0", "b-0"] }),
    set(second, [], { fetchedRequestIds: ["a-1"] }),
  ]);
  const fetched = { ...succeeded, entityFetched: true };
  expect(await stored()).toMatchObject({
    jobs: [job("a", [fetched, fetched, {}])],
  });
});

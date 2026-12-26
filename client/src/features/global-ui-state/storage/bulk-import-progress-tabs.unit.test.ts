import { Effect } from "effect";
import { Window } from "happy-dom";
import { expect, it } from "vitest";
import { WebChromeLocalStorage } from "@/features/local-storage/storage/web-chrome-local-storage";
import { GlobalUIStorage } from "./global-ui-storage";
import type { GlobalUICachedBulkImportProgressState } from "./types";

type Job = GlobalUICachedBulkImportProgressState["jobs"][number];

const job = (id: string): Job => ({
  id,
  trigger: "add-content",
  items: [
    {
      processingRequestId: `request-${id}`,
      url: `https://example.com/${id}`,
      status: "queued",
    },
  ],
  tagIds: [],
  isExpanded: false,
  createdAt: 1,
});

/** Two tabs of the web app: each has its own storage object. */
function openTabs() {
  const userId = crypto.randomUUID();
  const { localStorage } = new Window({ url: "https://memex.example" });
  const open = () => {
    const tab = new GlobalUIStorage({
      storage: new WebChromeLocalStorage({ storage: localStorage }),
      locks: navigator.locks,
    });
    return (change: (jobs: Job[]) => Job[]) =>
      Effect.runPromise(
        tab.updateSaveContentBulkImportProgressCache(userId, change),
      );
  };
  // Read the browser storage itself, not through the code under test.
  const stored = (): unknown =>
    JSON.parse(
      localStorage.getItem(
        `memex-ext-dashboardSaveContentBulkImportProgressJobs:v1:${userId}`,
      ) ?? "null",
    );
  return { userId, first: open(), second: open(), stored };
}

it("keeps both jobs when two tabs store at the same time", async () => {
  const { userId, first, second, stored } = openTabs();
  await Promise.all([
    first((jobs) => [...jobs, job("a")]),
    second((jobs) => [...jobs, job("b")]),
  ]);
  expect(stored()).toEqual({
    version: 1,
    userId,
    jobs: [job("a"), job("b")],
  });
});

it("removes the stored progress when no job remains", async () => {
  const { first, second, stored } = openTabs();
  await first(() => [job("a"), job("b")]);
  await Promise.all([
    first((jobs) => jobs.filter(({ id }) => id !== "a")),
    second((jobs) => jobs.filter(({ id }) => id !== "b")),
  ]);
  expect(stored()).toBeNull();
});

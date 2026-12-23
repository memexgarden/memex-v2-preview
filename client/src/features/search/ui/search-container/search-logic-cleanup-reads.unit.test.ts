// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished } from "vitest";
import {
  createSearchLogicHarness,
  deferred,
  fixtureResults,
  ids,
  startDashboard,
} from "./test-search-logic";

type HarnessOptions = NonNullable<
  Parameters<typeof createSearchLogicHarness>[0]
>;
type Harness = Awaited<ReturnType<typeof createSearchLogicHarness>>;

/** A result whose tag is not in the tag cache, so the Logic loads the tag. */
const taggedResult = { ...fixtureResults[0], tag_ids: ["uncached-tag"] };

const emptyRelatedContent = {
  annotationEntities: [],
  extraEntities: [],
  referencedEntities: [],
  referencesByContentEntityId: {},
};

/** The messages and contexts of the reports, from the log and the error events. */
const reportsOf = ({ errors, logger }: Harness): string[] => [
  ...errors.map((event) => event.options?.context ?? event.type),
  ...logger.entries
    .filter((entry) => entry.level === "error")
    .map((entry) => entry.message),
];

const READS: {
  name: string;
  /** The background method that the test holds and then fails. */
  method: string;
  reports: string[];
  options?: HarnessOptions;
  /** Starts the read after the first search, when the start does not. */
  start?: (harness: Harness) => void;
}[] = [
  {
    name: "composer connection",
    method: "chatgptComposer.hasHostConnection",
    reports: ["Failed to load composer host connection"],
  },
  {
    name: "pending mobile share",
    method: "searchPersistence.getPendingMobileSharePayload",
    reports: ["search:read-mobile-share"],
  },
  {
    name: "mobile share recipient",
    method: "auth.getCurrentAuthUser",
    reports: ["search:check-mobile-share-recipient"],
    options: {
      answers: {
        "searchPersistence.getPendingMobileSharePayload": JSON.stringify({
          items: [
            {
              kind: "url",
              value: fixtureResults[0].url,
              recipientUserId: "user-1",
            },
          ],
        }),
      },
    },
  },
  {
    name: "note presence of results that changed elsewhere",
    method: "search.loadSearchResultNotePresence",
    reports: ["search-results:refresh-changed-elsewhere"],
    options: { pages: [{ results: fixtureResults }] },
    start: ({ globalLogic }) =>
      globalLogic.events.emitDetached({
        type: "contentEntitiesChanged",
        entityIds: [ids[0]],
      }),
  },
  {
    name: "tags of the results",
    method: "pageInteractions.getTagEntities",
    reports: [
      "search-result-tag-hydration-failed",
      "Failed to hydrate tag entities for search results",
    ],
    options: { pages: [{ results: [taggedResult] }] },
  },
  {
    name: "tags of the annotations of the results",
    method: "pageInteractions.getTagEntities",
    reports: ["Failed to hydrate tag entities for search annotations"],
    options: {
      pages: [{ results: [fixtureResults[1]] }],
      answers: {
        "search.enrichSearchResultsRelatedContent": {
          ...emptyRelatedContent,
          annotationEntities: [taggedResult],
        },
      },
    },
  },
  {
    name: "tags of the content that the results reference",
    method: "pageInteractions.getTagEntities",
    reports: ["Failed to hydrate tag entities for streamed annotation context"],
    options: {
      pages: [{ results: [fixtureResults[1]] }],
      answers: {
        "search.enrichSearchResultsRelatedContent": {
          ...emptyRelatedContent,
          referencedEntities: [taggedResult],
        },
      },
    },
  },
];

/** Starts the Logic, holds the read, and fails it after an optional cleanup. */
async function failRead(
  { method, options, start }: (typeof READS)[number],
  { closeFirst }: { closeFirst: boolean },
): Promise<{ harness: Harness; failedReads: number }> {
  const read = deferred();
  let isHeld = start == null;
  let failedReads = 0;
  const harness = await createSearchLogicHarness({
    ...options,
    answers: {
      "search.enrichSearchResultsRelatedContent": emptyRelatedContent,
      ...options?.answers,
      [method]: () => {
        if (!isHeld) return {};
        failedReads += 1;
        return read.promise;
      },
    },
  });
  onTestFinished(harness.dispose);
  // The start waits for the composer connection, so it ends with the read.
  const initialized = harness.logic.initialize().catch(() => undefined);
  await harness.settle();
  isHeld = true;
  start?.(harness);
  await harness.settle();
  expect(reportsOf(harness)).toEqual([]);

  const cleanup = closeFirst ? harness.logic.cleanup() : undefined;
  read.reject(new Error("Server unavailable"));
  await cleanup;
  await initialized;
  await harness.settle();
  return { harness, failedReads };
}

describe.each(READS)("SearchLogic read of the $name", (read) => {
  it("reports a failure while the page is open", async () => {
    const { harness } = await failRead(read, { closeFirst: false });

    expect(reportsOf(harness)).toEqual(read.reports);
  });

  it("does not report a failure after cleanup", async () => {
    const { harness, failedReads } = await failRead(read, {
      closeFirst: true,
    });

    expect(failedReads).toBeGreaterThan(0);
    expect(reportsOf(harness)).toEqual([]);
    expect(harness.shownErrors).toEqual([]);
  });
});

describe("SearchLogic load of more results from the grid navigation", () => {
  const failNextPage = async ({ closeFirst }: { closeFirst: boolean }) => {
    const harness = await startDashboard({
      pages: [
        { results: fixtureResults, hasMore: true, nextOffset: 3 },
        { results: [], error: new Error("Server unavailable") },
      ],
      answers: {
        "search.enrichSearchResultsRelatedContent": emptyRelatedContent,
      },
    });
    const { logic } = harness;
    logic.setViewMode("grid");
    logic.setGridNavigationItems(
      ids.map((resultId, index) => ({
        resultId,
        navigationIndex: index,
        virtualIndex: index,
        lane: 0,
        start: index * 110,
        end: index * 110 + 100,
        center: index * 110 + 50,
      })),
    );
    let cleanup: Promise<void> | undefined;
    if (closeFirst) {
      // The cleanup comes between the failed load and its report.
      logic.subscribe(() => {
        if (logic.state.loadMoreState === "error") cleanup ??= logic.cleanup();
      });
    }

    logic.focusResultIndex(0);
    logic.navigateDown();
    await harness.settle();
    await cleanup;

    expect(logic.state.loadMoreState).toBe("error");
    return reportsOf(harness);
  };

  it("logs a failure while the page is open", async () => {
    await expect(failNextPage({ closeFirst: false })).resolves.toEqual([
      "Failed to load more search results from grid navigation",
    ]);
  });

  it("does not log a failure after cleanup", async () => {
    await expect(failNextPage({ closeFirst: true })).resolves.toEqual([]);
  });
});

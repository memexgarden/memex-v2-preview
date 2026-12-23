// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  createSearchLogicHarness,
  deferred,
  fixtureResults,
  ids,
  startDashboard,
} from "./test-search-logic";

const contextsOf = (
  errors: Awaited<ReturnType<typeof startDashboard>>["errors"],
) =>
  errors.flatMap((event) =>
    event.type === "captureError" ? [event.options?.context] : [],
  );

describe("SearchLogic writes that finish after cleanup", () => {
  it("shows the red error of a failed delete that ends after cleanup", async () => {
    const deletion = deferred();
    const { logic, shownErrors, settle } = await startDashboard({
      answers: {
        "pageInteractions.deleteFailedUrlInboxEntry": () => deletion.promise,
      },
    });

    const removal = logic.removeFailedUrlInboxEntry(
      "123e4567-e89b-42d3-a456-426614174000",
    );
    await settle();
    await logic.cleanup();
    deletion.reject(new Error("Server unavailable"));
    await removal;

    expect(shownErrors).toEqual([
      expect.objectContaining({ type: "showError", errorCategory: "red" }),
    ]);
  });

  it("reports a visited link removal that fails after cleanup one time", async () => {
    const removal = deferred();
    const { logic, errors, shownErrors, settle } = await startDashboard({
      answers: {
        "search.deleteVisitedSharedSearchLink": () => removal.promise,
      },
    });
    logic.plugins.confirmation.mountDialog();

    const finished = logic.deleteVisitedSharedSearchLink({
      sharedResourceId: "123e4567-e89b-42d3-a456-426614174000",
    } as never);
    logic.plugins.confirmation.confirm();
    await settle();
    await logic.cleanup();
    removal.reject(new Error("Server unavailable"));
    await finished;
    await settle();

    expect(contextsOf(errors)).toEqual([
      "search-visited-shared-link-removal-failed",
    ]);
    expect(shownErrors).toEqual([
      {
        type: "showError",
        errorCategory: "red",
        message: "Server unavailable",
      },
    ]);
  });

  it("shows a failed visited link removal beside the open list only", async () => {
    const { logic, errors, shownErrors, settle } = await startDashboard({
      answers: {
        "search.deleteVisitedSharedSearchLink": () =>
          Promise.reject(new Error("Server unavailable")),
      },
    });
    logic.plugins.confirmation.mountDialog();

    const finished = logic.deleteVisitedSharedSearchLink({
      sharedResourceId: "123e4567-e89b-42d3-a456-426614174000",
    } as never);
    logic.plugins.confirmation.confirm();
    await finished;
    await settle();

    expect(logic.state).toMatchObject({
      visitedSharedLinksLoadError: "Server unavailable",
      deletingVisitedSharedResourceId: null,
    });
    expect(contextsOf(errors)).toEqual([
      "search-visited-shared-link-removal-failed",
    ]);
    expect(shownErrors).toEqual([]);
  });

  it("reports a page that fails to open for annotating after cleanup one time", async () => {
    const opening = deferred();
    const { logic, services, errors, shownErrors, settle } =
      await startDashboard({
        answers: {
          "pageInteractions.openPageWithSidebar": () => opening.promise,
        },
      });
    vi.spyOn(services.webExtension, "hasRuntimeId").mockReturnValue(true);

    const finished = logic.annotateResult(fixtureResults[0]);
    await settle();
    await logic.cleanup();
    opening.reject(new Error("The tab could not open"));
    await finished;
    await settle();

    expect(contextsOf(errors)).toEqual(["search:annotate-result-failed"]);
    expect(shownErrors).toEqual([
      expect.objectContaining({ type: "showError", errorCategory: "red" }),
    ]);
  });

  it("reports search preferences that fail to save after cleanup one time", async () => {
    const save = deferred();
    const { logic, errors, shownErrors, callsTo, settle } =
      await startDashboard({
        answers: { "dashboard.persistStateCachePatch": () => save.promise },
      });
    expect(callsTo("dashboard", "persistStateCachePatch")).toEqual([]);

    logic.toggleFilters();
    await settle();
    expect(callsTo("dashboard", "persistStateCachePatch")).toHaveLength(1);
    await logic.cleanup();
    save.reject(new Error("Storage is full"));
    await settle();

    expect(contextsOf(errors)).toEqual([
      "search-dashboard-preferences-save-failed",
    ]);
    expect(shownErrors).toHaveLength(1);
  });

  it("reports a failed URL retry that ends after cleanup one time", async () => {
    const retry = deferred();
    const { logic, errors, callsTo, settle } = await startDashboard({
      answers: {
        "pageInteractions.retryFailedUrlInboxEntry": () => retry.promise,
      },
    });
    const loads = callsTo("pageInteractions", "listFailedUrlInboxEntries");

    const finished = logic.retryFailedUrlInboxEntry({
      id: "123e4567-e89b-42d3-a456-426614174000",
      url: fixtureResults[0].url ?? "",
    });
    await settle();
    await logic.cleanup();
    retry.reject(new Error("Server unavailable"));
    await expect(finished).rejects.toThrow("Server unavailable");
    await settle();

    expect(contextsOf(errors)).toEqual(["failed-url-inbox-retry"]);
    expect(
      callsTo("pageInteractions", "listFailedUrlInboxEntries"),
    ).toHaveLength(loads.length);
  });

  it("imports a mobile share once when the page closes during its removal", async () => {
    window.history.replaceState(
      null,
      "",
      "/?dataUrl=https%3A%2F%2Fexample.com%2Fshared&mobile_share_nonce=n1",
    );
    onTestFinished(() => window.history.replaceState(null, "", "/"));
    const removal = deferred();
    const imports: unknown[] = [];
    const create = async (removePayload: () => Promise<void>) => {
      const harness = await createSearchLogicHarness({
        answers: {
          "searchPersistence.removePendingMobileSharePayload": removePayload,
        },
      });
      onTestFinished(harness.dispose);
      vi.spyOn(harness.globalLogic, "importDashboardUrls").mockImplementation(
        async (params) => {
          imports.push(params);
          return undefined as never;
        },
      );
      return harness;
    };

    const first = await create(() => removal.promise);
    await first.logic.initialize();
    await first.settle();
    const cleanup = first.logic.cleanup();
    removal.resolve();
    await cleanup;
    await first.settle();
    await first.logic.initialize();
    await first.settle();
    const second = await create(async () => undefined);
    await second.logic.initialize();
    await second.settle();

    expect(imports).toHaveLength(1);
    expect(window.location.search).toBe("");
  });

  it("deletes a result only after the user confirms", async () => {
    const { logic, callsTo } = await startDashboard({
      pages: [{ results: fixtureResults }],
    });
    logic.plugins.confirmation.mountDialog();

    const cancelled = logic.deleteEntity(ids[0]);
    expect(logic.plugins.confirmation.state.request).not.toBeNull();
    logic.plugins.confirmation.cancel();
    await cancelled;
    expect(callsTo("pageInteractions", "deletePage")).toEqual([]);

    const confirmed = logic.deleteEntity(ids[0]);
    logic.plugins.confirmation.confirm();
    await confirmed;
    expect(callsTo("pageInteractions", "deletePage")).toMatchObject([
      { args: [{ pageId: ids[0] }] },
    ]);
  });
});

describe("SearchLogic cleanup and restart", () => {
  it("releases a superseded first read and ignores its late results", async () => {
    const first = deferred();
    const { logic, closedStreams, settle, pages } = await startDashboard({
      pages: [{ results: fixtureResults }],
    });
    pages.push(
      {
        results: fixtureResults.slice(0, 1),
        hold: true,
        firstRead: first.promise,
      },
      { results: fixtureResults.slice(1) },
    );
    const obsolete = logic.loadContent();
    await settle();
    await logic.runHybridSearch();
    await obsolete;
    expect(closedStreams()).toBe(1);
    const latest = logic.state.filteredResults;
    expect(latest).toHaveLength(2);
    first.resolve();
    await settle();
    expect(logic.state.filteredResults).toBe(latest);
    expect(closedStreams()).toBe(1);
  });

  it("settles a pending first read on cleanup and ignores its late error", async () => {
    const first = deferred();
    const { logic, closedStreams, settle, pages } = await startDashboard({
      pages: [{ results: fixtureResults }],
    });
    pages.push({ results: [], hold: true, firstRead: first.promise });
    const pending = logic.runHybridSearch();
    await settle();
    await logic.cleanup();
    await pending;
    expect(closedStreams()).toBe(1);
    pages.push({ results: fixtureResults.slice(1) });
    await logic.initialize();
    await settle();
    first.reject(new Error("obsolete read"));
    await settle();
    expect(logic.state.filteredResults).toHaveLength(2);
    expect(logic.state.loadState).toBe("success");
    expect(logic.state.errorMessage).toBeNull();
  });

  it("closes the open search stream and waits until it has closed", async () => {
    const streamReturn = deferred();
    const { logic, closedStreams, settle } = await startDashboard({
      pages: [{ results: fixtureResults, hold: true }],
      streamReturn: streamReturn.promise,
    });
    expect(logic.state.filteredResults).toHaveLength(3);

    let isCleanedUp = false;
    const cleanup = logic.cleanup().then(() => {
      isCleanedUp = true;
    });
    await settle();
    expect(closedStreams()).toBeGreaterThan(0);
    expect(isCleanedUp).toBe(false);
    streamReturn.resolve();
    await cleanup;
    expect(isCleanedUp).toBe(true);
  });

  it("cancels a pending time range search", async () => {
    const { logic, searchCalls, settle } = await startDashboard({
      pages: [{ results: fixtureResults }],
    });

    await logic.setEndDate(fixtureResults[0].created_at + 1_000);
    await logic.cleanup();
    await logic.initialize();
    await settle();
    const searchesAfterRestart = searchCalls.length;
    await settle(1_100);

    expect(searchesAfterRestart).toBe(2);
    expect(searchCalls).toHaveLength(searchesAfterRestart);
  });

  it("waits for the restart before it reacts to a changed search scope", async () => {
    const { logic, inputs, searchCalls, settle, callsTo } =
      await startDashboard({ pages: [{ results: fixtureResults }] });

    await logic.cleanup();
    const restart = logic.initialize();
    logic.receiveInputs({ ...inputs, sharedSearchToken: "token-1" });
    await restart;
    await settle();

    expect(
      searchCalls.length + callsTo("search", "executeSharedSearch").length,
    ).toBe(2);
  });

  it("runs a new search and shows its results after a restart", async () => {
    const { logic, pages, searchCalls, settle } = await startDashboard({
      pages: [{ results: fixtureResults }],
    });

    await logic.cleanup();
    pages.push({ results: fixtureResults.slice(1) });
    await logic.initialize();
    await settle();

    expect(searchCalls).toHaveLength(2);
    expect(logic.state.loadState).toBe("success");
    expect(logic.state.filteredResults.map((result) => result.id)).toEqual(
      ids.slice(1),
    );
  });
});

// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  createSearchLogicHarness,
  deferred,
  fixtureResults,
  ids,
  startDashboard,
} from "./test-search-logic";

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

  /** Opens the page with a share in its URL and in the stored payload. */
  const startMobileShare = async (
    options: Parameters<typeof createSearchLogicHarness>[0],
    importUrl: () => Promise<void> = async () => undefined,
  ) => {
    window.history.replaceState(
      null,
      "",
      `/?dataUrl=${encodeURIComponent(sharedUrl)}`,
    );
    onTestFinished(() => window.history.replaceState(null, "", "/"));
    const harness = await createSearchLogicHarness(options);
    onTestFinished(harness.dispose);
    const importDashboardUrls = vi
      .spyOn(harness.globalLogic, "importDashboardUrls")
      .mockImplementation(importUrl);
    return { ...harness, importDashboardUrls };
  };
  const sharedUrl = "https://example.com/shared";
  const sharedImage = {
    kind: "image",
    value: "data:image/png;base64,iVBORw==",
    mimeType: "image/png",
    fileName: "photo.png",
    recipientUserId: "user-1",
  };

  it.each([
    {
      name: "read of the stored share",
      method: "searchPersistence.getPendingMobileSharePayload",
      answer: JSON.stringify({ url: sharedUrl, nonce: "n1" }),
      answers: {},
      imported: [sharedUrl],
    },
    {
      name: "read of the recipient",
      method: "auth.getCurrentAuthUser",
      answer: { uid: "user-1" },
      answers: {
        "searchPersistence.getPendingMobileSharePayload": JSON.stringify({
          items: [{ kind: "url", value: sharedUrl, recipientUserId: "user-1" }],
          nonce: "n1",
        }),
      },
      imported: [sharedUrl, sharedUrl],
    },
  ])(
    "imports a mobile share once when the page closes and opens again during the $name",
    async ({ method, answer, answers, imported }) => {
      const firstRead = Promise.withResolvers<unknown>();
      const reads = [firstRead.promise];
      const { logic, importDashboardUrls, settle } = await startMobileShare({
        answers: { ...answers, [method]: () => reads.shift() ?? answer },
      });
      await logic.initialize();
      await settle();
      expect(reads).toEqual([]);
      const cleanup = logic.cleanup();
      const restart = logic.initialize();
      firstRead.resolve(answer);
      await cleanup;
      await restart;
      await settle();

      expect(
        importDashboardUrls.mock.calls.flatMap(([params]) => params.urls),
      ).toEqual(imported);
      expect(window.location.search).toBe("");
    },
  );

  it("shows and reports a failed mobile share one time after the page closes", async () => {
    const importing = deferred();
    const { logic, errors, shownErrors, settle } = await startMobileShare(
      {},
      () => importing.promise,
    );
    await logic.initialize();
    await settle();
    await logic.cleanup();
    importing.reject(new Error("Server unavailable"));
    await settle();

    expect(errors.map((event) => event.options?.context)).toEqual([
      "search:import-mobile-share",
    ]);
    expect(shownErrors).toMatchObject([
      { errorCategory: "yellow", message: "Server unavailable" },
    ]);
  });

  it("imports the images of a mobile share after the page closes", async () => {
    const importing = deferred();
    const onImportSharedImages = vi.fn(async () => undefined);
    const { logic, shownErrors, settle } = await startMobileShare(
      {
        inputs: { onImportSharedImages },
        answers: {
          "auth.getCurrentAuthUser": { uid: "user-1" },
          "searchPersistence.getPendingMobileSharePayload": JSON.stringify({
            items: [sharedImage],
          }),
        },
      },
      () => importing.promise,
    );
    await logic.initialize();
    await settle();
    await logic.cleanup();
    importing.resolve();
    await settle();

    expect(onImportSharedImages).toHaveBeenCalledExactlyOnceWith(
      [expect.objectContaining({ name: "photo.png" })],
      "user-1",
    );
    expect(shownErrors).toEqual([]);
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

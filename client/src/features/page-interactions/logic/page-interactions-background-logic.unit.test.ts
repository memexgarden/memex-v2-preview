import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createOutbox } from "./test-save-outbox";
import type { PageInteractionsBackgroundLogic } from "./page-interactions-background-logic";
import {
  CONTENT_ID,
  USER_ID,
  cleanupLogics,
  createLogic,
} from "./test-page-interactions-background-logic";

afterEach(cleanupLogics);

describe("PageInteractionsBackgroundLogic saves", () => {
  it("queues a failed direct save for a later retry and rethrows", async () => {
    const { logic, callFunction, saveOutbox } = createLogic();
    const failure = Object.assign(new Error("offline"), {
      errorCode: "network",
    });
    callFunction.mockRejectedValueOnce(failure);
    const input = { data: { url: "https://example.com/a" } };

    await expect(logic.saveContentEntity(input)).rejects.toBe(failure);

    expect(saveOutbox.enqueueSaveRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        functionName: "save-content-entity",
        payload: input,
        userId: USER_ID,
        source: "direct-save",
      }),
    );
  });

  it("does not queue a save that failed for missing credits", async () => {
    const { logic, callFunction, saveOutbox } = createLogic();
    callFunction.mockRejectedValueOnce(
      Object.assign(new Error("credits"), {
        errorCode: "SAVE_CONTENT_INSUFFICIENT_CREDITS",
      }),
    );

    await expect(
      logic.saveContentEntity({ data: { url: "https://example.com/a" } }),
    ).rejects.toThrow("credits");
    expect(saveOutbox.enqueueSaveRequest).not.toHaveBeenCalled();
  });

  it("reports a created entity after a saved page", async () => {
    const { logic, callFunction, events } = createLogic();
    const entity = { id: CONTENT_ID, type: "web", url: "https://example.com" };
    callFunction.mockResolvedValueOnce({
      entity,
      entities: [entity],
      isNew: true,
    });

    const saved = await logic.saveContentEntity({
      data: { url: "https://example.com" },
    });

    expect(saved.id).toBe(CONTENT_ID);
    expect(events).toEqual([
      {
        type: "entityCreated",
        entity: expect.objectContaining({ id: CONTENT_ID }),
      },
    ]);
  });

  async function queueFailedSave() {
    const outbox = createOutbox();
    const { logic, callFunction, captureError, events } = createLogic({
      outboxStorage: outbox.storage,
    });
    const payload = { data: { url: "https://example.com" } };
    const failure = new Error("offline");
    callFunction.mockRejectedValueOnce(failure);
    await expect(logic.saveContentEntity(payload)).rejects.toBe(failure);
    const rows = await outbox.rows();
    expect(rows).toMatchObject([
      {
        id: expect.any(String),
        userId: USER_ID,
        functionName: "save-content-entity",
        payload,
        attemptCount: 0,
      },
    ]);
    return {
      logic,
      callFunction,
      captureError,
      events,
      outbox,
      queued: rows[0],
    };
  }

  it("replays a queued save and deletes it from the outbox", async () => {
    const { logic, callFunction, outbox, queued, events } =
      await queueFailedSave();
    const entity = { id: CONTENT_ID, type: "web", url: "https://example.com" };
    callFunction.mockResolvedValueOnce({
      entity,
      entities: [entity],
      isNew: false,
    });

    await logic.replayQueuedSaveRequests();

    expect(callFunction).toHaveBeenCalledTimes(2);
    expect(callFunction).toHaveBeenLastCalledWith(
      queued.functionName,
      queued.payload,
      expect.anything(),
    );
    expect(outbox.deletedIds).toEqual([queued.id]);
    expect(await outbox.rows()).toEqual([]);
    expect(events.map((event) => event.type)).toEqual([
      "entityUpdated",
      "queuedSavesReplayed",
    ]);
  });

  it("marks a queued save as failed and reports the error when it fails again", async () => {
    const { logic, callFunction, outbox, queued, captureError, events } =
      await queueFailedSave();
    const failure = new Error("still offline");
    callFunction.mockRejectedValueOnce(failure);

    await logic.replayQueuedSaveRequests();

    expect(callFunction).toHaveBeenCalledTimes(2);
    expect(callFunction).toHaveBeenLastCalledWith(
      queued.functionName,
      queued.payload,
      expect.anything(),
    );
    expect(outbox.deletedIds).toEqual([]);
    expect(await outbox.rows()).toMatchObject([
      {
        id: queued.id,
        userId: queued.userId,
        payload: queued.payload,
        attemptCount: 1,
        lastErrorMessage: failure.message,
      },
    ]);
    expect(events).toEqual([{ type: "queuedSavesReplayed" }]);
    expect(captureError).toHaveBeenCalledExactlyOnceWith(
      failure,
      expect.objectContaining({
        context: "page-interactions:save-outbox-replay",
      }),
    );

    const entity = { id: CONTENT_ID, type: "web", url: "https://example.com" };
    callFunction.mockResolvedValueOnce({
      entity,
      entities: [entity],
      isNew: false,
    });
    await logic.replayQueuedSaveRequests();
    expect(callFunction).toHaveBeenCalledTimes(3);
    expect(callFunction).toHaveBeenLastCalledWith(
      queued.functionName,
      queued.payload,
      expect.anything(),
    );
    expect(outbox.deletedIds).toEqual([queued.id]);
    expect(await outbox.rows()).toEqual([]);
    expect(captureError).toHaveBeenCalledOnce();
  });
});

describe("PageInteractionsBackgroundLogic reads", () => {
  it("reads a shared entity without a session when a public token exists", async () => {
    const { logic, callFunction } = createLogic({ userId: null });
    callFunction.mockResolvedValueOnce([]);

    await logic.getContentEntities({
      contentIds: [CONTENT_ID],
      publicToken: "token",
    });

    expect(callFunction).toHaveBeenCalledWith(
      "get-content-entities",
      expect.objectContaining({
        contentIds: [CONTENT_ID],
        publicToken: "token",
      }),
      expect.objectContaining({ skipJwtCheck: true }),
    );
  });

  it.each([
    [
      "the HTML of a page",
      (logic: PageInteractionsBackgroundLogic) =>
        logic.getHtmlFromContentEntity(CONTENT_ID),
    ],
    [
      "the content that a shared note refers to",
      (logic: PageInteractionsBackgroundLogic) =>
        logic.getReferencedContentForContentId({
          contentId: CONTENT_ID,
          publicToken: "token",
        }),
    ],
  ])("cancels the request for %s on cleanup", async (_name, read) => {
    const { logic, callFunction } = createLogic();
    await logic.initialize();
    const requested = Promise.withResolvers<AbortSignal>();
    callFunction.mockImplementation((_function, _input, options) => {
      requested.resolve(options.signal);
      return new Promise(() => undefined);
    });
    const stopped = expect(read(logic)).rejects.toThrow();
    const signal = await requested.promise;
    expect(signal.aborted).toBe(false);

    await logic.cleanup();

    expect(signal.aborted).toBe(true);
    await stopped;
  });

  it("returns no entities for a signed-out reader", async () => {
    const { logic, callFunction } = createLogic({ userId: null });

    await expect(
      logic.getContentEntities({ contentIds: [CONTENT_ID] }),
    ).resolves.toEqual([]);
    expect(callFunction).not.toHaveBeenCalled();
  });

  it("fetches a PDF and names it from the response header", async () => {
    const { logic, fetchPdfSource } = createLogic();
    fetchPdfSource.mockReturnValueOnce(
      Effect.succeed({
        bytes: new Uint8Array([72, 105]),
        resolvedSourceUrl: "https://example.com/files/raw",
        contentDisposition: "attachment; filename*=UTF-8''Report%20One.pdf",
      }),
    );

    const result = await logic.fetchPdfBytesByUrl({
      url: " https://example.com/files/raw ",
    });

    expect(fetchPdfSource).toHaveBeenCalledWith(
      "https://example.com/files/raw",
    );
    expect(result).toEqual({
      pdfBase64: btoa("Hi"),
      sourceUrl: "https://example.com/files/raw",
      sourceFileName: "Report One.pdf",
    });
  });

  it("names a fetched PDF from the last URL segment without a header", async () => {
    const { logic, fetchPdfSource } = createLogic();
    fetchPdfSource.mockReturnValueOnce(
      Effect.succeed({
        bytes: new Uint8Array([1]),
        resolvedSourceUrl: "https://example.com/files/My%20Paper.pdf",
        contentDisposition: null,
      }),
    );

    const result = await logic.fetchPdfBytesByUrl({
      url: "https://example.com/x",
    });

    expect(result.sourceFileName).toBe("My Paper.pdf");
  });

  it("rejects an empty PDF URL", async () => {
    const { logic } = createLogic();

    await expect(logic.fetchPdfBytesByUrl({ url: "  " })).rejects.toThrow(
      "PDF URL is required",
    );
  });
});

describe("PageInteractionsBackgroundLogic content change subscriptions", () => {
  it("starts the realtime service once and stops it with the last subscription", async () => {
    const { logic, contentChangesRealtime } = createLogic();

    await logic.subscribeToContentChanges({ subscriptionId: "a" });
    await logic.subscribeToContentChanges({ subscriptionId: "b" });
    expect(contentChangesRealtime.start).toHaveBeenCalledTimes(2);
    expect(contentChangesRealtime.start).toHaveBeenCalledWith(
      expect.objectContaining({ userId: USER_ID }),
    );

    await logic.unsubscribeFromContentChanges({ subscriptionId: "a" });
    expect(contentChangesRealtime.stop).not.toHaveBeenCalled();
    await logic.unsubscribeFromContentChanges({ subscriptionId: "b" });
    expect(contentChangesRealtime.stop).toHaveBeenCalledTimes(1);
  });

  it("forwards realtime updates as events", async () => {
    const { logic, contentChangesRealtime, events } = createLogic();

    await logic.subscribeToContentChanges({ subscriptionId: "a" });
    const { onUpdate } = contentChangesRealtime.start.mock.calls[0][0];
    onUpdate({ type: "changed", entityIds: ["x"] });
    onUpdate({ type: "resync" });

    expect(events).toEqual([
      { type: "contentEntitiesChanged", entityIds: ["x"] },
      { type: "contentEntitiesResyncRequired" },
    ]);
  });

  it("stops the realtime service when the Logic is cleaned up", async () => {
    const { logic, contentChangesRealtime } = createLogic();
    await logic.initialize();
    await logic.subscribeToContentChanges({ subscriptionId: "a" });

    await logic.cleanup();

    expect(contentChangesRealtime.stop).toHaveBeenCalled();
  });

  it("keeps a subscription without a tab when another tab closes", async () => {
    const { logic, hooks, contentChangesRealtime } = createLogic();
    await logic.initialize();
    await logic.subscribeToContentChanges({ subscriptionId: "a" });

    // No RPC context, so the subscription has no tab: closing a tab keeps it.
    hooks.tabRemoved?.(5);
    expect(contentChangesRealtime.stop).not.toHaveBeenCalled();
  });
});

describe("PageInteractionsBackgroundLogic tab URL tracking", () => {
  it("tells a live content script about a history change", async () => {
    const { logic, hooks, handleUrlChanged } = createLogic();
    await logic.initialize();

    hooks.navigationCommitted?.({
      frameId: 0,
      tabId: 3,
      url: "https://example.com/a",
    });
    hooks.historyUpdated?.({
      frameId: 0,
      tabId: 3,
      url: "https://example.com/b",
    });
    await vi.waitFor(() => expect(handleUrlChanged).toHaveBeenCalledTimes(1));

    expect(handleUrlChanged).toHaveBeenCalledWith({
      url: "https://example.com/b",
      wasSPAUpdate: true,
    });
    expect(logic.state.lastNotifiedUrls.get(3)).toBe("example.com/b");
  });

  it("ignores a repeated URL and a sub-frame", async () => {
    const { logic, hooks, handleUrlChanged } = createLogic();
    await logic.initialize();

    hooks.navigationCommitted?.({
      frameId: 0,
      tabId: 3,
      url: "https://example.com/a",
    });
    hooks.historyUpdated?.({
      frameId: 0,
      tabId: 3,
      url: "https://example.com/a",
    });
    hooks.historyUpdated?.({
      frameId: 1,
      tabId: 3,
      url: "https://example.com/other",
    });
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(handleUrlChanged).not.toHaveBeenCalled();
  });

  it("forgets the URL of a closed tab", async () => {
    const { logic, hooks } = createLogic();
    await logic.initialize();
    hooks.navigationCommitted?.({
      frameId: 0,
      tabId: 3,
      url: "https://example.com/a",
    });

    hooks.tabRemoved?.(3);

    expect(logic.state.lastNotifiedUrls.has(3)).toBe(false);
  });

  it("refuses a command from a sender that is not a Memex page", async () => {
    const { logic, hooks } = createLogic();
    await logic.initialize();
    const sendResponse = vi.fn();

    const handled = hooks.runtimeMessage?.({
      message: { type: "OPEN_PAGE_WITH_SIDEBAR" },
      sender: { id: "other-extension", frameId: 0 },
      sendResponse,
    });

    expect(handled).toBe(false);
    expect(sendResponse).toHaveBeenCalledWith({
      status: "error",
      message: "Sender is not a configured Memex instance",
    });
  });
});

it("retires a failed annotation when the next edit succeeds", async () => {
  const outbox = createOutbox();
  const { logic, callFunction } = createLogic({
    outboxStorage: outbox.storage,
  });
  const save = (text: string, expectedUserId = USER_ID) =>
    logic.saveAnnotationWithRelationships({
      expectedUserId,
      annotationId: CONTENT_ID,
      annotationMetadata: { text },
      tag_ids: [],
      isUpdate: true,
    });
  callFunction.mockRejectedValueOnce(new Error("offline"));
  await expect(save("old")).rejects.toThrow("offline");
  expect(await outbox.rows()).toHaveLength(1);
  callFunction.mockResolvedValue({});
  await save("new");
  expect(await outbox.rows()).toEqual([]);
  await expect(save("other", "other")).rejects.toThrow();
  expect(callFunction).toHaveBeenCalledTimes(2);
});

import { describe, expect, test } from "vitest";
import { ContentProcessingPendingError } from "../types";
import {
  failCurrentContentProcessingStage,
  markContentProcessingStageCompleted,
  markContentProcessingStageSkipped,
  recordAiConnectionUnavailable,
} from "./processing-requests";
import { waitForContentProcessingStage } from "./wait-for-content-processing-stage";
import {
  createContentProcessingRequest,
  createQueuedContentProcessingChild,
  restartFailedContentProcessingRequestById,
} from "./create-content-processing-request";

const payload = {
  data: { id: "page", type: "web", url: "https://example.com" },
};
const time = expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/);

function createStorage(answers: Record<string, unknown> = {}) {
  const calls: { name: string; input: never }[] = [];
  const contentProcessing = new Proxy(
    {},
    {
      get:
        (_target, name: string) =>
        async (...args: unknown[]) => {
          calls.push({
            name,
            input: (args.length > 1 ? args : args[0]) as never,
          });
          const answer = answers[name];
          return Array.isArray(answer) ? answer.shift() : answer;
        },
    },
  );
  const inputsOf = (name: string): never[] =>
    calls.filter((call) => call.name === name).map((call) => call.input);
  return {
    calls,
    inputsOf,
    deps: { userId: "user", storage: { contentProcessing } } as never,
  };
}

describe("a new processing request", () => {
  test("starts with the fetch stage and a hash that ignores the key order", async () => {
    const storage = createStorage({ insertRequest: { id: "new" } });

    await expect(
      createContentProcessingRequest({ deps: storage.deps, payload }),
    ).resolves.toEqual({ id: "new" });
    await createContentProcessingRequest({
      deps: storage.deps,
      payload: {
        data: { url: "https://example.com", type: "web", id: "page" },
      },
    });
    await createContentProcessingRequest({
      deps: storage.deps,
      payload,
      userId: null,
    });

    const rows = storage.inputsOf("insertRequest") as {
      original_payload_hash: string;
    }[];
    expect(rows[0]).toMatchObject({
      source: "save-content-entity",
      user_id: "user",
      original_payload: payload,
      result_payload: {},
      current_stage: "fetch",
      overall_status: "running",
      fetch_status: "running",
      fetch_attempts: 1,
      fetch_started_at: time,
    });
    expect(rows[0]).not.toHaveProperty("auto_tagging_status");
    expect(rows[1]!.original_payload_hash).toBe(rows[0]!.original_payload_hash);
    expect(rows[2]!.original_payload_hash).not.toBe(
      rows[0]!.original_payload_hash,
    );
  });

  test("of a selector skips auto tagging, and a queued child waits", async () => {
    const storage = createStorage({ insertRequest: { id: "new" } });

    await createQueuedContentProcessingChild({
      deps: storage.deps,
      parentRequestId: "parent",
      payload,
      source: "import",
      contentType: "selector",
    });

    expect(storage.inputsOf("insertRequest")).toMatchObject([
      {
        parent_request_id: "parent",
        overall_status: "queued",
        fetch_status: "pending",
        fetch_attempts: 0,
        fetch_started_at: null,
        auto_tagging_status: "skipped",
        result_payload: {
          autoTagging: { skipped: true, reason: "selector-content" },
        },
      },
    ]);
  });

  // Nothing dispatches auto tagging for a selector. A save creates the request
  // before it knows the content type, so an open stage would never close.
  test("of a selector save skips auto tagging from the payload type", async () => {
    const selectorPayload = { data: { id: "selector", type: "selector" } };
    const storage = createStorage({
      findFailedRetryCandidate: [null, { id: "old", fetch_attempts: 1 }],
      insertRequest: { id: "new" },
      restartFailedFetch: { id: "old" },
    });
    const save = () =>
      createContentProcessingRequest({
        deps: storage.deps,
        payload: selectorPayload,
        retryFailedMatchingPayload: true,
      });

    await save();
    await save();

    expect(storage.inputsOf("insertRequest")).toMatchObject([
      { auto_tagging_status: "skipped", auto_tagging_finished_at: time },
    ]);
    expect(storage.inputsOf("restartFailedFetch")).toMatchObject([
      { patch: { auto_tagging_status: "skipped" } },
    ]);
  });

  test("restarts the failed request of the same item", async () => {
    const storage = createStorage({
      findFailedRetryCandidate: { id: "old", fetch_attempts: 2 },
      restartFailedFetch: { id: "old" },
    });

    const request = await createContentProcessingRequest({
      deps: storage.deps,
      payload,
      retryFailedMatchingPayload: true,
    });

    expect(request).toEqual({ id: "old", retried: true });
    expect(storage.inputsOf("findFailedRetryCandidate")).toMatchObject([
      {
        identity: { type: "web", field: "url", value: "https://example.com" },
      },
    ]);
    expect(storage.inputsOf("restartFailedFetch")).toMatchObject([
      {
        requestId: "old",
        fetchAttempts: 2,
        patch: {
          original_payload: payload,
          overall_status: "running",
          fetch_attempts: 3,
          enrichment_status: "pending",
          auto_tagging_status: "pending",
          last_error_stage: null,
        },
      },
    ]);
    expect(storage.inputsOf("insertRequest")).toEqual([]);
  });

  test("is stored when another save restarted the failed request first", async () => {
    const storage = createStorage({
      findFailedRetryCandidate: { id: "old", fetch_attempts: 1 },
      restartFailedFetch: null,
      insertRequest: { id: "new" },
    });

    await expect(
      createContentProcessingRequest({
        deps: storage.deps,
        payload,
        retryFailedMatchingPayload: true,
      }),
    ).resolves.toEqual({ id: "new" });
  });
});

describe("a retry of one failed request", () => {
  const failed = {
    id: "old",
    user_id: "user",
    source: "save-content-entity",
    parent_request_id: null,
    overall_status: "failed",
    current_stage: "fetch",
    fetch_status: "failed",
    fetch_attempts: 1,
    last_error_stage: "fetch",
  };
  const retry = (
    request: object,
    storage = createStorage({ restartFailedFetch: { id: "old" } }),
  ) =>
    restartFailedContentProcessingRequestById({
      deps: storage.deps,
      request: request as never,
      userId: "user",
    });

  test("keeps the stored payload", async () => {
    const storage = createStorage({ restartFailedFetch: { id: "old" } });

    await retry(failed, storage);

    const [input] = storage.inputsOf("restartFailedFetch") as {
      patch: object;
    }[];
    expect(input!.patch).not.toHaveProperty("original_payload");
  });

  test("of a selector skips auto tagging", async () => {
    const storage = createStorage({ restartFailedFetch: { id: "old" } });

    await retry(
      { ...failed, original_payload: { data: { type: "selector" } } },
      storage,
    );

    expect(storage.inputsOf("restartFailedFetch")).toMatchObject([
      { patch: { auto_tagging_status: "skipped" } },
    ]);
  });

  test.each([
    { user_id: "other" },
    { source: "import" },
    { parent_request_id: "parent" },
    { overall_status: "running" },
    { current_stage: "enrichment" },
    { last_error_stage: "indexing" },
  ])("rejects a request with %o", async (change) => {
    await expect(retry({ ...failed, ...change })).rejects.toThrow(
      "Failed save request is no longer retryable",
    );
  });
});

describe("a processing stage", () => {
  test("keeps a failed status when a later stage ends", async () => {
    const storage = createStorage();
    const params = { deps: storage.deps, requestId: "request" };

    await markContentProcessingStageCompleted({
      ...params,
      stage: "fetch",
      contentEntityId: "content",
    });
    await markContentProcessingStageSkipped({ ...params, stage: "indexing" });

    expect(storage.inputsOf("updateLockedRequest")).toMatchObject([
      {
        patch: {
          fetch_status: "completed",
          current_stage: "fetch",
          content_entity_id: "content",
        },
        keepFailedStatus: true,
        reconcile: true,
      },
      {
        patch: { indexing_status: "skipped" },
        keepFailedStatus: true,
        reconcile: true,
      },
    ]);
  });

  test("that runs gets the error and its code", async () => {
    const storage = createStorage({
      loadRequest: { current_stage: "enrichment" },
    });

    await failCurrentContentProcessingStage({
      deps: storage.deps,
      requestId: "request",
      error: Object.assign(new Error("No credits"), { errorCode: "credits" }),
    });

    expect(storage.inputsOf("updateLockedRequest")).toMatchObject([
      {
        patch: {
          overall_status: "failed",
          enrichment_status: "failed",
          enrichment_error: "No credits",
          last_error_stage: "enrichment",
        },
        resultPatch: { errorCode: "credits" },
      },
    ]);
  });

  test("records the AI connection that was not available", async () => {
    const storage = createStorage({
      findActiveRequestForContentEntity: { id: "active" },
    });
    const record = (error: unknown) =>
      recordAiConnectionUnavailable({
        deps: storage.deps,
        contentEntityId: "content",
        stage: "summary",
        error,
      });

    await record(new Error("other"));
    expect(storage.calls).toEqual([]);

    await record({ code: "connection_unavailable", provider: "claude" });
    expect(storage.inputsOf("updateLockedRequest")).toEqual([
      {
        requestId: "active",
        aiConnectionUnavailable: {
          summary: { provider: "claude", connectionId: null },
        },
      },
    ]);
  });
});

describe("the wait for a stage", () => {
  const wait = (
    answers: Record<string, unknown>,
    params: Partial<Parameters<typeof waitForContentProcessingStage>[0]> = {},
  ) =>
    waitForContentProcessingStage({
      deps: createStorage(answers).deps,
      requestId: "request",
      stage: "indexing",
      pollIntervalMs: 1,
      ...params,
    });

  test("ends when the stage completes", async () => {
    const loadWaitStatus = [
      { indexing_status: "running" },
      { indexing_status: "completed" },
      { indexing_status: "unused" },
    ];

    await wait({ loadWaitStatus });

    expect(loadWaitStatus).toHaveLength(1);
  });

  test("fails when any stage failed or the request is gone", async () => {
    const failed = {
      indexing_status: "pending",
      overall_status: "failed",
      last_error_message: "Fetch failed",
    };

    await expect(wait({ loadWaitStatus: [failed] })).rejects.toThrow(
      "Fetch failed",
    );
    await expect(wait({ loadWaitStatus: [] })).rejects.toThrow(
      "Content processing request request was not found",
    );
  });

  test("stays pending after the timeout", async () => {
    const error = await wait(
      {
        loadWaitStatus: {
          indexing_status: "pending",
          current_stage: "enrichment",
        },
      },
      { timeoutMs: 0 },
    ).catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(ContentProcessingPendingError);
    expect(error).toMatchObject({
      requestId: "request",
      currentStage: "enrichment",
      retryAfterMs: 1,
    });
  });

  test("ends at the stored chunks of the same indexing run", async () => {
    const running = (indexingStartedAt: string) => ({
      loadIndexingWaitStatus: {
        indexing_status: "running",
        indexing_started_at: "now",
        indexing_checkpoint: { indexingStartedAt, result: { success: true } },
      },
    });
    const params = { stopWhenCanonicalChunksReady: true, timeoutMs: 0 };

    await expect(wait(running("now"), params)).resolves.toBeUndefined();
    await expect(wait(running("before"), params)).rejects.toThrow(
      "still pending",
    );
  });
});

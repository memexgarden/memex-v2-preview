// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { AiExecutionStartRequest } from "@app/common/features/ai-runtime/services/types";
import type { AiRuntimeSubscriptionCeremony } from "../services/types";
import {
  CAPTURED_CEREMONY_ID,
  CAPTURED_CONNECTION_ID,
  CAPTURED_EXECUTION_ID,
  expectAbort,
  LOCAL_PROVIDER_RUNTIME_URL,
  makeJsonResponse,
  sampleCeremony,
  sampleConnection,
  sampleExecution,
  sampleExecutionRequest,
  sampleModel,
  setupLazyRpcHarness,
  trackAbortListeners,
  waitFor,
} from "./test-provider-runtime-rpc-harness";

describe("AiExecutionsBackgroundLogic provider runtime RPC cancellation", () => {
  it.each([
    {
      name: "listConnections",
      expectedPath: "/connections",
      invoke: (
        rpcClient: ReturnType<typeof setupLazyRpcHarness>["rpcClient"],
        signal: AbortSignal,
      ) => rpcClient.aiExecutions({ signal }).listConnections(),
    },
    {
      name: "listConnectionModels",
      expectedPath: `/connections/${CAPTURED_CONNECTION_ID}/models`,
      invoke: (
        rpcClient: ReturnType<typeof setupLazyRpcHarness>["rpcClient"],
        signal: AbortSignal,
      ) =>
        rpcClient
          .aiExecutions({ signal })
          .listConnectionModels(CAPTURED_CONNECTION_ID),
    },
    {
      name: "getSubscription",
      expectedPath: `/connections/subscription/${CAPTURED_CEREMONY_ID}`,
      invoke: (
        rpcClient: ReturnType<typeof setupLazyRpcHarness>["rpcClient"],
        signal: AbortSignal,
      ) =>
        rpcClient
          .aiExecutions({ signal })
          .getSubscription(CAPTURED_CEREMONY_ID),
    },
    {
      name: "getExecution",
      expectedPath: `/executions/${CAPTURED_EXECUTION_ID}`,
      invoke: (
        rpcClient: ReturnType<typeof setupLazyRpcHarness>["rpcClient"],
        signal: AbortSignal,
      ) =>
        rpcClient.aiExecutions({ signal }).getExecution(CAPTURED_EXECUTION_ID),
    },
    {
      name: "getTaskPreference",
      expectedPath: "/preferences/auto_tagging",
      invoke: (
        rpcClient: ReturnType<typeof setupLazyRpcHarness>["rpcClient"],
        signal: AbortSignal,
      ) => rpcClient.aiExecutions({ signal }).getTaskPreference("auto_tagging"),
    },
    {
      name: "resolveTaskSelection",
      expectedPath: `/preferences/chat/selection?connectionId=${CAPTURED_CONNECTION_ID}`,
      invoke: (
        rpcClient: ReturnType<typeof setupLazyRpcHarness>["rpcClient"],
        signal: AbortSignal,
      ) =>
        rpcClient.aiExecutions.resolveTaskSelection(
          "chat",
          { connectionId: CAPTURED_CONNECTION_ID },
          { signal },
        ),
    },
  ])(
    "propagates per-call RPC abort to provider runtime fetch for $name through lazyBackgroundModule",
    async ({ name, expectedPath, invoke }) => {
      const { rpcClient, calls, logicSignalTracker } = setupLazyRpcHarness();
      const consumer = new AbortController();
      const callerTracker = trackAbortListeners(consumer.signal);

      const pending = invoke(rpcClient, consumer.signal);
      await waitFor(() => calls.length === 1, `${name} fetch`);

      expect(calls[0].method).toBe("GET");
      expect(calls[0].url).toBe(`${LOCAL_PROVIDER_RUNTIME_URL}${expectedPath}`);
      expect(calls[0].signal?.aborted).toBe(false);

      consumer.abort();

      expect(calls[0].signal?.aborted).toBe(true);
      await expectAbort(pending);
      expect(logicSignalTracker.activeCount()).toBe(0);
      expect(callerTracker.activeCount()).toBe(0);
    },
  );

  it("propagates per-call RPC abort to streamSubscription during fetch and active NDJSON reading", async () => {
    const { rpcClient, calls, logicSignalTracker } = setupLazyRpcHarness();

    const pendingConsumer = new AbortController();
    const pendingCallerTracker = trackAbortListeners(pendingConsumer.signal);
    const pendingStream = rpcClient.aiExecutions.streamSubscription(
      CAPTURED_CEREMONY_ID,
      { timeoutMs: 0, signal: pendingConsumer.signal },
    );
    const firstNext = pendingStream.next();
    await waitFor(() => calls.length === 1, "streamSubscription pending fetch");

    expect(calls[0].url).toBe(
      `${LOCAL_PROVIDER_RUNTIME_URL}/connections/subscription/${CAPTURED_CEREMONY_ID}`,
    );
    expect(calls[0].signal?.aborted).toBe(false);

    pendingConsumer.abort();

    expect(calls[0].signal?.aborted).toBe(true);
    await expectAbort(firstNext);
    expect(logicSignalTracker.activeCount()).toBe(0);
    expect(pendingCallerTracker.activeCount()).toBe(0);

    const activeConsumer = new AbortController();
    const activeCallerTracker = trackAbortListeners(activeConsumer.signal);
    let streamController: ReadableStreamDefaultController<Uint8Array> | null =
      null;
    let bodyCancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        streamController = controller;
        controller.enqueue(
          new TextEncoder().encode(`${JSON.stringify(sampleCeremony())}\n`),
        );
      },
      cancel() {
        bodyCancelled = true;
      },
    });
    const activeStream = rpcClient.aiExecutions.streamSubscription(
      CAPTURED_CEREMONY_ID,
      { timeoutMs: 0, signal: activeConsumer.signal },
    );
    const firstChunkPromise = activeStream.next();
    await waitFor(() => calls.length === 2, "streamSubscription active fetch");
    calls[1].resolve(
      new Response(body, {
        status: 200,
        headers: { "Content-Type": "application/x-ndjson" },
      }),
    );

    const firstChunk = await firstChunkPromise;
    expect(firstChunk.done).toBe(false);
    expect(firstChunk.value?.id).toBe(CAPTURED_CEREMONY_ID);
    expect(streamController).not.toBeNull();

    const waitingNext = activeStream.next();
    activeConsumer.abort();

    await expectAbort(waitingNext);
    expect(calls[1].signal?.aborted).toBe(true);
    expect(bodyCancelled).toBe(true);
    expect(logicSignalTracker.activeCount()).toBe(0);
    expect(activeCallerTracker.activeCount()).toBe(0);
  });

  it("aborts in-flight provider runtime reads when an extension RPC port disconnects", async () => {
    const { sendViaPort, calls, logicSignalTracker } = setupLazyRpcHarness();

    const port = sendViaPort("getExecution", [CAPTURED_EXECUTION_ID]);
    await waitFor(() => calls.length === 1, "port getExecution fetch");
    expect(calls[0].signal?.aborted).toBe(false);

    port.disconnect();

    expect(calls[0].signal?.aborted).toBe(true);
    await waitFor(
      () => logicSignalTracker.activeCount() === 0,
      "listener cleanup after port disconnect",
    );
    expect(port.posted).toEqual([]);
  });

  it("releases combined signal listeners on completion, error, and teardown for reads and streams", async () => {
    const { rpcClient, calls, logic, logicSignalTracker } =
      setupLazyRpcHarness();

    const okController = new AbortController();
    const okTracker = trackAbortListeners(okController.signal);
    const okPromise = rpcClient
      .aiExecutions({ signal: okController.signal })
      .listConnections();
    await waitFor(() => calls.length === 1, "listConnections completion fetch");
    calls[0].resolve(makeJsonResponse({ connections: [sampleConnection()] }));
    expect(await okPromise).toEqual([sampleConnection()]);
    expect(logicSignalTracker.activeCount()).toBe(0);
    expect(okTracker.activeCount()).toBe(0);

    const errController = new AbortController();
    const errTracker = trackAbortListeners(errController.signal);
    const errPromise = rpcClient
      .aiExecutions({ signal: errController.signal })
      .getSubscription(CAPTURED_CEREMONY_ID);
    await waitFor(() => calls.length === 2, "getSubscription error fetch");
    calls[1].resolve(
      makeJsonResponse({ error: "Subscription not found" }, 404),
    );
    await expect(errPromise).rejects.toThrow("Subscription not found");
    expect(logicSignalTracker.activeCount()).toBe(0);
    expect(errTracker.activeCount()).toBe(0);

    const modelsOkController = new AbortController();
    const modelsOkTracker = trackAbortListeners(modelsOkController.signal);
    const modelsOkPromise = rpcClient
      .aiExecutions({ signal: modelsOkController.signal })
      .listConnectionModels(CAPTURED_CONNECTION_ID);
    await waitFor(() => calls.length === 3, "listConnectionModels ok fetch");
    calls[2].resolve(makeJsonResponse({ models: [sampleModel()] }));
    expect(await modelsOkPromise).toEqual([sampleModel()]);
    expect(logicSignalTracker.activeCount()).toBe(0);
    expect(modelsOkTracker.activeCount()).toBe(0);

    const modelsErrController = new AbortController();
    const modelsErrTracker = trackAbortListeners(modelsErrController.signal);
    const modelsErrPromise = rpcClient
      .aiExecutions({ signal: modelsErrController.signal })
      .listConnectionModels(CAPTURED_CONNECTION_ID);
    await waitFor(() => calls.length === 4, "listConnectionModels error fetch");
    calls[3].resolve(makeJsonResponse({ error: "Provider down" }, 502));
    await expect(modelsErrPromise).rejects.toThrow("Provider down");
    expect(logicSignalTracker.activeCount()).toBe(0);
    expect(modelsErrTracker.activeCount()).toBe(0);

    const streamOkController = new AbortController();
    const streamOkTracker = trackAbortListeners(streamOkController.signal);
    const streamOk = rpcClient.aiExecutions.streamSubscription(
      CAPTURED_CEREMONY_ID,
      { timeoutMs: 0, signal: streamOkController.signal },
    );
    const collected: AiRuntimeSubscriptionCeremony[] = [];
    const drain = (async () => {
      for await (const update of streamOk) {
        collected.push(update);
      }
    })();
    await waitFor(
      () => calls.length === 5,
      "streamSubscription completion fetch",
    );
    calls[4].resolve(
      new Response(`${JSON.stringify(sampleCeremony("completed"))}\n`, {
        status: 200,
        headers: { "Content-Type": "application/x-ndjson" },
      }),
    );
    await drain;
    expect(collected).toHaveLength(1);
    expect(logicSignalTracker.activeCount()).toBe(0);
    expect(streamOkTracker.activeCount()).toBe(0);

    const teardownController = new AbortController();
    const teardownTracker = trackAbortListeners(teardownController.signal);
    const teardownRead = rpcClient
      .aiExecutions({ signal: teardownController.signal })
      .getExecution(CAPTURED_EXECUTION_ID);
    await waitFor(() => calls.length === 6, "teardown getExecution fetch");
    await logic.cleanup();
    expect(calls[5].signal?.aborted).toBe(true);
    await expectAbort(teardownRead);
    expect(logicSignalTracker.activeCount()).toBe(0);
    expect(teardownTracker.activeCount()).toBe(0);
  });

  it("releases caller signal listeners in AiRuntimeClientService.listConnectionModels on completion, error, and abort during 503 retry wait", async () => {
    const { aiRuntime, calls } = setupLazyRpcHarness();

    const okController = new AbortController();
    const okTracker = trackAbortListeners(okController.signal);
    const okModels = aiRuntime.listConnectionModels(CAPTURED_CONNECTION_ID, {
      signal: okController.signal,
    });
    await waitFor(() => calls.length === 1, "direct listConnectionModels ok");
    calls[0].resolve(makeJsonResponse({ models: [sampleModel()] }));
    expect(await okModels).toEqual([sampleModel()]);
    expect(okTracker.activeCount()).toBe(0);

    const errController = new AbortController();
    const errTracker = trackAbortListeners(errController.signal);
    const errModels = aiRuntime.listConnectionModels(CAPTURED_CONNECTION_ID, {
      signal: errController.signal,
    });
    await waitFor(() => calls.length === 2, "direct listConnectionModels err");
    calls[1].resolve(makeJsonResponse({ error: "Unavailable" }, 500));
    await expect(errModels).rejects.toThrow("Unavailable");
    expect(errTracker.activeCount()).toBe(0);

    const retryController = new AbortController();
    const retryTracker = trackAbortListeners(retryController.signal);
    const pendingModels = aiRuntime.listConnectionModels(
      CAPTURED_CONNECTION_ID,
      { signal: retryController.signal },
    );
    await waitFor(() => calls.length === 3, "503 retry fetch");
    calls[2].resolve(
      new Response(JSON.stringify({ code: "model_catalog_refreshing" }), {
        status: 503,
        headers: {
          "Content-Type": "application/json",
          "Retry-After": "30",
        },
      }),
    );

    // Wait for the 503 response handler to enter the retry timer before aborting.
    await new Promise((resolve) => setTimeout(resolve, 10));
    retryController.abort();

    await expectAbort(pendingModels);
    expect(retryTracker.activeCount()).toBe(0);
  });

  it("does not invoke fetch when the caller aborts while waiting for an access token", async () => {
    const tokenDeferred = Promise.withResolvers<string | undefined>();
    const fetchSpy = vi.fn<typeof fetch>();
    const { rpcClient, logicSignalTracker } = setupLazyRpcHarness({
      fetchImpl: fetchSpy,
      getAccessToken: () => tokenDeferred.promise,
    });

    const consumer = new AbortController();
    const callerTracker = trackAbortListeners(consumer.signal);
    const pending = rpcClient
      .aiExecutions({ signal: consumer.signal })
      .listConnections();

    await new Promise((resolve) => setTimeout(resolve, 10));
    consumer.abort();

    await expectAbort(pending);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(logicSignalTracker.activeCount()).toBe(0);
    expect(callerTracker.activeCount()).toBe(0);
  });

  it("keeps submitted mutations and executions uncancelled when a read disconnects (Rule W)", async () => {
    const { rpcClient, calls, logicSignalTracker } = setupLazyRpcHarness();

    const startRequest: AiExecutionStartRequest = sampleExecutionRequest();

    const writeController = new AbortController();
    const readController = new AbortController();

    const submittedExecution = rpcClient
      .aiExecutions({ signal: writeController.signal })
      .startExecution(startRequest);
    const readExecution = rpcClient
      .aiExecutions({ signal: readController.signal })
      .getExecution(CAPTURED_EXECUTION_ID);

    await waitFor(
      () => calls.length === 2,
      "concurrent write and read fetches",
    );

    const writeCall = calls.find((c) => c.method === "POST");
    const readCall = calls.find((c) => c.method === "GET");
    expect(writeCall).toBeDefined();
    expect(readCall).toBeDefined();

    readController.abort();
    writeController.abort();

    expect(readCall?.signal?.aborted).toBe(true);
    expect(writeCall?.signal).toBeUndefined();
    await expectAbort(readExecution);

    const expected = sampleExecution("running");
    writeCall?.resolve(makeJsonResponse({ execution: expected }));
    expect(await submittedExecution).toEqual(expected);
    expect(logicSignalTracker.activeCount()).toBe(0);
  });
});

import http from "node:http";
import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { HttpModelCatalogWorkerService } from "../../ai-model-catalog/services/http-model-catalog-worker-service";
import type { ModelCatalogRefreshParams } from "../../ai-model-catalog/types";
import { attempt } from "../../core/utils/attempt";
import { createModelCatalogRefreshRoute } from "./model-catalog-route";
import {
  listen,
  post,
  RUN_TOKEN,
  setUpRuntimeTests,
} from "./test-background-workers-runtime";

setUpRuntimeTests();

async function setup(
  refresh: (
    params: ModelCatalogRefreshParams,
  ) => Promise<{ acquired: boolean }>,
) {
  const captureException = vi.fn(async () => {});
  const lifetime = new AbortController();
  const refreshSignals: AbortSignal[] = [];
  const route = createModelCatalogRefreshRoute({
    captureException,
    signal: lifetime.signal,
    loadRefresh: async () => (params) =>
      attempt((signal) => {
        refreshSignals.push(signal);
        return refresh(params);
      }),
  });
  let requests = 0;
  const origin = await listen(
    (request: http.IncomingMessage, response: http.ServerResponse) => {
      requests += 1;
      void route({ request, response, requestId: "request-1" });
    },
  );
  const service = new HttpModelCatalogWorkerService({
    serviceUrl: `${origin}/`,
    authToken: RUN_TOKEN,
    fetch,
  });
  return {
    origin,
    captureException,
    refreshSignals,
    stop: () => lifetime.abort(),
    requestCount: () => requests,
    refresh: () => Effect.runPromise(service.refresh({ userId: "user-1" })),
    refreshClasses: () =>
      Effect.runPromise(
        service.refresh({ userId: "user-1", classesOnly: true }),
      ),
  };
}

describe("model catalog refresh route", () => {
  it("shares one refresh between users who press Refresh together", async () => {
    const gate = Promise.withResolvers<{ acquired: boolean }>();
    const work = vi.fn(() => gate.promise);
    const { refresh, requestCount } = await setup(work);

    const refreshes = [refresh(), refresh(), refresh()];
    await vi.waitFor(() => expect(requestCount()).toBe(3));
    gate.resolve({ acquired: true });
    await Promise.all(refreshes);
    expect(work).toHaveBeenCalledTimes(1);

    await refresh();
    expect(work).toHaveBeenCalledTimes(2);
  });

  it("runs a refresh of the model classes apart from a full refresh", async () => {
    const gate = Promise.withResolvers<{ acquired: boolean }>();
    const work = vi.fn((_params: ModelCatalogRefreshParams) => gate.promise);
    const { refresh, refreshClasses } = await setup(work);
    const refreshes = [refresh(), refreshClasses()];
    await vi.waitFor(() => expect(work).toHaveBeenCalledTimes(2));
    gate.resolve({ acquired: true });
    await Promise.all(refreshes);
    expect(work).toHaveBeenCalledWith({ userId: "user-1", classesOnly: true });
  });

  it("tries again while another process holds the refresh", async () => {
    const work = vi
      .fn<() => Promise<{ acquired: boolean }>>()
      .mockResolvedValueOnce({ acquired: false })
      .mockResolvedValue({ acquired: true });
    const { refresh } = await setup(work);
    await refresh();
    expect(work).toHaveBeenCalledTimes(2);
  });

  it("gives the reason of a failed refresh to the caller, without a retry", async () => {
    const failure = new Error("OpenRouter did not answer in time");
    const work = vi.fn(async () => {
      throw failure;
    });
    const { refresh, captureException } = await setup(work);
    await expect(refresh()).rejects.toThrow(
      "The model list refresh failed: OpenRouter did not answer in time",
    );
    expect(work).toHaveBeenCalledTimes(1);
    expect(captureException).toHaveBeenCalledWith(failure, {
      context: "background-workers.model-catalog-refresh",
    });
  });

  it("ends a refresh and answers 503 when the workers stop", async () => {
    const work = vi.fn(() => new Promise<never>(() => {}));
    const { origin, stop, refreshSignals, captureException } =
      await setup(work);
    const request = { token: RUN_TOKEN, body: '{"userId":"user-1"}' };
    const answer = post(origin, request);
    await vi.waitFor(() => expect(work).toHaveBeenCalledTimes(1));

    stop();

    // The caller tries again after a 503 and so reaches the next process.
    expect((await answer).status).toBe(503);
    expect(refreshSignals.map((signal) => signal.aborted)).toEqual([true]);
    expect((await post(origin, request)).status).toBe(503);
    expect(work).toHaveBeenCalledTimes(1);
    expect(captureException).not.toHaveBeenCalled();
  });

  it("refuses a call without the worker token or a user", async () => {
    const work = vi.fn(async () => ({ acquired: true }));
    const { origin } = await setup(work);
    expect((await post(origin)).status).toBe(401);
    expect((await post(origin, { token: RUN_TOKEN })).status).toBe(400);
    expect(work).not.toHaveBeenCalled();
  });
});

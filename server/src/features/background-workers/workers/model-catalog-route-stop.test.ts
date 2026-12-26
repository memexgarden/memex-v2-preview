import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import { Client } from "pg";
import { expect, it, onTestFinished, vi } from "vitest";
import { AIModelCatalogLogic } from "../../ai-model-catalog/logic/ai-model-catalog-logic";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { BackgroundWorkerLockService } from "../services/background-worker-lock-service";
import { createModelCatalogRefreshRoute } from "./model-catalog-route";
import {
  listen,
  post,
  RUN_TOKEN,
  setUpRuntimeTests,
} from "./test-background-workers-runtime";

setUpRuntimeTests();

it("ends a refresh, frees its lock and answers 503 when the workers stop", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);

  const listSignals: AbortSignal[] = [];
  const neverAnswer = (signal: AbortSignal | undefined) => {
    if (!signal) throw new Error("The list request got no signal");
    listSignals.push(signal);
    return new Promise<never>(() => {});
  };
  const services = createTestBackendServices();
  services.openRouter.hasApiKey = () => true;
  services.openRouter.listModelCatalogEntries = (options) =>
    neverAnswer(options?.signal);
  const logic = new AIModelCatalogLogic({
    services: {
      openRouter: services.openRouter,
      aiIq: { listModels: neverAnswer },
      modelCatalogWorker: { refresh: () => Effect.void },
    },
    storage: setupDatabaseDeps({ services }).storage,
  });

  const lock = new BackgroundWorkerLockService({
    createClient: () =>
      new Client({ connectionString: backend.stack.databaseUrl }),
  });
  const errors: unknown[] = [];
  const lockParams = {
    lockName: `test:${randomUUID()}`,
    onClientError: (error: Error) => errors.push(error),
  };
  const lifetime = new AbortController();
  const route = createModelCatalogRefreshRoute({
    captureException: async (error) => {
      errors.push(error);
    },
    signal: lifetime.signal,
    loadRefresh: async () => (params) =>
      lock.runExclusive({
        ...lockParams,
        job: logic.refreshCatalogs({
          ...params,
          refreshedAt: new Date().toISOString(),
        }),
      }),
  });
  const origin = await listen((request, response) => {
    void route({ request, response, requestId: "request-1" });
  });
  const request = {
    token: RUN_TOKEN,
    body: JSON.stringify({ userId: randomUUID() }),
  };
  const tryLock = () =>
    Effect.runPromise(
      lock.runExclusive({ ...lockParams, job: Effect.succeed("free") }),
    );

  const answer = post(origin, request);
  await vi.waitFor(() => expect(listSignals).toHaveLength(2));
  expect(await tryLock()).toEqual({ acquired: false });
  lifetime.abort();

  // The caller tries again after a 503 and so reaches the next process.
  expect((await answer).status).toBe(503);
  expect(listSignals.map((signal) => signal.aborted)).toEqual([true, true]);
  await vi.waitFor(async () =>
    expect(await tryLock()).toEqual({ acquired: true, result: "free" }),
  );
  expect((await post(origin, request)).status).toBe(503);
  expect(listSignals).toHaveLength(2);
  expect(errors).toEqual([]);
});

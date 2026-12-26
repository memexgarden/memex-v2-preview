import { lockTestCatalog } from "../../ai-model-catalog/utils/test-catalog-lock";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { Effect } from "effect";
import { Client } from "pg";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { OpenRouterModelCatalogEntry } from "@app/common/features/ai-chat/types";
import type { AiIqCatalog } from "@app/common/features/ai-runtime/types";
import { AIModelCatalogLogic } from "../../ai-model-catalog/logic/ai-model-catalog-logic";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { describeRequest } from "../../core/tests/stop-point";
import { createTestBackendServices } from "../../core/tests/test-services";
import {
  isOpenRouterModelsApiRecord,
  mapOpenRouterModelCatalogEntry,
} from "../../open-router/utils/model-catalog-mapper";
import { BackgroundWorkerLockService } from "../services/background-worker-lock-service";
import { createModelCatalogRefreshRoute } from "./model-catalog-route";
import {
  listen,
  post,
  RUN_TOKEN,
  setUpRuntimeTests,
} from "./test-background-workers-runtime";

setUpRuntimeTests();

const REPO_ROOT = path.resolve(import.meta.dirname, "../../../../..");
const OPENROUTER_CAPTURE = JSON.parse(
  readFileSync(
    path.join(REPO_ROOT, "testing/e2e/captures/openrouter-models.json"),
    "utf8",
  ),
) as { outcome: { body: string } };
const CAPTURED_OPENROUTER_MODELS = (
  JSON.parse(OPENROUTER_CAPTURE.outcome.body) as { data: unknown[] }
).data
  .filter(isOpenRouterModelsApiRecord)
  .map(mapOpenRouterModelCatalogEntry);
const CAPTURED_AI_IQ_CATALOG = (
  JSON.parse(
    readFileSync(
      path.join(
        REPO_ROOT,
        "server/services/railway/provider-runtime/src/features/provider-models/logic/__fixtures__/shared-catalogs-capture.json",
      ),
      "utf8",
    ),
  ) as { aiIqCatalog: AiIqCatalog }
).aiIqCatalog;

// Older than any real catalog row so stale retirement only touches this test's rows.
const T1 = "1999-01-01T00:00:00.000Z";
const T2 = "2000-01-01T00:00:00.000Z";
const T3 = "2001-01-01T00:00:00.000Z";

function scopeModelsForTest(
  entries: OpenRouterModelCatalogEntry[],
  runId: string,
): OpenRouterModelCatalogEntry[] {
  return entries.map((entry) => ({
    ...entry,
    id: `${entry.id}-${runId}`,
  }));
}

type ProviderScript = {
  openRouter: (
    signal: AbortSignal | undefined,
  ) => Promise<OpenRouterModelCatalogEntry[]>;
  aiIq: (signal: AbortSignal | undefined) => Promise<AiIqCatalog>;
};

function hangUntilAborted<T>(
  signal: AbortSignal | undefined,
  onStart: (signal: AbortSignal) => void,
): Promise<T> {
  if (!signal) {
    return Promise.reject(new Error("Expected AbortSignal on provider call"));
  }
  onStart(signal);
  return new Promise<T>((_resolve, reject) => {
    const abort = () => {
      const error = new Error("Aborted");
      error.name = "AbortError";
      reject(error);
    };
    if (signal.aborted) {
      abort();
      return;
    }
    signal.addEventListener("abort", abort, { once: true });
  });
}

describe("model catalog refresh worker recovery", () => {
  async function createHarness() {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    await lockTestCatalog(backend);
    pointBackendCodeAtNamespace(backend);

    const runId = randomUUID().slice(0, 8);
    const v1Models = scopeModelsForTest(
      CAPTURED_OPENROUTER_MODELS.slice(0, 2),
      runId,
    );
    const v2Models = scopeModelsForTest(
      CAPTURED_OPENROUTER_MODELS.slice(2, 4),
      runId,
    );
    const v3Models = scopeModelsForTest(
      CAPTURED_OPENROUTER_MODELS.slice(4, 6),
      runId,
    );
    const testModelIds = [...v1Models, ...v2Models, ...v3Models].map(
      (model) => model.id,
    );

    const existingClasses = await backend.db.query<{
      catalog: AiIqCatalog;
      refreshed_at: Date;
    }>("select catalog, refreshed_at from public.ai_model_capability_catalogs");

    onTestFinished(async () => {
      await backend.db.query(
        "delete from public.openrouter_models where id = any($1)",
        [testModelIds],
      );
      await backend.db.query("delete from public.ai_model_capability_catalogs");
      for (const row of existingClasses.rows) {
        await backend.db.query(
          `insert into public.ai_model_capability_catalogs (source, catalog, refreshed_at)
             values ('ai_iq', $1, $2)`,
          [row.catalog, row.refreshed_at],
        );
      }
    });

    let script: ProviderScript = {
      openRouter: async () => v1Models,
      aiIq: async () => CAPTURED_AI_IQ_CATALOG,
    };
    let onPostgrestResponse: ((request: string) => void) | undefined;

    const services = createTestBackendServices();
    services.openRouter.hasApiKey = () => true;
    services.openRouter.listModelCatalogEntries = (options) =>
      script.openRouter(options?.signal);

    const { storage } = setupDatabaseDeps({
      services,
      fetch: async (input, init) => {
        const response = await fetch(input, init);
        onPostgrestResponse?.(describeRequest(input, init));
        return response;
      },
    });
    const logic = new AIModelCatalogLogic({
      services: {
        openRouter: services.openRouter,
        aiIq: { listModels: (signal) => script.aiIq(signal) },
        modelCatalogWorker: { refresh: () => Effect.void },
      },
      storage,
    });

    const lock = new BackgroundWorkerLockService({
      createClient: () =>
        new Client({ connectionString: backend.stack.databaseUrl }),
    });
    const errors: unknown[] = [];
    const lockParams = {
      lockName: `test:model-catalog-recovery:${runId}`,
      onClientError: (error: Error) => errors.push(error),
    };

    const tryLock = () =>
      Effect.runPromise(
        lock.runExclusive({ ...lockParams, job: Effect.succeed("free") }),
      );

    // Seed last-good v1 catalog at T1 through the real logic and storage.
    await Effect.runPromise(
      logic.refreshCatalogs({ userId: randomUUID(), refreshedAt: T1 }),
    );

    async function startWorker(refreshedAt: string) {
      const lifetime = new AbortController();
      const route = createModelCatalogRefreshRoute({
        captureException: async (error) => {
          errors.push(error);
        },
        signal: lifetime.signal,
        loadRefresh: async () => (params) =>
          lock.runExclusive({
            ...lockParams,
            job: Effect.suspend(() =>
              logic.refreshCatalogs({ ...params, refreshedAt }),
            ),
          }),
      });
      const origin = await listen((request, response) => {
        void route({ request, response, requestId: "request-1" });
      });
      return {
        lifetime,
        trigger: () =>
          post(origin, {
            token: RUN_TOKEN,
            body: JSON.stringify({ userId: randomUUID() }),
          }),
      };
    }

    async function readTestModels() {
      const { rows } = await backend.db.query<{
        id: string;
        is_available: boolean;
        refreshed_at: Date;
      }>(
        `select id, is_available, refreshed_at
           from public.openrouter_models
          where id = any($1)
          order by id`,
        [testModelIds],
      );
      return rows.map((row) => ({
        id: row.id,
        is_available: row.is_available,
        refreshed_at: row.refreshed_at.toISOString(),
      }));
    }

    async function readAiIqRefreshedAt() {
      const { rows } = await backend.db.query<{ refreshed_at: Date }>(
        `select refreshed_at
           from public.ai_model_capability_catalogs
          where source = 'ai_iq'`,
      );
      return rows[0]?.refreshed_at.toISOString() ?? null;
    }

    return {
      storage,
      errors,
      v1Models,
      v2Models,
      v3Models,
      tryLock,
      startWorker,
      readTestModels,
      readAiIqRefreshedAt,
      setScript(next: ProviderScript) {
        script = next;
      },
      setOnPostgrestResponse(handler: ((request: string) => void) | undefined) {
        onPostgrestResponse = handler;
      },
    };
  }

  it("keeps last-good catalog usable and permits a safe next refresh when stopped before publication", async () => {
    const {
      storage,
      errors,
      v1Models,
      v2Models,
      tryLock,
      startWorker,
      readTestModels,
      readAiIqRefreshedAt,
      setScript,
    } = await createHarness();

    const startedSignals: AbortSignal[] = [];
    setScript({
      openRouter: (signal) =>
        hangUntilAborted(signal, (activeSignal) =>
          startedSignals.push(activeSignal),
        ),
      aiIq: (signal) =>
        hangUntilAborted(signal, (activeSignal) =>
          startedSignals.push(activeSignal),
        ),
    });

    const worker1 = await startWorker(T2);
    const interruptedAnswer = worker1.trigger();
    await vi.waitFor(() => expect(startedSignals).toHaveLength(2));
    expect(await tryLock()).toEqual({ acquired: false });

    worker1.lifetime.abort();
    expect((await interruptedAnswer).status).toBe(503);
    expect(startedSignals.map((signal) => signal.aborted)).toEqual([
      true,
      true,
    ]);
    await vi.waitFor(async () =>
      expect(await tryLock()).toEqual({ acquired: true, result: "free" }),
    );
    expect(errors).toEqual([]);

    // Last-good v1 rows remain intact and usable in Postgres.
    expect(await storage.aiModelCatalog.hasModelCatalogs()).toBe(true);
    expect(await readAiIqRefreshedAt()).toBe(T1);
    expect(await readTestModels()).toEqual(
      v1Models
        .map((model) => ({
          id: model.id,
          is_available: true,
          refreshed_at: T1,
        }))
        .sort((left, right) => left.id.localeCompare(right.id)),
    );

    // A restarted worker acquires the freed Postgres advisory lock and publishes v2.
    setScript({
      openRouter: async () => v2Models,
      aiIq: async () => CAPTURED_AI_IQ_CATALOG,
    });
    const worker2 = await startWorker(T2);
    expect((await worker2.trigger()).status).toBe(200);
    expect(errors).toEqual([]);
    await vi.waitFor(async () =>
      expect(await tryLock()).toEqual({ acquired: true, result: "free" }),
    );

    expect(await storage.aiModelCatalog.hasModelCatalogs()).toBe(true);
    expect(await readAiIqRefreshedAt()).toBe(T2);
    expect(await readTestModels()).toEqual(
      [
        ...v1Models.map((model) => ({
          id: model.id,
          is_available: false,
          refreshed_at: T1,
        })),
        ...v2Models.map((model) => ({
          id: model.id,
          is_available: true,
          refreshed_at: T2,
        })),
      ].sort((left, right) => left.id.localeCompare(right.id)),
    );
  });

  it.each([
    [
      "AI IQ catalog upsert",
      (request: string) =>
        request.startsWith("POST ") &&
        request.includes("/ai_model_capability_catalogs"),
    ],
    [
      "OpenRouter model upsert",
      (request: string) =>
        request.startsWith("POST ") && request.includes("/openrouter_models"),
    ],
    [
      "stale OpenRouter model retirement",
      (request: string) =>
        request.startsWith("PATCH ") && request.includes("/openrouter_models"),
    ],
  ])(
    "completes publication consistently and permits a safe next refresh when stopped after %s",
    async (_label, isStopPoint) => {
      const {
        storage,
        errors,
        v1Models,
        v2Models,
        v3Models,
        tryLock,
        startWorker,
        readTestModels,
        readAiIqRefreshedAt,
        setScript,
        setOnPostgrestResponse,
      } = await createHarness();

      setScript({
        openRouter: async () => v2Models,
        aiIq: async () => CAPTURED_AI_IQ_CATALOG,
      });
      const worker1 = await startWorker(T2);
      setOnPostgrestResponse((request) => {
        if (!worker1.lifetime.signal.aborted && isStopPoint(request)) {
          worker1.lifetime.abort();
        }
      });

      const interruptedAnswer = await worker1.trigger();
      expect(worker1.lifetime.signal.aborted).toBe(true);
      expect(interruptedAnswer.status).toBe(503);
      expect(errors).toEqual([]);
      await vi.waitFor(async () =>
        expect(await tryLock()).toEqual({ acquired: true, result: "free" }),
      );

      // Orderly interruption finishes the uninterruptible publication across both tables.
      expect(await storage.aiModelCatalog.hasModelCatalogs()).toBe(true);
      expect(await readAiIqRefreshedAt()).toBe(T2);
      expect(await readTestModels()).toEqual(
        [
          ...v1Models.map((model) => ({
            id: model.id,
            is_available: false,
            refreshed_at: T1,
          })),
          ...v2Models.map((model) => ({
            id: model.id,
            is_available: true,
            refreshed_at: T2,
          })),
        ].sort((left, right) => left.id.localeCompare(right.id)),
      );

      // A restarted worker acquires the freed lock and publishes v3 cleanly.
      setOnPostgrestResponse(undefined);
      setScript({
        openRouter: async () => v3Models,
        aiIq: async () => CAPTURED_AI_IQ_CATALOG,
      });
      const worker2 = await startWorker(T3);
      expect((await worker2.trigger()).status).toBe(200);
      expect(errors).toEqual([]);
      await vi.waitFor(async () =>
        expect(await tryLock()).toEqual({ acquired: true, result: "free" }),
      );

      expect(await storage.aiModelCatalog.hasModelCatalogs()).toBe(true);
      expect(await readAiIqRefreshedAt()).toBe(T3);
      expect(await readTestModels()).toEqual(
        [
          ...v1Models.map((model) => ({
            id: model.id,
            is_available: false,
            refreshed_at: T1,
          })),
          ...v2Models.map((model) => ({
            id: model.id,
            is_available: false,
            refreshed_at: T2,
          })),
          ...v3Models.map((model) => ({
            id: model.id,
            is_available: true,
            refreshed_at: T3,
          })),
        ].sort((left, right) => left.id.localeCompare(right.id)),
      );
    },
  );
});

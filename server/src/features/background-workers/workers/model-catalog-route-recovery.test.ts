import { readFileSync } from "node:fs";
import path from "node:path";
import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiIqCatalog } from "@app/common/features/ai-runtime/types";
import { AIModelCatalogLogic } from "../../ai-model-catalog/logic/ai-model-catalog-logic";
import { AiIqService } from "../../ai-model-catalog/services/ai-iq-service";
import { AIModelCatalogStorage } from "../../ai-model-catalog/storage/ai-model-catalog-storage";
import type { BackendDatabaseClient } from "../../core/database/database";
import { OpenRouterService } from "../../open-router/services/open-router-service";
import {
  BackgroundWorkerLockService,
  type AdvisoryLockClient,
} from "../services/background-worker-lock-service";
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
const OPENROUTER_RECORDS = (
  JSON.parse(OPENROUTER_CAPTURE.outcome.body) as {
    data: Array<{ id: string; name: string }>;
  }
).data;
const AI_IQ_CAPTURE = (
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

const V1_RECORDS = OPENROUTER_RECORDS.slice(0, 2);
const V2_RECORDS = OPENROUTER_RECORDS.slice(2, 4);
const V3_RECORDS = OPENROUTER_RECORDS.slice(4, 6);

const T1 = "2026-12-23T01:00:00.000Z";
const T2 = "2026-12-23T02:00:00.000Z";
const T3 = "2026-12-23T03:00:00.000Z";

type WriteStep = "ai_iq_upsert" | "openrouter_upsert" | "openrouter_retire";

interface StoredCapabilityCatalogRow {
  source: string;
  catalog: AiIqCatalog;
  refreshed_at: string;
}

interface StoredOpenRouterModelRow {
  id: string;
  provider: string;
  name: string;
  is_available: boolean;
  refreshed_at: string;
  updated_at: string;
}

function createInMemoryCatalogDb() {
  const capabilityCatalogs = new Map<string, StoredCapabilityCatalogRow>();
  const openRouterModels = new Map<string, StoredOpenRouterModelRow>();
  let onWrite: ((step: WriteStep) => void | Promise<void>) | undefined;

  const db = {
    from(table: string) {
      if (table === "ai_model_capability_catalogs") {
        return {
          select: () => ({
            eq: async (_column: string, value: string) => ({
              count: capabilityCatalogs.has(value) ? 1 : 0,
              error: null,
            }),
          }),
          upsert: async (row: StoredCapabilityCatalogRow) => {
            capabilityCatalogs.set(row.source, { ...row });
            await onWrite?.("ai_iq_upsert");
            return { error: null };
          },
        };
      }
      if (table === "openrouter_models") {
        return {
          select: () => ({
            eq: (_column: string, value: boolean) => ({
              limit: () => ({
                maybeSingle: async () => {
                  const found = [...openRouterModels.values()].find(
                    (row) => row.is_available === value,
                  );
                  return { data: found ? { id: found.id } : null, error: null };
                },
              }),
            }),
          }),
          upsert: async (rows: StoredOpenRouterModelRow[]) => {
            for (const row of rows) {
              openRouterModels.set(row.id, {
                id: row.id,
                provider: row.provider,
                name: row.name,
                is_available: row.is_available,
                refreshed_at: row.refreshed_at,
                updated_at: row.updated_at,
              });
            }
            await onWrite?.("openrouter_upsert");
            return { error: null };
          },
          update: (patch: { is_available: boolean; updated_at: string }) => ({
            lt: async (_column: string, refreshedAt: string) => {
              for (const [id, row] of openRouterModels) {
                if (row.refreshed_at < refreshedAt) {
                  openRouterModels.set(id, { ...row, ...patch });
                }
              }
              await onWrite?.("openrouter_retire");
              return { error: null };
            },
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };

  return {
    // AIModelCatalogStorage only calls .from() on the two catalog tables.
    db: db as unknown as BackendDatabaseClient,
    capabilityCatalogs,
    openRouterModels,
    setOnWrite(
      handler: ((step: WriteStep) => void | Promise<void>) | undefined,
    ) {
      onWrite = handler;
    },
  };
}

function createInMemoryLockService() {
  const heldLocks = new Set<string>();
  const service = new BackgroundWorkerLockService({
    createClient(): AdvisoryLockClient {
      let heldLockName: string | null = null;
      return {
        on: () => {},
        connect: async () => {},
        query: async (_sql, values) => {
          const lockName = String(values?.[0] ?? "");
          if (heldLocks.has(lockName)) {
            return { rows: [{ acquired: false }] };
          }
          heldLocks.add(lockName);
          heldLockName = lockName;
          return { rows: [{ acquired: true }] };
        },
        end: async () => {
          if (heldLockName !== null) {
            heldLocks.delete(heldLockName);
            heldLockName = null;
          }
        },
      };
    },
  });
  return { service, heldLocks };
}

type ProviderScript = {
  openRouter: (signal: AbortSignal | undefined) => Promise<Response>;
  aiIq: (signal: AbortSignal | undefined) => Promise<Response>;
};

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function hangUntilAborted(
  signal: AbortSignal | undefined,
  onStart: (signal: AbortSignal) => void,
): Promise<Response> {
  if (!signal) {
    return Promise.reject(new Error("Expected AbortSignal on provider fetch"));
  }
  onStart(signal);
  return new Promise<Response>((_resolve, reject) => {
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

function installScriptedProviderFetch() {
  const realFetch = globalThis.fetch.bind(globalThis);
  let script: ProviderScript = {
    openRouter: async () => {
      throw new Error("No OpenRouter provider script configured");
    },
    aiIq: async () => {
      throw new Error("No AI IQ provider script configured");
    },
  };

  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    if (url.startsWith("http://127.0.0.1:")) {
      return realFetch(input, init);
    }
    const signal =
      init?.signal ?? (input instanceof Request ? input.signal : undefined);
    if (url.startsWith("https://openrouter.ai/api/v1/models")) {
      return script.openRouter(signal ?? undefined);
    }
    if (url.startsWith("https://www.aiiq.org/api/v1/models")) {
      return script.aiIq(signal ?? undefined);
    }
    return Promise.reject(new Error(`Unexpected external fetch: ${url}`));
  });

  return {
    setScript(next: ProviderScript) {
      script = next;
    },
  };
}

function snapshotModels(
  rows: Map<string, StoredOpenRouterModelRow>,
): Array<{ id: string; is_available: boolean; refreshed_at: string }> {
  return [...rows.values()]
    .map(({ id, is_available, refreshed_at }) => ({
      id,
      is_available,
      refreshed_at,
    }))
    .sort((left, right) => left.id.localeCompare(right.id));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("model catalog refresh worker recovery", () => {
  async function createHarness() {
    const store = createInMemoryCatalogDb();
    const { service: lock, heldLocks } = createInMemoryLockService();
    const providers = installScriptedProviderFetch();
    const storage = new AIModelCatalogStorage({ db: store.db });
    const logic = new AIModelCatalogLogic({
      services: {
        openRouter: new OpenRouterService({ apiKey: "test-openrouter-key" }),
        aiIq: new AiIqService(),
        modelCatalogWorker: { refresh: () => Effect.void },
      },
      storage: {
        aiModelCatalog: storage,
        openRouterCredentials: {
          getCredentialStatus: async () => {
            throw new Error("Unexpected credential status lookup");
          },
          getCredentialForDispatch: async () => {
            throw new Error("Unexpected credential dispatch lookup");
          },
        } as unknown as ConstructorParameters<
          typeof AIModelCatalogLogic
        >[0]["storage"]["openRouterCredentials"],
      },
    });

    // Seed last-good v1 catalog through a normal initial refresh at T1.
    providers.setScript({
      openRouter: async () => jsonResponse({ data: V1_RECORDS }),
      aiIq: async () => jsonResponse(AI_IQ_CAPTURE),
    });
    await Effect.runPromise(
      logic.refreshCatalogs({ userId: "seed-user", refreshedAt: T1 }),
    );

    async function startWorker(refreshedAt: string) {
      const lifetime = new AbortController();
      const captureException = vi.fn(async () => {});
      const route = createModelCatalogRefreshRoute({
        captureException,
        signal: lifetime.signal,
        loadRefresh: async () => (params) =>
          lock.runExclusive({
            lockName: "memex-background-worker:model-catalog-refresh",
            onClientError: (error) => {
              void captureException(error, {
                context: "background-workers.model-catalog-refresh.lock",
              });
            },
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
        captureException,
        trigger: () =>
          post(origin, {
            token: RUN_TOKEN,
            body: JSON.stringify({ userId: "user-1" }),
          }),
      };
    }

    return { store, storage, heldLocks, providers, startWorker };
  }

  it("keeps last-good catalog usable and permits a safe next refresh when stopped before publication", async () => {
    const { store, storage, heldLocks, providers, startWorker } =
      await createHarness();

    const startedSignals: AbortSignal[] = [];
    providers.setScript({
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
    expect(heldLocks.size).toBe(1);

    worker1.lifetime.abort();
    expect((await interruptedAnswer).status).toBe(503);
    expect(worker1.captureException).not.toHaveBeenCalled();
    expect(startedSignals.map((signal) => signal.aborted)).toEqual([
      true,
      true,
    ]);
    expect(heldLocks.size).toBe(0);

    // Last-good v1 catalog stays intact and usable.
    expect(await storage.hasModelCatalogs()).toBe(true);
    expect(store.capabilityCatalogs.get("ai_iq")?.refreshed_at).toBe(T1);
    expect(snapshotModels(store.openRouterModels)).toEqual(
      V1_RECORDS.map((model) => ({
        id: model.id,
        is_available: true,
        refreshed_at: T1,
      })).sort((left, right) => left.id.localeCompare(right.id)),
    );

    // A restarted worker acquires the freed lock and publishes v2 cleanly.
    providers.setScript({
      openRouter: async () => jsonResponse({ data: V2_RECORDS }),
      aiIq: async () => jsonResponse(AI_IQ_CAPTURE),
    });
    const worker2 = await startWorker(T2);
    const nextAnswer = await worker2.trigger();
    expect(nextAnswer.status).toBe(200);
    expect(worker2.captureException).not.toHaveBeenCalled();
    expect(heldLocks.size).toBe(0);

    expect(await storage.hasModelCatalogs()).toBe(true);
    expect(store.capabilityCatalogs.get("ai_iq")?.refreshed_at).toBe(T2);
    expect(snapshotModels(store.openRouterModels)).toEqual(
      [
        ...V1_RECORDS.map((model) => ({
          id: model.id,
          is_available: false,
          refreshed_at: T1,
        })),
        ...V2_RECORDS.map((model) => ({
          id: model.id,
          is_available: true,
          refreshed_at: T2,
        })),
      ].sort((left, right) => left.id.localeCompare(right.id)),
    );
  });

  it.each<WriteStep>([
    "ai_iq_upsert",
    "openrouter_upsert",
    "openrouter_retire",
  ])(
    "completes publication consistently and permits a safe next refresh when stopped after %s",
    async (stopStep) => {
      const { store, storage, heldLocks, providers, startWorker } =
        await createHarness();

      providers.setScript({
        openRouter: async () => jsonResponse({ data: V2_RECORDS }),
        aiIq: async () => jsonResponse(AI_IQ_CAPTURE),
      });
      const worker1 = await startWorker(T2);
      store.setOnWrite((step) => {
        if (step === stopStep) {
          worker1.lifetime.abort();
        }
      });

      const interruptedAnswer = await worker1.trigger();
      expect(worker1.lifetime.signal.aborted).toBe(true);
      expect(interruptedAnswer.status).toBe(503);
      expect(worker1.captureException).not.toHaveBeenCalled();
      expect(heldLocks.size).toBe(0);

      // Publication finishes atomically across both catalog tables with no split age.
      expect(await storage.hasModelCatalogs()).toBe(true);
      expect(store.capabilityCatalogs.get("ai_iq")?.refreshed_at).toBe(T2);
      expect(snapshotModels(store.openRouterModels)).toEqual(
        [
          ...V1_RECORDS.map((model) => ({
            id: model.id,
            is_available: false,
            refreshed_at: T1,
          })),
          ...V2_RECORDS.map((model) => ({
            id: model.id,
            is_available: true,
            refreshed_at: T2,
          })),
        ].sort((left, right) => left.id.localeCompare(right.id)),
      );

      // A restarted worker acquires the freed lock and publishes v3 cleanly.
      store.setOnWrite(undefined);
      providers.setScript({
        openRouter: async () => jsonResponse({ data: V3_RECORDS }),
        aiIq: async () => jsonResponse(AI_IQ_CAPTURE),
      });
      const worker2 = await startWorker(T3);
      const nextAnswer = await worker2.trigger();
      expect(nextAnswer.status).toBe(200);
      expect(worker2.captureException).not.toHaveBeenCalled();
      expect(heldLocks.size).toBe(0);

      expect(await storage.hasModelCatalogs()).toBe(true);
      expect(store.capabilityCatalogs.get("ai_iq")?.refreshed_at).toBe(T3);
      expect(snapshotModels(store.openRouterModels)).toEqual(
        [
          ...V1_RECORDS.map((model) => ({
            id: model.id,
            is_available: false,
            refreshed_at: T1,
          })),
          ...V2_RECORDS.map((model) => ({
            id: model.id,
            is_available: false,
            refreshed_at: T2,
          })),
          ...V3_RECORDS.map((model) => ({
            id: model.id,
            is_available: true,
            refreshed_at: T3,
          })),
        ].sort((left, right) => left.id.localeCompare(right.id)),
      );
    },
  );
});

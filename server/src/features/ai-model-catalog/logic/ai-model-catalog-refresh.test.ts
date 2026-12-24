import { Effect, Fiber } from "effect";
import { expect, it } from "vitest";
import { AIModelCatalogLogic } from "./ai-model-catalog-logic";

type Deps = ConstructorParameters<typeof AIModelCatalogLogic>[0];

const REFRESHED_AT = "2026-12-24T00:00:00.000Z";

/** Two model sources and a store. The test answers each source and write. */
function createCatalog() {
  const models = Promise.withResolvers<never[]>();
  const capabilities = Promise.withResolvers<never>();
  const firstWrite = Promise.withResolvers<void>();
  const firstWriteStarted = Promise.withResolvers<void>();
  const signals: Record<string, AbortSignal | undefined> = {};
  const writes: string[] = [];
  const logic = new AIModelCatalogLogic({
    services: {
      openRouter: {
        listModelCatalogEntries: (options: { signal?: AbortSignal }) => {
          signals.openRouter = options.signal;
          return models.promise;
        },
      },
      aiIq: {
        listModels: (signal?: AbortSignal) => {
          signals.aiIq = signal;
          return capabilities.promise;
        },
      },
    } as unknown as Deps["services"],
    storage: {
      aiModelCatalog: {
        replaceAiIqCatalog: () => {
          writes.push("ai-iq");
          firstWriteStarted.resolve();
          return firstWrite.promise;
        },
        replaceOpenRouterModels: async () => {
          writes.push("openrouter");
          return 0;
        },
      },
    } as unknown as Deps["storage"],
  });
  return {
    refresh: logic.refreshOpenRouterModelCatalog({ refreshedAt: REFRESHED_AT }),
    models,
    capabilities,
    firstWrite,
    firstWriteStarted: firstWriteStarted.promise,
    signals,
    writes,
  };
}

it("stops the other source and writes nothing when one source fails", async () => {
  const catalog = createCatalog();
  const result = Effect.runPromise(catalog.refresh);
  catalog.capabilities.reject(new Error("AI IQ is unavailable"));

  await expect(result).rejects.toThrow("AI IQ is unavailable");
  expect(catalog.signals.openRouter?.aborted).toBe(true);
  catalog.models.resolve([]);
  expect(catalog.writes).toEqual([]);
});

it("finishes both catalog writes after an interruption between them", async () => {
  const catalog = createCatalog();
  const fiber = Effect.runFork(catalog.refresh);
  catalog.models.resolve([]);
  catalog.capabilities.resolve({} as never);
  await catalog.firstWriteStarted;

  const interrupted = Effect.runPromise(Fiber.interrupt(fiber));
  catalog.firstWrite.resolve();
  await interrupted;

  expect(catalog.writes).toEqual(["ai-iq", "openrouter"]);
});

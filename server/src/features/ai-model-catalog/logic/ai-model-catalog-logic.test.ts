import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { AIModelCatalogLogic } from "./ai-model-catalog-logic";

type Deps = ConstructorParameters<typeof AIModelCatalogLogic>[0];

function setup(state: {
  hasInstanceKey?: boolean;
  userKey?: string;
  hasCatalogs?: boolean;
}) {
  const workerRefreshes: string[] = [];
  const usedKeys: Array<string | undefined> = [];
  const storedClasses = { count: 0 };
  const logic = new AIModelCatalogLogic({
    services: {
      openRouter: {
        hasApiKey: () => state.hasInstanceKey === true,
        listModelCatalogEntries: async (options?: { apiKey?: string }) => {
          usedKeys.push(options?.apiKey);
          return [];
        },
      },
      aiIq: { listModels: async () => ({}) },
      modelCatalogWorker: {
        refresh: ({ userId }: { userId: string }) =>
          Effect.sync(() => void workerRefreshes.push(userId)),
      },
    },
    storage: {
      aiModelCatalog: {
        hasModelCatalogs: async () => state.hasCatalogs === true,
        replaceAiIqCatalog: async () => {
          storedClasses.count += 1;
        },
        replaceOpenRouterModels: async () => 0,
      },
      openRouterCredentials: {
        getCredentialStatus: async () => ({ valid: state.userKey != null }),
        getCredentialForDispatch: async () => ({
          apiKey: state.userKey ?? null,
        }),
      },
    },
  } as unknown as Deps);
  return { logic, workerRefreshes, usedKeys, storedClasses };
}

describe("AIModelCatalogLogic", () => {
  it.each([
    [{}, false],
    [{ hasInstanceKey: true }, true],
    [{ userKey: "user-key" }, true],
  ])("refreshes only with an OpenRouter key: %j", async (state, refreshed) => {
    const { logic, workerRefreshes } = setup(state);
    expect(
      await Effect.runPromise(
        logic.requestRefresh({ userId: "user-1", onlyIfMissing: false }),
      ),
    ).toEqual({ refreshed });
    expect(workerRefreshes).toEqual(refreshed ? ["user-1"] : []);
  });

  it("fills only missing catalogs, but a refresh always runs", async () => {
    const { logic, workerRefreshes } = setup({
      hasInstanceKey: true,
      hasCatalogs: true,
    });
    const request = (onlyIfMissing: boolean) =>
      Effect.runPromise(
        logic.requestRefresh({ userId: "user-1", onlyIfMissing }),
      );
    expect(await request(true)).toEqual({ refreshed: false });
    expect(workerRefreshes).toEqual([]);
    expect(await request(false)).toEqual({ refreshed: true });
    expect(workerRefreshes).toEqual(["user-1"]);
  });

  it("refreshes the model classes without an OpenRouter key", async () => {
    const { logic, workerRefreshes, usedKeys, storedClasses } = setup({});
    await Effect.runPromise(logic.requestClassRefresh({ userId: "user-1" }));
    expect(workerRefreshes).toEqual(["user-1"]);
    await Effect.runPromise(
      logic.refreshCatalogs({
        userId: "user-1",
        classesOnly: true,
        refreshedAt: "2026-12-23T00:00:00Z",
      }),
    );
    expect(storedClasses.count).toBe(1);
    expect(usedKeys).toEqual([]);
  });

  it("asks OpenRouter with the user's key only when the instance has none", async () => {
    const refresh = { userId: "user-1", refreshedAt: "2026-12-23T00:00:00Z" };
    const own = setup({ userKey: "user-key" });
    await Effect.runPromise(own.logic.refreshCatalogs(refresh));
    expect(own.usedKeys).toEqual(["user-key"]);

    const instance = setup({ userKey: "user-key", hasInstanceKey: true });
    await Effect.runPromise(instance.logic.refreshCatalogs(refresh));
    expect(instance.usedKeys).toEqual([undefined]);

    const none = setup({});
    await expect(
      Effect.runPromise(none.logic.refreshCatalogs(refresh)),
    ).rejects.toThrow("Connect OpenRouter");
    expect(none.usedKeys).toEqual([]);
  });
});

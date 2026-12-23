import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { AIModelCatalogLogic } from "./ai-model-catalog-logic";

type Deps = ConstructorParameters<typeof AIModelCatalogLogic>[0];

function setup(state: {
  hasInstanceKey?: boolean;
  userKey?: string;
  hasModels?: boolean;
}) {
  const workerRefreshes: string[] = [];
  const usedKeys: Array<string | undefined> = [];
  const logic = new AIModelCatalogLogic({
    services: {
      openRouter: {
        hasApiKey: () => state.hasInstanceKey === true,
        listModelCatalogEntries: async (options?: { apiKey?: string }) => {
          usedKeys.push(options?.apiKey);
          return [];
        },
      },
      modelCatalogWorker: {
        refresh: ({ userId }: { userId: string }) =>
          Effect.sync(() => void workerRefreshes.push(userId)),
      },
    },
    storage: {
      aiModelCatalog: {
        hasOpenRouterModels: async () => state.hasModels === true,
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
  return { logic, workerRefreshes, usedKeys };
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

  it("fills only a missing list, but a refresh always runs", async () => {
    const { logic, workerRefreshes } = setup({
      hasInstanceKey: true,
      hasModels: true,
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

  it("asks OpenRouter with the user's key only when the instance has none", async () => {
    const refresh = { userId: "user-1", refreshedAt: "2026-12-23T00:00:00Z" };
    const own = setup({ userKey: "user-key" });
    await Effect.runPromise(own.logic.refreshOpenRouterModels(refresh));
    expect(own.usedKeys).toEqual(["user-key"]);

    const instance = setup({ userKey: "user-key", hasInstanceKey: true });
    await Effect.runPromise(instance.logic.refreshOpenRouterModels(refresh));
    expect(instance.usedKeys).toEqual([undefined]);

    const none = setup({});
    await expect(
      Effect.runPromise(none.logic.refreshOpenRouterModels(refresh)),
    ).rejects.toThrow("Connect OpenRouter");
    expect(none.usedKeys).toEqual([]);
  });
});

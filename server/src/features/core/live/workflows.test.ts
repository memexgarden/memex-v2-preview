import {
  NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID,
  X_SYNC_FEATURE_FLAG_ID,
} from "@app/common/features/feature-flags/types";
import { afterEach, describe, expect, test, vi } from "vitest";
import { bindSearchHandlerWorkflows } from "./workflows";
import { createFakeBackend } from "./test-fake-backend";
import { createTestBackendWorkflows } from "../tests/test-workflows";

const sharedStateSlots = [
  Symbol.for("memex.searchL1Cache"),
  Symbol.for("memex.searchSessionStore"),
  Symbol.for("memex.libraryInvalidationListener"),
];

function clearSharedState(): void {
  for (const slot of sharedStateSlots) Reflect.deleteProperty(globalThis, slot);
}

afterEach(() => {
  vi.unstubAllEnvs();
  clearSharedState();
});

describe("search state of the process", () => {
  test("two workflow sets share the cache, the sessions and the listener", () => {
    clearSharedState();
    const first = createFakeBackend().workflows.searchWorkflow;
    const second = createFakeBackend().workflows.searchWorkflow;

    expect(second.cache).toBe(first.cache);
    expect(second.searchSessionStore).toBe(first.searchSessionStore);
    expect(second.getLibraryInvalidationListener()).toBe(
      first.getLibraryInvalidationListener(),
    );
  });

  test.each([
    ["MEMEX_SEARCH_L1_TTL_MS", "0", "must be a positive integer"],
    [
      "MEMEX_SEARCH_L1_EMBEDDING_MAX_ENTRIES",
      "1.5",
      "must be a positive integer",
    ],
    [
      "MEMEX_SEARCH_L1_REWRITE_MAX_ENTRIES",
      "many",
      "must be a positive integer",
    ],
    ["SEARCH_SESSION_CACHE_MAX_MB", "-1", "must be a positive number"],
  ])("refuses to start with %s=%s", (name, value, message) => {
    clearSharedState();
    vi.stubEnv(name, value);

    expect(() => createFakeBackend()).toThrow(`${name} ${message}`);
  });
});

describe("search workflow", () => {
  function createSearchIndex() {
    const calls: unknown[] = [];
    return {
      calls,
      storage: {
        search: {
          findQdrantContentRevision: async (contentId: string) =>
            contentId === "never-indexed" ? null : 7,
          getQdrantContentUserIds: async () => ["user-1", "user-2"],
          listUserSearchIndexTargets: async () => ({
            ownedContentIds: ["owned"],
            libraryContentIds: ["owned", "saved"],
          }),
          markQdrantSearchContentIndexed: async (input: unknown) => {
            calls.push(["indexed", input]);
          },
        },
        searchQdrant: {
          deleteContentPoints: async (...args: unknown[]) => {
            calls.push(["delete", ...args]);
          },
          setPayloadByContentId: async (...args: unknown[]) => {
            calls.push(["payload", ...args]);
          },
        },
      },
    };
  }

  test("removes and updates the points of one content entity", async () => {
    const index = createSearchIndex();
    const { workflows, deps } = createFakeBackend({ storage: index.storage });

    for (const workflow of [
      workflows.searchWorkflow,
      workflows.pageInteractionsRuntimeWorkflow,
    ]) {
      index.calls.length = 0;
      await workflow.deleteSearchContentPoints({ deps, contentId: "page" });
      await workflow.syncSearchContentUserIds({ deps, contentId: "page" });
      await workflow.deleteSearchContentPoints({
        deps,
        contentId: "never-indexed",
      });

      expect(index.calls).toEqual([
        ["delete", "page", [], 7],
        ["indexed", { contentId: "page", revision: 7 }],
        [
          "payload",
          "page",
          { user_ids: ["user-1", "user-2"], revision: 7 },
          { maxRevision: 7 },
        ],
        ["indexed", { contentId: "page", revision: 7 }],
      ]);
    }
  });

  test("separates owned and saved content of a deleted user", async () => {
    const index = createSearchIndex();
    const { workflows, deps } = createFakeBackend({ storage: index.storage });

    const targets =
      await workflows.searchWorkflow.collectUserSearchIndexTargets({
        deps,
        userId: "user-1",
      });
    expect(targets).toEqual({
      ownedContentIds: ["owned"],
      libraryContentIds: ["saved"],
    });

    await workflows.searchWorkflow.syncDeletedUserSearchIndex({
      deps,
      ...targets,
    });
    expect(index.calls).toEqual(
      expect.arrayContaining([
        ["delete", "owned", [], 7],
        [
          "payload",
          "saved",
          { user_ids: ["user-1", "user-2"], revision: 7 },
          { maxRevision: 7 },
        ],
      ]),
    );
  });

  test("a request binding reads from the Storage of that request", async () => {
    const readCatalog = vi.fn(async () => ({ data: [], error: null }));
    const readRequest = vi.fn(async () => ({ data: [], error: null }));
    const catalog = createFakeBackend({
      services: { search: { executeSearchRpc: readCatalog } },
    });
    const request = createFakeBackend({
      services: { search: { executeSearchRpc: readRequest } },
    });
    const bound = bindSearchHandlerWorkflows(request.deps, catalog.workflows);

    await bound.searchWorkflow.retrieve({
      params: { payload: { p_user_id: "user-1" } },
      context: {},
      configuration: {},
    } as unknown as Parameters<typeof bound.searchWorkflow.retrieve>[0]);

    expect(readRequest).toHaveBeenCalledOnce();
    expect(readCatalog).not.toHaveBeenCalled();
    // The API search of every consumer is the search of the request.
    expect(bound.mcpRuntimeWorkflow.searchContentApi).toBe(
      bound.searchWorkflow.searchContentApi,
    );
    expect(bound.sharingRuntimeWorkflow.searchContentApi).toBe(
      bound.searchWorkflow.searchContentApi,
    );
  });
});

describe("billing workflows", () => {
  const onboardingPath = {
    progress: { onboarding_complete: "2026-10-01T10:00:00.000Z" },
  } as unknown as Parameters<
    ReturnType<
      typeof createTestBackendWorkflows
    >["onboardingOfferWorkflow"]["getOnboardingOfferDiscountCode"]
  >[0]["onboardingPath"];
  const now = Date.parse("2026-10-01T10:05:00.000Z");

  test("uses the coupon of the deployment", () => {
    vi.stubEnv("STRIPE_ONBOARDING_OFFER_COUPON_ID_DEV", "dev-coupon");
    vi.stubEnv("STRIPE_ONBOARDING_OFFER_COUPON_ID_PROD", "prod-coupon");
    vi.stubEnv("APP_ENV", "");
    const development = createFakeBackend().workflows.onboardingOfferWorkflow;
    vi.stubEnv("APP_ENV", "production");
    const production = createFakeBackend().workflows.onboardingOfferWorkflow;

    expect(
      development.getOnboardingOfferDiscountCode({ onboardingPath, now }),
    ).toBe("dev-coupon");
    expect(
      production.getOnboardingOfferDiscountCode({ onboardingPath, now }),
    ).toBe("prod-coupon");
  });

  test("reads the webhook secrets when the workflows are built", () => {
    vi.stubEnv("REVENUECAT_WEBHOOK_AUTH_TOKEN", " revenue-token ");
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "stripe-secret");
    vi.stubEnv("AGENT_SERVICE_TOKEN", "agent-token");
    vi.stubEnv("OUTRANK_WEBHOOK_KEY", "blog-key");
    const { workflows } = createFakeBackend({
      options: { railwayWebhookSecret: "railway-secret" },
    });

    expect(workflows.revenueCatWebhookWorkflow.expectedToken).toBe(
      "revenue-token",
    );
    expect(workflows.stripeWebhookWorkflow.webhookSecret).toBe("stripe-secret");
    expect(workflows.agentCreateUserWorkflow.serviceToken).toBe("agent-token");
    expect(workflows.blogWebhookWorkflow.key).toBe("blog-key");
    expect(workflows.railwayDeploymentWebhookWorkflow.secret).toBe(
      "railway-secret",
    );
  });

  test("a self-hosted instance does not bill a library save", async () => {
    const charge = {
      userId: "user-1",
      contentType: "pdf",
      pdfPageCount: 5,
    };
    const hosted = createFakeBackend().workflows;
    const selfHosted = createFakeBackend({
      options: { selfHosted: true },
    }).workflows;

    for (const read of [
      (workflows: typeof hosted) =>
        workflows.contentBillingWorkflow.resolveLibrarySaveChargeMicros(charge),
      (workflows: typeof hosted) =>
        workflows.pageInteractionsRuntimeWorkflow.saveBilling.resolveLibrarySaveChargeMicros(
          charge,
        ),
    ]) {
      expect(await read(hosted)).toBeGreaterThan(0);
      expect(await read(selfHosted)).toBe(0);
    }
  });
});

describe("user workflows", () => {
  test("deletes the account and then updates the search index", async () => {
    const steps: string[] = [];
    const { workflows } = createFakeBackend({
      services: {
        stripe: { isConfigured: () => false },
        authAdmin: {
          deleteUser: async (userId: string) => {
            steps.push(`delete sign-in ${userId}`);
          },
        },
      },
      storage: {
        user: {
          deleteUserData: async (userId: string) => {
            steps.push(`delete data ${userId}`);
          },
        },
        search: {
          listUserSearchIndexTargets: async (userId: string) => {
            steps.push(`collect ${userId}`);
            return { ownedContentIds: ["owned"], libraryContentIds: [] };
          },
          findQdrantContentRevision: async () => 3,
          markQdrantSearchContentIndexed: async () => {},
        },
        searchQdrant: {
          deleteContentPoints: async (contentId: string) => {
            steps.push(`remove points ${contentId}`);
          },
        },
      },
    });

    await workflows.usersWorkflow.deleteUserAccount.execute("user-1");

    expect(steps).toEqual([
      "collect user-1",
      "delete data user-1",
      "delete sign-in user-1",
      "remove points owned",
    ]);
  });
});

describe("agent and MCP workflows", () => {
  test("a flag check reads the user from the Storage of the caller", async () => {
    const caller = createFakeBackend({
      storage: {
        user: {
          getUser: async (id: string) =>
            id === "user-1"
              ? {
                  id,
                  betaChannel: true,
                  settings: {
                    featureFlags: {
                      config: { [NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID]: true },
                    },
                  },
                }
              : null,
        },
      },
    });
    const { workflows } = createFakeBackend();

    for (const workflow of [
      workflows.searchRuntimeWorkflow,
      workflows.mcpRuntimeWorkflow,
    ]) {
      const read = (userId: string, flagId: string) =>
        workflow.isFeatureEnabledForUser(caller.deps, userId, flagId);

      expect(await read("user-1", NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID)).toBe(
        true,
      );
      expect(await read("user-1", X_SYNC_FEATURE_FLAG_ID)).toBe(false);
      expect(await read("user-2", NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID)).toBe(
        false,
      );
    }
  });

  test("records the use of Memex for the X sync", async () => {
    const touchActivity = vi.fn(async () => {});
    const { workflows } = createFakeBackend({
      storage: { xSync: { touchActivity } },
    });

    await workflows.mcpRuntimeWorkflow.touchXSyncActivity("user-1");

    expect(touchActivity).toHaveBeenCalledWith({
      userId: "user-1",
      memexUse: true,
    });
  });
});

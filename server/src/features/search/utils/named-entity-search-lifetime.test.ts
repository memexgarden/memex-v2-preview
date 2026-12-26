import { setImmediate } from "node:timers/promises";
import { assert, expect, onTestFinished, test, vi } from "vitest";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import { createTestBackend } from "../../core/tests/api";
import { createGatedProfileStorage } from "../../core/tests/gated-profile-storage";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import { FeatureFlagsLogic } from "../../feature-flags/logic/feature-flags-logic";
import { createSearchWorld } from "./test-search-world";
import { prepareSearchRequest } from "./prepare-search-request";

test.each([
  { phase: "planning", profile: "success" },
  { phase: "planning", profile: "failure" },
  { phase: "profile wait", profile: "success" },
  { phase: "profile wait", profile: "failure" },
])(
  "a search leaves during $phase and the other receives the shared profile $profile",
  async ({ phase, profile }) => {
    const backend = await createTestBackend();
    onTestFinished(() => backend.close());
    const user = await backend.createUser();
    const gated = createGatedProfileStorage({
      backend,
      key: backend.stack.publishableKey,
      accessToken: user.accessToken,
      heldCalls: [0],
      unauthorizedCalls: profile === "failure" ? [0] : [],
    });
    const users = new UsersStorage({ storage: gated.storage });
    const flags = new FeatureFlagsLogic({ storage: { user: users } });
    const planning = Promise.withResolvers<boolean>();
    onTestFinished(() => planning.resolve(false));
    const world = createSearchWorld({
      runtime: {
        isFeatureEnabledForUser: (
          _deps: unknown,
          ...args: Parameters<typeof flags.isFeatureEnabledForUser>
        ) => flags.isFeatureEnabledForUser(...args),
      },
      services: { openRouter: { supportsChat: () => planning.promise } },
    });
    const search = (signal?: AbortSignal) =>
      prepareSearchRequest(
        { query: "sourdough", limit: 2, rewriteQuery: false },
        world.deps({
          userId: user.id,
          request: new Request(backend.stack.baseUrl, { signal }),
        }),
      );

    const client = new AbortController();
    const leaving = expect(search(client.signal)).rejects.toThrow(
      RequestCancelledError,
    );
    const staying = Promise.allSettled([search()]);
    const response = gated.gate(0);
    const driverSignal = await response.ready.promise;
    await vi.waitFor(() =>
      expect(world.inputs("openRouter.supportsChat")).toHaveLength(2),
    );
    const shared = Promise.allSettled([users.getUser(user.id)]);
    if (phase === "profile wait") {
      planning.resolve(false);
      await setImmediate();
    }

    client.abort();
    await leaving;
    expect(driverSignal?.aborted).not.toBe(true);
    response.release.resolve();
    const [read] = await shared;
    if (phase === "planning") {
      // Let an early rejection surface before either search can join the read.
      await setImmediate();
      planning.resolve(false);
    }

    const [active] = await staying;
    expect(gated.reads).toHaveLength(1);
    if (profile === "failure") {
      assert(read.status === "rejected");
      expect(read.reason).toBeInstanceOf(Error);
      assert(active.status === "rejected");
      expect(active.reason).toBe(read.reason);
    } else {
      expect(read).toMatchObject({
        status: "fulfilled",
        value: { id: user.id },
      });
      expect(active).toMatchObject({
        status: "fulfilled",
        value: { searchMode: "hybrid" },
      });
    }
  },
);

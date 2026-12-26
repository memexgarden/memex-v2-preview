import { expect, it } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import {
  createXSyncWorld,
  daysAgo,
  query,
  post,
  postPage,
  setupXSyncTests,
  type ConnectionSeed,
} from "../utils/test-x-sync-world";
import { XSyncApiError } from "../utils/x-sync-api-error";

setupXSyncTests(createTestBackend);

const rejected = () =>
  Promise.reject(
    new XSyncApiError("Unauthorized", 401, { credentialsRejected: true }),
  );
const ownKeys: ConnectionSeed = { auth_mode: "own_keys" };
const interaction = { action: "interaction", interaction: "bookmark" } as const;

it("turns off on the first credentials failure and stays off", async () => {
  const world = await createXSyncWorld({
    hasOwnKeys: true,
    enabled: ["bookmark"],
    connection: {
      ...ownKeys,
      import_state: {
        like: { status: "running", processedCount: 7, paginationToken: "p" },
        post: { status: "completed", processedCount: 2 },
      },
    },
    answers: { "services.xSync.listBookmarks": rejected },
  });

  await world.logic.sweep({ batchSize: 500 }, world.save);

  const off = {
    enabled: false,
    status: "failed",
    last_error_message: "Unauthorized",
    lease_expires_at: null,
    import_state: {
      like: {
        status: "failed",
        processedCount: 7,
        paginationToken: "p",
        errorMessage: "Unauthorized",
      },
      post: { status: "completed", processedCount: 2 },
    },
  };
  expect(await world.connection()).toMatchObject(off);
  const calls = world.calls.length;

  // Neither a sweep, an event on X nor a changed setting calls X again.
  await world.logic.sweep({ batchSize: 500 }, world.save);
  await world.manage(interaction);
  await world.manage({ action: "settings-changed" });
  await world.logic.runImport();

  expect(world.calls).toHaveLength(calls);
  const { status } = await world.manage({ action: "status" });
  expect(status).toMatchObject({
    connected: true,
    enabled: false,
    canImport: false,
    lastErrorMessage: "Unauthorized",
  });
  await expect(
    world.manage({ action: "start-import", feeds: ["like"] }),
  ).rejects.toThrow("X sync is off. Reconnect X first");
  expect(await world.connection()).toMatchObject(off);
});

it("turns off without a call to X when the saved keys are unusable", async () => {
  const world = await createXSyncWorld({
    hasOwnKeys: true,
    enabled: ["bookmark"],
    connection: {
      ...ownKeys,
      // The pause of an unused connection needs the keys first.
      like_subscription_id: "subscription-9",
      last_memex_active_at: daysAgo(31),
    },
  });
  await query(
    `update public.model_provider_credentials
        set status = 'invalid', last_error_message = 'Revoked'
      where user_id = $1`,
    [world.userId],
  );

  await world.logic.sweep({ batchSize: 500 }, world.save);

  expect(await world.connection()).toMatchObject({
    enabled: false,
    paused_at: null,
    last_error_message:
      "Your X API keys stopped working: Revoked. Update them in Settings.",
  });
  expect(
    world.names().filter((name) => name.startsWith("services.xSync.")),
  ).toEqual([]);
});

it.each([
  new XSyncApiError("Too Many Requests", 429),
  new XSyncApiError("Service Unavailable", 503),
  new XSyncApiError("Forbidden", 403),
  new Error("Unauthorized"),
])("stays on after another failure: $message", async (error) => {
  const world = await createXSyncWorld({
    hasOwnKeys: true,
    enabled: ["bookmark"],
    connection: ownKeys,
    answers: {
      "services.xSync.listBookmarks": () => Promise.reject(error),
    },
  });

  await expect(world.manage(interaction)).rejects.toThrow(error.message);

  expect(await world.connection()).toMatchObject({
    enabled: true,
    status: "failed",
    last_error_message: error.message,
  });
});

it("turns on again with a reconnect, also with keys of another app", async () => {
  const world = await createXSyncWorld({
    hasOwnKeys: true,
    enabled: ["like"],
    connection: {
      ...ownKeys,
      enabled: false,
      status: "failed",
      last_error_message: "Unauthorized",
      like_subscription_id: "subscription-9",
      own_webhook_id: "webhook-9",
      own_webhook_key: "key-9",
    },
    answers: {
      "services.xSync.deleteSubscription": () =>
        Promise.reject(new XSyncApiError("Not Found", 404)),
    },
  });

  const { status } = await world.manage({ action: "connect-own-keys" });

  expect(status).toMatchObject({
    enabled: true,
    status: "connected",
    lastErrorMessage: null,
    canImport: true,
  });
  expect(await world.connection()).toMatchObject({
    own_webhook_id: "webhook-1",
    own_webhook_key: expect.stringMatching(/^[0-9a-f]{48}$/),
    like_subscription_id: "subscription-1",
  });
});

it("stops the import and the sync when X rejects the keys", async () => {
  const world = await createXSyncWorld({
    hasOwnKeys: true,
    connection: {
      ...ownKeys,
      import_state: {
        bookmark: { status: "queued", processedCount: 0 },
        like: { status: "queued", processedCount: 0 },
      },
    },
    answers: { "services.xSync.listBookmarks": rejected },
  });

  await world.logic.runImport();

  const failed = {
    status: "failed",
    processedCount: 0,
    errorMessage: "Unauthorized",
  };
  expect(world.names()).not.toContain("services.xSync.listLikedPosts");
  expect(await world.connection()).toMatchObject({
    enabled: false,
    last_error_message: "Unauthorized",
    import_state: { bookmark: failed, like: failed },
  });
});

it("uses the newer refresh token when another operation used the first", async () => {
  const world = await createXSyncWorld({
    enabled: ["bookmark"],
    connection: {},
    answers: { "services.xSync.listBookmarks": postPage(post("b1")) },
  });
  world.answers["services.xSync.refreshAccessToken"] = async (
    token: string,
  ) => {
    if (token === "refresh-1") {
      await world.replaceRefreshToken("refresh-2");
      return rejected();
    }
    return { accessToken: "access-3", refreshToken: "refresh-3" };
  };

  const { savedItemCount } = await world.manage(interaction);

  expect(savedItemCount).toBe(1);
  expect(await world.connection()).toMatchObject({
    enabled: true,
    refreshToken: "refresh-3",
  });
});

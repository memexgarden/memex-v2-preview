import { expect, it } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import {
  createXSyncWorld,
  now,
  OWN_BEARER_TOKEN,
  OWN_KEYS,
  seedConnection,
  setupXSyncTests,
} from "../utils/test-x-sync-world";

setupXSyncTests(createTestBackend);

const connect = {
  action: "connect",
  providerToken: "provider-token",
  providerRefreshToken: "provider-refresh",
} as const;
const ownUserAuth = { kind: "oauth1", ...OWN_KEYS };
const ownAppAuth = { kind: "oauth2", accessToken: OWN_BEARER_TOKEN };
const X_EPOCH_MS = 1288834974657n;
const timeOfPostId = (id: string | null | undefined) =>
  new Date(Number((BigInt(id ?? 0) >> 22n) + X_EPOCH_MS)).toISOString();

it("connects with the keys of Memex and listens for likes", async () => {
  const posts = (...ids: unknown[]) => ({
    posts: ids.map((id) => ({ id })),
    includes: {},
  });
  const world = await createXSyncWorld({
    enabled: ["like", "not-a-feed"],
    answers: {
      "services.xSync.listBookmarks": posts("b1", 7),
      "services.xSync.listLikedPosts": posts("l1", "l2"),
    },
  });
  let tokenBeforeSubscription: string | null | undefined;
  world.answers["services.xSync.createLikeSubscription"] = async () => {
    tokenBeforeSubscription = (await world.connection())?.refreshToken;
    return "subscription-1";
  };

  const { status } = await world.manage(connect);

  expect(status).toMatchInlineSnapshot(`
    {
      "authMode": "memex",
      "canImport": false,
      "connected": true,
      "enabled": true,
      "importState": {},
      "lastErrorMessage": null,
      "lastSuccessAt": null,
      "pausedAt": null,
      "status": "connected",
      "xUsername": "reader_x",
    }
  `);
  expect(world.inputs("services.xSync.listBookmarks")).toEqual([
    {
      auth: { kind: "oauth2", accessToken: "provider-token" },
      maxResults: 5,
      xUserId: world.xUserId,
    },
  ]);
  const connection = await world.connection();
  expect(connection).toMatchObject({
    x_user_id: world.xUserId,
    x_username: "reader_x",
    auth_mode: "memex",
    status: "connected",
    baseline_ids: { bookmark: ["b1"], like: ["l1", "l2"] },
    refreshToken: "refresh-2",
    like_subscription_id: "subscription-1",
    own_webhook_id: null,
    own_webhook_key: null,
    connected_at: now(),
    last_memex_active_at: now(),
  });
  expect(timeOfPostId(connection?.posts_since_id)).toBe(now());
  // X accepts a refresh token one time, so the new one is stored first.
  expect(tokenBeforeSubscription).toBe("refresh-2");
  expect(world.xWrites()).toEqual([
    ["refreshAccessToken", "provider-refresh"],
    [
      "createLikeSubscription",
      {
        auth: { kind: "oauth2", accessToken: "access-2" },
        webhookId: "memex-webhook",
        xUserId: world.xUserId,
      },
    ],
  ]);
});

it("uses saved own keys and keeps the sign-in for later", async () => {
  const world = await createXSyncWorld({
    hasOwnKeys: true,
    enabled: ["like"],
    answers: {
      "services.xSync.listWebhooks": [
        { id: "other", url: "https://memex.example/x-sync-webhook/other" },
      ],
    },
  });
  let beforeWebhook: Awaited<ReturnType<typeof world.connection>> = null;
  world.answers["services.xSync.createWebhook"] = async () => {
    beforeWebhook = await world.connection();
    return "webhook-1";
  };

  const { status } = await world.manage(connect);

  expect(status).toMatchObject({ authMode: "own_keys", canImport: true });
  expect(world.inputs("services.xSync.getAccount")).toEqual([ownUserAuth]);
  const connection = await world.connection();
  expect(connection).toMatchObject({
    auth_mode: "own_keys",
    baseline_ids: { bookmark: [], like: [] },
    refreshToken: "provider-refresh",
    own_webhook_id: "webhook-1",
    own_webhook_key: expect.stringMatching(/^[0-9a-f]{48}$/),
    like_subscription_id: "subscription-1",
  });
  expect(timeOfPostId(connection?.posts_since_id)).toBe(now());
  // X calls the address during the registration, so the key is stored first.
  expect(beforeWebhook).toMatchObject({
    own_webhook_id: null,
    own_webhook_key: connection?.own_webhook_key,
  });
  expect(world.xWrites()).toEqual([
    [
      "createWebhook",
      {
        appAuth: ownAppAuth,
        url: `https://memex.example/x-sync-webhook/${connection?.own_webhook_key}`,
      },
    ],
    [
      "createLikeSubscription",
      { auth: ownUserAuth, webhookId: "webhook-1", xUserId: world.xUserId },
    ],
  ]);
});

it("uses a webhook that already has the address", async () => {
  const world = await createXSyncWorld({
    hasOwnKeys: true,
    enabled: ["like"],
    connection: { auth_mode: "own_keys", own_webhook_key: "key-1" },
    answers: {
      "services.xSync.listWebhooks": [
        { id: "found", url: "https://memex.example/x-sync-webhook/key-1" },
      ],
    },
  });

  await world.manage({ action: "settings-changed" });

  expect(world.names()).not.toContain("services.xSync.createWebhook");
  expect(await world.connection()).toMatchObject({
    own_webhook_id: "found",
    own_webhook_key: "key-1",
    like_subscription_id: "subscription-1",
  });
});

it("refuses an X account of another reader", async () => {
  const other = await createXSyncWorld({ connection: {} });
  const world = await createXSyncWorld({ xUserId: other.xUserId });
  const before = await other.connection();

  await expect(world.manage(connect)).rejects.toThrow(
    "This X account is already connected to another Memex account",
  );
  expect(world.xWrites()).toEqual([]);
  expect(await world.connection()).toBeNull();
  expect(await other.connection()).toEqual(before);
});

it("needs a signed-in reader and saved own keys", async () => {
  const world = await createXSyncWorld();

  await expect(world.manageSignedOut({ action: "status" })).rejects.toThrow(
    "Authentication is required",
  );
  await expect(world.manage({ action: "connect-own-keys" })).rejects.toThrow(
    "Add your own X API keys first",
  );
  expect((await world.manage({ action: "status" })).status).toEqual({
    connected: false,
    enabled: false,
    authMode: null,
    xUsername: null,
    status: null,
    pausedAt: null,
    lastSuccessAt: null,
    lastErrorMessage: null,
    importState: {},
    canImport: false,
  });
});

const listening = {
  auth_mode: "own_keys",
  like_subscription_id: "subscription-9",
  own_webhook_id: "webhook-9",
  own_webhook_key: "key-9",
} as const;
const noListener = {
  like_subscription_id: null,
  own_webhook_id: null,
  own_webhook_key: null,
};

it("removes the listener before a new connection and a disconnect", async () => {
  const world = await createXSyncWorld({
    hasOwnKeys: true,
    connection: listening,
  });
  const removal = [
    [
      "deleteSubscription",
      { appAuth: ownAppAuth, subscriptionId: "subscription-9" },
    ],
    ["deleteWebhook", { appAuth: ownAppAuth, webhookId: "webhook-9" }],
  ];
  const duringRemoval: unknown[] = [];
  world.answers["services.xSync.deleteWebhook"] = async () => {
    duringRemoval.push(await world.connection());
  };

  await world.manage({ action: "connect-own-keys" });

  expect(world.xWrites()).toEqual(removal);
  const connection = await world.connection();
  expect(connection).toMatchObject({
    ...noListener,
    auth_mode: "own_keys",
    baseline_ids: { bookmark: [], like: [] },
    refreshToken: null,
    connected_at: now(),
  });
  expect(timeOfPostId(connection?.posts_since_id)).toBe(now());

  await seedConnection(world.userId, listening);
  const { status } = await world.manage({ action: "disconnect" });

  expect(world.xWrites()).toEqual([...removal, ...removal]);
  expect(status.connected).toBe(false);
  expect(await world.connection()).toBeNull();
  // The old connection stays until X has removed the listener.
  expect(duringRemoval).toMatchObject([
    { own_webhook_id: "webhook-9", posts_since_id: "100" },
    { own_webhook_id: "webhook-9", posts_since_id: "100" },
  ]);
});

it("stops the listener when likes are off or the sync is paused", async () => {
  const off = await createXSyncWorld({
    connection: { like_subscription_id: "subscription-9" },
  });
  const paused = await createXSyncWorld({
    enabled: ["like"],
    connection: { like_subscription_id: "subscription-9", paused_at: now() },
  });

  for (const world of [off, paused]) {
    await world.manage({ action: "settings-changed" });

    expect(world.xWrites()).toEqual([
      ["deleteSubscription", { subscriptionId: "subscription-9" }],
    ]);
    expect((await world.connection())?.like_subscription_id).toBeNull();
  }
});

it("records a failed removal and lets the key change continue", async () => {
  const world = await createXSyncWorld({
    hasOwnKeys: true,
    connection: listening,
    answers: {
      "services.xSync.deleteSubscription": () =>
        Promise.reject(new Error("X is down")),
    },
  });
  const memex = await createXSyncWorld({
    connection: { like_subscription_id: "subscription-9" },
  });
  const before = await memex.connection();

  await world.logic.beforeOwnKeysChange(world.userId);
  await memex.logic.beforeOwnKeysChange(memex.userId);

  expect(await world.connection()).toMatchObject({
    ...listening,
    status: "failed",
    last_error_message:
      "Could not remove the likes listener from your X app: X is down",
  });
  expect(memex.xWrites()).toEqual([]);
  expect(await memex.connection()).toEqual(before);
});

it("moves the connection to new own keys", async () => {
  const world = await createXSyncWorld({
    hasOwnKeys: true,
    enabled: ["like"],
    connection: {
      like_subscription_id: "subscription-9",
      own_webhook_key: "key-1",
    },
  });

  await world.logic.afterOwnKeysChange(world.userId);

  // The old subscription belongs to the app of Memex.
  expect(world.xWrites()[0]).toEqual([
    "deleteSubscription",
    { subscriptionId: "subscription-9" },
  ]);
  expect(world.xWrites().map(([name]) => name)).toEqual([
    "deleteSubscription",
    "createWebhook",
    "createLikeSubscription",
  ]);
  expect(await world.connection()).toMatchObject({
    auth_mode: "own_keys",
    own_webhook_id: "webhook-1",
    own_webhook_key: expect.stringMatching(/^[0-9a-f]{48}$/),
    like_subscription_id: "subscription-1",
  });
});

it("refuses own keys of a different X account", async () => {
  const world = await createXSyncWorld({
    hasOwnKeys: true,
    xUserId: "x-other",
    connection: { x_username: null, like_subscription_id: "subscription-9" },
  });

  await world.logic.afterOwnKeysChange(world.userId);

  // The listener ends with the sync, because X bills each of its events.
  expect(world.xWrites()).toEqual([
    ["deleteSubscription", { subscriptionId: "subscription-9" }],
  ]);
  expect(await world.connection()).toMatchObject({
    auth_mode: "memex",
    like_subscription_id: null,
    enabled: false,
    status: "failed",
    last_error_message: `Your X API keys belong to @reader_x, but X sync is connected to @${world.xUserId}. Disconnect X sync and connect again.`,
  });
});

it("returns to the keys of Memex when the own keys are gone", async () => {
  const world = await createXSyncWorld({
    enabled: ["like"],
    connection: listening,
  });
  await world.logic.afterOwnKeysChange(world.userId);

  // The keys that could remove the old listener are gone.
  expect(world.xWrites()).toEqual([
    ["refreshAccessToken", "refresh-1"],
    [
      "createLikeSubscription",
      {
        auth: { kind: "oauth2", accessToken: "access-2" },
        webhookId: "memex-webhook",
        xUserId: world.xUserId,
      },
    ],
  ]);
  expect(await world.connection()).toMatchObject({
    ...noListener,
    auth_mode: "memex",
    refreshToken: "refresh-2",
    like_subscription_id: "subscription-1",
  });

  const withoutSignIn = await createXSyncWorld({
    connection: { ...listening, refreshToken: null },
  });
  await withoutSignIn.logic.afterOwnKeysChange(withoutSignIn.userId);

  expect(withoutSignIn.xWrites()).toEqual([]);
  expect(await withoutSignIn.connection()).toBeNull();
});

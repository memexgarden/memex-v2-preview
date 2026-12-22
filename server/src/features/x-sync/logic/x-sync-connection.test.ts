import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  connectionOf,
  createXSyncWorld,
  NOW,
  ownKeys,
} from "../utils/test-x-sync-world";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(NOW) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const connect = {
  action: "connect",
  providerToken: "provider-token",
  providerRefreshToken: "provider-refresh",
} as const;

it("connects with the keys of Memex and listens for likes", async () => {
  const posts = (...ids: unknown[]) => ({
    posts: ids.map((id) => ({ id })),
    includes: {},
  });
  const world = createXSyncWorld({
    enabled: ["like", "not-a-feed"],
    answers: {
      "services.xSync.listBookmarks": posts("b1", 7),
      "services.xSync.listLikedPosts": posts("l1", "l2"),
    },
  });

  const { status } = await world.manage(connect);

  expect(status).toMatchInlineSnapshot(`
    {
      "authMode": "memex",
      "canImport": false,
      "connected": true,
      "importState": {},
      "lastErrorMessage": null,
      "lastSuccessAt": null,
      "pausedAt": null,
      "status": "connected",
      "xUsername": "reader_x",
    }
  `);
  expect(world.inputs("services.xSync.listBookmarks")).toMatchInlineSnapshot(`
    [
      {
        "auth": {
          "accessToken": "provider-token",
          "kind": "oauth2",
        },
        "maxResults": 5,
        "xUserId": "x-1",
      },
    ]
  `);
  expect(world.writes()).toMatchInlineSnapshot(`
    [
      [
        "saveConnection",
        {
          "authMode": "memex",
          "baselineIds": {
            "bookmark": [
              "b1",
            ],
            "like": [
              "l1",
              "l2",
            ],
          },
          "postsSinceId": "2027896597509046272",
          "refreshToken": "provider-refresh",
          "userId": "reader",
          "xUserId": "x-1",
          "xUsername": "reader_x",
        },
      ],
      [
        "refreshAccessToken",
        "provider-refresh",
      ],
      [
        "saveRefreshToken",
        {
          "refreshToken": "refresh-2",
          "userId": "reader",
        },
      ],
      [
        "createLikeSubscription",
        {
          "auth": {
            "accessToken": "access-2",
            "kind": "oauth2",
          },
          "webhookId": "memex-webhook",
          "xUserId": "x-1",
        },
      ],
      [
        "setLikeSubscriptionId",
        {
          "subscriptionId": "subscription-1",
          "userId": "reader",
        },
      ],
    ]
  `);
});

it("uses saved own keys and keeps the sign-in for later", async () => {
  const world = createXSyncWorld({
    access: ownKeys,
    enabled: ["like"],
    answers: {
      "services.xSync.listWebhooks": [
        { id: "other", url: "https://memex.example/x-sync-webhook/other" },
      ],
    },
  });
  vi.spyOn(crypto, "getRandomValues").mockImplementation((bytes) => {
    (bytes as unknown as Uint8Array).fill(10);
    return bytes;
  });

  const { status } = await world.manage(connect);

  expect(status).toMatchObject({ authMode: "own_keys", canImport: true });
  expect(world.inputs("services.xSync.getAccount")).toEqual([
    { kind: "oauth1", ...ownKeys.keys.oauth1 },
  ]);
  expect(world.writes()).toMatchInlineSnapshot(`
    [
      [
        "saveConnection",
        {
          "authMode": "own_keys",
          "baselineIds": {
            "bookmark": [],
            "like": [],
          },
          "postsSinceId": "2027896597509046272",
          "refreshToken": "provider-refresh",
          "userId": "reader",
          "xUserId": "x-1",
          "xUsername": "reader_x",
        },
      ],
      [
        "setOwnWebhook",
        {
          "userId": "reader",
          "webhookId": null,
          "webhookKey": "0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a",
        },
      ],
      [
        "createWebhook",
        {
          "appAuth": {
            "accessToken": "own-bearer",
            "kind": "oauth2",
          },
          "url": "https://memex.example/x-sync-webhook/0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a",
        },
      ],
      [
        "setOwnWebhook",
        {
          "userId": "reader",
          "webhookId": "webhook-1",
          "webhookKey": "0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a",
        },
      ],
      [
        "createLikeSubscription",
        {
          "auth": {
            "accessToken": "token",
            "accessTokenSecret": "token-secret",
            "apiKey": "key",
            "apiKeySecret": "key-secret",
            "kind": "oauth1",
          },
          "webhookId": "webhook-1",
          "xUserId": "x-1",
        },
      ],
      [
        "setLikeSubscriptionId",
        {
          "subscriptionId": "subscription-1",
          "userId": "reader",
        },
      ],
    ]
  `);
});

it("uses a webhook that already has the address", async () => {
  const world = createXSyncWorld({
    access: ownKeys,
    enabled: ["like"],
    connection: connectionOf({ authMode: "own_keys", ownWebhookKey: "key-1" }),
    answers: {
      "services.xSync.listWebhooks": [
        { id: "found", url: "https://memex.example/x-sync-webhook/key-1" },
      ],
    },
  });

  await world.manage({ action: "settings-changed" });

  expect(world.names()).not.toContain("services.xSync.createWebhook");
  expect(world.world.connection).toMatchObject({
    ownWebhookId: "found",
    ownWebhookKey: "key-1",
    likeSubscriptionId: "subscription-1",
  });
});

it("refuses an X account of another reader", async () => {
  const world = createXSyncWorld({
    connection: connectionOf({ userId: "somebody-else" }),
  });

  await expect(world.manage(connect)).rejects.toThrow(
    "This X account is already connected to another Memex account",
  );
  expect(world.writes()).toEqual([]);
});

it("needs a signed-in reader and saved own keys", async () => {
  const world = createXSyncWorld();

  await expect(
    world.logic.manage({
      input: { action: "status" },
      userId: null,
      saveBatch: world.save,
    }),
  ).rejects.toThrow("Authentication is required");
  await expect(world.manage({ action: "connect-own-keys" })).rejects.toThrow(
    "Add your own X API keys first",
  );
  expect((await world.manage({ action: "status" })).status).toEqual({
    connected: false,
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
  authMode: "own_keys",
  likeSubscriptionId: "subscription-9",
  ownWebhookId: "webhook-9",
  ownWebhookKey: "key-9",
} as const;

it("removes the listener before a new connection and a disconnect", async () => {
  const world = createXSyncWorld({
    access: ownKeys,
    connection: connectionOf(listening),
  });

  await world.manage({ action: "connect-own-keys" });
  const replaced = world.writes();
  world.world.connection = connectionOf(listening);
  const { status } = await world.manage({ action: "disconnect" });

  expect(replaced).toMatchInlineSnapshot(`
    [
      [
        "deleteSubscription",
        {
          "appAuth": {
            "accessToken": "own-bearer",
            "kind": "oauth2",
          },
          "subscriptionId": "subscription-9",
        },
      ],
      [
        "setLikeSubscriptionId",
        {
          "subscriptionId": null,
          "userId": "reader",
        },
      ],
      [
        "deleteWebhook",
        {
          "appAuth": {
            "accessToken": "own-bearer",
            "kind": "oauth2",
          },
          "webhookId": "webhook-9",
        },
      ],
      [
        "setOwnWebhook",
        {
          "userId": "reader",
          "webhookId": null,
          "webhookKey": null,
        },
      ],
      [
        "saveConnection",
        {
          "authMode": "own_keys",
          "baselineIds": {
            "bookmark": [],
            "like": [],
          },
          "postsSinceId": "2027896597509046272",
          "refreshToken": null,
          "userId": "reader",
          "xUserId": "x-1",
          "xUsername": "reader_x",
        },
      ],
    ]
  `);
  expect(
    world
      .writes()
      .slice(replaced.length)
      .map(([name]) => name),
  ).toEqual([
    "deleteSubscription",
    "setLikeSubscriptionId",
    "deleteWebhook",
    "setOwnWebhook",
    "deleteConnection",
  ]);
  expect(status.connected).toBe(false);
});

it("stops the listener when likes are off or the sync is paused", async () => {
  const off = createXSyncWorld({
    connection: connectionOf({ likeSubscriptionId: "subscription-9" }),
  });
  const paused = createXSyncWorld({
    enabled: ["like"],
    connection: connectionOf({
      likeSubscriptionId: "subscription-9",
      pausedAt: NOW,
    }),
  });

  await off.manage({ action: "settings-changed" });
  await paused.manage({ action: "settings-changed" });

  const writes = [
    ["deleteSubscription", { subscriptionId: "subscription-9" }],
    ["setLikeSubscriptionId", { userId: "reader", subscriptionId: null }],
  ];
  expect(off.writes()).toEqual(writes);
  expect(paused.writes()).toEqual(writes);
});

it("records a failed removal and lets the key change continue", async () => {
  const world = createXSyncWorld({
    access: ownKeys,
    connection: connectionOf(listening),
    answers: {
      "services.xSync.deleteSubscription": () =>
        Promise.reject(new Error("X is down")),
    },
  });

  await world.logic.beforeOwnKeysChange("reader");
  expect(world.inputs("storage.xSync.failSync")).toEqual([
    {
      userId: "reader",
      errorMessage:
        "Could not remove the likes listener from your X app: X is down",
    },
  ]);

  const memex = createXSyncWorld({
    connection: connectionOf({ likeSubscriptionId: "subscription-9" }),
  });
  await memex.logic.beforeOwnKeysChange("reader");
  expect(memex.writes()).toEqual([]);
});

it("moves the connection to new own keys", async () => {
  const world = createXSyncWorld({
    access: ownKeys,
    enabled: ["like"],
    connection: connectionOf({
      likeSubscriptionId: "subscription-9",
      ownWebhookKey: "key-1",
    }),
  });

  await world.logic.afterOwnKeysChange("reader");

  expect(world.writes().map(([name]) => name)).toEqual([
    "deleteSubscription",
    "setLikeSubscriptionId",
    "setOwnWebhook",
    "setAuthMode",
    "setOwnWebhook",
    "createWebhook",
    "setOwnWebhook",
    "createLikeSubscription",
    "setLikeSubscriptionId",
  ]);
  expect(world.world.connection?.authMode).toBe("own_keys");
});

it("refuses own keys of a different X account", async () => {
  const world = createXSyncWorld({
    access: ownKeys,
    connection: connectionOf({ xUserId: "x-2", xUsername: null }),
  });

  await world.logic.afterOwnKeysChange("reader");

  expect(world.writes()).toEqual([
    [
      "failSync",
      {
        userId: "reader",
        errorMessage:
          "Your X API keys belong to @reader_x, but X sync is connected to @x-2. Disconnect X sync and connect again.",
      },
    ],
  ]);
});

it("returns to the keys of Memex when the own keys are gone", async () => {
  const world = createXSyncWorld({
    enabled: ["like"],
    connection: connectionOf(listening),
  });
  const withoutSignIn = createXSyncWorld({
    connection: connectionOf({ ...listening, refreshToken: null }),
  });

  await world.logic.afterOwnKeysChange("reader");
  await withoutSignIn.logic.afterOwnKeysChange("reader");

  expect(world.writes()).toMatchInlineSnapshot(`
    [
      [
        "setLikeSubscriptionId",
        {
          "subscriptionId": null,
          "userId": "reader",
        },
      ],
      [
        "setOwnWebhook",
        {
          "userId": "reader",
          "webhookId": null,
          "webhookKey": null,
        },
      ],
      [
        "setAuthMode",
        {
          "authMode": "memex",
          "userId": "reader",
        },
      ],
      [
        "refreshAccessToken",
        "refresh-1",
      ],
      [
        "saveRefreshToken",
        {
          "refreshToken": "refresh-2",
          "userId": "reader",
        },
      ],
      [
        "createLikeSubscription",
        {
          "auth": {
            "accessToken": "access-2",
            "kind": "oauth2",
          },
          "webhookId": "memex-webhook",
          "xUserId": "x-1",
        },
      ],
      [
        "setLikeSubscriptionId",
        {
          "subscriptionId": "subscription-1",
          "userId": "reader",
        },
      ],
    ]
  `);
  expect(withoutSignIn.writes()).toEqual([["deleteConnection", "reader"]]);
});

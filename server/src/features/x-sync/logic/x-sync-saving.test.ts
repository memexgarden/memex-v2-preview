import { SAVE_INSUFFICIENT_CREDITS_ERROR_CODE } from "@app/common/features/entitlements/save-insufficient-credits-error";
import type { SaveContentBatchOutput } from "@app/common/features/page-interactions/cloud-functions/types";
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
});

type Page = { maxResults: number; paginationToken?: string };

/** A feed of X that returns the ids page by page, newest first. */
const feedOf = (key: "posts" | "profiles", ...pages: unknown[][]) => {
  return ({ paginationToken = "0" }: Page) => {
    const index = Number(paginationToken);
    return {
      [key]: pages[index] ?? [],
      includes: { users: [{ page: index }] },
      ...(index + 1 < pages.length ? { nextToken: String(index + 1) } : {}),
    };
  };
};
const post = (id: string) => ({ id });
const interaction = (name: "bookmark" | "like" | "retweet") =>
  ({ action: "interaction", interaction: name }) as const;

it("saves the new bookmarks, oldest first, and their folders", async () => {
  const world = createXSyncWorld({
    enabled: ["bookmark"],
    connection: connectionOf({ baselineIds: { bookmark: ["b1"] } }),
    answers: {
      "services.xSync.listBookmarks": feedOf(
        "posts",
        [post("b4")],
        [post("b3"), { id: 5 }, post("b2"), post("b1"), post("b0")],
      ),
      "services.xSync.listBookmarkFolders": [{ id: "f1", name: "Recipes" }],
      "services.xSync.listBookmarkFolderPostIds": ["b2", "b4"],
    },
  });

  const { savedItemCount } = await world.manage(interaction("bookmark"));

  expect(savedItemCount).toBe(3);
  expect(world.saved()).toEqual([
    ["b2 tag-bookmark", "b3 tag-bookmark", "b4 tag-bookmark"],
  ]);
  expect(world.batches[0][2]).toEqual({
    data: { type: "twitter", external_id: "b4" },
    tag_ids: ["tag-bookmark"],
    prefetchedXPost: {
      data: { id: "b4" },
      includes: { users: [{ page: 0 }] },
    },
  });
  expect(
    world
      .inputs("services.xSync.listBookmarks")
      .map((input) => (input as Page).maxResults),
  ).toEqual([1, 5]);
  expect(world.inputs("storage.xSync.findTaggedExternalIds")[0]).toEqual({
    tagId: "tag-bookmark",
    since: "2026-02-01T00:00:00.000Z",
    externalIds: ["b4"],
  });
  expect(world.inputs("storage.xSync.tagLibraryPosts")).toEqual([
    { userId: "reader", tagId: "tag-folder-f1", postIds: ["b2", "b4"] },
  ]);
  expect(world.inputs("storage.xSync.completeSync")).toEqual([
    { userId: "reader", postsSinceId: undefined, folderSyncedAt: NOW },
  ]);
});

it("reads the folders each week and not more often", async () => {
  const folderReads = async (lastFolderSyncAt: string | null) => {
    const world = createXSyncWorld({
      enabled: ["bookmark"],
      connection: connectionOf({ lastFolderSyncAt }),
    });
    await world.manage(interaction("bookmark"));
    return world.inputs("services.xSync.listBookmarkFolders").length;
  };

  expect(await folderReads("2026-02-22T00:00:00.000Z")).toBe(1);
  expect(await folderReads(null)).toBe(1);
  expect(await folderReads("2026-02-22T00:00:00.001Z")).toBe(0);
});

it("saves own posts and the originals of retweets", async () => {
  const retweet = {
    referenced_tweets: [{ type: "retweeted", id: "original" }],
  };
  const world = createXSyncWorld({
    enabled: ["post", "retweet"],
    connection: connectionOf(),
    answers: {
      "services.xSync.listOwnPosts": ({ paginationToken = "0" }: Page) => ({
        posts: [
          { ...retweet, id: `r${paginationToken}` },
          post(`p${paginationToken}`),
        ],
        includes: { tweets: [post("original")] },
        nextToken: String(Number(paginationToken) + 1),
      }),
    },
  });

  const { savedItemCount } = await world.manage(interaction("retweet"));

  // The interaction reads only retweets, on at most three pages.
  expect(savedItemCount).toBe(3);
  expect(world.saved()).toEqual(
    Array.from({ length: 3 }, () => ["original tag-retweet"]),
  );
  expect(world.inputs("services.xSync.listOwnPosts")[1]).toMatchObject({
    maxResults: 100,
    sinceId: "100",
    paginationToken: "1",
  });
  expect(world.inputs("storage.xSync.completeSync")).toEqual([
    { userId: "reader", postsSinceId: "r0", folderSyncedAt: undefined },
  ]);
});

it("does nothing for a like, a pause, a lost claim or a feed that is off", async () => {
  const paused = createXSyncWorld({
    enabled: ["bookmark"],
    connection: connectionOf({ pausedAt: NOW }),
  });
  const busy = createXSyncWorld({
    enabled: ["bookmark"],
    connection: connectionOf(),
    answers: { "storage.xSync.claimConnection": null },
  });
  const off = createXSyncWorld({ connection: connectionOf() });
  const like = createXSyncWorld({
    enabled: ["like"],
    connection: connectionOf(),
  });

  for (const world of [paused, busy, off]) {
    const { savedItemCount } = await world.manage(interaction("bookmark"));
    expect(savedItemCount).toBe(0);
    expect(world.names()).not.toContain("services.xSync.listBookmarks");
    expect(world.inputs("storage.xSync.touchActivity")).toEqual([
      { userId: "reader", memexUse: false },
    ]);
  }
  await like.manage(interaction("like"));
  expect(like.names()).not.toContain("storage.xSync.claimConnection");
});

it("runs again when a request came during the sync", async () => {
  const requests = [true, false];
  const world = createXSyncWorld({
    enabled: ["bookmark"],
    connection: connectionOf(),
    answers: {
      "services.xSync.listBookmarks": feedOf("posts", [post("b1")]),
      "storage.xSync.takeResyncRequest": () => requests.shift(),
    },
  });

  const { savedItemCount } = await world.manage(interaction("bookmark"));

  expect(savedItemCount).toBe(2);
  expect(world.saved()).toHaveLength(2);
  expect(requests).toEqual([false]);
});

it("stops at the item limit of the keys", async () => {
  const many = Array.from({ length: 600 }, (_, index) => post(`b${index}`));
  const savedWith = async (own: boolean) => {
    const world = createXSyncWorld({
      enabled: ["bookmark"],
      access: own ? ownKeys : { source: "memex" },
      connection: connectionOf({ authMode: own ? "own_keys" : "memex" }),
      answers: { "services.xSync.listBookmarks": feedOf("posts", many) },
    });
    return (await world.manage(interaction("bookmark"))).savedItemCount;
  };

  // One page without a next page is saved in full.
  expect(await savedWith(false)).toBe(600);
  const paged = async (own: boolean) => {
    const world = createXSyncWorld({
      enabled: ["bookmark"],
      access: own ? ownKeys : { source: "memex" },
      connection: connectionOf({ authMode: own ? "own_keys" : "memex" }),
      answers: { "services.xSync.listBookmarks": feedOf("posts", many, many) },
    });
    const { savedItemCount } = await world.manage(interaction("bookmark"));
    expect(world.names()).toContain("services.logger.warn");
    return savedItemCount;
  };
  expect(await paged(false)).toBe(50);
  expect(await paged(true)).toBe(500);
});

it("records a failed sync and gives the error to the caller", async () => {
  const run = (results: unknown[]) => {
    const world = createXSyncWorld({
      enabled: ["bookmark"],
      connection: connectionOf(),
      answers: {
        "services.xSync.listBookmarks": feedOf("posts", [post("b1")]),
      },
      saveBatch: () => Promise.resolve({ results } as SaveContentBatchOutput),
    });
    return { world, sync: world.manage(interaction("bookmark")) };
  };
  const broken = run([
    { ok: true },
    { ok: false, error: "No room", errorCode: "other" },
  ]);
  const credits = run([
    { ok: false, error: "No room", errorCode: "other" },
    { ok: false, error: "x", errorCode: SAVE_INSUFFICIENT_CREDITS_ERROR_CODE },
  ]);

  await expect(broken.sync).rejects.toThrow("Failed to save X items: No room");
  expect(broken.world.inputs("storage.xSync.failSync")).toEqual([
    { userId: "reader", errorMessage: "Failed to save X items: No room" },
  ]);
  await expect(credits.sync).rejects.toMatchObject({
    name: "XSyncInsufficientCreditsError",
  });
});

it("moves to the current keys before a sync and needs a sign-in", async () => {
  const many = Array.from({ length: 60 }, (_, index) => post(`b${index}`));
  const moved = createXSyncWorld({
    access: ownKeys,
    enabled: ["bookmark"],
    connection: connectionOf(),
    answers: { "services.xSync.listBookmarks": feedOf("posts", many, many) },
  });
  const signedOut = createXSyncWorld({
    enabled: ["bookmark"],
    connection: connectionOf({ refreshToken: null }),
  });

  // The item limit of the own keys applies at once.
  expect((await moved.manage(interaction("bookmark"))).savedItemCount).toBe(
    120,
  );
  expect(moved.world.connection?.authMode).toBe("own_keys");
  expect(moved.inputs("services.xSync.listBookmarks")[0]).toMatchObject({
    auth: { kind: "oauth1" },
  });
  await expect(signedOut.manage(interaction("bookmark"))).rejects.toThrow(
    "X connection has no refresh token",
  );
});

const like = {
  eventType: "like.create",
  xUserId: "x-1",
  likingUserId: "x-1",
  likedPostId: "l1",
};

it("saves a like from the webhook of the current keys", async () => {
  const memex = createXSyncWorld({
    enabled: ["like"],
    connection: connectionOf(),
  });
  const own = createXSyncWorld({
    enabled: ["like"],
    connection: connectionOf({ authMode: "own_keys", ownWebhookKey: "key-1" }),
  });
  const includes = { tweets: [post("l0"), post("l1")] };

  await memex.logic.handleWebhookEvent({ ...like, saveBatch: memex.save });
  await own.logic.handleWebhookEvent({
    ...like,
    includes,
    webhookKey: "key-1",
    saveBatch: own.save,
  });

  const item = {
    data: { type: "twitter", external_id: "l1" },
    tag_ids: ["tag-like"],
  };
  expect(memex.batches).toEqual([[item]]);
  expect(own.batches).toEqual([
    [{ ...item, prefetchedXPost: { data: post("l1"), includes } }],
  ]);
});

it("ignores each event that is not a like for this connection", async () => {
  const own = { authMode: "own_keys", ownWebhookKey: "key-1" } as const;
  const cases = [
    { event: { eventType: "like.delete" } },
    { event: { xUserId: undefined, likingUserId: undefined } },
    { event: { likedPostId: undefined } },
    { event: { likingUserId: "x-2" } },
    { event: { webhookKey: "key-1" } },
    { event: {}, connection: own },
    { event: { webhookKey: "key-2" }, connection: own },
    { event: {}, connection: { pausedAt: NOW } },
    { event: {}, enabled: ["bookmark"] },
  ];

  for (const { event, connection, enabled = ["like"] } of cases) {
    const world = createXSyncWorld({
      enabled,
      connection: connectionOf(connection),
    });
    await world.logic.handleWebhookEvent({
      ...like,
      ...event,
      saveBatch: world.save,
    });
    expect(world.batches).toEqual([]);
  }
});

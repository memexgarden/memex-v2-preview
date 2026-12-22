import { SAVE_INSUFFICIENT_CREDITS_ERROR_CODE } from "@app/common/features/entitlements/types";
import type { SaveContentBatchOutput } from "@app/common/features/page-interactions/handlers/types";
import { expect, it } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import type { SaveXSyncBatch } from "../types";
import {
  author,
  createXSyncWorld,
  daysAgo,
  now,
  post,
  postPage,
  query,
  setupXSyncTests,
  xId,
  type ConnectionSeed,
} from "../utils/test-x-sync-world";

setupXSyncTests(createTestBackend);

type Page = { maxResults: number; paginationToken?: string };

/** The author of the posts on one page, to tell the pages apart. */
const authorOnPage = (page: number) => ({ ...author, page });
/** A feed of X that returns the posts page by page, newest first. */
const feedOf =
  (...pages: unknown[][]) =>
  ({ paginationToken = "0" }: Page) => {
    const index = Number(paginationToken);
    return {
      posts: pages[index] ?? [],
      includes: { users: [authorOnPage(index)] },
      ...(index + 1 < pages.length ? { nextToken: String(index + 1) } : {}),
    };
  };
const interaction = (name: "bookmark" | "like" | "retweet") =>
  ({ action: "interaction", interaction: name }) as const;
/** More than five posts go to the import queue, so these saves stay a double. */
const acceptAll: SaveXSyncBatch = ({ items }) =>
  Promise.resolve({
    results: items.map(() => ({ ok: true })),
  } as SaveContentBatchOutput);

it("saves the new bookmarks, oldest first", async () => {
  const world = await createXSyncWorld({
    enabled: ["bookmark"],
    connection: { baseline_ids: { bookmark: [xId("b1")] } },
    answers: {
      "services.xSync.listBookmarks": feedOf(
        [post("b4")],
        [
          post("b3"),
          { ...post("number"), id: 5 },
          post("b2"),
          post("b1"),
          post("b0"),
        ],
      ),
    },
  });

  const { savedItemCount } = await world.manage(interaction("bookmark"));

  expect(savedItemCount).toBe(3);
  expect(world.batchIds()).toEqual([["b2", "b3", "b4"]]);
  expect(await world.library()).toEqual([
    "b2 bookmark",
    "b3 bookmark",
    "b4 bookmark",
  ]);
  expect(world.batches[0]?.[2]).toEqual({
    data: { type: "twitter", external_id: xId("b4") },
    tag_ids: [expect.any(String)],
    prefetchedXPost: {
      data: post("b4"),
      includes: { users: [authorOnPage(0)] },
    },
  });
  expect(
    world
      .inputs("services.xSync.listBookmarks")
      .map((input) => (input as Page).maxResults),
  ).toEqual([1, 5]);
  expect(await world.connection()).toMatchObject({
    status: "connected",
    last_success_at: now(),
    last_folder_sync_at: now(),
    lease_expires_at: null,
    posts_since_id: "100",
  });
});

it("stops at a bookmark that an earlier sync saved", async () => {
  const world = await createXSyncWorld({
    enabled: ["bookmark"],
    connection: {},
    answers: { "services.xSync.listBookmarks": feedOf([post("b1")]) },
  });
  await world.manage(interaction("bookmark"));
  world.answers["services.xSync.listBookmarks"] = feedOf(
    [post("b2")],
    [post("b1"), post("b0")],
  );

  const { savedItemCount } = await world.manage(interaction("bookmark"));

  expect(savedItemCount).toBe(1);
  expect(await world.library()).toEqual(["b1 bookmark", "b2 bookmark"]);
});

// Product fault: user_tags_tag_type_check in the baseline migration permits
// only an empty tag_type, so the database refuses each folder tag and the sync
// ends as failed. Change this to `it` when folder tags can be stored.
it.fails("tags the saved bookmarks with their folders", async () => {
  const world = await createXSyncWorld({
    enabled: ["bookmark"],
    connection: {},
    answers: {
      "services.xSync.listBookmarks": feedOf([post("b2"), post("b1")]),
      "services.xSync.listBookmarkFolders": [{ id: "f1", name: "Recipes" }],
      "services.xSync.listBookmarkFolderPostIds": [xId("b2"), xId("unsaved")],
    },
  });

  await world.manage(interaction("bookmark"));

  expect(await world.library()).toEqual(["b1 bookmark", "b2 Recipes bookmark"]);
  expect(
    await query(
      "select tag_type, external_id from public.user_tags where user_id = $1 and name = 'Recipes'",
      [world.userId],
    ),
  ).toEqual([{ tag_type: "XBookmarkFolder", external_id: "f1" }]);
  expect(await world.connection()).toMatchObject({
    status: "connected",
    last_folder_sync_at: now(),
  });
});

it("reads the folders each week and not more often", async () => {
  const folderReads = async (last_folder_sync_at: string | null) => {
    const world = await createXSyncWorld({
      enabled: ["bookmark"],
      connection: { last_folder_sync_at },
    });
    await world.manage(interaction("bookmark"));
    return [
      world.inputs("services.xSync.listBookmarkFolders").length,
      (await world.connection())?.last_folder_sync_at,
    ];
  };

  expect(await folderReads(daysAgo(7))).toEqual([1, now()]);
  expect(await folderReads(null)).toEqual([1, now()]);
  expect(await folderReads(daysAgo(7, 1))).toEqual([0, daysAgo(7, 1)]);
});

it("saves own posts and the originals of retweets", async () => {
  const retweet = {
    referenced_tweets: [{ type: "retweeted", id: xId("original") }],
  };
  const world = await createXSyncWorld({
    enabled: ["post", "retweet"],
    connection: {},
    answers: {
      "services.xSync.listOwnPosts": ({ paginationToken = "0" }: Page) => ({
        posts: [
          { ...post(`r${paginationToken}`), ...retweet },
          post(`p${paginationToken}`),
        ],
        includes: { users: [author], tweets: [post("original")] },
        nextToken: String(Number(paginationToken) + 1),
      }),
    },
  });

  const { savedItemCount } = await world.manage(interaction("retweet"));

  // The interaction reads only retweets, on at most three pages.
  expect(savedItemCount).toBe(3);
  expect(world.batchIds()).toEqual([["original"], ["original"], ["original"]]);
  expect(await world.library()).toEqual(["original retweet"]);
  expect(world.inputs("services.xSync.listOwnPosts")[1]).toMatchObject({
    maxResults: 100,
    sinceId: "100",
    paginationToken: "1",
  });
  expect(await world.connection()).toMatchObject({
    status: "connected",
    posts_since_id: xId("r0"),
    last_folder_sync_at: daysAgo(1),
  });
});

it("does nothing for a like, a pause, a lost claim or a feed that is off", async () => {
  const paused = await createXSyncWorld({
    enabled: ["bookmark"],
    connection: { paused_at: now() },
  });
  const lease = { status: "syncing", lease_expires_at: daysAgo(-1) } as const;
  const busy = await createXSyncWorld({
    enabled: ["bookmark"],
    connection: lease,
  });
  const off = await createXSyncWorld({ connection: {} });
  const like = await createXSyncWorld({ enabled: ["like"], connection: {} });

  for (const world of [paused, busy, off]) {
    const { savedItemCount } = await world.manage(interaction("bookmark"));
    expect(savedItemCount).toBe(0);
    expect(world.names()).not.toContain("services.xSync.listBookmarks");
    const connection = await world.connection();
    // An interaction on X is activity, but it is not a use of Memex.
    expect(Date.parse(connection!.last_active_at)).toBeGreaterThanOrEqual(
      Date.now(),
    );
    expect(connection?.last_memex_active_at).toBe(daysAgo(1));
  }
  // The sync that holds the lease runs again for this request.
  expect(await busy.connection()).toMatchObject({
    ...lease,
    resync_requested: true,
  });
  await like.manage(interaction("like"));
  expect((await like.connection())?.last_attempt_at).toBeNull();
});

it("runs again when a request came during the sync", async () => {
  const world = await createXSyncWorld({
    enabled: ["bookmark"],
    connection: {},
  });
  let secondRequest: number | undefined;
  world.answers["services.xSync.listBookmarks"] = async () => {
    if (secondRequest == null) {
      const output = await world.manage(interaction("bookmark"));
      secondRequest = output.savedItemCount;
      return postPage(post("b1"));
    }
    return postPage(post("b2"), post("b1"));
  };

  const { savedItemCount } = await world.manage(interaction("bookmark"));

  expect(secondRequest).toBe(0);
  expect(savedItemCount).toBe(2);
  expect(world.batchIds()).toEqual([["b1"], ["b2"]]);
  expect(await world.connection()).toMatchObject({
    status: "connected",
    resync_requested: false,
    lease_expires_at: null,
  });
});

it("stops at the item limit of the keys", async () => {
  const many = Array.from({ length: 600 }, (_, index) => post(`b${index}`));
  const sync = async (own: boolean, ...pages: unknown[][]) => {
    const world = await createXSyncWorld({
      enabled: ["bookmark"],
      hasOwnKeys: own,
      connection: { auth_mode: own ? "own_keys" : "memex" },
      answers: { "services.xSync.listBookmarks": feedOf(...pages) },
      saveBatch: acceptAll,
    });
    const { savedItemCount } = await world.manage(interaction("bookmark"));
    return [savedItemCount, world.inputs("services.logger.warn").length];
  };

  // One page without a next page is saved in full.
  expect(await sync(false, many)).toEqual([600, 0]);
  expect(await sync(false, many, many)).toEqual([50, 1]);
  expect(await sync(true, many, many)).toEqual([500, 1]);
});

it("records a failed sync and gives the error to the caller", async () => {
  const withoutAuthor = { ...post("b2"), author_id: "unknown" };
  const failing = (options: Parameters<typeof createXSyncWorld>[0]) =>
    createXSyncWorld({
      enabled: ["bookmark"],
      connection: {},
      answers: {
        "services.xSync.listBookmarks": postPage(withoutAuthor, post("b1")),
      },
      ...options,
    });
  const broken = await failing({});
  const poor = await failing({ balanceMicros: 0 });
  // The missing credits are the error to show, also after another failure.
  const mixed = await failing({
    saveBatch: () =>
      Promise.resolve({
        results: [
          { ok: false, error: "No room", errorCode: "other" },
          {
            ok: false,
            error: "x",
            errorCode: SAVE_INSUFFICIENT_CREDITS_ERROR_CODE,
          },
        ],
      }),
  });

  await expect(broken.manage(interaction("bookmark"))).rejects.toThrow(
    "Failed to save X items: Author name not found",
  );
  expect(await broken.library()).toEqual(["b1 bookmark"]);
  expect(await broken.connection()).toMatchObject({
    status: "failed",
    last_error_message: "Failed to save X items: Author name not found",
    last_success_at: null,
    lease_expires_at: null,
  });
  for (const world of [poor, mixed]) {
    await expect(world.manage(interaction("bookmark"))).rejects.toMatchObject({
      name: "XSyncInsufficientCreditsError",
    });
    expect(await world.library()).toEqual([]);
    expect((await world.connection())?.status).toBe("failed");
  }
});

it("moves to the current keys before a sync and needs a sign-in", async () => {
  const many = Array.from({ length: 60 }, (_, index) => post(`b${index}`));
  const moved = await createXSyncWorld({
    hasOwnKeys: true,
    enabled: ["bookmark"],
    connection: {},
    answers: { "services.xSync.listBookmarks": feedOf(many, many) },
    saveBatch: acceptAll,
  });
  // The database permits a missing sign-in only on own keys.
  const signedOut = await createXSyncWorld({
    enabled: ["bookmark"],
    connection: { auth_mode: "own_keys", refreshToken: null },
  });

  // The item limit of the own keys applies at once.
  expect((await moved.manage(interaction("bookmark"))).savedItemCount).toBe(
    120,
  );
  expect((await moved.connection())?.auth_mode).toBe("own_keys");
  expect(moved.inputs("services.xSync.listBookmarks")[0]).toMatchObject({
    auth: { kind: "oauth1" },
  });
  await expect(signedOut.manage(interaction("bookmark"))).rejects.toThrow(
    "X connection has no refresh token",
  );
  expect(await signedOut.connection()).toBeNull();
});

const likeOf = (xUserId: string) => ({
  eventType: "like.create",
  xUserId,
  likingUserId: xUserId,
  likedPostId: xId("l1"),
});

it("saves a like from the webhook of the current keys", async () => {
  const memex = await createXSyncWorld({ enabled: ["like"], connection: {} });
  const own = await createXSyncWorld({
    enabled: ["like"],
    connection: { auth_mode: "own_keys", own_webhook_key: "key-1" },
  });
  const includes = { users: [author], tweets: [post("l0"), post("l1")] };

  await memex.logic.handleWebhookEvent({
    ...likeOf(memex.xUserId),
    saveBatch: memex.save,
  });
  await own.logic.handleWebhookEvent({
    ...likeOf(own.xUserId),
    includes,
    webhookKey: "key-1",
    saveBatch: own.save,
  });

  const item = {
    data: { type: "twitter", external_id: xId("l1") },
    tag_ids: [expect.any(String)],
  };
  expect(memex.batches).toEqual([[item]]);
  expect(own.batches).toEqual([
    [{ ...item, prefetchedXPost: { data: post("l1"), includes } }],
  ]);
  expect(await memex.library()).toEqual(["l1 like"]);
  expect(await own.library()).toEqual(["l1 like"]);
});

it("ignores each event that is not a like for this connection", async () => {
  const own: ConnectionSeed = {
    auth_mode: "own_keys",
    own_webhook_key: "key-1",
  };
  const cases: {
    event: Record<string, string | undefined>;
    connection?: ConnectionSeed;
    enabled?: string[];
  }[] = [
    { event: { eventType: "like.delete" } },
    { event: { xUserId: undefined, likingUserId: undefined } },
    { event: { likedPostId: undefined } },
    { event: { likingUserId: "x-2" } },
    { event: { webhookKey: "key-1" } },
    { event: {}, connection: own },
    {
      event: { webhookKey: "key-2" },
      connection: { ...own, own_webhook_key: "key-3" },
    },
    { event: {}, connection: { paused_at: now() } },
    { event: {}, enabled: ["bookmark"] },
  ];

  for (const { event, connection = {}, enabled = ["like"] } of cases) {
    const world = await createXSyncWorld({ enabled, connection });
    await world.logic.handleWebhookEvent({
      ...likeOf(world.xUserId),
      ...event,
      saveBatch: world.save,
    });
    expect(world.batches).toEqual([]);
    expect(await world.library()).toEqual([]);
  }
});

import type { XSyncImportFeed } from "@app/common/features/x-sync/types";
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

const allFeeds = [
  "bookmark",
  "like",
  "post",
  "retweet",
  "following",
  "follower",
];
const profile = (username: string) => ({ username });
/** The feeds that X was asked for, in order. */
const reads = (world: ReturnType<typeof createXSyncWorld>) =>
  world
    .names()
    .filter((name) =>
      /xSync\.list(Bookmarks|LikedPosts|OwnPosts|Follow)/.test(name),
    )
    .map((name) => name.split(".list")[1]);

it("sweeps the due connections and counts each failure", async () => {
  const world = createXSyncWorld({
    access: ownKeys,
    enabled: allFeeds,
    connection: connectionOf({ authMode: "own_keys" }),
    answers: {
      "storage.xSync.claimDueConnections": [
        connectionOf({
          authMode: "own_keys",
          importState: { follower: { status: "completed", processedCount: 1 } },
        }),
        connectionOf({
          userId: "second",
          authMode: "own_keys",
          xUserId: "bad",
        }),
      ],
      "services.xSync.listFollowers": {
        profiles: [profile("Newest"), profile("@Older")],
      },
      "services.xSync.listBookmarks": ({ xUserId }: { xUserId: string }) => {
        if (xUserId === "bad") {
          throw new Error("X is down");
        }
        return { posts: [], includes: {} };
      },
    },
  });

  const output = await world.logic.sweep({ batchSize: 500 }, world.save);

  expect(output).toEqual({
    processedUserCount: 1,
    failedUserCount: 1,
    pausedUserCount: 0,
    savedItemCount: 2,
  });
  // Likes come by webhook, and following has no finished import.
  expect(reads(world)).toEqual([
    "Bookmarks",
    "OwnPosts",
    "Followers",
    "Bookmarks",
  ]);
  expect(world.batches).toMatchInlineSnapshot(`
    [
      [
        {
          "data": {
            "author_handle": "@Older",
            "external_id": "older",
            "type": "twitterProfile",
          },
          "prefetchedXProfile": {
            "username": "@Older",
          },
          "tag_ids": [
            "tag-follower",
          ],
        },
        {
          "data": {
            "author_handle": "Newest",
            "external_id": "newest",
            "type": "twitterProfile",
          },
          "prefetchedXProfile": {
            "username": "Newest",
          },
          "tag_ids": [
            "tag-follower",
          ],
        },
      ],
    ]
  `);
  expect(world.calls.find(({ path }) => path.endsWith("warn"))?.args).toEqual([
    "[x-sync] Sync failed",
    { userId: "second", error: "Error: X is down" },
  ]);
  expect(
    world.calls.find(({ path }) => path.endsWith("DueConnections")),
  ).toMatchObject({ args: [50] });
});

it("pauses an inactive connection and resumes an active one", async () => {
  const world = createXSyncWorld({
    enabled: ["like", "bookmark"],
    connection: connectionOf({ pausedAt: NOW }),
    answers: {
      "storage.xSync.listConnectionsToPause": [
        connectionOf({
          userId: "inactive",
          likeSubscriptionId: "subscription-9",
        }),
      ],
      "storage.xSync.listPausedConnections": [connectionOf({ pausedAt: NOW })],
      "services.xSync.listLikedPosts": {
        posts: [{ id: "l1" }],
        includes: {},
      },
    },
  });

  const output = await world.logic.sweep({}, world.save);

  expect(output).toEqual({
    processedUserCount: 1,
    failedUserCount: 0,
    pausedUserCount: 1,
    savedItemCount: 1,
  });
  expect(world.inputs("storage.xSync.listConnectionsToPause")).toEqual([
    { limit: 10, cutoff: "2026-01-30T00:00:00.000Z" },
  ]);
  expect(reads(world)).toEqual(["Bookmarks", "LikedPosts"]);
  expect(world.inputs("services.xSync.listLikedPosts")[0]).toMatchObject({
    maxResults: 5,
  });
  expect(world.writes().map(([name]) => name)).toEqual([
    "deleteSubscription",
    "setLikeSubscriptionId",
    "setPaused",
    "setPaused",
    "refreshAccessToken",
    "saveRefreshToken",
    "completeSync",
    "refreshAccessToken",
    "saveRefreshToken",
    "createLikeSubscription",
    "setLikeSubscriptionId",
  ]);
});

it("resumes only after activity and counts a failed resume", async () => {
  let shouldResume: ((activity: object) => boolean) | undefined;
  const world = createXSyncWorld({
    enabled: ["like"],
    connection: connectionOf(),
    answers: {
      "storage.xSync.listPausedConnections": (params: {
        shouldResume: typeof shouldResume;
      }) => {
        shouldResume = params.shouldResume;
        return [connectionOf()];
      },
      "services.xSync.listLikedPosts": () =>
        Promise.reject(new Error("X is down")),
    },
  });

  const output = await world.logic.sweep({ batchSize: 0 }, world.save);

  expect(output).toMatchObject({ failedUserCount: 1, processedUserCount: 0 });
  expect(world.inputs("services.logger.warn")).toEqual([
    "[x-sync] Resume failed",
  ]);
  expect(world.inputs("storage.xSync.listPausedConnections")).toMatchObject([
    { limit: 1 },
  ]);
  const activity = { pausedAt: "2026-02-02", lastMemexActiveAt: "2026-02-03" };
  expect(shouldResume?.(activity)).toBe(true);
  expect(shouldResume?.({ ...activity, pausedAt: "2026-02-03" })).toBe(false);
  expect(shouldResume?.({ ...activity, pausedAt: null })).toBe(false);
});

it("estimates the import for hosted and self-hosted readers", async () => {
  const estimate = async (isSelfHosted: boolean) => {
    const world = createXSyncWorld({
      isSelfHosted,
      access: ownKeys,
      connection: connectionOf({ authMode: "own_keys" }),
    });
    return (await world.manage({ action: "get-import-estimate" })).estimate;
  };

  expect(await estimate(false)).toMatchInlineSnapshot(`
    {
      "items": [
        {
          "count": 800,
          "feed": "bookmark",
          "isUpperLimit": true,
          "memexCredits": 400,
          "xCostUsd": 0.8,
        },
        {
          "count": 2,
          "feed": "like",
          "isUpperLimit": false,
          "memexCredits": 1,
          "xCostUsd": 0.002,
        },
        {
          "count": 1,
          "feed": "post",
          "isUpperLimit": true,
          "memexCredits": 0.5,
          "xCostUsd": 0.001,
        },
        {
          "count": 3,
          "feed": "following",
          "isUpperLimit": false,
          "memexCredits": 1.5,
          "xCostUsd": 0.003,
        },
        {
          "count": 4,
          "feed": "follower",
          "isUpperLimit": false,
          "memexCredits": 2,
          "xCostUsd": 0.004,
        },
      ],
    }
  `);
  expect(
    (await estimate(true))?.items.map(({ memexCredits }) => memexCredits),
  ).toEqual([0, 0, 0, 0, 0]);
});

it("queues an import only for own keys and known feeds", async () => {
  const world = createXSyncWorld({
    connection: connectionOf({
      authMode: "own_keys",
      importState: {
        post: { status: "completed", processedCount: 9 },
        like: { status: "failed", processedCount: 3, errorMessage: "old" },
      },
    }),
  });
  const memex = createXSyncWorld({ connection: connectionOf() });
  const start = (...feeds: XSyncImportFeed[]) =>
    ({ action: "start-import", feeds }) as const;

  const { status } = await world.manage(start("like", "following"));

  expect(status.importState).toEqual({
    post: { status: "completed", processedCount: 9 },
    like: { status: "queued", processedCount: 0 },
    following: { status: "queued", processedCount: 0 },
  });
  await expect(world.manage(start("retweet" as never))).rejects.toThrow(
    "Unknown X import feed: retweet",
  );
  for (const input of [
    start("like"),
    { action: "get-import-estimate" } as const,
  ]) {
    await expect(memex.manage(input)).rejects.toThrow(
      "Importing requires your own X API keys",
    );
  }
});

const importing = (
  feed: XSyncImportFeed,
  options: Parameters<typeof createXSyncWorld>[0] = {},
) => {
  const connection = connectionOf({
    authMode: "own_keys",
    importState: { [feed]: { status: "queued", processedCount: 0 } },
  });
  return createXSyncWorld({
    access: ownKeys,
    connection,
    ...options,
    answers: { "storage.xSync.claimImports": [connection], ...options.answers },
  });
};
const importStates = (world: ReturnType<typeof createXSyncWorld>) =>
  world.inputs("storage.xSync.saveImportState");

it("imports the profiles page by page and turns the feed on", async () => {
  const world = importing("following", {
    enabled: ["bookmark"],
    answers: {
      "services.xSync.listFollowing": ({
        paginationToken,
      }: {
        paginationToken?: string;
      }) =>
        paginationToken
          ? { profiles: [profile("second")] }
          : { profiles: [profile("First")], nextToken: "next" },
    },
  });

  const output = await world.logic.runImportStep(world.save);

  expect(output).toEqual({ claimed: true, processedCount: 2 });
  expect(world.saved()).toEqual([
    ["first tag-following"],
    ["second tag-following"],
  ]);
  expect(importStates(world)).toMatchInlineSnapshot(`
    [
      {
        "importState": {
          "following": {
            "paginationToken": "next",
            "processedCount": 1,
            "status": "running",
          },
        },
        "userId": "reader",
      },
      {
        "importState": {
          "following": {
            "paginationToken": undefined,
            "processedCount": 2,
            "status": "completed",
          },
        },
        "userId": "reader",
      },
      {
        "importState": {
          "following": {
            "paginationToken": undefined,
            "processedCount": 2,
            "status": "completed",
          },
        },
        "releaseLease": true,
        "userId": "reader",
      },
    ]
  `);
  expect(
    world.calls.find(({ path }) => path.endsWith("updateUserSettings"))?.args,
  ).toMatchInlineSnapshot(`
    [
      "reader",
      {
        "xIntegration": {
          "config": {
            "enabledSaveTypes": [
              "bookmark",
              "following",
            ],
            "other": "kept",
          },
          "mode": "kept",
        },
      },
    ]
  `);
});

it("does not turn a feed on twice", async () => {
  const world = importing("follower", { enabled: ["follower"] });

  await world.logic.runImportStep(world.save);

  expect(
    world.calls.find(({ path }) => path.endsWith("updateUserSettings"))?.args,
  ).toMatchObject([
    "reader",
    { xIntegration: { config: { enabledSaveTypes: ["follower"] } } },
  ]);
});

it("imports each other feed with its tags", async () => {
  const retweet = {
    id: "p2",
    referenced_tweets: [{ type: "retweeted", id: "original" }],
  };
  const posts = {
    posts: [{ id: "p1" }, retweet, { id: 3 }],
    includes: { tweets: [{ id: "original" }] },
  };
  const savedOf = async (feed: XSyncImportFeed) => {
    const world = importing(feed, {
      answers: {
        "services.xSync.listBookmarks": posts,
        "services.xSync.listLikedPosts": posts,
        "services.xSync.listOwnPosts": posts,
        "services.xSync.listFollowers": { profiles: [profile("fan")] },
      },
    });
    await world.logic.runImportStep(world.save);
    return [reads(world), world.saved()];
  };

  expect(await savedOf("bookmark")).toEqual([
    ["Bookmarks"],
    [["p1 tag-bookmark", "p2 tag-bookmark"]],
  ]);
  expect(await savedOf("like")).toEqual([
    ["LikedPosts"],
    [["p1 tag-like", "p2 tag-like"]],
  ]);
  expect(await savedOf("post")).toEqual([
    ["OwnPosts"],
    [["original tag-retweet", "p1 tag-post"]],
  ]);
  expect(await savedOf("follower")).toEqual([
    ["Followers"],
    [["fan tag-follower"]],
  ]);
});

it("reads at most ten pages for each claim", async () => {
  const world = importing("bookmark", {
    answers: {
      "services.xSync.listBookmarks": {
        posts: [{ id: "b1" }],
        includes: {},
        nextToken: "more",
      },
    },
  });

  const output = await world.logic.runImportStep(world.save);

  expect(output.processedCount).toBe(10);
  expect(importStates(world).at(-1)).toEqual({
    userId: "reader",
    importState: {
      bookmark: {
        status: "running",
        paginationToken: "more",
        processedCount: 10,
      },
    },
    releaseLease: true,
  });
});

it("needs the credits for the whole page on a hosted server", async () => {
  const answers = {
    "services.xSync.listBookmarks": {
      posts: [{ id: "b1" }, { id: "b2" }],
      includes: {},
    },
  };
  const poor = importing("bookmark", { balanceMicros: 1, answers });
  const selfHosted = importing("bookmark", {
    balanceMicros: 1,
    isSelfHosted: true,
    answers,
  });

  expect(await poor.logic.runImportStep(poor.save)).toEqual({
    claimed: true,
    processedCount: 0,
  });
  expect(poor.batches).toEqual([]);
  expect(importStates(poor)).toMatchInlineSnapshot(`
    [
      {
        "importState": {
          "bookmark": {
            "errorMessage": "Your credits ran out, so X sync is paused until you add more",
            "processedCount": 0,
            "status": "failed",
          },
        },
        "userId": "reader",
      },
      {
        "importState": {
          "bookmark": {
            "errorMessage": "Your credits ran out, so X sync is paused until you add more",
            "processedCount": 0,
            "status": "failed",
          },
        },
        "releaseLease": true,
        "userId": "reader",
      },
    ]
  `);
  await selfHosted.logic.runImportStep(selfHosted.save);
  expect(selfHosted.batches).toHaveLength(1);
});

it("releases a claim without queued feeds and reports no claim", async () => {
  const world = importing("bookmark", {
    answers: { "storage.xSync.claimImports": [connectionOf()] },
  });
  const empty = createXSyncWorld({
    answers: { "storage.xSync.claimImports": [] },
  });

  expect(await world.logic.runImportStep(world.save)).toEqual({
    claimed: true,
    processedCount: 0,
  });
  expect(importStates(world)).toEqual([
    { userId: "reader", importState: {}, releaseLease: true },
  ]);
  expect(await empty.logic.runImportStep(empty.save)).toEqual({
    claimed: false,
    processedCount: 0,
  });
});

import type { XSyncImportFeed } from "@app/common/features/x-sync/types";
import { X_OWN_KEY_SAVE_USAGE_MICROS } from "@app/common/features/usage-pricing/types";
import { expect, it } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import {
  author,
  createXSyncReader,
  createXSyncWorld,
  daysAgo,
  now,
  post,
  postPage,
  profile,
  query,
  setupXSyncTests,
  xId,
  type ConnectionSeed,
} from "../utils/test-x-sync-world";

setupXSyncTests(createTestBackend);

type World = Awaited<ReturnType<typeof createXSyncWorld>>;

const allFeeds = [
  "bookmark",
  "like",
  "post",
  "retweet",
  "following",
  "follower",
];
/** The feeds that X was asked for, in order. */
const reads = (world: World, xUserId = world.xUserId) =>
  world.calls
    .filter(
      ({ path, args }) =>
        /xSync\.list(Bookmarks|LikedPosts|OwnPosts|Follow)/.test(path) &&
        (args[0] as { xUserId: string }).xUserId === xUserId,
    )
    .map(({ path }) => path.split(".list")[1]);
const today = () => now().slice(0, 10);

it("sweeps the due connections and counts each failure", async () => {
  const second = await createXSyncReader({
    enabled: allFeeds,
    connection: { auth_mode: "own_keys" },
  });
  const checkedToday = await createXSyncReader({
    enabled: allFeeds,
    connection: { auth_mode: "own_keys", last_daily_check_on: today() },
  });
  const world = await createXSyncWorld({
    hasOwnKeys: true,
    enabled: allFeeds,
    connection: {
      auth_mode: "own_keys",
      import_state: { follower: { status: "completed", processedCount: 1 } },
    },
    answers: {
      "services.xSync.listFollowers": {
        profiles: [profile("Newest"), profile("@Older")],
      },
      "services.xSync.listBookmarks": ({ xUserId }: { xUserId: string }) => {
        if (xUserId === second.xUserId) {
          throw new Error("X is down");
        }
        return postPage();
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
  expect(reads(world)).toEqual(["Bookmarks", "OwnPosts", "Followers"]);
  expect(reads(world, second.xUserId)).toEqual(["Bookmarks"]);
  expect(reads(world, checkedToday.xUserId)).toEqual([]);
  expect(world.batches).toEqual([
    [
      {
        data: {
          type: "twitterProfile",
          author_handle: xId("@Older"),
          external_id: xId("older"),
        },
        prefetchedXProfile: profile("@Older"),
        tag_ids: [expect.any(String)],
      },
      {
        data: {
          type: "twitterProfile",
          author_handle: xId("Newest"),
          external_id: xId("newest"),
        },
        prefetchedXProfile: profile("Newest"),
        tag_ids: [expect.any(String)],
      },
    ],
  ]);
  expect(await world.library()).toEqual(["newest follower", "older follower"]);
  expect(world.calls.find(({ path }) => path.endsWith("warn"))?.args).toEqual([
    "[x-sync] Sync failed",
    { userId: second.userId, error: "Error: X is down" },
  ]);
  expect(await world.connection()).toMatchObject({
    status: "connected",
    last_success_at: now(),
    lease_expires_at: null,
  });
  expect(await second.connection()).toMatchObject({
    status: "failed",
    last_error_message: "X is down",
    lease_expires_at: null,
  });
});

it("claims ten connections by default and never more than fifty", async () => {
  const world = await createXSyncWorld();
  const readers = await query<{ id: string }>(
    `insert into memex_auth."user" (name, email, "emailVerified")
     select 'X sync reader', 'x-sync-' || gen_random_uuid() || '@example.com', true
       from generate_series(1, 61)
     returning id`,
  );
  const ids = readers.map(({ id }) => id);
  try {
    await query(
      `insert into public.x_sync_connections (user_id, x_user_id, auth_mode)
       select id, 'x-' || id, 'own_keys' from unnest($1::uuid[]) as id`,
      [ids],
    );

    const first = await world.logic.sweep({}, world.save);
    const next = await world.logic.sweep({ batchSize: 500 }, world.save);

    // These readers have no keys, so each claimed sync ends as failed.
    expect(first).toMatchObject({ processedUserCount: 0, failedUserCount: 10 });
    expect(next).toMatchObject({ processedUserCount: 0, failedUserCount: 50 });
  } finally {
    await query('delete from memex_auth."user" where id = any($1::uuid[])', [
      ids,
    ]);
  }
});

it("pauses an inactive connection and resumes an active one", async () => {
  const inactive = await createXSyncReader({
    connection: {
      like_subscription_id: "subscription-9",
      last_memex_active_at: daysAgo(30, -1),
    },
  });
  const stillActive = await createXSyncReader({
    connection: { last_memex_active_at: daysAgo(30) },
  });
  const world = await createXSyncWorld({
    enabled: ["like", "bookmark"],
    connection: {
      paused_at: daysAgo(0.2),
      last_memex_active_at: daysAgo(0.1),
      // Without this check of today, the same sweep also claims the resumed
      // connection as due and reads its feeds again.
      last_daily_check_on: today(),
    },
    answers: { "services.xSync.listLikedPosts": postPage(post("l1")) },
  });

  const output = await world.logic.sweep({}, world.save);

  expect(output).toEqual({
    processedUserCount: 1,
    failedUserCount: 0,
    pausedUserCount: 1,
    savedItemCount: 1,
  });
  expect(await inactive.connection()).toMatchObject({
    paused_at: now(),
    like_subscription_id: null,
  });
  expect((await stillActive.connection())?.paused_at).toBeNull();
  expect(reads(world)).toEqual(["Bookmarks", "LikedPosts"]);
  expect(world.inputs("services.xSync.listLikedPosts")[0]).toMatchObject({
    maxResults: 5,
  });
  expect(await world.library()).toEqual(["l1 like"]);
  expect(await world.connection()).toMatchObject({
    paused_at: null,
    status: "connected",
    last_success_at: now(),
    refreshToken: "refresh-2",
    like_subscription_id: "subscription-1",
  });
  expect(world.xWrites().map(([name]) => name)).toEqual([
    "deleteSubscription",
    "refreshAccessToken",
    "refreshAccessToken",
    "createLikeSubscription",
  ]);
});

it("resumes only after activity and counts a failed resume", async () => {
  const pausedAt = daysAgo(5);
  const paused = (last_memex_active_at: string): ConnectionSeed => ({
    paused_at: pausedAt,
    last_memex_active_at,
    last_daily_check_on: today(),
  });
  const world = await createXSyncWorld({
    enabled: ["like"],
    connection: paused(daysAgo(1)),
    answers: {
      "services.xSync.listLikedPosts": () =>
        Promise.reject(new Error("X is down")),
    },
  });
  const later = await createXSyncReader({ connection: paused(daysAgo(2)) });
  const unused = await createXSyncReader({ connection: paused(pausedAt) });

  // The smallest batch is one connection, the one with the latest use.
  const output = await world.logic.sweep({ batchSize: 0 }, world.save);

  expect(output).toMatchObject({ failedUserCount: 1, processedUserCount: 0 });
  expect(world.inputs("services.logger.warn")).toEqual([
    "[x-sync] Resume failed",
  ]);
  expect(await world.connection()).toMatchObject({
    paused_at: null,
    status: "failed",
    last_error_message: "X is down",
    like_subscription_id: null,
  });
  expect((await later.connection())?.paused_at).toBe(pausedAt);

  await world.logic.sweep({}, world.save);

  expect((await later.connection())?.paused_at).toBeNull();
  expect((await unused.connection())?.paused_at).toBe(pausedAt);
});

it("estimates the import for hosted and self-hosted readers", async () => {
  const estimate = async (isSelfHosted: boolean) => {
    const world = await createXSyncWorld({
      isSelfHosted,
      hasOwnKeys: true,
      connection: { auth_mode: "own_keys" },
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

/** Keeps the import worker of the stack away from a queued import. */
const leased = { import_lease_expires_at: daysAgo(-1) };

it("queues an import only for own keys and known feeds", async () => {
  const world = await createXSyncWorld({
    connection: {
      ...leased,
      auth_mode: "own_keys",
      import_state: {
        post: { status: "completed", processedCount: 9 },
        like: { status: "failed", processedCount: 3, errorMessage: "old" },
      },
    },
  });
  const memex = await createXSyncWorld({ connection: {} });
  const start = (...feeds: XSyncImportFeed[]) =>
    ({ action: "start-import", feeds }) as const;

  const { status } = await world.manage(start("like", "following"));

  const importState = {
    post: { status: "completed", processedCount: 9 },
    like: { status: "queued", processedCount: 0 },
    following: { status: "queued", processedCount: 0 },
  };
  expect(status.importState).toEqual(importState);
  await expect(world.manage(start("retweet" as never))).rejects.toThrow(
    "Unknown X import feed: retweet",
  );
  expect((await world.connection())?.import_state).toEqual(importState);
  for (const input of [
    start("like"),
    { action: "get-import-estimate" } as const,
  ]) {
    await expect(memex.manage(input)).rejects.toThrow(
      "Importing requires your own X API keys",
    );
  }
  expect((await memex.connection())?.import_state).toEqual({});
});

const importing = (
  feed: string,
  options: Parameters<typeof createXSyncWorld>[0] = {},
) =>
  createXSyncWorld({
    hasOwnKeys: true,
    connection: {
      ...leased,
      auth_mode: "own_keys",
      import_state: { [feed]: { status: "queued", processedCount: 0 } },
    },
    ...options,
  });
/** Ends the lease of the test, so that this step claims the import. */
const runImportStep = async (world: World) => {
  await query(
    "update public.x_sync_connections set import_lease_expires_at = null where user_id = $1",
    [world.userId],
  );
  return world.logic.runImportStep(world.save);
};
const importOf = async (world: World) => {
  const connection = await world.connection();
  return {
    state: connection?.import_state,
    lease: connection?.import_lease_expires_at,
  };
};
const storedSettings = async (world: World) =>
  (
    await query<{ x: unknown }>(
      "select settings->'xIntegration' as x from public.user_profiles where id = $1",
      [world.userId],
    )
  )[0]?.x;

it("imports the profiles page by page and turns the feed on", async () => {
  const world = await importing("following", { enabled: ["bookmark"] });
  await query(
    `update public.user_profiles
        set settings = jsonb_set(settings, '{xIntegration,enabled}', 'false')
      where id = $1`,
    [world.userId],
  );
  let duringSecondPage: Awaited<ReturnType<typeof importOf>> | undefined;
  world.answers["services.xSync.listFollowing"] = async ({
    paginationToken,
  }: {
    paginationToken?: string;
  }) => {
    if (!paginationToken) {
      return { profiles: [profile("First")], nextToken: "next" };
    }
    duringSecondPage = await importOf(world);
    return { profiles: [profile("second")] };
  };

  const output = await runImportStep(world);

  expect(output).toEqual({ claimed: true, processedCount: 2 });
  expect(world.batchIds()).toEqual([["first"], ["second"]]);
  expect(await world.library()).toEqual([
    "first following",
    "second following",
  ]);
  // Each page is stored, so that a stopped import continues after it.
  expect(duringSecondPage).toEqual({
    state: {
      following: {
        status: "running",
        paginationToken: "next",
        processedCount: 1,
      },
    },
    lease: expect.any(String),
  });
  expect(await importOf(world)).toEqual({
    state: { following: { status: "completed", processedCount: 2 } },
    lease: null,
  });
  // The other X settings stay as they were.
  expect(await storedSettings(world)).toEqual({
    enabled: false,
    enabledSaveTypes: ["bookmark", "following"],
  });
});

it("does not turn a feed on twice", async () => {
  const world = await importing("follower", { enabled: ["follower"] });

  await runImportStep(world);

  expect(await storedSettings(world)).toMatchObject({
    enabledSaveTypes: ["follower"],
  });
});

it("imports each other feed with its tags", async () => {
  const retweet = {
    ...post("p2"),
    referenced_tweets: [{ type: "retweeted", id: xId("original") }],
  };
  const posts = {
    posts: [post("p1"), retweet, { ...post("number"), id: 3 }],
    includes: { users: [author], tweets: [post("original")] },
  };
  const savedOf = async (feed: XSyncImportFeed) => {
    const world = await importing(feed, {
      answers: {
        "services.xSync.listBookmarks": posts,
        "services.xSync.listLikedPosts": posts,
        "services.xSync.listOwnPosts": posts,
        "services.xSync.listFollowers": { profiles: [profile("fan")] },
      },
    });
    await runImportStep(world);
    return [reads(world), await world.library()];
  };

  expect(await savedOf("bookmark")).toEqual([
    ["Bookmarks"],
    ["p1 bookmark", "p2 bookmark"],
  ]);
  expect(await savedOf("like")).toEqual([
    ["LikedPosts"],
    ["p1 like", "p2 like"],
  ]);
  expect(await savedOf("post")).toEqual([
    ["OwnPosts"],
    ["original retweet", "p1 post"],
  ]);
  expect(await savedOf("follower")).toEqual([["Followers"], ["fan follower"]]);
});

it("reads at most ten pages for each claim", async () => {
  const world = await importing("bookmark", {
    answers: {
      "services.xSync.listBookmarks": {
        ...postPage(post("b1")),
        nextToken: "more",
      },
    },
  });

  const output = await runImportStep(world);

  expect(output.processedCount).toBe(10);
  expect(await importOf(world)).toEqual({
    state: {
      bookmark: {
        status: "running",
        paginationToken: "more",
        processedCount: 10,
      },
    },
    lease: null,
  });
});

it("needs the credits for the whole page on a hosted server", async () => {
  const answers = {
    "services.xSync.listBookmarks": postPage(post("b1"), post("b2")),
  };
  const importWith = (balanceMicros: number, isSelfHosted = false) =>
    importing("bookmark", {
      balanceMicros,
      isSelfHosted,
      answers,
      // The save of a self-hosted server has no charge, but this stack has one.
      ...(isSelfHosted
        ? { saveBatch: () => Promise.resolve({ results: [] }) }
        : {}),
    });
  const poor = await importWith(2 * X_OWN_KEY_SAVE_USAGE_MICROS - 1);

  expect(await runImportStep(poor)).toEqual({
    claimed: true,
    processedCount: 0,
  });
  expect(poor.batches).toEqual([]);
  expect(await poor.library()).toEqual([]);
  expect(await importOf(poor)).toEqual({
    state: {
      bookmark: {
        errorMessage:
          "Your credits ran out, so X sync is paused until you add more",
        processedCount: 0,
        status: "failed",
      },
    },
    lease: null,
  });

  const selfHosted = await importWith(1, true);
  await runImportStep(selfHosted);
  expect(selfHosted.batches).toHaveLength(1);
  expect((await importOf(selfHosted)).state).toEqual({
    bookmark: { status: "completed", processedCount: 2 },
  });
});

it("releases a claim without queued feeds and reports no claim", async () => {
  // The database claims each queued feed, also one that has no import.
  const world = await importing("retweet");

  expect(await runImportStep(world)).toEqual({
    claimed: true,
    processedCount: 0,
  });
  expect(await importOf(world)).toEqual({
    state: { retweet: { status: "queued", processedCount: 0 } },
    lease: null,
  });

  await query("delete from public.x_sync_connections where user_id = $1", [
    world.userId,
  ]);
  expect(await world.logic.runImportStep(world.save)).toEqual({
    claimed: false,
    processedCount: 0,
  });
});

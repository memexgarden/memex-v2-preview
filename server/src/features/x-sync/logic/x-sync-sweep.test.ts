import { expect, it } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import {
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
    "[x-sync] Sweep step failed",
    { userId: second.userId, step: "sync", error: "Error: X is down" },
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

  // The next sweep of the day pays for no second read either.
  expect(await world.logic.sweep({}, world.save)).toMatchObject({
    processedUserCount: 0,
    failedUserCount: 0,
  });
  expect(reads(world)).toEqual(["Bookmarks", "LikedPosts"]);
});

it("resumes only after activity and counts a failed resume", async () => {
  const pausedAt = daysAgo(5);
  const paused = (last_memex_active_at: string): ConnectionSeed => ({
    paused_at: pausedAt,
    last_memex_active_at,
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
    "[x-sync] Sweep step failed",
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

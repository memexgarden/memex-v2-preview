import { X_OWN_KEY_SAVE_USAGE_MICROS } from "@app/common/features/usage-pricing/types";
import type { XSyncImportFeed } from "@app/common/features/x-sync/types";
import { Effect } from "effect";
import { expect, it } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import {
  author,
  createXSyncWorld,
  post,
  postPage,
  profile,
  query,
  seedConnection,
  setupXSyncTests,
  xId,
} from "../utils/test-x-sync-world";
import { XSyncApiError } from "../utils/x-sync-api-error";

setupXSyncTests(createTestBackend);

type World = Awaited<ReturnType<typeof createXSyncWorld>>;

/** The feeds that X was asked for, in order. */
const reads = (world: World) =>
  world
    .names()
    .filter((path) =>
      /xSync\.list(Bookmarks|LikedPosts|OwnPosts|Follow)/.test(path),
    )
    .map((path) => path.split(".list")[1]);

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

it("queues an import only for own keys and known feeds", async () => {
  const world = await createXSyncWorld({
    connection: {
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
  expect(world.inputs("services.xHistoryImportRunner.trigger")).toEqual([
    { userId: world.userId },
  ]);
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
      auth_mode: "own_keys",
      import_state: { [feed]: { status: "queued", processedCount: 0 } },
    },
    ...options,
  });
const importOf = async (world: World) =>
  (await world.connection())?.import_state;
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

  const output = await world.logic.runImport();

  expect(output).toBe(2);
  expect(world.batchIds()).toEqual([["first"], ["second"]]);
  expect(await world.library()).toEqual([
    "first following",
    "second following",
  ]);
  // Each page is stored, so that a stopped import continues after it.
  expect(duringSecondPage).toEqual({
    following: {
      status: "running",
      paginationToken: "next",
      processedCount: 1,
    },
  });
  expect(await importOf(world)).toEqual({
    following: { status: "completed", processedCount: 2 },
  });
  // The other X settings stay as they were.
  expect(await storedSettings(world)).toEqual({
    enabled: false,
    enabledSaveTypes: ["bookmark", "following"],
  });
});

it("does not turn a feed on twice", async () => {
  const world = await importing("follower", { enabled: ["follower"] });

  await world.logic.runImport();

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
    await world.logic.runImport();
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

  expect(await poor.logic.runImport()).toBe(0);
  expect(poor.batches).toEqual([]);
  expect(await poor.library()).toEqual([]);
  expect(await importOf(poor)).toEqual({
    bookmark: {
      errorMessage:
        "Your credits ran out, so X sync is paused until you add more",
      processedCount: 0,
      status: "failed",
    },
  });

  const selfHosted = await importWith(1, true);
  await selfHosted.logic.runImport();
  expect(selfHosted.batches).toHaveLength(1);
  expect(await importOf(selfHosted)).toEqual({
    bookmark: { status: "completed", processedCount: 2 },
  });
});

it("goes on from the last page after a limit that ends later", async () => {
  const resetAt = Date.now() + 20 * 60_000;
  let limited = true;
  const world = await importing("bookmark", {
    answers: {
      "services.xSync.listBookmarks": ({
        paginationToken,
      }: {
        paginationToken?: string;
      }) => {
        if (!paginationToken) {
          return { ...postPage(post("b1")), nextToken: "next" };
        }
        if (limited) {
          throw new XSyncApiError("Too Many Requests", 429, {
            retryAt: resetAt,
          });
        }
        return postPage(post("b2"));
      },
    },
  });

  await world.logic.runImport();

  expect(await world.connection()).toMatchObject({
    enabled: true,
    import_state: {
      bookmark: {
        status: "failed",
        paginationToken: "next",
        processedCount: 1,
        errorMessage: `X allows no more reads until ${new Date(resetAt).toISOString().slice(0, 16).replace("T", " ")} UTC. Continue the import after that`,
      },
    },
  });

  limited = false;
  await world.manage({ action: "start-import", feeds: ["bookmark"] });
  await world.logic.runImport();

  expect(world.batchIds()).toEqual([["b1"], ["b2"]]);
  expect(await importOf(world)).toEqual({
    bookmark: { status: "completed", processedCount: 2 },
  });
});

it("reads a page again after a short outage of X", async () => {
  let reads = 0;
  const world = await importing("bookmark", {
    answers: {
      "services.xSync.listBookmarks": () => {
        reads += 1;
        if (reads === 1) {
          throw new XSyncApiError("Service Unavailable", 503);
        }
        return postPage(post("b1"));
      },
    },
  });

  await world.logic.runImport();

  expect(reads).toBe(2);
  expect(await importOf(world)).toEqual({
    bookmark: { status: "completed", processedCount: 1 },
  });
});

it("keeps a feed that the user adds during a page", async () => {
  const world = await importing("bookmark");
  world.answers["services.xSync.listBookmarks"] = async () => {
    await world.manage({ action: "start-import", feeds: ["like"] });
    return postPage(post("b1"));
  };
  world.answers["services.xSync.listLikedPosts"] = postPage(post("l1"));

  await world.logic.runImport();

  expect(await importOf(world)).toEqual({
    bookmark: { status: "completed", processedCount: 1 },
    like: { status: "completed", processedCount: 1 },
  });
});

it("shows an import that could not reach the worker as failed", async () => {
  const world = await createXSyncWorld({
    hasOwnKeys: true,
    connection: { auth_mode: "own_keys" },
    answers: {
      "services.xHistoryImportRunner.trigger": () =>
        Effect.fail(new Error("Could not reach the worker")),
    },
  });

  await expect(
    world.manage({ action: "start-import", feeds: ["like"] }),
  ).rejects.toThrow("Could not reach the worker");
  expect(await importOf(world)).toEqual({
    like: {
      status: "failed",
      processedCount: 0,
      errorMessage: "The import could not start: Could not reach the worker",
    },
  });
});

it("resumes a page three times and then fails the feed", async () => {
  const world = await importing("bookmark");
  const finished = await importing("bookmark", {
    connection: {
      auth_mode: "own_keys",
      import_state: { bookmark: { status: "completed", processedCount: 1 } },
    },
  });
  const unfinished = await world.logic.listUnfinishedImportUserIds();
  expect(unfinished).toContain(world.userId);
  expect(unfinished).not.toContain(finished.userId);
  await seedConnection(world.userId, {
    auth_mode: "own_keys",
    import_state: {
      bookmark: { status: "running", processedCount: 5, resumeCount: 3 },
    },
  });

  await world.logic.runImport(true);

  expect(await importOf(world)).toEqual({
    bookmark: {
      status: "failed",
      processedCount: 5,
      errorMessage: "The import stopped several times at the same page",
    },
  });
});

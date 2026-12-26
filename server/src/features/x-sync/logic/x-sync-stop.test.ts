import { expect, it, vi } from "vitest";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import {
  RequestCancelledError,
  runBoundaryEffect,
} from "../../core/utils/boundary-effect";
import { manageXSync } from "../handlers/index";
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
} from "../utils/test-x-sync-world";
import { XSyncApiError } from "../utils/x-sync-api-error";

setupXSyncTests(createTestBackend);

type World = Awaited<ReturnType<typeof createXSyncWorld>>;

const importing = (
  feed: string,
  state: object = { status: "queued", processedCount: 0 },
  answers: Record<string, unknown> = {},
) =>
  createXSyncWorld({
    hasOwnKeys: true,
    connection: { auth_mode: "own_keys", import_state: { [feed]: state } },
    answers,
  });
const importOf = async (world: World) =>
  (await world.connection())?.import_state;
const twoPages = ({ paginationToken }: { paginationToken?: string }) =>
  paginationToken
    ? postPage(post("b2"))
    : { ...postPage(post("b1")), nextToken: "next" };

it.each([
  ["during the save of a page", "save"],
  ["between a page and its cursor", '{"import_state"'],
])("continues an import after a stop %s", async (_moment, point) => {
  const world = await importing("bookmark", undefined, {
    "services.xSync.listBookmarks": twoPages,
  });

  await world.runUntil(world.work.runImport(), point);

  expect(await importOf(world)).toEqual({
    bookmark: { status: "running", paginationToken: "next", processedCount: 1 },
  });
  expect(await world.library()).toEqual(["b1 bookmark"]);

  await world.logic.runImport(true);

  // The page before the stop is not read or saved again.
  expect(world.batchIds()).toEqual([["b1"], ["b2"]]);
  expect(await importOf(world)).toEqual({
    bookmark: { status: "completed", processedCount: 2 },
  });
});

it("turns the feed on with the last page of a stopped import", async () => {
  const world = await importing("follower", undefined, {
    "services.xSync.listFollowers": { profiles: [profile("fan")] },
  });

  await world.runUntil(world.work.runImport(), "save");

  expect(await importOf(world)).toEqual({
    follower: { status: "completed", processedCount: 1 },
  });
  const [settings] = await query<{ feeds: string[] }>(
    `select settings#>'{xIntegration,enabledSaveTypes}' as feeds
       from public.user_profiles where id = $1`,
    [world.userId],
  );
  expect(settings?.feeds).toEqual(["follower"]);
});

it("does not count an orderly stop as a failed start of a page", async () => {
  const state = { status: "running", processedCount: 5, resumeCount: 2 };
  const world = await importing("bookmark", state, {
    "services.xSync.listBookmarks": postPage(post("b1")),
  });

  for (let stops = 0; stops < 3; stops += 1) {
    await world.runUntil(world.work.runImport(true), "listBookmarks");
    expect(await importOf(world)).toEqual({ bookmark: state });
  }

  await world.logic.runImport(true);
  expect(await importOf(world)).toEqual({
    bookmark: { status: "completed", processedCount: 6 },
  });
});

it("ends the wait for a limit of X at a stop", async () => {
  const state = { status: "running", processedCount: 5, resumeCount: 1 };
  let limited = true;
  const world = await importing("bookmark", state, {
    "services.xSync.listBookmarks": () => {
      if (limited) {
        throw new XSyncApiError("Too Many Requests", 429, {
          retryAt: Date.now() + 10 * 60_000,
        });
      }
      return postPage(post("b1"));
    },
  });
  const reads = () => world.inputs("services.xSync.listBookmarks").length;

  const stop = new AbortController();
  const run = runBoundaryEffect(world.work.runImport(true), {
    signal: stop.signal,
  });
  await vi.waitFor(() => expect(reads()).toBe(1), { timeout: 5_000 });
  await new Promise((resolve) => setTimeout(resolve, 200));
  stop.abort();

  await expect(run).rejects.toMatchObject({ name: "RequestCancelledError" });
  expect(reads()).toBe(1);
  expect(await importOf(world)).toEqual({ bookmark: state });

  limited = false;
  await world.logic.runImport(true);
  expect(await importOf(world)).toEqual({
    bookmark: { status: "completed", processedCount: 6 },
  });
});

it("keeps the sign-in when a stop follows the new refresh token", async () => {
  const world = await createXSyncWorld({
    enabled: ["bookmark"],
    connection: {},
  });

  await world.runUntil(world.work.sweep(), "answer to services.xSync.refresh");

  // X no longer accepts refresh-1.
  expect((await world.connection())?.refreshToken).toBe("refresh-2");
});

it("records a likes listener that X made before a stop", async () => {
  const world = await createXSyncWorld({
    enabled: ["like"],
    connection: { paused_at: daysAgo(2), last_memex_active_at: daysAgo(1) },
  });

  await world.runUntil(world.work.sweep(), "answer to services.xSync.create");

  // X bills the listener, so its connection must not count as paused.
  expect(await world.connection()).toMatchObject({
    like_subscription_id: "subscription-1",
    paused_at: null,
  });
});

it("records a webhook that X made before a stop and uses it again", async () => {
  const world = await createXSyncWorld({
    hasOwnKeys: true,
    enabled: ["like"],
    connection: {},
  });
  const writes = () =>
    world
      .xWrites()
      .map(([name]) => name)
      .filter((name) => name !== "refreshAccessToken");

  await world.runUntil(
    world.work.sweep(),
    "answer to services.xSync.createWebhook",
  );
  expect((await world.connection())?.own_webhook_id).toBe("webhook-1");

  await world.logic.sweep({}, world.save);
  await world.manage({ action: "settings-changed" });
  expect(writes()).toEqual(["createWebhook", "createLikeSubscription"]);
  expect(await world.connection()).toMatchObject({
    own_webhook_id: "webhook-1",
    like_subscription_id: "subscription-1",
  });
});

function manageRequest(userId: string, fetch = globalThis.fetch) {
  const context = setupDatabaseDeps({
    services: createTestBackendServices(),
    fetch,
  });
  const apiUrl = "https://memex.example";
  return (action: "status" | "activity", signal?: AbortSignal) =>
    manageXSync(
      { action },
      {
        ...context,
        request: new Request(`${apiUrl}/manage-x-sync`, { signal }),
        userId,
        getApiUrl: () => apiUrl,
      },
    );
}

it("skips a disconnected status request and serves the next reader", async () => {
  const world = await createXSyncReader({ connection: {} });
  let reads = 0;
  const manage = manageRequest(world.userId, (input, init) => {
    reads += 1;
    return fetch(input, init);
  });

  await expect(manage("status", AbortSignal.abort())).rejects.toThrow(
    RequestCancelledError,
  );
  expect(reads).toBe(0);
  expect((await manage("status")).status).toMatchObject({
    connected: true,
    status: "connected",
    xUsername: (await world.connection())?.x_username,
  });
});

it("records activity even when the caller has disconnected", async () => {
  const world = await createXSyncReader({ connection: {} });
  const before = await world.connection();
  const manage = manageRequest(world.userId);

  await manage("activity", AbortSignal.abort());

  const after = await world.connection();
  expect(
    after && before && after.last_memex_active_at > before.last_memex_active_at,
  ).toBe(true);
});

it("finishes a claimed sweep when the status reader disconnects", async () => {
  const readingPosts = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const world = await createXSyncWorld({
    enabled: ["post"],
    connection: {},
    answers: {
      "services.xSync.listOwnPosts": async () => {
        readingPosts.resolve();
        await release.promise;
        return postPage(post("p1"));
      },
    },
  });
  const client = new AbortController();
  const responseReady = Promise.withResolvers<AbortSignal | null | undefined>();
  const releaseResponse = Promise.withResolvers<void>();
  const manage = manageRequest(world.userId, async (input, init) => {
    const response = await fetch(input, init);
    responseReady.resolve(init?.signal);
    await releaseResponse.promise;
    return response;
  });

  const sweep = world.logic.sweep({}, world.save);
  try {
    await readingPosts.promise;
    const claim = await world.connection();
    expect(claim).toMatchObject({
      status: "syncing",
      lease_expires_at: expect.any(String),
      posts_since_id: "100",
    });
    const reader = expect(manage("status", client.signal)).rejects.toThrow(
      RequestCancelledError,
    );
    const readSignal = await responseReady.promise;
    client.abort();
    await reader;
    expect(readSignal?.aborted).toBe(true);
    expect(await world.connection()).toEqual(claim);
  } finally {
    releaseResponse.resolve();
    release.resolve();
    await sweep;
  }

  expect(await world.library()).toEqual(["p1 post"]);
  expect(await world.connection()).toMatchObject({
    status: "connected",
    posts_since_id: xId("p1"),
    last_success_at: now(),
    lease_expires_at: null,
  });
});

it("gives the claimed connections of a stopped sweep back", async () => {
  const world = await createXSyncWorld({
    enabled: ["bookmark"],
    connection: {},
    answers: { "services.xSync.listBookmarks": postPage(post("b1")) },
  });
  const waiting = await createXSyncReader({
    enabled: ["bookmark"],
    connection: {},
  });

  await world.runUntil(world.work.sweep(), "listBookmarks");

  for (const reader of [world, waiting]) {
    expect(await reader.connection()).toMatchObject({
      status: "connected",
      lease_expires_at: null,
      last_daily_check_on: null,
      last_success_at: null,
    });
  }

  // The next start does the sync of the day.
  expect(await world.logic.sweep({}, world.save)).toMatchObject({
    processedUserCount: 2,
    failedUserCount: 0,
  });
});

it("reads the folders of new bookmarks after a stop", async () => {
  const world = await createXSyncWorld({
    enabled: ["bookmark"],
    connection: {},
    answers: { "services.xSync.listBookmarks": postPage(post("b1")) },
  });
  const folderReads = () =>
    world.inputs("services.xSync.listBookmarkFolders").length;

  await world.runUntil(world.work.sweep(), "listBookmarkFolders");
  expect(await world.library()).toEqual(["b1 bookmark"]);
  expect(folderReads()).toBe(1);

  // The bookmark is no longer new, and the weekly read is not due.
  await world.logic.sweep({}, world.save);
  expect(folderReads()).toBe(2);
  expect((await world.connection())?.last_folder_sync_at).toBe(now());
});

it("leaves a claim that another process took meanwhile", async () => {
  const world = await createXSyncWorld({
    enabled: ["bookmark"],
    connection: {},
  });
  const takeOver = () =>
    query(
      `update public.x_sync_connections
          set last_attempt_at = last_attempt_at + interval '11 minutes'
        where user_id = $1`,
      [world.userId],
    );
  world.answers["services.xSync.refreshAccessToken"] = async () => {
    await takeOver();
    return { accessToken: "access-2", refreshToken: "refresh-2" };
  };

  await world.runUntil(world.work.sweep(), "listBookmarks");

  expect(await world.connection()).toMatchObject({
    status: "syncing",
    last_daily_check_on: expect.anything(),
  });
});

it("resumes a paused connection again when a stop cut the first time", async () => {
  const pausedAt = daysAgo(2);
  const world = await createXSyncWorld({
    enabled: ["like"],
    connection: { paused_at: pausedAt, last_memex_active_at: daysAgo(1) },
    answers: { "services.xSync.listLikedPosts": postPage(post("l1")) },
  });

  await world.runUntil(world.work.sweep(), "listLikedPosts");

  expect(await world.connection()).toMatchObject({
    status: "connected",
    paused_at: pausedAt,
    like_subscription_id: null,
  });

  await world.logic.sweep({}, world.save);

  // The likes of the pause are read, and the listener takes over.
  expect(await world.library()).toEqual(["l1 like"]);
  expect(await world.connection()).toMatchObject({
    paused_at: null,
    like_subscription_id: "subscription-1",
  });
});

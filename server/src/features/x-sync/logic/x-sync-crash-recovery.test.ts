import { X_OWN_KEY_SAVE_USAGE_MICROS } from "@app/common/features/usage-pricing/types";
import { expect, it } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import {
  createXSyncWorld,
  OWN_KEYS,
  post,
  postPage,
  query,
  setupXSyncTests,
  xId,
} from "../utils/test-x-sync-world";

setupXSyncTests(createTestBackend);

const balance = async (userId: string) =>
  (
    await query<{ credits: number }>(
      `select (entitlements->>'usageBalancePaygMicros')::float8 as credits
       from public.user_profiles where id = $1`,
      [userId],
    )
  )[0]?.credits;

const memberships = (userId: string) =>
  query<{
    external_id: string;
    content_id: string;
    entry_id: string;
    tag_id: string;
  }>(
    `select content.external_id, entry.content_id, entry.id as entry_id, link.tag_id
       from public.user_content_entities entry
       join public.content_entities content on content.id = entry.content_id
       join public.user_content_entity_tags link on link.user_library_id = entry.id
      where entry.user_id = $1 order by content.external_id`,
    [userId],
  );

it("replays a saved X page after a crash before its cursor write", async () => {
  const credits = 10 * X_OWN_KEY_SAVE_USAGE_MICROS;
  const bookmark = {
    status: "running" as const,
    paginationToken: "current",
    processedCount: 1,
  };
  const path = "services.xSync.listBookmarks";
  const page = { ...postPage(post("b2")), nextToken: "next" };
  const first = await createXSyncWorld({
    hasOwnKeys: true,
    balanceMicros: credits,
    connection: { auth_mode: "own_keys", import_state: { bookmark } },
    answers: { [path]: page },
    crashBeforeRequest: '{"import_state"',
  });

  // An orderly stop lets the cursor write finish. A crash loses that write.
  await expect(first.logic.runImport()).rejects.toThrow(
    "The X sync process has ended",
  );
  expect((await first.connection())?.import_state).toEqual({ bookmark });
  const saved = await memberships(first.userId);
  expect(saved).toMatchObject([{ external_id: xId("b2") }]);
  expect(await first.library()).toEqual(["b2 bookmark"]);
  expect(await balance(first.userId)).toBe(
    credits - X_OWN_KEY_SAVE_USAGE_MICROS,
  );

  const afterReplay = async () => ({
    state: (await first.connection())?.import_state,
    memberships: await memberships(first.userId),
    credits: await balance(first.userId),
  });
  let replay: Awaited<ReturnType<typeof afterReplay>> | undefined;
  const restart = await createXSyncWorld({
    connection: {},
    balanceMicros: credits,
    answers: {
      [path]: async ({ paginationToken }: { paginationToken: string }) => {
        if (paginationToken === "current") return page;
        replay = await afterReplay();
        return postPage(post("b3"));
      },
    },
  });
  const other = await restart.connection();
  await runBoundaryEffect(
    restart.syncLogic.runImport(
      { userId: first.userId, resumed: true },
      restart.save,
    ),
  );

  expect(replay).toEqual({
    state: {
      bookmark: { ...bookmark, paginationToken: "next", processedCount: 2 },
    },
    memberships: saved,
    credits: credits - X_OWN_KEY_SAVE_USAGE_MICROS,
  });
  const account = {
    xUserId: first.xUserId,
    auth: { kind: "oauth1", ...OWN_KEYS },
  };
  expect(first.inputs(path)).toMatchObject([
    { ...account, paginationToken: "current" },
  ]);
  expect(restart.inputs(path)).toMatchObject([
    { ...account, paginationToken: "current" },
    { ...account, paginationToken: "next" },
  ]);
  expect(restart.batchIds()).toEqual([["b2"], ["b3"]]);
  expect((await first.connection())?.import_state).toEqual({
    bookmark: { status: "completed", processedCount: 3 },
  });
  expect(await first.library()).toEqual(["b2 bookmark", "b3 bookmark"]);
  expect(await balance(first.userId)).toBe(
    credits - 2 * X_OWN_KEY_SAVE_USAGE_MICROS,
  );
  expect(await restart.connection()).toEqual(other);
  expect(await restart.library()).toEqual([]);
  expect(await balance(restart.userId)).toBe(credits);
});

it("replays own posts on the next eligible sweep after losing the progress write", async () => {
  const credits = 10 * X_OWN_KEY_SAVE_USAGE_MICROS;
  const path = "services.xSync.listOwnPosts";
  const page = postPage(post("p1"));
  const first = await createXSyncWorld({
    enabled: ["post"],
    hasOwnKeys: true,
    balanceMicros: credits,
    connection: { auth_mode: "own_keys", refreshToken: null },
    answers: { [path]: page },
    crashBeforeRequest: '"posts_since_id":',
  });
  const read = {
    auth: { kind: "oauth1", ...OWN_KEYS },
    xUserId: first.xUserId,
    sinceId: "100",
  };

  expect(await first.logic.sweep({}, first.save)).toMatchObject({
    failedUserCount: 1,
    processedUserCount: 0,
  });
  expect(first.inputs(path)).toMatchObject([read]);
  expect(await first.connection()).toMatchObject({
    status: "syncing",
    posts_since_id: read.sinceId,
    last_success_at: null,
    lease_expires_at: expect.any(String),
  });
  const saved = await memberships(first.userId);
  expect(saved).toMatchObject([{ external_id: xId("p1") }]);
  expect(await balance(first.userId)).toBe(
    credits - X_OWN_KEY_SAVE_USAGE_MICROS,
  );

  const restart = await createXSyncWorld({
    enabled: ["post"],
    balanceMicros: credits,
    connection: { posts_since_id: "200" },
    answers: {
      [path]: ({ xUserId }: { xUserId: string }) =>
        xUserId === first.xUserId ? page : postPage(),
    },
  });
  // The claim records the UTC day before X returns the page.
  await query(
    "update public.x_sync_connections set lease_expires_at = now() - interval '1 minute' where user_id = $1",
    [first.userId],
  );
  expect(await restart.logic.sweep({}, restart.save)).toMatchObject({
    processedUserCount: 1,
    failedUserCount: 0,
  });
  const otherRead = {
    auth: { kind: "oauth2", accessToken: "access-2" },
    xUserId: restart.xUserId,
    sinceId: "200",
  };
  expect(restart.inputs(path)).toMatchObject([otherRead]);
  const other = await restart.connection();
  expect(other).toMatchObject({
    status: "connected",
    refreshToken: "refresh-2",
  });

  await query(
    "update public.x_sync_connections set last_daily_check_on = (now() at time zone 'utc')::date - 1 where user_id = $1",
    [first.userId],
  );
  expect(await restart.logic.sweep({}, restart.save)).toMatchObject({
    processedUserCount: 1,
    failedUserCount: 0,
  });
  expect(restart.inputs(path)).toMatchObject([otherRead, read]);
  expect(restart.inputs("services.xSync.refreshAccessToken")).toEqual([
    "refresh-1",
  ]);
  expect(restart.batchIds()).toEqual([["p1"]]);
  expect(await first.connection()).toMatchObject({
    status: "connected",
    posts_since_id: xId("p1"),
    lease_expires_at: null,
    refreshToken: null,
  });
  expect(await memberships(first.userId)).toEqual(saved);
  expect(await first.library()).toEqual(["p1 post"]);
  expect(await balance(first.userId)).toBe(
    credits - X_OWN_KEY_SAVE_USAGE_MICROS,
  );
  expect(await restart.connection()).toEqual(other);
  expect(await restart.library()).toEqual([]);
  expect(await balance(restart.userId)).toBe(credits);
});

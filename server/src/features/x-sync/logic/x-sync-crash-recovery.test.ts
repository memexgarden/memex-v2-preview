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

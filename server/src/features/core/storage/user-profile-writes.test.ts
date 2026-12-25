import { Effect } from "effect";
import { createClient } from "@supabase/supabase-js";
import { expect, it, onTestFinished } from "vitest";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import { updateSafeSettings } from "../../agent-actions/utils/settings-actions";
import { enableFeed } from "../../x-sync/utils/x-feed-settings";
import type { FunctionHandlerDeps } from "../handlers/types";
import { createTestBackend } from "../tests/api";

it("forgets the cached user when only the first of two writes is stored", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const account = await backend.createUser();
  const other = await backend.createUser();
  const handle = `taken-${crypto.randomUUID().slice(0, 8)}`;
  await backend.db.query(
    `insert into public.user_public_profiles (user_id, memex_handle)
     values ($1, $2)
     on conflict (user_id) do update set memex_handle = excluded.memex_handle`,
    [other.id, handle],
  );

  const { baseUrl, serviceRoleKey } = backend.stack;
  const gateway = withMemexApiRequests(fetch, [baseUrl]);
  const users: UsersStorage = new UsersStorage({
    storage: createClient<CommonDatabase>(baseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input, init) => {
          // Another reader caches the user before the database has the write.
          if (init?.method === "PATCH") await users.getUser(account.id);
          return gateway(input, init);
        },
      },
    }),
  });

  await expect(
    users.updateUser(account.id, { betaChannel: true, memexHandle: handle }),
  ).rejects.toMatchObject({ code: "23505" });

  const { rows } = await backend.db.query(
    `select beta_channel, memex_handle
       from public.user_profiles
       left join public.user_public_profiles on user_id = id
      where id = $1`,
    [account.id],
  );
  expect(rows).toEqual([{ beta_channel: true, memex_handle: null }]);
  expect(await users.getUser(account.id)).toMatchObject({ betaChannel: true });
});

/** Settings writes that all read the profile before the first one stores. */
async function setupParallelSettings(writers: number) {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const { id: userId } = await backend.createUser();
  // A new user has some X feeds on.
  await backend.db.query(
    `update public.user_profiles
        set settings = '{"xIntegration": {"enabledSaveTypes": []}}'
      where id = $1`,
    [userId],
  );
  const { baseUrl, serviceRoleKey } = backend.stack;
  const gateway = withMemexApiRequests(fetch, [baseUrl]);
  const allRead = Promise.withResolvers<void>();
  let waiting = 0;
  const users = new UsersStorage({
    storage: createClient<CommonDatabase>(baseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input, init) => {
          if (init?.method === "PATCH") {
            waiting += 1;
            if (waiting === writers) allRead.resolve();
            await allRead.promise;
          }
          return gateway(input, init);
        },
      },
    }),
  });
  const deps = { userId, storage: { user: users } } as FunctionHandlerDeps;
  return {
    userId,
    deps,
    readStoredSettings: async () => {
      const { rows } = await backend.db.query<{
        feeds: string[];
        blocklist: string[];
      }>(
        `select settings->'xIntegration'->'enabledSaveTypes' as feeds,
                settings->'shortcutsBinding'->'blocklist' as blocklist
           from public.user_profiles where id = $1`,
        [userId],
      );
      return rows[0];
    },
  };
}

it("keeps both X feeds that are turned on at the same time", async () => {
  const { userId, deps, readStoredSettings } = await setupParallelSettings(2);

  await Promise.all([
    Effect.runPromise(enableFeed(deps, userId, "like")),
    Effect.runPromise(enableFeed(deps, userId, "bookmark")),
  ]);

  const { feeds } = await readStoredSettings();
  expect(feeds.toSorted()).toEqual(["bookmark", "like"]);
});

it("keeps an X feed that is turned on while an agent changes another setting", async () => {
  const { userId, deps, readStoredSettings } = await setupParallelSettings(2);

  await Promise.all([
    Effect.runPromise(enableFeed(deps, userId, "like")),
    Effect.runPromise(
      updateSafeSettings(
        {
          updates: [{ path: "shortcuts.blocklist", value: ["example.com"] }],
        },
        deps,
      ),
    ),
  ]);

  expect(await readStoredSettings()).toEqual({
    feeds: ["like"],
    blocklist: ["example.com"],
  });
});

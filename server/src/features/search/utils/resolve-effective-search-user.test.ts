/** Which library the preview of an X bot dashboard may search. */
import { Effect } from "effect";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import {
  createTestTwitterBot,
  createXAccount,
  deleteXBotAccounts,
} from "../../twitter-bot/utils/test-twitter-bot-backend";
import { resolveEffectiveSearchUser } from "./resolve-effective-search-user";

type SearchDeps = Parameters<typeof resolveEffectiveSearchUser>[0]["deps"];

let backend: TestBackend;
const xAccount = createXAccount();

beforeAll(async () => {
  backend = await createTestBackend();
});

afterAll(async () => {
  await backend.db.query(
    `delete from public.content_entities
      where type = 'twitterProfile' and external_id = $1`,
    [xAccount.handle],
  );
  await deleteXBotAccounts(backend, [xAccount.id]);
  await backend.close();
});

function createSearch(callerId: string) {
  const { services, storage, workflows } = createTestTwitterBot(backend);
  const deps = {
    ...workflows,
    services,
    storage,
    userId: callerId,
    getApiUrl: () => backend.stack.apiUrl,
  } as unknown as SearchDeps;
  return {
    workflows,
    preview: (twitterBotDashboardTid: string) =>
      Effect.runPromise(
        resolveEffectiveSearchUser({ deps, twitterBotDashboardTid }),
      ),
  };
}

it("previews only the library of an X bot account that nobody claimed", async () => {
  const caller = await backend.createUser();
  const { preview, workflows } = createSearch(caller.id);
  const placeholder = await Effect.runPromise(
    workflows.twitterBotWorkflow.getOrCreateUser({
      twitterUserId: xAccount.id,
      twitterHandle: xAccount.handle,
    }),
  );
  const noLibrary = { effectiveUserId: null, isTwitterBotPreview: false };

  expect(await preview(createXAccount().handle)).toEqual(noLibrary);
  for (const tid of [`@${xAccount.handle.toUpperCase()}`, xAccount.handle]) {
    expect(await preview(tid)).toEqual({
      effectiveUserId: placeholder.id,
      isTwitterBotPreview: true,
      twitterHandle: xAccount.handle,
    });
  }
  const { rows } = await backend.db.query<{ handle: string }>(
    `select metadata->>'author_handle' as handle from public.content_entities
      where type = 'twitterProfile' and external_id = $1`,
    [xAccount.handle],
  );
  expect(rows).toEqual([{ handle: xAccount.handle }]);

  await backend.db.query(
    `update public.user_profiles
        set is_twitter_bot_placeholder = false, email = $2 where id = $1`,
    [placeholder.id, `${xAccount.handle}@example.com`],
  );
  expect(await preview(xAccount.handle)).toEqual(noLibrary);
});

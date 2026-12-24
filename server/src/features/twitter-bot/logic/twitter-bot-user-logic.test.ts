/** The accounts that the X bot makes, on the isolated backend. */
import { Effect } from "effect";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import {
  createTestTwitterBot,
  createXAccount,
  deleteXBotAccounts,
  readXBotAccounts,
} from "../utils/test-twitter-bot-backend";

let backend: TestBackend;
const xUserIds: string[] = [];

beforeAll(async () => {
  backend = await createTestBackend();
});

afterAll(async () => {
  await deleteXBotAccounts(backend, xUserIds);
  await backend.close();
});

function createAuthor() {
  const { id, handle } = createXAccount();
  xUserIds.push(id);
  return { twitterUserId: id, twitterHandle: handle };
}

function getOrCreate(author: ReturnType<typeof createAuthor>) {
  const { twitterBotWorkflow } = createTestTwitterBot(backend).workflows;
  return Effect.runPromise(twitterBotWorkflow.getOrCreateUser(author));
}

it("gives a started account its X identity, also when the caller stops", async () => {
  const author = createAuthor();
  const caller = new AbortController();
  const { twitterBotWorkflow } = createTestTwitterBot({
    stack: backend.stack,
    fetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "POST" && request.url.endsWith("/admin/users")) {
        caller.abort();
      }
      return fetch(request);
    },
  }).workflows;

  await expect(
    Effect.runPromise(twitterBotWorkflow.getOrCreateUser(author), {
      signal: caller.signal,
    }),
  ).rejects.toThrow();

  const [account, ...others] = await readXBotAccounts(
    backend,
    author.twitterUserId,
  );
  expect(others).toEqual([]);
  expect(account).toMatchObject({
    handle: author.twitterHandle,
    placeholder: true,
  });
  expect(await getOrCreate(author)).toMatchObject({ id: account!.id });
});

it("updates the changed handle of a known X account and never adopts by handle", async () => {
  const author = createAuthor();
  const { id } = await getOrCreate(author);

  const renamed = { ...author, twitterHandle: createXAccount().handle };
  expect(await getOrCreate(renamed)).toMatchObject({ id });
  const stranger = {
    ...createAuthor(),
    twitterHandle: renamed.twitterHandle,
  };
  await getOrCreate(stranger);

  expect(await readXBotAccounts(backend, author.twitterUserId)).toEqual([
    { id, handle: renamed.twitterHandle, placeholder: true },
  ]);
  const [other] = await readXBotAccounts(backend, stranger.twitterUserId);
  expect(other!.id).not.toBe(id);
});

async function takeProfileOut(xUserId: string) {
  const { rows } = await backend.db.query<{ profile: object }>(
    `delete from public.user_profiles where twitter_user_id = $1
     returning to_jsonb(user_profiles) as profile`,
    [xUserId],
  );
  return () =>
    backend.db.query(
      `insert into public.user_profiles
       select * from jsonb_populate_record(null::public.user_profiles, $1)`,
      [rows[0]!.profile],
    );
}

/** The profile row is gone from the first read of the finished account on. */
function createWithLateProfile(options: {
  onRead: (read: number, putBack: () => Promise<unknown>) => unknown;
  signal?: AbortSignal;
}) {
  const author = createAuthor();
  let hasIdentity = false;
  let reads = 0;
  let putBack = async (): Promise<unknown> => undefined;
  const { twitterBotWorkflow } = createTestTwitterBot({
    stack: backend.stack,
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const isProfile = request.url.includes("/user_profiles?");
      if (isProfile && request.method === "PATCH") {
        const update = await request.clone().text();
        hasIdentity ||= update.includes(author.twitterUserId);
      }
      if (isProfile && request.method === "GET" && hasIdentity) {
        reads += 1;
        if (reads === 1) putBack = await takeProfileOut(author.twitterUserId);
        await options.onRead(reads, putBack);
      }
      return fetch(request);
    },
  }).workflows;
  const result = Effect.runPromise(twitterBotWorkflow.getOrCreateUser(author), {
    signal: options.signal,
  });
  return { author, result, reads: () => reads, putBack: () => putBack() };
}

it("waits until the profile of the new account is visible", async () => {
  const { author, result, reads } = createWithLateProfile({
    onRead: (read, putBack) => (read === 3 ? putBack() : undefined),
  });

  const { id } = await result;
  expect(reads()).toBe(3);
  expect(await readXBotAccounts(backend, author.twitterUserId)).toMatchObject([
    { id },
  ]);
});

it("stops the wait for the profile when its caller stops", async () => {
  const caller = new AbortController();
  const { result, reads, putBack } = createWithLateProfile({
    onRead: (read) => (read === 2 ? caller.abort() : undefined),
    signal: caller.signal,
  });

  await expect(result).rejects.toThrow();
  await putBack();
  expect(reads()).toBe(2);
});

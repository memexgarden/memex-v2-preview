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

/** `isVisible` decides for each read of the new account if its row is there. */
function createWithProfileReads(
  isVisible: (read: number) => boolean,
  signal?: AbortSignal,
) {
  const author = createAuthor();
  let identityStored = false;
  let reads = 0;
  const { twitterBotWorkflow } = createTestTwitterBot({
    stack: backend.stack,
    fetch: async (input, init) => {
      const request = new Request(input, init);
      if (new URL(request.url).pathname.endsWith("/user_profiles")) {
        if (request.method === "PATCH") {
          const update = await request.clone().text();
          identityStored ||= update.includes(author.twitterUserId);
        } else if (request.method === "GET" && identityStored) {
          reads += 1;
          if (!isVisible(reads)) return Response.json([]);
        }
      }
      return fetch(request);
    },
  }).workflows;
  const result = Effect.runPromise(twitterBotWorkflow.getOrCreateUser(author), {
    signal,
  });
  return { author, result, reads: () => reads };
}

it("waits until the profile of the new account is visible", async () => {
  const { author, result, reads } = createWithProfileReads((read) => read > 2);

  expect(await result).toMatchObject({ twitterHandle: author.twitterHandle });
  expect(reads()).toBe(3);
});

it("stops the wait for the profile when its caller stops", async () => {
  const caller = new AbortController();
  const { author, result, reads } = createWithProfileReads((read) => {
    if (read === 2) caller.abort();
    return false;
  }, caller.signal);

  await expect(result).rejects.toThrow();
  expect(reads()).toBe(2);
  expect(await readXBotAccounts(backend, author.twitterUserId)).toMatchObject([
    { handle: author.twitterHandle, placeholder: true },
  ]);
});

// @vitest-environment happy-dom
import { locks } from "node:worker_threads";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LOCAL_LANDING_DEMO_OWNER_USER_ID } from "@app/common/features/demo-mode/types";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import { attachMemexAuthClient } from "../utils/data-client-auth";
import { createInstanceAuthRequest } from "../utils/instance-api";
import { AuthService } from "./auth-service";
import { MemexAuthClientService } from "./memex-auth-client-service";

const STORAGE_KEY = "session";
const LIMIT_MS = 10_000;
// The auth server signs a refresh token as "<token>.<signature>". The proof of
// an imported guest session has 12 characters and no signature.
const SIGNED_TOKEN = "c2Vzc2lvbg.c2lnbmF0dXJl";
const GUEST_PROOF = "a1b2c3d4e5f6";

const base64Url = (value: object) =>
  btoa(JSON.stringify(value)).replace(/=+$/, "");

function authSession({
  refreshToken = SIGNED_TOKEN,
  lifetimeSeconds = 3600,
  isAnonymous = false,
} = {}) {
  const expiresAt = Math.floor(Date.now() / 1000) + lifetimeSeconds;
  return {
    access_token: `${base64Url({ alg: "ES256" })}.${base64Url({ exp: expiresAt, session_id: crypto.randomUUID() })}.signature`,
    refresh_token: refreshToken,
    expires_at: expiresAt,
    expires_in: lifetimeSeconds,
    token_type: "bearer",
    user: { id: LOCAL_LANDING_DEMO_OWNER_USER_ID, is_anonymous: isAnonymous },
  };
}

const store = (session: object) =>
  localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
const stored = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");

/** The auth client of one tab. Only the network of the tab is a double. */
function openTab(answer: typeof fetch) {
  const requested = Promise.withResolvers<void>();
  const fetchRequest = vi.fn<typeof fetch>((...args) => {
    requested.resolve();
    return answer(...args);
  });
  const deps = {
    db: {} as CommonDataClient,
    getApiUrl: () => "http://127.0.0.1:54321",
    getPublishableKey: () => "key",
    fetch: fetchRequest,
  };
  const client = new MemexAuthClientService({
    request: createInstanceAuthRequest(deps),
    storageKey: STORAGE_KEY,
    storage: localStorage,
    detectSessionInUrl: false,
    lock: locks,
    observeStorage: () => () => undefined,
    reportError: vi.fn(),
  });
  attachMemexAuthClient(deps.db, client);
  return {
    client,
    service: new AuthService(deps),
    fetchRequest,
    requested: requested.promise,
  };
}

/** A connection that stays open without an answer until the client cuts it. */
const noAnswer: typeof fetch = (_input, init) =>
  new Promise((_resolve, reject) =>
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
  );

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => void vi.useRealTimers());

type Tab = ReturnType<typeof openTab>;

/** The headers arrive, but the body never ends. */
const stalledBody: typeof fetch = async () =>
  new Response(new ReadableStream());

const noAccount: typeof fetch = async (input, init) =>
  String(input).includes("/user")
    ? noAnswer(input, init)
    : Response.json(authSession());

it.each([
  {
    name: "refresh with a stalled body",
    session: { lifetimeSeconds: 0 },
    answer: stalledBody,
    start: ({ client }: Tab) => client.getSession(),
  },
  {
    name: "account read of a password sign-in",
    session: {},
    answer: noAccount,
    start: ({ service }: Tab) =>
      service.signInWithPasswordOrChallenge("a@memex.garden", "password"),
  },
  {
    name: "refresh",
    session: { lifetimeSeconds: 0 },
    start: ({ client }: Tab) => client.getSession(),
  },
  {
    name: "sign-out",
    session: {},
    start: ({ client }: Tab) => client.signOut(),
  },
  {
    name: "password sign-in",
    session: {},
    start: ({ service }: Tab) =>
      service.authWithEmailAndPassword("a@memex.garden", "password", "login"),
  },
  {
    name: "password sign-in with a possible second factor",
    session: {},
    start: ({ service }: Tab) =>
      service.signInWithPasswordOrChallenge("a@memex.garden", "password"),
  },
])(
  "lets another tab sign in after a $name without an answer",
  async ({ session, start, answer = noAnswer }) => {
    const before = authSession(session);
    store(before);
    const waiting = openTab(answer);
    const cut = start(waiting).then(
      () => "answered",
      (error: Error) => error.name,
    );
    await waiting.requested;
    const next = authSession();
    const other = openTab(async () => Response.json(next));
    const signIn = other.client.signIn("token?grant_type=password", {}, true);
    await vi.advanceTimersByTimeAsync(LIMIT_MS - 1);
    expect(other.fetchRequest).not.toHaveBeenCalled();
    expect(stored()).toEqual(before);

    await vi.advanceTimersByTimeAsync(1);
    expect(await cut).toBe("AuthOperationTimeoutError");
    expect(waiting.fetchRequest.mock.lastCall?.[1]?.signal?.aborted).toBe(true);
    expect((await signIn).session).toEqual(next);
    expect(stored()).toEqual(next);
  },
);

it("keeps the session of a cut refresh and refreshes it with the same token", async () => {
  const before = authSession({ lifetimeSeconds: 0 });
  store(before);
  const next = authSession();
  let answer = noAnswer;
  const { client, fetchRequest, requested } = openTab((...args) =>
    answer(...args),
  );
  const cut = expect(client.getSession()).rejects.toThrow("timed out");
  await requested;
  await vi.advanceTimersByTimeAsync(LIMIT_MS);
  await cut;
  expect(stored()).toEqual(before);

  answer = async () => Response.json(next);
  expect(await client.getSession()).toEqual(next);
  expect(
    fetchRequest.mock.calls.map(([, init]) => JSON.parse(String(init?.body))),
  ).toEqual([{ refresh_token: SIGNED_TOKEN }, { refresh_token: SIGNED_TOKEN }]);
});

it("keeps the tokens of a finished sign-in while the account read is slow", async () => {
  const next = authSession();
  const answer = Promise.withResolvers<Response>();
  const { client, requested } = openTab(() => answer.promise);
  const session = client.restoreSession(next);
  await requested;
  await vi.advanceTimersByTimeAsync(LIMIT_MS * 6);

  answer.resolve(Response.json(next.user));
  expect((await session).refresh_token).toBe(SIGNED_TOKEN);
  expect(stored().access_token).toBe(next.access_token);
});

it("waits for the only answer to the proof of an old guest session", async () => {
  store(
    authSession({
      refreshToken: GUEST_PROOF,
      lifetimeSeconds: 0,
      isAnonymous: true,
    }),
  );
  const next = authSession({ isAnonymous: true });
  const answer = Promise.withResolvers<Response>();
  const { client, requested } = openTab(() => answer.promise);
  const session = client.getSession();
  await requested;
  await vi.advanceTimersByTimeAsync(LIMIT_MS * 6);

  answer.resolve(Response.json(next));
  expect(await session).toEqual(next);
  expect(stored()).toEqual(next);
});

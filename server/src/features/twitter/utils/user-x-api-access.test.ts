import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createEmptyXDeveloperCredentials } from "@app/common/features/core/utils/social-media/x-developer-credentials";
import { createXOwnKeysRequests } from "../../core/live/create-social-services";
import { isCredentialsFailure } from "../../x-sync/utils/x-sync-credentials-error";
import { verifyXOwnKeys } from "./user-x-api-access";

const account = { id: "1234567890", username: "example_account" };

/** X, which can leave a request to one of its paths without an answer. */
function openX() {
  const requests: string[] = [];
  const signals: Array<AbortSignal | null | undefined> = [];
  const unfinished = new Set<string>();
  const silent = new Set<string>();
  const answer: typeof fetch = (input, init) => {
    const { pathname } = new URL(String(input));
    requests.push(pathname);
    signals.push(init?.signal);
    if (unfinished.has(pathname)) {
      return Promise.resolve(new Response(new ReadableStream()));
    }
    if (silent.has(pathname)) {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(init.signal!.reason),
        );
      });
    }
    return Promise.resolve(
      Response.json(
        pathname === "/oauth2/token"
          ? { token_type: "bearer", access_token: "app-token" }
          : { data: account },
      ),
    );
  };
  return { requests, signals, silent, unfinished, answer };
}

function verify(x: ReturnType<typeof openX>, apiKey: string) {
  const credentials = {
    ...createEmptyXDeveloperCredentials(),
    apiKey,
    apiKeySecret: "secret",
    accessToken: "token",
    accessTokenSecret: "token-secret",
  };
  return verifyXOwnKeys(credentials, createXOwnKeysRequests(), x.answer);
}

async function outcomeAfterOneMinute(work: Promise<unknown>) {
  let outcome: unknown = "still waiting";
  void work.then(
    (value) => (outcome = value),
    (error: unknown) => (outcome = error),
  );
  await vi.advanceTimersByTimeAsync(60_000);
  return outcome;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it.each(["/oauth2/token", "/2/users/me"])(
  "gives up on a silent %s, and the next check of the same keys works",
  async (path) => {
    const x = openX();
    x.silent.add(path);

    const failure = await outcomeAfterOneMinute(verify(x, `key of ${path}`));
    expect(failure).toEqual(new Error("X did not answer in time"));
    expect(isCredentialsFailure(failure)).toBe(false);

    x.silent.clear();
    expect(await outcomeAfterOneMinute(verify(x, `key of ${path}`))).toEqual({
      xUserId: account.id,
      username: account.username,
    });
  },
);

it("aborts a request whose answer stops before its end", async () => {
  const x = openX();
  x.unfinished.add("/oauth2/token");

  expect(await outcomeAfterOneMinute(verify(x, "unfinished"))).toEqual(
    new Error("X did not answer in time"),
  );
  expect(x.signals.map((signal) => signal?.aborted)).toEqual([true]);
});

it("asks X for one app token when the same keys are checked together", async () => {
  const x = openX();

  await Promise.all([verify(x, "shared key"), verify(x, "shared key")]);

  expect(x.requests.toSorted()).toEqual([
    "/2/users/me",
    "/2/users/me",
    "/oauth2/token",
  ]);
});

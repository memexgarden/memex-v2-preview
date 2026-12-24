import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createEmptyXDeveloperCredentials } from "@app/common/features/core/utils/social-media/x-developer-credentials";
import { isCredentialsFailure } from "../../x-sync/utils/x-sync-credentials-error";
import { XOwnKeysService } from "../services/x-own-keys-service";
import { verifyXOwnKeys } from "./user-x-api-access";

const account = { id: "11348282", username: "NASA" };

/** X, which can leave a request to one of its paths without an answer. */
function openX() {
  const requests: string[] = [];
  const silent = new Set<string>();
  const answer: typeof fetch = (input, init) => {
    const { pathname } = new URL(String(input));
    requests.push(pathname);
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
  return { requests, silent, answer };
}

function verify(x: ReturnType<typeof openX>, apiKey: string) {
  const credentials = {
    ...createEmptyXDeveloperCredentials(),
    apiKey,
    apiKeySecret: "secret",
    accessToken: "token",
    accessTokenSecret: "token-secret",
  };
  return verifyXOwnKeys(credentials, new XOwnKeysService(), x.answer);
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

it("asks X for one app token when the same keys are checked together", async () => {
  const x = openX();

  await Promise.all([verify(x, "shared key"), verify(x, "shared key")]);

  expect(x.requests.toSorted()).toEqual([
    "/2/users/me",
    "/2/users/me",
    "/oauth2/token",
  ]);
});

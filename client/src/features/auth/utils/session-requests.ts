import { Effect } from "effect";
import type { MemexAuthUser } from "../types";
import {
  InstanceAuthRequestError,
  type createInstanceAuthRequest,
} from "./instance-api";
import { readUser } from "./memex-auth-response";
import { withAuthTimeoutEffect } from "./with-auth-timeout";

type InstanceAuthRequest = ReturnType<typeof createInstanceAuthRequest>;
type RequestOptions = NonNullable<Parameters<InstanceAuthRequest>[1]>;

export const PASSWORD_SIGN_IN_PATH = "token?grant_type=password";

/**
 * The time limit frees the session lock, which stops the sign-in of all tabs.
 * Use it only for a request that the auth server can answer again. A request
 * that uses up a credential has no limit: when it is cut, the server can have
 * accepted the credential while this browser has no session.
 */
function requestRepeatable({
  request,
  path,
  options,
  description,
}: {
  request: InstanceAuthRequest;
  path: string;
  options: RequestOptions;
  description: string;
}): Effect.Effect<unknown, unknown> {
  return withAuthTimeoutEffect(
    Effect.tryPromise({
      try: (signal) => request(path, { ...options, signal }),
      catch: (error) => error,
    }),
    description,
  );
}

export function requestPasswordSignIn(
  request: InstanceAuthRequest,
  options: RequestOptions,
): Effect.Effect<unknown, unknown> {
  return requestRepeatable({
    request,
    path: PASSWORD_SIGN_IN_PATH,
    options,
    description: "Password sign-in",
  });
}

export function requestRefresh(
  request: InstanceAuthRequest,
  refreshToken: string,
): Effect.Effect<unknown, unknown> {
  const path = "token?grant_type=refresh_token";
  const options = {
    body: { refresh_token: refreshToken },
    legacyClientHeaders: true,
  };
  // The server returns a signed token unchanged. The unsigned proof of an old
  // guest session works once, and a guest without the answer loses the account.
  return refreshToken.includes(".")
    ? requestRepeatable({
        request,
        path,
        options,
        description: "Auth session refresh",
      })
    : Effect.tryPromise({
        try: () => request(path, options),
        catch: (error) => error,
      });
}

const readAccount = (result: unknown) =>
  Effect.try({ try: () => readUser(result), catch: (error) => error });

export function requestUser(
  request: InstanceAuthRequest,
  accessToken: string,
): Effect.Effect<MemexAuthUser, unknown> {
  return requestRepeatable({
    request,
    path: "user",
    options: { accessToken, legacyClientHeaders: true },
    description: "Auth user lookup",
  }).pipe(Effect.flatMap(readAccount));
}

/**
 * Has no time limit: a second factor, a sign-in link or a browser sign-in is
 * already used up, and only this browser holds the tokens it gave.
 */
export function requestUserOfNewSession(
  request: InstanceAuthRequest,
  accessToken: string,
): Effect.Effect<MemexAuthUser, unknown> {
  return Effect.tryPromise({
    try: () => request("user", { accessToken, legacyClientHeaders: true }),
    catch: (error) => error,
  }).pipe(Effect.flatMap(readAccount));
}

export function requestSignOut(
  request: InstanceAuthRequest,
  accessToken: string,
): Effect.Effect<void, unknown> {
  return requestRepeatable({
    request,
    path: "logout?scope=local",
    options: { method: "POST", accessToken, legacyClientHeaders: true },
    description: "Sign-out",
  }).pipe(
    // A missing or already-revoked server session can be removed locally.
    Effect.catch((error) =>
      error instanceof InstanceAuthRequestError &&
      [401, 403, 404].includes(error.status)
        ? Effect.void
        : Effect.fail(error),
    ),
    Effect.asVoid,
  );
}

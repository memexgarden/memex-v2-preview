import crypto from "node:crypto";
import { Effect } from "effect";
import { buildOAuth1AuthorizationHeader } from "../../core/utils/oauth1-authorization-header";
import {
  XOwnKeysUnavailableError,
  type XOwnKeys,
  type XOwnKeysServiceInterface,
} from "../types";

const X_API_BASE_URL = "https://api.x.com";
const REQUEST_TIMEOUT_MS = 15_000;

/**
 * One request to X. When X is silent, the failure says nothing about the keys,
 * so it is not an `XOwnKeysUnavailableError`, which would turn X sync off.
 */
function requestX<Payload>(send: (signal: AbortSignal) => Promise<Response>) {
  return Effect.tryPromise({
    try: async (signal) => {
      const response = await send(signal);
      const payload = await (response.json() as Promise<Payload>).catch(
        () => null,
      );
      return { response, payload };
    },
    catch: (error) => error,
  }).pipe(
    Effect.timeoutOrElse({
      duration: REQUEST_TIMEOUT_MS,
      orElse: () => Effect.fail(new Error("X did not answer in time")),
    }),
  );
}

export class XOwnKeysService implements XOwnKeysServiceInterface {
  requestAppBearerTokenEffect(params: {
    apiKey: string;
    apiKeySecret: string;
    fetch: typeof globalThis.fetch;
  }): Effect.Effect<string, unknown> {
    return requestX<{ access_token?: unknown }>((signal) => {
      const basic = btoa(
        `${encodeURIComponent(params.apiKey)}:${encodeURIComponent(params.apiKeySecret)}`,
      );
      return params.fetch(`${X_API_BASE_URL}/oauth2/token`, {
        method: "POST",
        headers: {
          Authorization: `Basic ${basic}`,
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
        },
        body: "grant_type=client_credentials",
        signal,
      });
    }).pipe(
      Effect.flatMap(({ response, payload }) =>
        response.ok && typeof payload?.access_token === "string"
          ? Effect.succeed(payload.access_token)
          : Effect.fail(
              new XOwnKeysUnavailableError(
                `X rejected your API key and secret (${response.status})`,
                response.status,
              ),
            ),
      ),
    );
  }

  getAuthenticatedAccountEffect({
    oauth1,
    fetch,
  }: {
    oauth1: NonNullable<XOwnKeys["oauth1"]>;
    fetch: typeof globalThis.fetch;
  }): Effect.Effect<{ xUserId: string; username: string }, unknown> {
    return requestX<{
      data?: { id?: unknown; username?: unknown };
    }>((signal) => {
      const url = new URL("/2/users/me", X_API_BASE_URL);
      const authorization = buildOAuth1AuthorizationHeader(
        "GET",
        `${url.origin}${url.pathname}`,
        {
          oauth_consumer_key: oauth1.apiKey,
          oauth_nonce: crypto.randomBytes(16).toString("hex"),
          oauth_signature_method: "HMAC-SHA1",
          oauth_timestamp: `${Math.floor(Date.now() / 1000)}`,
          oauth_token: oauth1.accessToken,
          oauth_version: "1.0",
        },
        oauth1.apiKeySecret,
        oauth1.accessTokenSecret,
        {},
      );
      return fetch(url, { headers: { Authorization: authorization }, signal });
    }).pipe(
      Effect.flatMap(({ response, payload }) => {
        const account = payload?.data;
        return response.ok &&
          typeof account?.id === "string" &&
          typeof account.username === "string"
          ? Effect.succeed({ xUserId: account.id, username: account.username })
          : Effect.fail(
              new XOwnKeysUnavailableError(
                `X rejected your access token and secret (${response.status})`,
                response.status,
              ),
            );
      }),
    );
  }
}

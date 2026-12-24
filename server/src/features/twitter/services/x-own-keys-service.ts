import crypto from "node:crypto";
import { Effect } from "effect";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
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
function requestX<Payload>(
  send: (signal: AbortSignal) => Promise<Response>,
): Promise<{ response: Response; payload: Payload | null }> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      const response = yield* Effect.tryPromise({
        try: send,
        catch: (error) => error,
      });
      const payload = yield* Effect.tryPromise(
        () => response.json() as Promise<Payload>,
      ).pipe(Effect.orElseSucceed(() => null));
      return { response, payload };
    }).pipe(
      Effect.timeoutOrElse({
        duration: REQUEST_TIMEOUT_MS,
        orElse: () => Effect.fail(new Error("X did not answer in time")),
      }),
    ),
  );
}

export class XOwnKeysService implements XOwnKeysServiceInterface {
  async requestAppBearerToken(params: {
    apiKey: string;
    apiKeySecret: string;
    fetch: typeof globalThis.fetch;
  }): Promise<string> {
    const basic = btoa(
      `${encodeURIComponent(params.apiKey)}:${encodeURIComponent(params.apiKeySecret)}`,
    );
    const { response, payload } = await requestX<{ access_token?: unknown }>(
      (signal) =>
        params.fetch(`${X_API_BASE_URL}/oauth2/token`, {
          method: "POST",
          headers: {
            Authorization: `Basic ${basic}`,
            "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
          },
          body: "grant_type=client_credentials",
          signal,
        }),
    );
    if (!response.ok || typeof payload?.access_token !== "string") {
      throw new XOwnKeysUnavailableError(
        `X rejected your API key and secret (${response.status})`,
        response.status,
      );
    }
    return payload.access_token;
  }

  async getAuthenticatedAccount({
    oauth1,
    fetch,
  }: {
    oauth1: NonNullable<XOwnKeys["oauth1"]>;
    fetch: typeof globalThis.fetch;
  }): Promise<{ xUserId: string; username: string }> {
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
    const { response, payload } = await requestX<{
      data?: { id?: unknown; username?: unknown };
    }>((signal) =>
      fetch(url, { headers: { Authorization: authorization }, signal }),
    );
    if (
      !response.ok ||
      typeof payload?.data?.id !== "string" ||
      typeof payload.data.username !== "string"
    ) {
      throw new XOwnKeysUnavailableError(
        `X rejected your access token and secret (${response.status})`,
        response.status,
      );
    }

    return { xUserId: payload.data.id, username: payload.data.username };
  }
}

import { describe, expect, it } from "vitest";
import type { Effect } from "effect";
import { createXOwnKeysRequests } from "../../core/live/create-social-services";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { isCredentialsFailure } from "../utils/x-sync-credentials-error";
import { XSyncApiService } from "./x-sync-api-service";

/**
 * Answers of api.x.com, captured on 2026-12-23 with invalid placeholder keys.
 * The refusal of a used refresh token needs a real client, so it comes from
 * https://devcommunity.x.com/t/token-refresh-fails/227552.
 */
const ANSWERS = {
  wrongUserToken: {
    status: 401,
    body: '{"title":"Unauthorized","type":"about:blank","status":401,"detail":"Unauthorized"}',
  },
  wrongAuthType: {
    status: 403,
    body: '{"title":"Unsupported Authentication","detail":"Authenticating with OAuth 2.0 Application-Only is forbidden for this endpoint.  Supported authentication types are [OAuth 1.0a User Context, OAuth 2.0 User Context].","type":"https://api.twitter.com/2/problems/unsupported-authentication","status":403}',
  },
  usedRefreshToken: {
    status: 400,
    body: '{"error":"invalid_request","error_description":"Value passed for the token was invalid."}',
  },
  wrongClient: {
    status: 400,
    body: '{"error":"invalid_client","error_description":"Value passed for the client id was invalid."}',
  },
  wrongAppKeys: {
    status: 403,
    body: '{"errors":[{"code":99,"message":"Unable to verify your credentials","label":"authenticity_token_error"}]}',
  },
};

const answerWith =
  ({ status, body }: { status: number; body: string | null }): typeof fetch =>
  () =>
    Promise.resolve(new Response(body, { status }));

const xSync = (answer: { status: number; body: string | null }) =>
  new XSyncApiService({
    fetch: answerWith(answer),
    oauthClientId: "client",
    oauthClientSecret: "secret",
    consumerSecret: "",
    bearerToken: "memex",
  });
const failureOf = (work: Promise<unknown> | Effect.Effect<unknown, unknown>) =>
  (work instanceof Promise ? work : runBoundaryEffect(work)).then(
    () => undefined,
    (error: unknown) => error,
  );
const auth = { kind: "oauth2", accessToken: "invalid" } as const;

describe("credentials failures of X", () => {
  it("knows a rejected user token, but not a rejected token of Memex", async () => {
    const service = xSync(ANSWERS.wrongUserToken);
    const user = await failureOf(service.getAccount(auth));
    const memex = await failureOf(
      service.deleteSubscription({ subscriptionId: "1" }),
    );

    expect(user).toMatchObject({ status: 401 });
    expect(isCredentialsFailure(user)).toBe(true);
    expect(memex).toMatchObject({ status: 401 });
    expect(isCredentialsFailure(memex)).toBe(false);
  });

  it("knows a used refresh token, but not a wrong app of Memex", async () => {
    const refresh = (answer: { status: number; body: string }) =>
      failureOf(xSync(answer).refreshAccessToken("invalid"));

    expect(isCredentialsFailure(await refresh(ANSWERS.usedRefreshToken))).toBe(
      true,
    );
    expect(isCredentialsFailure(await refresh(ANSWERS.wrongClient))).toBe(
      false,
    );
  });

  it.each([
    ANSWERS.wrongAuthType,
    { status: 429, body: null },
    { status: 503, body: null },
  ])("ignores a refusal for another reason: $status", async (answer) => {
    expect(
      isCredentialsFailure(await failureOf(xSync(answer).getAccount(auth))),
    ).toBe(false);
  });

  it("knows rejected own app keys, but not an outage", async () => {
    const request = (answer: { status: number; body: string | null }) =>
      failureOf(
        createXOwnKeysRequests().requestAppBearerToken({
          apiKey: "invalid",
          apiKeySecret: "invalid",
          fetch: answerWith(answer),
        }),
      );

    expect(isCredentialsFailure(await request(ANSWERS.wrongAppKeys))).toBe(
      true,
    );
    expect(
      isCredentialsFailure(await request({ status: 503, body: null })),
    ).toBe(false);
  });
});

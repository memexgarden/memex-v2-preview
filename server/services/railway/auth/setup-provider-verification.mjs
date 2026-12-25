import { randomBytes } from "node:crypto";
import { Effect } from "effect";
import { github, google, twitter } from "better-auth/social-providers";
import { attempt } from "./operation.mjs";
import { limitProviderRequest } from "./provider-requests.mjs";
import { authError, authJson } from "./session-wire.mjs";

const providers = { github, google, twitter };
const ttlMs = 5 * 60 * 1000;
const callbackPath = "/api/v1/auth/callback";

export function createSetupProviderVerification(publicOrigin) {
  const attempts = new Map();
  const redirectURI = new URL(callbackPath, publicOrigin).href;

  return {
    start: Effect.fnUntraced(function* (input) {
      for (const [id, entry] of attempts) {
        if (entry.expires <= Date.now()) attempts.delete(id);
      }
      const { provider, clientId, clientSecret } = input;
      if (
        typeof provider !== "string" ||
        !Object.hasOwn(providers, provider) ||
        typeof clientId !== "string" ||
        !clientId ||
        clientId.length > 1024 ||
        typeof clientSecret !== "string" ||
        !clientSecret ||
        clientSecret.length > 1024
      ) {
        return authError(
          400,
          "invalid_credentials",
          "Enter a client ID and secret.",
        );
      }
      if (attempts.size >= 24) {
        return authError(
          429,
          "too_many_checks",
          "Wait for an earlier credential check to expire.",
        );
      }

      const adapter = providers[provider]({
        clientId,
        clientSecret,
        redirectURI,
      });
      const id = randomBytes(32).toString("base64url");
      const codeVerifier = randomBytes(32).toString("base64url");
      const url = yield* attempt(() =>
        adapter.createAuthorizationURL({
          state: id,
          codeVerifier,
          redirectURI,
        }),
      );
      attempts.set(id, {
        adapter,
        codeVerifier,
        expires: Date.now() + ttlMs,
        status: "pending",
      });
      return authJson({ id, url: String(url) });
    }),
    status(id) {
      const entry = attempts.get(id);
      if (!entry || entry.expires <= Date.now()) {
        attempts.delete(id);
        return authJson({ status: "failed" });
      }
      return authJson({ status: entry.status });
    },
    handleCallback: Effect.fnUntraced(function* (request) {
      const url = new URL(request.url);
      if (url.pathname !== callbackPath || request.method !== "GET")
        return null;
      const id = url.searchParams.get("state");
      const entry = attempts.get(id);
      if (!entry) return null;
      if (entry.expires <= Date.now() || entry.status !== "pending") {
        return new Response("This credential check is no longer active.", {
          status: 410,
        });
      }

      const { adapter, codeVerifier } = entry;
      entry.status = "checking";
      delete entry.adapter;
      delete entry.codeVerifier;
      const code = url.searchParams.get("code");
      const verified =
        code && !url.searchParams.has("error")
          ? yield* limitProviderRequest(() =>
              adapter.validateAuthorizationCode({
                code,
                codeVerifier,
                redirectURI,
              }),
            ).pipe(
              Effect.map((tokens) => Boolean(tokens.accessToken)),
              // Provider failures can contain secrets. Report only the outcome.
              Effect.orElseSucceed(() => false),
            )
          : false;
      entry.status = verified ? "verified" : "failed";
      return new Response(
        verified
          ? "Credentials verified. Return to Memex setup."
          : "Verification failed. Return to Memex setup to check the credentials.",
        { status: verified ? 200 : 400 },
      );
    }),
  };
}

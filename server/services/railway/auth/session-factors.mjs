import { Effect } from "effect";
import { parseSetCookieHeader } from "better-auth/cookies";
import { symmetricDecodeJWT, symmetricEncodeJWT } from "better-auth/crypto";
import { attempt } from "./operation.mjs";
import {
  authError,
  authJson,
  invalidSession,
  nativeError,
  readOnlyDemoError,
} from "./session-wire.mjs";

const purpose = "memex-auth-mfa-challenge-v1";

export function createFactors({
  auth,
  native,
  accessSession,
  sessionResponse,
}) {
  // Only Better Auth's pending-factor cookie can be replayed through this
  // envelope. Better Auth checks expiry, limits attempts and consumes it
  // atomically on success. No session is issued before that happens.
  const challengeResponse = Effect.fnUntraced(function* (
    response,
    options = {},
  ) {
    const ctx = yield* attempt(() => auth.$context);
    const cookieName = ctx.createAuthCookie("two_factor").name;
    const cookie = parseSetCookieHeader(
      response.headers.get("set-cookie") || "",
    ).get(cookieName);
    if (!cookie?.value || cookie["max-age"] === 0) {
      return yield* Effect.fail(
        new Error("Better Auth did not issue its second-factor challenge"),
      );
    }
    const challenge = yield* attempt(() =>
      symmetricEncodeJWT(
        {
          factor: cookie.value,
          provider: options.provider || "email",
          providerToken: options.providerToken,
          providerRefreshToken: options.providerRefreshToken,
        },
        ctx.secret,
        purpose,
        Math.min(cookie["max-age"] || 600, 600),
      ),
    );
    return authJson(
      {
        code: "mfa_required",
        message: "Two-factor verification required",
        challenge,
      },
      401,
    );
  });

  const verify = Effect.fnUntraced(function* (request, input) {
    if (
      typeof input.challenge !== "string" ||
      input.challenge.length > 65_536 ||
      typeof input.code !== "string" ||
      !input.code ||
      input.code.length > 128 ||
      !["totp", "backup_code"].includes(input.method)
    ) {
      return authError(
        400,
        "validation_failed",
        "A challenge, code and verification method are required.",
      );
    }
    const ctx = yield* attempt(() => auth.$context);
    const pending = yield* attempt(() =>
      symmetricDecodeJWT(input.challenge, ctx.secret, purpose),
    );
    if (!pending || typeof pending.factor !== "string") {
      return authError(
        401,
        "mfa_challenge_expired",
        "This verification challenge has expired. Sign in again.",
      );
    }
    const cookie = `${ctx.createAuthCookie("two_factor").name}=${encodeURIComponent(pending.factor)}`;
    const endpoint =
      input.method === "totp"
        ? "/two-factor/verify-totp"
        : "/two-factor/verify-backup-code";
    const verified = yield* native(endpoint, {
      body: { code: input.code },
      request,
      cookie,
    });
    if (!verified.ok) return yield* nativeError(verified);
    const session = yield* sessionResponse(
      verified.headers.get("set-auth-token"),
      pending.provider,
      true,
    );
    if (
      !session.ok ||
      (!pending.providerToken && !pending.providerRefreshToken)
    )
      return session;
    return authJson({
      ...(yield* attempt(() => session.json())),
      provider_token: pending.providerToken ?? null,
      provider_refresh_token: pending.providerRefreshToken ?? null,
    });
  });

  const manage = Effect.fnUntraced(function* (action, request, input) {
    const active = yield* accessSession(request);
    if (!active) return invalidSession();
    if (active.readOnlyDemo) return readOnlyDemoError();
    if (active.user.is_anonymous)
      return authError(
        403,
        "forbidden",
        "Two-factor settings are unavailable for this account.",
      );
    const routes = {
      enable: "enable",
      "verify-enrollment": "verify-totp",
      disable: "disable",
    };
    const route = routes[action];
    if (!route) return null;
    const body =
      action === "verify-enrollment"
        ? { code: input.code }
        : { password: input.password };
    const response = yield* native(`/two-factor/${route}`, {
      request,
      bearer: active.bearer,
      body,
    });
    if (!response.ok) return yield* nativeError(response);
    if (action === "enable") {
      const { method, totpURI, backupCodes } = yield* attempt(() =>
        response.json(),
      );
      return authJson({ method, totpURI, backupCodes });
    }
    const bearer = response.headers.get("set-auth-token") || active.bearer;
    return yield* sessionResponse(
      bearer,
      active.session.memexProvider,
      action === "verify-enrollment",
    );
  });

  const status = Effect.fnUntraced(function* (request) {
    const active = yield* accessSession(request);
    if (!active) return invalidSession();
    if (active.readOnlyDemo || active.user.is_anonymous)
      return authJson({
        available: false,
        enabled: false,
        requiresPassword: false,
      });
    const ctx = yield* attempt(() => auth.$context);
    const credential = yield* attempt(() =>
      ctx.internalAdapter.findCredentialAccount(active.user.id),
    );
    return authJson({
      available: true,
      enabled: active.twoFactorEnabled,
      requiresPassword: Boolean(credential?.password),
    });
  });

  return { challengeResponse, verify, manage, status };
}

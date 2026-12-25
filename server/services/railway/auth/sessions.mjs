import { createPrivateKey, createPublicKey } from "node:crypto";
import { Effect } from "effect";
import jwt from "jsonwebtoken";
import { makeSignature } from "better-auth/crypto";
import { signUpMetadata } from "./identity.mjs";
import { attempt, check } from "./operation.mjs";
import { createAccounts } from "./session-account.mjs";
import { createFactors } from "./session-factors.mjs";
import {
  createSignInLinks,
  signInLinkGrant,
  signInLinkPath,
} from "./sign-in-link.mjs";
import { exchangeGuestProof, isLegacyGuestProof } from "./guest-sessions.mjs";
import {
  authError,
  authJson,
  invalidSession,
  isUuid,
  nativeError,
  readOnlyDemoError,
} from "./session-wire.mjs";

const audience = "authenticated";
const accessTokenLifetime = 10 * 60;

export function createSessionTransport({
  auth,
  pool,
  accountStorage,
  publicOrigin,
  signingKey,
}) {
  const privateKey = createPrivateKey({
    key: Buffer.from(signingKey, "base64"),
    format: "der",
    type: "pkcs8",
  });
  if (privateKey.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
    throw new Error("The session signing key is not an EC P-256 key");
  }
  const publicKey = createPublicKey(privateKey);
  const issuer = new URL("/api/v1/auth", publicOrigin).href;
  // TEMPORARY: also accept tokens issued before the API moved to /api/v1.
  // They expire within accessTokenLifetime; remove after the switch.
  const acceptedIssuers = [issuer, new URL("/auth/v1", publicOrigin).href];
  const getWireUser = (userId, provider) =>
    accountStorage.getWireUser(userId, provider);

  // Explicitly supply credentials to each Better Auth request. Ambient
  // cookies, public API keys and earlier Memex sessions have no authority
  // to change which user a password or MFA request signs in.
  const native = Effect.fnUntraced(function* (
    path,
    { request, body, bearer, cookie, userMetadata } = {},
  ) {
    const ctx = yield* attempt(() => auth.$context);
    const headers = new Headers();
    for (const name of ["origin", "user-agent", "x-forwarded-for"]) {
      const value = request?.headers.get(name);
      if (value) headers.set(name, value);
    }
    if (bearer) headers.set("authorization", `Bearer ${bearer}`);
    if (cookie) {
      headers.set("cookie", cookie);
      // Native clients supply the challenge explicitly and send no
      // browser Origin. The cookie is created by this server alone.
      if (!headers.has("origin")) headers.set("origin", publicOrigin);
    }
    if (body !== undefined) headers.set("content-type", "application/json");
    return yield* attempt(() =>
      signUpMetadata.run(userMetadata, () =>
        auth.handler(
          new Request(ctx.baseURL + path, {
            method: body === undefined ? "GET" : "POST",
            headers,
            body: body === undefined ? undefined : JSON.stringify(body),
          }),
        ),
      ),
    );
  });

  const readBearer = Effect.fnUntraced(function* (bearer, disableRefresh) {
    if (
      typeof bearer !== "string" ||
      bearer.length > 2048 ||
      !bearer.includes(".") ||
      /\s/.test(bearer)
    )
      return null;
    return yield* attempt(() =>
      auth.api.getSession({
        headers: new Headers({ authorization: `Bearer ${bearer}` }),
        query: { disableCookieCache: true, disableRefresh },
      }),
    );
  });

  const sessionResponse = Effect.fnUntraced(function* (
    bearer,
    provider,
    verifiedFactor = false,
  ) {
    const active = yield* readBearer(bearer, false);
    if (!active || !isUuid(active.session.id)) return invalidSession();
    const { session, user: identity } = active;
    const hadFactor = session.memexMfaVerified === true;
    if (identity.twoFactorEnabled && !hadFactor && !verifiedFactor)
      return invalidSession();
    const user = yield* getWireUser(
      identity.id,
      provider ?? session.memexProvider,
    );
    if (!user) return invalidSession();
    const hasFactor =
      identity.twoFactorEnabled === true && (verifiedFactor || hadFactor);
    const activeProvider = user.app_metadata.provider;
    if (!session.memexProvider) {
      // Admin user lists read the completed sign-in time. Refreshing a token
      // is not a login.
      const {
        rows: [record],
      } = yield* attempt(() =>
        pool.query(
          'UPDATE memex_auth."user" SET last_sign_in_at = greatest(last_sign_in_at, $2::timestamptz) WHERE id = $1 RETURNING last_sign_in_at',
          [identity.id, session.createdAt],
        ),
      );
      if (!record) return invalidSession();
      user.last_sign_in_at = record.last_sign_in_at;
    }
    if (activeProvider !== session.memexProvider || hadFactor !== hasFactor) {
      const ctx = yield* attempt(() => auth.$context);
      const updated = yield* attempt(() =>
        ctx.internalAdapter.updateSession(session.token, {
          memexProvider: activeProvider,
          memexMfaVerified: hasFactor,
        }),
      );
      if (!updated) return invalidSession();
    }
    return encodeSession(user, session, bearer, hasFactor);
  });

  function encodeSession(user, session, bearer, hasFactor) {
    const activeProvider = user.app_metadata.provider;
    const now = Math.floor(Date.now() / 1000);
    const expiresAt = Math.min(
      Math.floor(new Date(session.expiresAt).getTime() / 1000),
      now + accessTokenLifetime,
    );
    if (!(expiresAt > now)) return invalidSession();
    const loginTime = Math.floor(new Date(session.createdAt).getTime() / 1000);
    const method =
      activeProvider === "email"
        ? "password"
        : user.is_anonymous
          ? "anonymous"
          : "oauth";
    const amr = [{ method, timestamp: loginTime }];
    if (hasFactor) amr.push({ method: "mfa", timestamp: loginTime });
    const accessToken = jwt.sign(
      {
        sub: user.id,
        iss: issuer,
        aud: audience,
        role: "authenticated",
        exp: expiresAt,
        session_id: session.id,
        email: user.email || "",
        phone: user.phone || "",
        is_anonymous: user.is_anonymous === true,
        app_metadata: user.app_metadata,
        user_metadata: user.user_metadata,
        aal: hasFactor ? "aal2" : "aal1",
        amr,
      },
      privateKey,
      { algorithm: "ES256", keyid: "memex-user" },
    );
    return authJson({
      access_token: accessToken,
      token_type: "bearer",
      refresh_token: bearer,
      expires_in: expiresAt - now,
      expires_at: expiresAt,
      user,
    });
  }

  const accessSession = Effect.fnUntraced(function* (request) {
    const authz = request.headers.get("authorization") || "";
    const match = /^Bearer ([^\s]+)$/i.exec(authz);
    if (!match || match[1].length > 32768) return null;
    // The key is valid here, so each error comes from the token. The library
    // throws other error classes for some malformed tokens.
    const claims = yield* check(() => {
      try {
        return jwt.verify(match[1], publicKey, {
          algorithms: ["ES256"],
          issuer: acceptedIssuers,
          audience,
        });
      } catch {
        return null;
      }
    });
    if (
      !claims ||
      claims.role !== "authenticated" ||
      !Number.isInteger(claims.exp) ||
      !isUuid(claims.sub) ||
      !isUuid(claims.session_id)
    )
      return null;
    // Do not embed the refresh credential in the short-lived data JWT.
    // Access by UUID is permitted only after verification of our own
    // signature and both subject/session claims.
    const {
      rows: [row],
    } = yield* attempt(() =>
      pool.query(
        `SELECT token, memex_auth.is_demo_readonly("userId") AS read_only_demo FROM memex_auth.session
             WHERE id = $1 AND "userId" = $2 AND "expiresAt" > now()`,
        [claims.session_id, claims.sub],
      ),
    );
    if (!row) return null;
    const ctx = yield* attempt(() => auth.$context);
    const bearer = `${row.token}.${yield* attempt(() => makeSignature(row.token, ctx.secret))}`;
    const active = yield* readBearer(bearer, true);
    if (
      !active ||
      active.user.id !== claims.sub ||
      active.session.id !== claims.session_id ||
      (active.user.twoFactorEnabled && !active.session.memexMfaVerified)
    )
      return null;
    const user = yield* getWireUser(
      active.user.id,
      active.session.memexProvider,
    );
    return user
      ? {
          user,
          session: active.session,
          bearer,
          readOnlyDemo: row.read_only_demo,
          twoFactorEnabled: active.user.twoFactorEnabled === true,
        }
      : null;
  });

  const factors = createFactors({
    auth,
    native,
    accessSession,
    sessionResponse,
  });
  const accounts = createAccounts({
    auth,
    accountStorage,
    native,
    accessSession,
    getWireUser,
    sessionResponse,
    challengeResponse: factors.challengeResponse,
    publicOrigin,
  });
  const signInLinks = createSignInLinks({
    auth,
    publicOrigin,
    accessSession,
    sessionResponse,
  });

  const logout = Effect.fnUntraced(function* (request, scope) {
    const active = yield* accessSession(request);
    if (!active) return invalidSession();
    const route = new Map([
      ["local", "/sign-out"],
      ["global", "/revoke-sessions"],
      ["others", "/revoke-other-sessions"],
    ]).get(scope);
    if (!route)
      return authError(400, "validation_failed", "Invalid sign-out scope.");
    if (scope !== "local" && active.readOnlyDemo) return readOnlyDemoError();
    if (active.user.is_anonymous && scope !== "local") {
      // An unexchanged guest device also counts as another signed-in
      // session. Invalidate its proof before revoking issued sessions.
      yield* attempt(() =>
        pool.query(
          "update memex_auth.guest_session_handoff set proof_digest=null where user_id=$1 and proof_digest is not null",
          [active.user.id],
        ),
      );
    }
    const response = yield* native(route, {
      request,
      bearer: active.bearer,
      body: {},
    });
    return response.ok
      ? new Response(null, {
          status: 204,
          headers: { "cache-control": "no-store" },
        })
      : yield* nativeError(response);
  });

  const handle = Effect.fnUntraced(function* (request) {
    const url = new URL(request.url);
    const path = url.pathname.slice("/api/v1/auth".length);
    if (!url.pathname.startsWith("/api/v1/auth/")) return null;
    if (path === "/settings" && request.method === "GET") {
      return authJson({ memex_auth_provider: "better-auth" });
    }
    if (path === "/otp" && request.method === "POST") {
      return authError(
        422,
        "email_delivery_disabled",
        "Email sign-in links are unavailable on this instance.",
      );
    }
    if (path === "/mfa/status" && request.method === "GET") {
      return yield* factors.status(request);
    }
    if (path === "/user" && request.method === "GET") {
      const active = yield* accessSession(request);
      return active ? authJson(active.user) : invalidSession();
    }
    if (path === "/logout" && request.method === "POST")
      return yield* logout(request, url.searchParams.get("scope") || "global");
    if (path === signInLinkPath && request.method === "POST")
      return yield* signInLinks.issue(request);
    const grant = url.searchParams.get("grant_type");
    const isUpdate = path === "/user" && request.method === "PUT";
    const isPost =
      request.method === "POST" &&
      ([
        "/signup",
        "/recover",
        "/reset-password",
        "/mfa/enable",
        "/mfa/disable",
        "/mfa/verify-enrollment",
      ].includes(path) ||
        (path === "/token" &&
          ["password", "refresh_token", "mfa", signInLinkGrant].includes(
            grant,
          )));
    if (!isPost && !isUpdate) return null;
    const input = yield* attempt(() => request.json()).pipe(
      Effect.catch((error) =>
        error instanceof SyntaxError ? Effect.void : Effect.fail(error),
      ),
    );
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      return authError(400, "validation_failed", "A JSON object is required.");
    }
    if (isUpdate) return yield* accounts.update(request, input);
    if (path === "/signup")
      return yield* accounts.signIn("signup", request, input);
    if (path === "/token") {
      if (grant === "password")
        return yield* accounts.signIn("login", request, input);
      if (grant === "mfa") return yield* factors.verify(request, input);
      if (grant === signInLinkGrant)
        return yield* signInLinks.exchange(request, input);
      if (isLegacyGuestProof(input.refresh_token)) {
        return yield* exchangeGuestProof({
          accountStorage,
          auth,
          proof: input.refresh_token,
          encodeSession,
        });
      }
      return yield* sessionResponse(input.refresh_token);
    }
    if (path.startsWith("/mfa/"))
      return yield* factors.manage(path.slice("/mfa/".length), request, input);
    const isRecovery = path === "/recover";
    const ctx = yield* attempt(() => auth.$context);
    if (isRecovery && !ctx.options.emailAndPassword?.sendResetPassword) {
      return authError(
        422,
        "email_delivery_disabled",
        "Password reset email is unavailable on this instance. Contact your Memex administrator.",
      );
    }
    const route = isRecovery ? "/request-password-reset" : "/reset-password";
    const body = isRecovery
      ? {
          email: input.email,
          redirectTo:
            url.searchParams.get("redirect_to") ||
            `${publicOrigin}/auth?mode=recovery`,
        }
      : { token: input.token, newPassword: input.password };
    const response = yield* native(route, { request, body });
    return response.ok
      ? authJson({ status: true })
      : yield* nativeError(response);
  });

  return {
    handle,
    sessionResponse,
    accessSession,
    challengeResponse: factors.challengeResponse,
  };
}

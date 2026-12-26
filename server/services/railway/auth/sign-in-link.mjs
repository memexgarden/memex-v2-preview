import { Effect } from "effect";
import { isAPIError } from "better-auth/api";
import { attempt, issueSession } from "./operation.mjs";
import {
  authError,
  authJson,
  invalidSession,
  readOnlyDemoError,
} from "./session-wire.mjs";

// Paths, names and codes mirror common/src/features/auth/utils/sign-in-link.ts,
// which this image cannot import. Keep both in step.
export const signInLinkPath = "/sign-in-link";
export const signInLinkGrant = "one_time_token";
const pagePath = "/auth?mode=sign-in-link";
const tokenParam = "token";
const invalidCode = "sign_in_link_invalid";
// Must match the oneTimeToken expiresIn (minutes) in identity.mjs.
const lifetimeSeconds = 5 * 60;

/**
 * One-time sign-in links: a signed-in caller (an agent that created the
 * account headlessly) gets a short-lived, single-use link that signs a
 * browser in to the same account. Better Auth's oneTimeToken plugin stores
 * the token hashed and consumes it atomically. The browser receives a new,
 * separate session; the issuing session stays with its caller.
 */
export function createSignInLinks({
  auth,
  publicOrigin,
  accessSession,
  sessionResponse,
}) {
  const issue = Effect.fnUntraced(function* (request) {
    // accessSession refuses a 2FA user's session that has not verified
    // its second factor, so a link always comes from a verified session.
    const active = yield* accessSession(request);
    if (!active) return invalidSession();
    if (active.readOnlyDemo) return readOnlyDemoError();
    if (active.user.is_anonymous) {
      return authError(
        403,
        "sign_in_link_unavailable",
        "Guest sessions cannot create sign-in links.",
      );
    }
    const expiresAt = Math.floor(Date.now() / 1000) + lifetimeSeconds;
    const { token } = yield* attempt(() =>
      auth.api.generateOneTimeToken({
        headers: new Headers({ authorization: `Bearer ${active.bearer}` }),
      }),
    );
    // The token travels in the fragment, which browsers never send to a server.
    const url = `${publicOrigin}${pagePath}#${tokenParam}=${encodeURIComponent(token)}`;
    return authJson({ url, expires_at: expiresAt });
  });

  const exchange = Effect.fnUntraced(function* (request, input) {
    if (
      typeof input.token !== "string" ||
      !input.token ||
      input.token.length > 256
    ) {
      return authError(
        400,
        "validation_failed",
        "A sign-in link token is required.",
      );
    }
    const source = yield* attempt(() =>
      auth.api.verifyOneTimeToken({ body: { token: input.token } }),
    ).pipe(
      // The plugin answers BAD_REQUEST for an unknown, used or expired
      // token and for a source session that has ended.
      Effect.catch((error) =>
        isAPIError(error) && error.status === "BAD_REQUEST"
          ? Effect.succeed(null)
          : Effect.fail(error),
      ),
    );
    if (!source) {
      return authError(
        401,
        invalidCode,
        "This sign-in link has expired or was already used. Sign in again below.",
      );
    }
    if (source.user.isAnonymous) return invalidSession();
    return yield* issueSession({
      auth,
      request,
      userId: source.user.id,
      // A second factor carries over only from a session that verified
      // it; sessionResponse refuses a 2FA user without one.
      respond: (bearer) =>
        sessionResponse(
          bearer,
          source.session.memexProvider,
          source.session.memexMfaVerified === true,
        ),
    });
  });

  return { issue, exchange };
}

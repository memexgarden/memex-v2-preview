import { Effect } from "effect";
import { attempt } from "./operation.mjs";

// The web, extension and native clients use this JSON contract when persisting
// a session. The identity and authorization fields come from database records.
export function authJson(body, status = 200, extraHeaders = {}) {
  return Response.json(body, {
    status,
    headers: {
      "cache-control": "no-store",
      "x-memex-api-version": "2024-01-01",
      ...extraHeaders,
    },
  });
}

export function authError(status, code, message) {
  return authJson({ code, message }, status);
}

// This standalone service mirrors common/src/features/core/utils/read-only-demo-error.ts.
export function readOnlyDemoError() {
  return authError(
    403,
    "READ_ONLY_DEMO_ACCOUNT",
    "This is a read-only demo account. Sign up with your own account to make changes.",
  );
}

export function invalidSession() {
  return authError(401, "session_not_found", "Session expired. Sign in again.");
}

export const nativeError = Effect.fnUntraced(function* (response) {
  const body = yield* attempt(() => response.json()).pipe(
    Effect.orElseSucceed(() => null),
  );
  const code =
    typeof body?.code === "string" ? body.code.toLowerCase() : "auth_error";
  const message =
    response.status >= 500
      ? "Authentication service error"
      : body?.message || "Authentication failed";
  const headers = {};
  if (response.headers.has("retry-after"))
    headers["retry-after"] = response.headers.get("retry-after");
  return authJson({ code, message }, response.status, headers);
});

export function isUuid(value) {
  return (
    typeof value === "string" &&
    /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value)
  );
}

export function userReader(pool) {
  // Better Auth records only whether an email is verified, so the
  // confirmation time reported is the user row's last change.
  const listWireUsers = Effect.fnUntraced(function* (userIds, provider) {
    if (!userIds.length) return [];
    const { rows } = yield* attempt(() =>
      pool.query(
        `SELECT u.id, u.email,
                    CASE WHEN u."emailVerified" THEN u."updatedAt" END AS email_confirmed_at,
                    NULL::text AS phone, NULL::timestamptz AS phone_confirmed_at,
                    CASE WHEN u."emailVerified" THEN u."updatedAt" END AS confirmed_at,
                    u.last_sign_in_at, u."createdAt" AS created_at, u."updatedAt" AS updated_at,
                    NULL::timestamptz AS banned_until, coalesce(u."isAnonymous", false) AS is_anonymous,
                    u.app_metadata,
                    u.user_metadata || jsonb_strip_nulls(jsonb_build_object('full_name', u.name, 'avatar_url', u.image))
                        AS user_metadata,
                    coalesce((SELECT jsonb_agg(jsonb_build_object(
                        'id', a."accountId", 'identity_id', a.id, 'user_id', a."userId",
                        'provider', CASE a."providerId" WHEN 'credential' THEN 'email' WHEN 'twitter' THEN 'x'
                                    ELSE a."providerId" END,
                        'identity_data', jsonb_strip_nulls(jsonb_build_object(
                            'sub', a."accountId", 'email', u.email, 'email_verified', u."emailVerified", 'name', u.name)),
                        'created_at', a."createdAt", 'updated_at', a."updatedAt", 'last_sign_in_at', NULL
                    ) ORDER BY a."createdAt", a.id)
                      FROM memex_auth.account a WHERE a."userId" = u.id), '[]') AS identities
               FROM unnest($1::uuid[]) WITH ORDINALITY AS requested(id, ordinal)
               JOIN memex_auth."user" u ON u.id = requested.id
              ORDER BY requested.ordinal`,
        [userIds],
      ),
    );
    const users = [];
    for (const user of rows) {
      const providers = user.identities.map((identity) => identity.provider);
      if (user.is_anonymous) providers.push("anonymous");
      let preferred = provider || user.app_metadata?.provider;
      if (
        preferred === "x" &&
        !providers.includes("x") &&
        providers.includes("twitter")
      )
        preferred = "twitter";
      if (
        preferred === "twitter" &&
        !providers.includes("twitter") &&
        providers.includes("x")
      )
        preferred = "x";
      if (provider && !providers.includes(preferred)) continue;
      users.push({
        ...user,
        app_metadata: {
          ...user.app_metadata,
          provider: providers.includes(preferred) ? preferred : providers[0],
          providers: [...new Set(providers)],
        },
        user_metadata: user.user_metadata ?? {},
        aud: "authenticated",
        role: "authenticated",
      });
    }
    return users;
  });
  const getWireUser = Effect.fnUntraced(function* (userId, provider) {
    if (!isUuid(userId)) return null;
    const users = yield* listWireUsers([userId], provider);
    return users[0] ?? null;
  });
  return { getWireUser, listWireUsers };
}

export function clientTimeZone(metadata) {
  const value = metadata?.memex_client_time_zone;
  if (typeof value !== "string" || !value || value.length > 100) return null;
  try {
    return new Intl.DateTimeFormat("en", { timeZone: value }).resolvedOptions()
      .timeZone;
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

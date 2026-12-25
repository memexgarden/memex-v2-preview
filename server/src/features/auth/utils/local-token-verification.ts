import { MEMEX_PUBLIC_ENDPOINT_PATHS } from "@app/common/features/self-hosting/types";
import { normalizeMemexPublicOrigin } from "@app/common/features/core/utils/public-endpoints";
import { createPublicKey } from "node:crypto";
import { Effect } from "effect";
import jwt, { type JwtPayload } from "jsonwebtoken";
import { captureBackendSentryException } from "../../core/errors/process-error-handler";
import { readDirectPgEffect } from "../../core/storage/backend-read-query";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { getEnv } from "../../core/utils/env";
import { getDirectPgPool } from "../../core/utils/direct-pg-pool";

const AUTHENTICATED_AUDIENCE = "authenticated";
const MAX_JWT_LENGTH = 32_768;
const UUID_PATTERN = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

const ACTIVE_SESSION_SQL = `
    SELECT 1
    FROM memex_auth."session" s
    JOIN memex_auth."user" u ON u.id = s."userId"
    WHERE s.id = $1::uuid
      AND s."userId" = $2::uuid
      AND s."expiresAt" > now()
      AND (
          coalesce(u."twoFactorEnabled", false) = false
          OR coalesce(s."memexMfaVerified", false) = true
      )
      AND (
          s."memexProvider" IS NULL
          OR s."memexProvider" = ''
          OR (
              s."memexProvider" = 'anonymous'
              AND coalesce(u."isAnonymous", false) = true
          )
          OR EXISTS (
              SELECT 1
              FROM memex_auth."account" a
              WHERE a."userId" = u.id
                AND CASE a."providerId"
                        WHEN 'credential' THEN 'email'
                        WHEN 'twitter' THEN 'x'
                        ELSE a."providerId"
                    END = CASE s."memexProvider"
                        WHEN 'twitter' THEN 'x'
                        ELSE s."memexProvider"
                    END
          )
      )
    LIMIT 1
`;

export type LocalAccessTokenClaimsResult = {
  userId: string | null;
  claims: JwtPayload | null;
  error: Error | null;
};

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

function readVerificationKey() {
  const key = createPublicKey({
    key: Buffer.from(getEnv("MEMEX_AUTH_PUBLIC_KEY"), "base64"),
    format: "der",
    type: "spki",
  });
  if (
    key.asymmetricKeyType !== "ec" ||
    key.asymmetricKeyDetails?.namedCurve !== "prime256v1"
  ) {
    throw new Error("MEMEX_AUTH_PUBLIC_KEY is not an EC P-256 key");
  }
  return key;
}

function readAcceptedIssuers(): [string, string] {
  const rawOrigin = getEnv("MEMEX_PUBLIC_ORIGIN").trim();
  if (!rawOrigin) {
    throw new Error("Missing MEMEX_PUBLIC_ORIGIN");
  }
  const publicOrigin = normalizeMemexPublicOrigin(rawOrigin);
  const issuer = new URL(MEMEX_PUBLIC_ENDPOINT_PATHS.authApi, publicOrigin)
    .href;
  // TEMPORARY: also accept tokens issued before the API moved to /api/v1.
  // Matches server/services/railway/auth/sessions.mjs.
  const legacyIssuer = new URL("/auth/v1", publicOrigin).href;
  return [issuer, legacyIssuer];
}

function getPool() {
  return getDirectPgPool((error) => {
    void captureBackendSentryException(error, {
      context: "auth:pg-pool",
    });
  });
}

function hasActiveSessionEffect(
  sessionId: string,
  userId: string,
): Effect.Effect<boolean, unknown> {
  return readDirectPgEffect({
    getPool,
    run: async (client) => {
      const result = await client.query<{ "?column?": number }>(
        ACTIVE_SESSION_SQL,
        [sessionId, userId],
      );
      return result.rows.length > 0;
    },
  });
}

function verifyAccessTokenClaimsLocallyEffect(
  accessToken: string,
): Effect.Effect<LocalAccessTokenClaimsResult, Error> {
  return Effect.gen(function* () {
    const token = accessToken.trim();
    if (
      !token ||
      token.length > MAX_JWT_LENGTH ||
      /\s/.test(token) ||
      token.split(".").length !== 3
    ) {
      return {
        userId: null,
        claims: null,
        error: new Error("Invalid JWT structure"),
      };
    }

    const publicKey = yield* Effect.try({
      try: () => readVerificationKey(),
      catch: (error) => error,
    });
    const acceptedIssuers = yield* Effect.try({
      try: () => readAcceptedIssuers(),
      catch: (error) => error,
    });

    let claims: string | JwtPayload;
    try {
      claims = jwt.verify(token, publicKey, {
        algorithms: ["ES256"],
        issuer: acceptedIssuers,
        audience: AUTHENTICATED_AUDIENCE,
      });
    } catch (error) {
      // The key and the issuers are valid here, so the fault is in the token.
      // The library throws other error classes for some malformed tokens.
      return {
        userId: null,
        claims: null,
        error: error instanceof Error ? error : new Error(String(error)),
      };
    }

    if (!claims || typeof claims !== "object") {
      return {
        userId: null,
        claims: null,
        error: new Error("Invalid JWT payload"),
      };
    }

    const userId = claims.sub;
    const sessionId = claims.session_id;
    if (
      claims.role !== "authenticated" ||
      !Number.isInteger(claims.exp) ||
      !isUuid(userId) ||
      !isUuid(sessionId)
    ) {
      return {
        userId: null,
        claims: null,
        error: new Error("Invalid verified JWT claims"),
      };
    }

    const sessionActive = yield* hasActiveSessionEffect(sessionId, userId);
    if (!sessionActive) {
      return {
        userId: null,
        claims: null,
        error: new Error("Session expired or revoked"),
      };
    }

    return {
      userId,
      claims,
      error: null,
    };
  }).pipe(
    Effect.catch((caughtError) =>
      Effect.gen(function* () {
        const error =
          caughtError instanceof Error
            ? caughtError
            : new Error(String(caughtError));
        yield* Effect.promise(() =>
          captureBackendSentryException(error, {
            context: "auth:verify-access-token-claims",
          }),
        );
        return yield* Effect.fail(error);
      }),
    ),
  );
}

/**
 * `error` says why the token is refused. A check that could not finish, such
 * as a failed session query, rejects.
 */
export function verifyAccessTokenClaimsLocally(
  accessToken: string,
): Promise<LocalAccessTokenClaimsResult> {
  return runBoundaryEffect(verifyAccessTokenClaimsLocallyEffect(accessToken));
}

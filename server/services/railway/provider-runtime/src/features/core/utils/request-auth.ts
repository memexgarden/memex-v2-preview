import { createHmac, timingSafeEqual } from "node:crypto";
import { Effect } from "effect";
import { attempt } from "./attempt";

const AUTH_FETCH_TIMEOUT_MS = 5_000;
const MAX_JWT_LENGTH = 32_768;
const BASE64URL_SEGMENT_PATTERN = /^[A-Za-z0-9_-]+$/;

export interface RuntimeRequestAuth {
  userId: string;
  isServiceAuthenticated: boolean;
}

export class AuthServiceUnavailableError extends Error {
  constructor(message = "Authentication service unavailable") {
    super(message);
    this.name = "AuthServiceUnavailableError";
  }
}

function secureEquals(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return (
    leftBytes.length === rightBytes.length &&
    timingSafeEqual(leftBytes, rightBytes)
  );
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> | null {
  if (!segment || !BASE64URL_SEGMENT_PATTERN.test(segment)) return null;
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(segment, "base64url").toString("utf8"),
    );
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

type LocalJwtResult =
  | { status: "valid"; userId: string }
  | { status: "invalid" }
  | { status: "skip" };

function verifyLocalHs256Jwt(
  token: string,
  secret: string,
  publicOrigin?: string,
): LocalJwtResult {
  if (token.length > MAX_JWT_LENGTH) return { status: "invalid" };
  const parts = token.split(".");
  if (parts.length !== 3) return { status: "invalid" };
  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  const header = decodeBase64UrlJson(encodedHeader);
  if (!header || typeof header.alg !== "string") return { status: "invalid" };
  if (header.alg.toLowerCase() === "none") return { status: "invalid" };
  if (header.alg !== "HS256") return { status: "skip" };
  if (!encodedSignature || !BASE64URL_SEGMENT_PATTERN.test(encodedSignature)) {
    return { status: "invalid" };
  }

  const expectedSignature = createHmac("sha256", secret)
    .update(`${encodedHeader}.${encodedPayload}`)
    .digest("base64url");
  if (!secureEquals(expectedSignature, encodedSignature)) {
    return { status: "invalid" };
  }

  const payload = decodeBase64UrlJson(encodedPayload);
  if (!payload) return { status: "invalid" };
  if (typeof payload.sub !== "string" || payload.sub.trim().length === 0) {
    return { status: "invalid" };
  }
  if (payload.role !== "authenticated" || payload.aud !== "authenticated") {
    return { status: "invalid" };
  }

  const now = Date.now() / 1000;
  if (
    typeof payload.exp !== "number" ||
    !Number.isFinite(payload.exp) ||
    !(payload.exp > now)
  ) {
    return { status: "invalid" };
  }
  if (
    payload.nbf != null &&
    (typeof payload.nbf !== "number" ||
      !Number.isFinite(payload.nbf) ||
      !(payload.nbf <= now))
  ) {
    return { status: "invalid" };
  }

  const trimmedOrigin = publicOrigin?.trim();
  if (trimmedOrigin) {
    let expectedIssuers: string[];
    try {
      // TEMPORARY: /auth/v1 is the issuer of tokens from before the API
      // moved to /api/v1. Remove after the switch.
      expectedIssuers = ["/api/v1/auth", "/auth/v1"].map(
        (path) => new URL(path, trimmedOrigin).href,
      );
    } catch {
      return { status: "invalid" };
    }
    if (!expectedIssuers.includes(payload.iss as string))
      return { status: "invalid" };
  }

  return { status: "valid", userId: payload.sub };
}

export function authenticateRuntimeRequest(params: {
  bearerToken: string;
  serviceToken: string;
  serviceUserId: string;
  expectedServiceToken: string;
  authOrigin: string;
  publishableKey: string;
  jwtSecret?: string;
  publicOrigin?: string;
}): Effect.Effect<RuntimeRequestAuth, Error> {
  return Effect.gen(function* () {
    if (
      params.serviceToken &&
      secureEquals(params.serviceToken, params.expectedServiceToken)
    ) {
      if (!params.serviceUserId)
        return yield* Effect.fail(
          new Error("Missing internal service user id"),
        );
      return { userId: params.serviceUserId, isServiceAuthenticated: true };
    }

    if (!params.bearerToken)
      return yield* Effect.fail(new Error("Missing bearer token"));

    const localJwtSecret = params.jwtSecret?.trim() ?? "";
    if (Buffer.byteLength(localJwtSecret) >= 32) {
      const localResult = verifyLocalHs256Jwt(
        params.bearerToken,
        localJwtSecret,
        params.publicOrigin,
      );
      if (localResult.status === "valid") {
        return {
          userId: localResult.userId,
          isServiceAuthenticated: false,
        };
      }
      if (localResult.status === "invalid")
        return yield* Effect.fail(new Error("Invalid bearer token"));
    }

    const response = yield* attempt((interrupted) =>
      fetch(new URL("/api/v1/auth/user", params.authOrigin), {
        headers: {
          "x-memex-key": params.publishableKey,
          authorization: `Bearer ${params.bearerToken}`,
        },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.any([
          interrupted,
          AbortSignal.timeout(AUTH_FETCH_TIMEOUT_MS),
        ]),
      }),
    ).pipe(Effect.mapError(() => new AuthServiceUnavailableError()));
    // Only an answer about the token itself can say that it is invalid.
    if (response.status >= 500 || [408, 429].includes(response.status))
      return yield* Effect.fail(
        new AuthServiceUnavailableError(
          `Authentication service failed (${response.status})`,
        ),
      );
    if (!response.ok)
      return yield* Effect.fail(new Error("Invalid bearer token"));
    const user = yield* attempt<unknown>(() => response.json()).pipe(
      Effect.mapError(() => new AuthServiceUnavailableError()),
    );
    const userId =
      user && typeof user === "object" && "id" in user ? user.id : null;
    if (typeof userId !== "string" || !userId)
      return yield* Effect.fail(new Error("Invalid bearer token"));
    return { userId, isServiceAuthenticated: false };
  });
}

import {
  memexCreatePairingCodeRequestSchema,
  memexExchangePairingCodeRequestSchema,
} from "@app/common/features/self-hosting/utils/pairing";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Effect } from "effect";
import { attempt, attemptSync } from "../../core/utils/attempt";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import type { SelfHostedServerConfig } from "./config";
import {
  RequestBodyError,
  bearerToken,
  readJsonBody,
  runUntilDisconnect,
  writeJson,
} from "./http";
import { createInstanceAuthService } from "./instance-auth-service";

type PendingPairingCode = {
  instanceId: string;
  nonceHash: Buffer;
  accessToken: string;
  refreshToken: string;
  expiresAt: number | null;
  expiresAtMs: number;
};

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function equalDigest(expected: Buffer, value: string): boolean {
  return timingSafeEqual(expected, digest(value));
}

function requestOrigin(request: IncomingMessage): string | null {
  const value = request.headers.origin;
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
}

export function createExtensionPairingRuntime(config: SelfHostedServerConfig) {
  const pendingCodes = new Map<string, PendingPairingCode>();
  const auth = createInstanceAuthService(config);

  const prune = (now = Date.now()) => {
    for (const [codeHash, value] of pendingCodes) {
      if (value.expiresAtMs <= now) pendingCodes.delete(codeHash);
    }
  };

  const assertAllowedOrigin = (request: IncomingMessage) => {
    const origin = requestOrigin(request);
    const allowed = new Set([
      ...config.allowedCorsOrigins,
      ...config.allowedExtensionOrigins,
    ]);
    if (origin && !allowed.has(origin)) {
      throw new RequestBodyError("Request origin is not allowed", 403);
    }
  };

  const parseCreateRequest = (request: IncomingMessage, input: unknown) => {
    const body = memexCreatePairingCodeRequestSchema.parse(input);
    if (body.instanceId !== config.discovery.instanceId) {
      throw new RequestBodyError(
        "Pairing request targets another instance",
        400,
      );
    }
    if (!config.allowedExtensionIds.includes(body.extensionId)) {
      throw new RequestBodyError(
        "Extension is not allowed by this instance",
        403,
      );
    }
    const authorizationToken = bearerToken(request);
    if (
      !authorizationToken ||
      authorizationToken !== body.session.accessToken
    ) {
      throw new RequestBodyError(
        "Authenticated session does not match the request",
        401,
      );
    }
    return { body, authorizationToken };
  };

  const createCode = (
    request: IncomingMessage,
  ): Effect.Effect<{ code: string; expiresAt: number }, unknown> =>
    Effect.gen(function* () {
      const input = yield* attempt(() => readJsonBody(request));
      const { body, authorizationToken } = yield* attemptSync(() =>
        parseCreateRequest(request, input),
      );
      if (!(yield* auth.readUser(authorizationToken))) {
        return yield* Effect.fail(
          new RequestBodyError("The session is invalid", 401),
        );
      }
      if (pendingCodes.size >= 1000) {
        return yield* Effect.fail(
          new RequestBodyError("Too many pending pairing requests", 429),
        );
      }
      const code = randomBytes(32).toString("base64url");
      const expiresAtMs = Date.now() + config.pairingTtlMs;
      pendingCodes.set(digest(code).toString("hex"), {
        instanceId: body.instanceId,
        nonceHash: digest(body.nonce),
        accessToken: body.session.accessToken,
        refreshToken: body.session.refreshToken,
        expiresAt: body.session.expiresAt,
        expiresAtMs,
      });
      return { code, expiresAt: expiresAtMs };
    });

  const exchangeCode = (
    request: IncomingMessage,
  ): Effect.Effect<
    Pick<PendingPairingCode, "accessToken" | "refreshToken" | "expiresAt">,
    unknown
  > =>
    Effect.gen(function* () {
      const input = yield* attempt(() => readJsonBody(request));
      const body = yield* attemptSync(() =>
        memexExchangePairingCodeRequestSchema.parse(input),
      );
      const codeHash = digest(body.code).toString("hex");
      const pending = pendingCodes.get(codeHash);
      pendingCodes.delete(codeHash);
      if (
        !pending ||
        pending.expiresAtMs <= Date.now() ||
        pending.instanceId !== body.instanceId ||
        !equalDigest(pending.nonceHash, body.nonce)
      ) {
        return yield* Effect.fail(
          new RequestBodyError("Pairing code is invalid or expired", 400),
        );
      }
      const { accessToken, refreshToken, expiresAt } = pending;
      return { accessToken, refreshToken, expiresAt };
    });

  return {
    async handle(params: {
      request: IncomingMessage;
      response: ServerResponse;
      url: URL;
    }): Promise<boolean> {
      const createPath = "/api/auth/extension-pairing/code";
      const exchangePath = "/api/auth/extension-pairing/exchange";
      if (
        params.url.pathname !== createPath &&
        params.url.pathname !== exchangePath
      ) {
        return false;
      }

      try {
        assertAllowedOrigin(params.request);
        if (params.request.method !== "POST") {
          writeJson(params.response, 405, {
            error: "method_not_allowed",
          });
          return true;
        }

        prune();
        if (params.url.pathname === createPath) {
          writeJson(
            params.response,
            201,
            await runUntilDisconnect(
              params.response,
              createCode(params.request),
            ),
          );
          return true;
        }

        writeJson(
          params.response,
          200,
          await runUntilDisconnect(
            params.response,
            exchangeCode(params.request),
          ),
        );
        return true;
      } catch (error) {
        if (error instanceof RequestCancelledError) return true;
        if (error instanceof RequestBodyError) {
          writeJson(params.response, error.statusCode, {
            error: "extension_pairing_failed",
            message: error.message,
          });
          return true;
        }
        if (error && typeof error === "object" && "issues" in error) {
          writeJson(params.response, 400, {
            error: "invalid_pairing_request",
            message: "Pairing request fields are invalid",
          });
          return true;
        }
        throw error;
      }
    },
  };
}

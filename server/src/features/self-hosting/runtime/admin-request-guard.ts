import type { IncomingMessage } from "node:http";
import { Effect } from "effect";
import type { SelfHostedServerConfig } from "./config";
import { RequestBodyError, bearerToken } from "./http";
import { createInstanceAuthService } from "./instance-auth-service";

function origin(request: IncomingMessage): string | null {
  const header = request.headers.origin;
  return Array.isArray(header) ? (header[0] ?? null) : (header ?? null);
}

// Checks for the instance admin routes: the request comes from the instance
// or its extension, and the session belongs to an instance admin.
export function createAdminRequestGuard(config: SelfHostedServerConfig) {
  const auth = createInstanceAuthService(config);

  return {
    assertOrigin(request: IncomingMessage) {
      const requestOrigin = origin(request);
      const allowed = new Set([
        ...config.allowedCorsOrigins,
        ...config.allowedExtensionOrigins,
      ]);
      if (requestOrigin && !allowed.has(requestOrigin)) {
        throw new RequestBodyError("Request origin is not allowed", 403);
      }
    },

    authenticate(
      request: IncomingMessage,
    ): Effect.Effect<{ id: string; email: string }, RequestBodyError> {
      return Effect.gen(function* () {
        const token = bearerToken(request);
        if (!token) {
          return yield* Effect.fail(
            new RequestBodyError("Admin authentication is required", 401),
          );
        }
        const user = yield* auth.readUser(token);
        const email = user?.email?.toLowerCase();
        if (
          !user ||
          user.is_anonymous === true ||
          !user.email_confirmed_at ||
          !email
        ) {
          return yield* Effect.fail(
            new RequestBodyError("Admin session is invalid", 401),
          );
        }
        if (
          config.adminEmails.length === 0 ||
          !config.adminEmails.includes(email)
        ) {
          return yield* Effect.fail(
            new RequestBodyError(
              "This account is not an instance administrator",
              403,
            ),
          );
        }
        return { id: user.id, email };
      });
    },
  };
}

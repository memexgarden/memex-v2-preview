import { MEMEX_PUBLIC_ENDPOINT_PATHS } from "@app/common/features/core/utils/public-endpoints";
import { Effect } from "effect";
import { z } from "zod";
import { captureBackendSentryException } from "../../core/errors/process-error-handler";
import type { SelfHostedServerConfig } from "./config";
import { RequestBodyError } from "./http";

const instanceAuthUserSchema = z.object({
  id: z.string().min(1),
  email: z.string().nullish(),
  email_confirmed_at: z.string().nullish(),
  is_anonymous: z.boolean().optional(),
});

type InstanceAuthUser = z.infer<typeof instanceAuthUserSchema>;

// Memex Auth did not say whether the session is valid.
export class InstanceAuthUnavailableError extends RequestBodyError {
  constructor(options: ErrorOptions) {
    super(
      "Memex could not check your session. Try again in a moment.",
      503,
      options,
    );
  }
}

export function createInstanceAuthService(config: SelfHostedServerConfig) {
  const userUrl = new URL(
    `${MEMEX_PUBLIC_ENDPOINT_PATHS.authApi}/user`,
    config.upstreams.auth,
  );

  return {
    /** The user of the session, or null when Memex Auth refuses the session. */
    readUser(
      accessToken: string,
    ): Effect.Effect<InstanceAuthUser | null, InstanceAuthUnavailableError> {
      return Effect.gen(function* () {
        const signal = yield* Effect.abortSignal;
        const response = yield* Effect.tryPromise({
          try: () =>
            fetch(userUrl, {
              headers: {
                "x-memex-key": config.discovery.publishableKey,
                authorization: `Bearer ${accessToken}`,
              },
              redirect: "error",
              cache: "no-store",
              signal,
            }),
          catch: (error) => error,
        });
        // A rate limit or an Auth outage says nothing about the session.
        if (response.status === 429 || response.status >= 500) {
          return yield* Effect.fail(
            yield* Effect.promise(() => authFailure(response, "Session check")),
          );
        }
        if (!response.ok) return null;
        const body: unknown = yield* Effect.tryPromise({
          try: () => response.json(),
          catch: (error) => error,
        });
        return yield* Effect.try({
          try: () => instanceAuthUserSchema.parse(body),
          catch: (error) => error,
        });
      }).pipe(
        Effect.scoped,
        Effect.tapError((error) =>
          Effect.sync(() => {
            void captureBackendSentryException(error, {
              context: "self-hosting:session-check",
            });
          }),
        ),
        Effect.mapError((cause) => new InstanceAuthUnavailableError({ cause })),
      );
    },
  };
}

const authErrorSchema = z.object({ message: z.string().optional() });
const passwordSessionSchema = z.object({
  access_token: z.string().min(1),
  user: z.object({ email_confirmed_at: z.string().nullish() }),
});
const providerVerificationStartSchema = z.object({
  id: z.string().min(1),
  url: z.string().url(),
});
const providerVerificationStatusSchema = z.object({
  status: z.enum(["pending", "checking", "verified", "failed"]),
});

// A failed Memex Auth call. authMessage is the message Auth wrote for the
// user, when it sent one.
export class InstanceAuthRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly authMessage?: string,
  ) {
    super(message);
  }
}

async function authFailure(response: Response, action: string) {
  const body = authErrorSchema.safeParse(
    await response.json().catch(() => null),
  );
  const authMessage = body.success ? body.data.message : undefined;
  return new InstanceAuthRequestError(
    `${action} returned ${response.status}${authMessage ? `: ${authMessage}` : ""}`,
    response.status,
    authMessage,
  );
}

// Memex Auth calls made with the instance's service-role key.
export function createInstanceAuthAdminService(
  config: SelfHostedServerConfig,
  serviceRoleKey: string,
) {
  const authUrl = (pathname: string) =>
    new URL(
      `${MEMEX_PUBLIC_ENDPOINT_PATHS.authApi}${pathname}`,
      config.upstreams.auth,
    );
  const serviceHeaders = {
    "x-memex-key": serviceRoleKey,
    authorization: `Bearer ${serviceRoleKey}`,
    "content-type": "application/json",
  };

  return {
    // Resolves to 'exists' when the address already has an account.
    async createConfirmedUser(input: {
      email: string;
      password: string;
    }): Promise<"created" | "exists"> {
      const response = await fetch(authUrl("/admin/users"), {
        method: "POST",
        headers: serviceHeaders,
        body: JSON.stringify({
          email: input.email,
          password: input.password,
          email_confirm: true,
          user_metadata: { selfHostedAdmin: true },
        }),
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
      if (response.ok) return "created";
      if (response.status === 422) {
        const text = await response.text();
        if (/already|registered/i.test(text)) return "exists";
        throw new InstanceAuthRequestError(
          `Account creation returned 422: ${text.slice(0, 300)}`,
          422,
        );
      }
      throw await authFailure(response, "Account creation");
    },

    // True when the password signs in to a confirmed account. The session
    // it opens is closed again.
    async isConfirmedPasswordAccount(input: {
      email: string;
      password: string;
    }): Promise<boolean> {
      const login = await fetch(authUrl("/token?grant_type=password"), {
        method: "POST",
        headers: {
          "x-memex-key": config.discovery.publishableKey,
          "content-type": "application/json",
        },
        body: JSON.stringify(input),
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
      // A rate limit or an Auth outage says nothing about the password.
      if (login.status === 429 || login.status >= 500) {
        throw await authFailure(login, "Sign-in");
      }
      if (!login.ok) return false;
      const session = passwordSessionSchema.safeParse(await login.json());
      if (!session.success) return false;
      const logout = await fetch(authUrl("/logout?scope=local"), {
        method: "POST",
        headers: {
          "x-memex-key": config.discovery.publishableKey,
          authorization: `Bearer ${session.data.access_token}`,
        },
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
      if (!logout.ok) throw await authFailure(logout, "Sign-out");
      return Boolean(session.data.user.email_confirmed_at);
    },

    async startProviderVerification(input: {
      provider: "google" | "github" | "twitter";
      clientId: string;
      clientSecret: string;
    }) {
      const response = await fetch(
        authUrl("/admin/setup-provider-verification"),
        {
          method: "POST",
          headers: serviceHeaders,
          body: JSON.stringify(input),
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (!response.ok) {
        throw await authFailure(response, "Provider verification");
      }
      return providerVerificationStartSchema.parse(await response.json());
    },

    providerVerificationStatus(
      id: string,
    ): Effect.Effect<
      z.infer<typeof providerVerificationStatusSchema>,
      unknown
    > {
      return Effect.gen(function* () {
        const url = authUrl("/admin/setup-provider-verification");
        url.searchParams.set("id", id);
        const signal = AbortSignal.any([
          yield* Effect.abortSignal,
          AbortSignal.timeout(10_000),
        ]);
        const response = yield* Effect.tryPromise({
          try: () =>
            fetch(url, {
              headers: serviceHeaders,
              redirect: "error",
              cache: "no-store",
              signal,
            }),
          catch: (error) => error,
        });
        if (!response.ok) {
          return yield* Effect.fail(
            yield* Effect.promise(() =>
              authFailure(response, "Provider verification"),
            ),
          );
        }
        const body: unknown = yield* Effect.tryPromise({
          try: () => response.json(),
          catch: (error) => error,
        });
        return yield* Effect.try({
          try: () => providerVerificationStatusSchema.parse(body),
          catch: (error) => error,
        });
      }).pipe(Effect.scoped);
    },
  };
}

export type InstanceAuthAdminService = ReturnType<
  typeof createInstanceAuthAdminService
>;

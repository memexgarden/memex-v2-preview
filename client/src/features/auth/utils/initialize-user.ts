import { Effect } from "effect";
import type { OAuthProviderId } from "@app/common/features/auth/services/types";
import type { Deps, InitializeUserFunctionOutput } from "../logic/types";
import { getClientTimeZone } from "./auth-user-checks";

export type InitializeUserServices = {
  auth: Pick<Deps["services"]["auth"], "getCurrentUser">;
  cloudFunctions: Pick<Deps["services"]["cloudFunctions"], "call">;
  aiRuntime?: Pick<
    NonNullable<Deps["services"]["aiRuntime"]>,
    "listConnections"
  >;
};

export type InitializeUserOptions = {
  accessToken?: string;
  userId?: string;
  providerId?: OAuthProviderId | null;
  providerToken?: string | null;
  sharedInviteKey?: string;
  clientTimeZone?: string | null;
};

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

/** Creates or completes the account's records on the server. */
export function initializeUser(
  services: InitializeUserServices,
  options?: InitializeUserOptions,
): Effect.Effect<InitializeUserFunctionOutput, unknown> {
  return Effect.gen(function* () {
    const currentUser = options?.userId
      ? {
          uid: options.userId,
        }
      : yield* call(() => services.auth.getCurrentUser());
    const clientTimeZone = options?.clientTimeZone ?? getClientTimeZone();
    const result = yield* call(() =>
      services.cloudFunctions.call<InitializeUserFunctionOutput>(
        "initialize-user",
        {
          ...(currentUser?.uid
            ? {
                userId: currentUser.uid,
              }
            : {}),
          ...(options?.providerId && options.providerToken
            ? {
                providerId: options.providerId,
              }
            : {}),
          ...(options?.providerToken
            ? {
                providerToken: options.providerToken,
              }
            : {}),
          ...(options?.sharedInviteKey
            ? {
                sharedInviteKey: options.sharedInviteKey,
              }
            : {}),
          ...(clientTimeZone
            ? {
                clientTimeZone,
              }
            : {}),
        },
        {
          accessToken: options?.accessToken,
        },
      ),
    );
    if (
      options?.providerId === "chatgpt" ||
      options?.providerId === "claude" ||
      options?.providerId === "grok"
    ) {
      // The profile must exist before the runtime can save its connection.
      const { aiRuntime } = services;
      if (!aiRuntime) {
        return yield* Effect.fail(
          new Error("Agent connection service is unavailable"),
        );
      }
      yield* call(() => aiRuntime.listConnections());
    }
    return (
      result ?? {
        ok: true,
      }
    );
  });
}

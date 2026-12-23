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

/** Creates or completes the account's records on the server. */
export async function initializeUser(
  services: InitializeUserServices,
  options?: InitializeUserOptions,
): Promise<InitializeUserFunctionOutput> {
  const currentUser = options?.userId
    ? {
        uid: options.userId,
      }
    : await services.auth.getCurrentUser();
  const clientTimeZone = options?.clientTimeZone ?? getClientTimeZone();
  const result =
    await services.cloudFunctions.call<InitializeUserFunctionOutput>(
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
    );
  if (
    options?.providerId === "chatgpt" ||
    options?.providerId === "claude" ||
    options?.providerId === "grok"
  ) {
    // The profile must exist before the runtime can save its connection.
    if (!services.aiRuntime) {
      throw new Error("Agent connection service is unavailable");
    }
    await services.aiRuntime.listConnections();
  }
  return (
    result ?? {
      ok: true,
    }
  );
}

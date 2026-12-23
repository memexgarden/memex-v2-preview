import { Logic } from "@app/common/features/core/logic/logic";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { SharedInviteOperations } from "../../sharing/types";
import { resolveAuthUserEmailForProfile } from "../utils/anonymous-email";
import type { InitializeUserOutput, InitializeUserPayload } from "../types";

function normalizeXProviderId(providerId: unknown): "twitter" | null {
  return providerId === "twitter" || providerId === "x" ? "twitter" : null;
}

function normalizeTimeZone(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 64) {
    return null;
  }

  try {
    return (
      Intl.DateTimeFormat("en-US", {
        timeZone: trimmed,
      }).resolvedOptions().timeZone || trimmed
    );
  } catch {
    return null;
  }
}

function normalizeSignupIpAddress(value: string | null): string | null {
  const candidate = value
    ?.split(",")
    .map((part) => part.trim())
    .find((part) => part.length > 0);

  if (!candidate || candidate.length > 128) {
    return null;
  }

  return candidate;
}

function normalizeForwardedIpAddress(value: string | null): string | null {
  const forwardedFor = value
    ?.split(",")
    .map((entry) =>
      entry
        .split(";")
        .map((part) => part.trim())
        .find((part) => part.toLowerCase().startsWith("for=")),
    )
    .find((part): part is string => typeof part === "string");

  if (!forwardedFor) {
    return null;
  }

  return normalizeSignupIpAddress(
    forwardedFor.slice("for=".length).replace(/^"|"$/g, ""),
  );
}

function getSignupIpAddress(request: Request): {
  ipAddress: string | null;
  source: string | null;
} {
  const headers = ["cf-connecting-ip", "x-real-ip", "x-forwarded-for"];

  for (const headerName of headers) {
    const ipAddress = normalizeSignupIpAddress(request.headers.get(headerName));
    if (ipAddress) {
      return { ipAddress, source: headerName };
    }
  }

  const forwardedIpAddress = normalizeForwardedIpAddress(
    request.headers.get("forwarded"),
  );
  if (forwardedIpAddress) {
    return { ipAddress: forwardedIpAddress, source: "forwarded" };
  }

  return { ipAddress: null, source: null };
}

type AuthLogicDeps = {
  /** The dependencies of the request that this Logic serves. */
  requestDeps: FunctionHandlerDeps;
  resolvePublicSharedInvite: SharedInviteOperations["resolvePublicSharedInvite"];
};

export class AuthLogic extends Logic<AuthLogicDeps, Record<string, never>> {
  constructor(deps: AuthLogicDeps) {
    super({ deps, initialState: {} });
  }

  async initializeUser(
    payload: InitializeUserPayload | undefined,
  ): Promise<InitializeUserOutput | Response> {
    const { requestDeps } = this.deps;
    const { storage, services, userId } = requestDeps;
    if (!userId) throw new Error("Authentication required");

    const { user, error } = await services.authAdmin.getUserById(userId);
    if (error) {
      console.error(
        "Failed to get user by ID:",
        JSON.stringify(error, null, 2),
      );
      throw new Error(
        `Failed to get user: ${error.message || JSON.stringify(error)}`,
      );
    }
    if (!user) throw new Error("User not found");

    const email = resolveAuthUserEmailForProfile(user);
    const metadata = user.user_metadata ?? {};
    const clientTimeZone =
      normalizeTimeZone(payload?.clientTimeZone) ??
      normalizeTimeZone(metadata.memex_client_time_zone);
    const signupIpAddress = getSignupIpAddress(requestDeps.request);
    const providerId = normalizeXProviderId(payload?.providerId);
    const providerToken =
      providerId === "twitter" && typeof payload?.providerToken === "string"
        ? payload.providerToken
        : null;
    const sharedInviteKey =
      typeof payload?.sharedInviteKey === "string"
        ? payload.sharedInviteKey.trim()
        : "";

    const initializeUserPromise =
      requestDeps.userInitializationWorkflow.initializeUser({
        storage,
        services,
        email,
        userId,
        now: Date.now(),
        name: metadata.full_name ?? metadata.name,
        picture: metadata.avatar_url ?? metadata.picture,
        likelyTimeZone: clientTimeZone,
        likelyTimeZoneSource: clientTimeZone ? "browser" : null,
        signupIpAddress: signupIpAddress.ipAddress,
        signupIpAddressSource: signupIpAddress.source,
        xProfileSetup: {
          apply: (input) =>
            requestDeps.usersWorkflow.xProfileSetup.apply(input),
          providerId,
          providerToken,
        },
        backgroundTaskTracker: requestDeps.backgroundTaskTracker,
      });
    const sharedInvitePromise = sharedInviteKey
      ? (async () => {
          const sharedInvite = await this.deps.resolvePublicSharedInvite({
            publicToken: sharedInviteKey,
            deps: requestDeps,
            createGrantForRequester: true,
          });

          if (!sharedInvite) {
            throw new Error("Invalid shared invite key");
          }

          return sharedInvite;
        })()
      : Promise.resolve(undefined);

    const [initializeResult, sharedInviteResult] = await Promise.allSettled([
      initializeUserPromise,
      sharedInvitePromise,
    ]);

    if (initializeResult.status === "rejected") {
      throw initializeResult.reason;
    }

    if (sharedInviteResult.status === "rejected") {
      throw sharedInviteResult.reason;
    }

    return {
      ok: true,
      ...(sharedInviteResult.value
        ? { sharedInvite: sharedInviteResult.value }
        : {}),
    };
  }
}

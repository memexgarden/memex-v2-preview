import { Effect } from "effect";
import type { UnlinkXProfileOutput } from "@app/common/features/users/handlers/types";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  BackendStorageModules,
  BackendServicesModules,
} from "~/features/core/types";

type AuthIdentity = {
  id?: string;
  identity_id?: string;
  provider?: string;
};

function getBearerToken(request: Request): string {
  const authorization = request.headers.get("authorization")?.trim() ?? "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match?.[1]?.trim()) {
    throw new Error("Missing user authorization token");
  }
  return match[1].trim();
}

function getApiKey(request: Request, accessToken: string): string {
  return request.headers.get("x-memex-key")?.trim() || accessToken;
}

function getIdentityId(identity: AuthIdentity): string | null {
  const identityId = identity.identity_id ?? identity.id;
  return typeof identityId === "string" && identityId.trim().length > 0
    ? identityId.trim()
    : null;
}

function isXIdentity(identity: AuthIdentity): boolean {
  return identity.provider === "x" || identity.provider === "twitter";
}

type UnlinkXProfileDeps = {
  storage: { user: Pick<BackendStorageModules["user"], "updateUser"> };
  services: Pick<BackendServicesModules, "authAdmin" | "users">;
};

export class UnlinkXProfileLogic extends Logic<
  UnlinkXProfileDeps,
  Record<string, never>
> {
  constructor(deps: UnlinkXProfileDeps) {
    super({ deps, initialState: {} });
  }

  execute({
    userId,
    request,
    getApiUrl,
  }: {
    userId: string | null;
    request: Request;
    getApiUrl: () => string;
  }): Effect.Effect<UnlinkXProfileOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { services } = this.deps;
      if (!userId) {
        return yield* Effect.fail(new Error("User must be authenticated"));
      }

      const accessToken = yield* Effect.try({
        try: () => getBearerToken(request),
        catch: (error) => error,
      });
      const { user, error } = yield* Effect.tryPromise({
        try: () => services.authAdmin.getUserById(userId),
        catch: (cause) => cause,
      });
      if (error) {
        return yield* Effect.fail(error);
      }

      const identityIds = ((user?.identities ?? []) as AuthIdentity[])
        .filter(isXIdentity)
        .map(getIdentityId)
        .filter((identityId): identityId is string => identityId != null);

      yield* this.removeIdentities({
        userId,
        identityIds,
        accessToken,
        apiKey: getApiKey(request, accessToken),
        getApiUrl,
      }).pipe(Effect.uninterruptible);

      return {
        unlinkedIdentityIds: identityIds,
      };
    });
  }

  private removeIdentities({
    userId,
    identityIds,
    accessToken,
    apiKey,
    getApiUrl,
  }: {
    userId: string;
    identityIds: string[];
    accessToken: string;
    apiKey: string;
    getApiUrl: () => string;
  }): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { storage, services } = this.deps;
      for (const identityId of identityIds) {
        yield* Effect.tryPromise({
          try: () =>
            services.users.unlinkAuthIdentity({
              apiUrl: getApiUrl(),
              identityId,
              accessToken,
              apiKey,
            }),
          catch: (error) => error,
        });
      }

      yield* Effect.tryPromise({
        try: () =>
          storage.user.updateUser(userId, {
            twitterHandle: null,
            twitterUserId: null,
            twitterProfile: {
              handle: null,
              displayName: null,
              userId: null,
              bio: null,
              profilePictureUrl: null,
            },
          }),
        catch: (error) => error,
      });
    });
  }
}

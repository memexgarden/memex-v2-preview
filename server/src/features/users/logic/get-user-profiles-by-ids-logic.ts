import { Effect } from "effect";
import type {
  GetUserProfilesByIdsInput,
  GetUserProfilesByIdsOutput,
} from "@app/common/features/users/handlers/types";
import { Logic } from "@app/common/features/core/logic/logic";
import type { BackendStorageModules } from "~/features/core/types";

const MAX_USER_PROFILES_PER_REQUEST = 100;

type GetUserProfilesByIdsDeps = {
  storage: Pick<BackendStorageModules, "user">;
};

export class GetUserProfilesByIdsLogic extends Logic<
  GetUserProfilesByIdsDeps,
  Record<string, never>
> {
  constructor(deps: GetUserProfilesByIdsDeps) {
    super({ deps, initialState: {} });
  }

  execute(
    input: GetUserProfilesByIdsInput,
  ): Effect.Effect<GetUserProfilesByIdsOutput, unknown> {
    const { storage } = this.deps;
    const userIds = Array.isArray(input?.userIds)
      ? [
          ...new Set(
            input.userIds
              .filter((userId): userId is string => {
                return typeof userId === "string";
              })
              .map((userId) => userId.trim())
              .filter((userId) => userId.length > 0),
          ),
        ].slice(0, MAX_USER_PROFILES_PER_REQUEST)
      : [];

    if (userIds.length === 0) {
      return Effect.succeed({ profilesByUserId: {} });
    }

    return Effect.tryPromise({
      try: () => storage.user.getPublicUserProfilesByIds(userIds),
      catch: (error) => error,
    }).pipe(
      Effect.map((profiles) => ({
        profilesByUserId: Object.fromEntries(
          profiles.map((profile) => [profile.userId, profile]),
        ),
      })),
    );
  }
}

import type { UserDoc } from "@app/common/features/users/types";
import {
  areCacheValuesEqual,
  keepUnchangedCacheEntries,
} from "./cache-equality";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUIUserStateControllerDeps = Pick<
  GlobalUIPartDeps,
  | "bgModules"
  | "getState"
  | "mergeUserDocIntoPublicProfile"
  | "resolveNextEntitlementsForUser"
  | "setSharedState"
  | "syncContentChangesSubscription"
>;

/**
 * Sets the signed-in user in the global UI state with its entitlements and
 * public profile, and follows the content changes of a new user.
 */
export class GlobalUIUserStateController {
  constructor(private readonly deps: GlobalUIUserStateControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  getCurrentUser = async (openIfNotLoggedIn = false) => {
    const user =
      await this.deps.bgModules.auth.refreshCurrentUser(openIfNotLoggedIn);
    this.setUserState(user, user != null, {
      trustUserEntitlements: true,
    });
  };

  setUserState(
    user: UserDoc | null,
    hasAuthSession: boolean | null = user != null,
    options?: {
      trustUserEntitlements?: boolean;
    },
  ): void {
    const previousUserId = this.state.user?.id?.trim() ?? null;
    const nextEntitlements = this.deps.resolveNextEntitlementsForUser(
      user,
      options,
    );
    const builtUser = user
      ? {
          ...user,
          entitlements: nextEntitlements ?? undefined,
        }
      : null;
    // Keep the current user object when nothing changed, so a repeated
    // auth refresh does not re-render every user subscriber.
    const nextUser =
      this.state.user != null && areCacheValuesEqual(this.state.user, builtUser)
        ? this.state.user
        : builtUser;
    const nextUserId = nextUser?.id.trim() ?? null;

    this.deps.setSharedState({
      user: nextUser,
      hasAuthSession,
      currentUserPublicProfileLoadState:
        previousUserId === nextUserId
          ? this.state.currentUserPublicProfileLoadState
          : "pristine",
      currentUserPublicProfileLoadError:
        previousUserId === nextUserId
          ? this.state.currentUserPublicProfileLoadError
          : null,
      ...(nextUser
        ? {
            publicUserProfilesById: keepUnchangedCacheEntries(
              this.state.publicUserProfilesById,
              {
                ...this.state.publicUserProfilesById,
                [nextUser.id]: this.deps.mergeUserDocIntoPublicProfile(
                  nextUser,
                  this.state.publicUserProfilesById[nextUser.id],
                ),
              },
            ).entries,
          }
        : {}),
    });
    if (previousUserId !== nextUserId) {
      this.deps.syncContentChangesSubscription(nextUserId);
    }
  }
}

import { Effect } from "effect";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import type { UserDoc } from "@app/common/features/users/types";
import {
  areCacheValuesEqual,
  keepUnchangedCacheEntries,
} from "./cache-equality";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUIUserStateControllerDeps = Pick<
  GlobalUIPartDeps,
  | "bgModules"
  | "getSignal"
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
  private readonly refreshRequests = new LatestRequest(() =>
    this.deps.getSignal(),
  );

  constructor(private readonly deps: GlobalUIUserStateControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  getCurrentUser = async (openIfNotLoggedIn = false): Promise<void> => {
    const signal = this.refreshRequests.start();
    // The host can accept a signed-in user directly during this refresh.
    const { user: previous, hasAuthSession } = this.state;
    const isCurrent = () =>
      !signal.aborted &&
      previous?.id === this.state.user?.id &&
      hasAuthSession === this.state.hasAuthSession;
    let user: UserDoc | null;
    try {
      user = await runRpcRead(
        Effect.tryPromise({
          try: () =>
            this.deps.bgModules.auth.refreshCurrentUser(openIfNotLoggedIn),
          catch: (error) => error,
        }),
        signal,
      );
    } catch (error) {
      if (isCurrent()) throw error;
      return;
    }
    if (!isCurrent()) return;
    this.setUserState(user, user != null, { trustUserEntitlements: true });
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
    if (
      previousUserId !== nextUserId ||
      hasAuthSession !== this.state.hasAuthSession
    ) {
      this.refreshRequests.cancel();
    }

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
    if (!this.deps.getSignal().aborted && previousUserId !== nextUserId) {
      this.deps.syncContentChangesSubscription(nextUserId);
    }
  }
}

import { Effect } from "effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { runTask } from "@app/common/features/core/logic/logic-task";
import {
  cacheRead,
  runCacheRead,
  startCacheRead,
  type PendingCacheRead,
} from "@/features/core/utils/cache-read";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { UserDoc } from "@app/common/features/users/types";
import type { PublicUserProfile } from "@app/common/features/users/handlers/types";
import { getAnonymousUserColor } from "@/features/core/utils/annotation-colors/anonymous-user-color";
import { keepUnchangedCacheEntries } from "./cache-equality";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUIPublicProfilesControllerDeps = Pick<
  GlobalUIPartDeps,
  | "bgModules"
  | "getSignal"
  | "getState"
  | "reportContentProcessingError"
  | "services"
  | "setSharedState"
>;

/**
 * Holds the public user profiles cache: the profile of the signed-in user
 * and the profiles that notes and replies show.
 */
export class GlobalUIPublicProfilesController {
  constructor(private readonly deps: GlobalUIPublicProfilesControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  private get signal() {
    return this.deps.getSignal();
  }

  private currentUserPublicProfileHydratedUserId: string | null = null;
  private currentUserPublicProfileHydration: {
    request: LatestRequest;
    userId: string;
    promise: Promise<PublicUserProfile | null>;
  } | null = null;

  private mapUserDocToPublicProfile(user: UserDoc): PublicUserProfile {
    return {
      userId: user.id,
      name: user.name ?? null,
      bio: user.bio ?? null,
      socials: {
        memex: user.memexHandle ?? null,
        x_com: user.twitterHandle ?? null,
        website: user.socialLinks?.website ?? null,
        facebook: user.socialLinks?.facebook ?? null,
        reddit: user.socialLinks?.reddit ?? null,
        tiktok: user.socialLinks?.tiktok ?? null,
        instagram: user.socialLinks?.instagram ?? null,
        substack: user.socialLinks?.substack ?? null,
        youtube: user.socialLinks?.youtube ?? null,
        other: user.socialLinks?.other ?? [],
      },
    };
  }

  mergeUserDocIntoPublicProfile(
    user: UserDoc,
    existingProfile?: PublicUserProfile,
  ): PublicUserProfile {
    const userProfile = this.mapUserDocToPublicProfile(user);
    return {
      ...existingProfile,
      ...userProfile,
      name:
        user.name?.trim() || existingProfile?.name?.trim() || userProfile.name,
      bio: user.bio ?? existingProfile?.bio ?? userProfile.bio,
      color: existingProfile?.color ?? userProfile.color,
      socials: {
        ...existingProfile?.socials,
        ...userProfile.socials,
      },
    };
  }

  applyCurrentUserPublicProfile(profile: PublicUserProfile): void {
    const profileUserId = profile.userId.trim();
    const currentUser = this.state.user;
    if (!currentUser || currentUser.id.trim() !== profileUserId) {
      return;
    }

    const nextUser: UserDoc = {
      ...currentUser,
      name: profile.name,
      bio: profile.bio,
      memexHandle: profile.socials.memex,
      twitterHandle: profile.socials.x_com,
      socialLinks: {
        website: profile.socials.website,
        facebook: profile.socials.facebook,
        reddit: profile.socials.reddit,
        tiktok: profile.socials.tiktok,
        instagram: profile.socials.instagram,
        substack: profile.socials.substack,
        youtube: profile.socials.youtube,
        other: [...(profile.socials.other ?? [])],
      },
    };

    this.deps.setSharedState({
      user: nextUser,
      publicUserProfilesById: {
        ...this.state.publicUserProfilesById,
        [profileUserId]: {
          ...profile,
          userId: profileUserId,
          color: profile.color ?? getAnonymousUserColor(profileUserId),
        },
      },
    });
  }
  private pendingPublicUserProfileRequests = new Map<
    string,
    PendingCacheRead<void>
  >();

  private cancelCurrentProfile(): void {
    this.currentUserPublicProfileHydration?.request.cancel();
    this.currentUserPublicProfileHydration = null;
    this.currentUserPublicProfileHydratedUserId = null;
  }

  cancelPendingReads(): void {
    this.cancelCurrentProfile();
    for (const read of new Set(this.pendingPublicUserProfileRequests.values()))
      read.cancel();
    this.pendingPublicUserProfileRequests.clear();
  }

  /** Records the user whose public profile the boot bundle hydrated. */
  setCurrentUserPublicProfileHydratedUserId(userId: string): void {
    this.cancelCurrentProfile();
    this.currentUserPublicProfileHydratedUserId = userId;
  }

  hydrateCurrentUserPublicProfile = (options?: {
    force?: boolean;
    signal?: AbortSignal;
  }): Promise<PublicUserProfile | null> =>
    runCacheRead(this.readCurrentProfile(options?.force), options?.signal);

  private readCurrentProfile(force = false) {
    return Effect.gen({ self: this }, function* () {
      const userId = this.state.user?.id?.trim();
      if (!userId) {
        this.deps.setSharedState({
          currentUserPublicProfileLoadState: "pristine",
          currentUserPublicProfileLoadError: null,
        });
        return null;
      }

      if (!force && this.currentUserPublicProfileHydratedUserId === userId) {
        this.deps.setSharedState({
          currentUserPublicProfileLoadState: "success",
          currentUserPublicProfileLoadError: null,
        });
        return this.state.publicUserProfilesById[userId] ?? null;
      }

      if (!force && this.currentUserPublicProfileHydration?.userId === userId) {
        const pending = this.currentUserPublicProfileHydration;
        return yield* cacheRead(() => pending.promise);
      }

      const fetchCurrentPublicProfile =
        this.deps.bgModules.userProfile?.fetchCurrentPublicProfile;
      if (typeof fetchCurrentPublicProfile !== "function") {
        this.deps.setSharedState({
          currentUserPublicProfileLoadState: "error",
          currentUserPublicProfileLoadError:
            "Current user public profile is unavailable",
        });
        return this.state.publicUserProfilesById[userId] ?? null;
      }

      this.cancelCurrentProfile();
      const request = new LatestRequest(this.signal);
      const signal = request.start();
      this.deps.setSharedState({
        currentUserPublicProfileLoadState: "running",
        currentUserPublicProfileLoadError: null,
      });
      const work = Effect.gen({ self: this }, function* () {
        let result: PublicUserProfile | null = null;
        const outcome = yield* cacheRead(() =>
          runTask({
            name: "currentUserPublicProfileLoad",
            deps: this.deps,
            signal,
            task: () =>
              cacheRead(() =>
                fetchCurrentPublicProfile.call(this.deps.bgModules.userProfile),
              ).pipe(
                Effect.map((profile) => {
                  if (signal.aborted || this.state.user?.id.trim() !== userId)
                    return;
                  if (profile?.userId.trim() !== userId) {
                    this.deps.setSharedState({
                      currentUserPublicProfileLoadState: "error",
                      currentUserPublicProfileLoadError:
                        "Current user public profile was not found",
                    });
                    return;
                  }
                  result = profile;
                  this.currentUserPublicProfileHydratedUserId = userId;
                  this.applyCurrentUserPublicProfile(profile);
                  if (signal.aborted) return;
                  this.deps.setSharedState({
                    currentUserPublicProfileLoadState: "success",
                    currentUserPublicProfileLoadError: null,
                  });
                }),
              ),
          }),
        );
        if (signal.aborted || this.state.user?.id.trim() !== userId)
          return null;
        if (outcome.kind === "error" || outcome.kind === "defect") {
          if (outcome.kind === "error") {
            this.deps.reportContentProcessingError(
              outcome.error,
              "global-ui-state:current-user-profile",
            );
          }
          this.deps.setSharedState({
            currentUserPublicProfileLoadState: "error",
            currentUserPublicProfileLoadError: outcome.message,
          });
          return this.state.publicUserProfilesById[userId] ?? null;
        }
        return result;
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            request.cancel();
            if (this.currentUserPublicProfileHydration?.request === request) {
              this.currentUserPublicProfileHydration = null;
            }
          }),
        ),
      );
      const promise = runCacheRead(work);
      this.currentUserPublicProfileHydration = { userId, request, promise };
      return yield* cacheRead(() => promise);
    });
  }

  cachePublicUserProfiles = (profiles: PublicUserProfile[]): void => {
    if (profiles.length === 0) {
      return;
    }

    const profilesById = Object.fromEntries(
      profiles
        .map((profile) => ({
          ...profile,
          userId: profile.userId.trim(),
        }))
        .filter((profile) => profile.userId.length > 0)
        .map((profile) => [
          profile.userId,
          {
            ...profile,
            color: profile.color ?? getAnonymousUserColor(profile.userId),
          },
        ]),
    );

    if (Object.keys(profilesById).length === 0) {
      return;
    }

    const currentUserId = this.state.user?.id.trim();
    const includesCurrentUserProfile =
      currentUserId != null && profilesById[currentUserId] != null;
    const nextProfiles = keepUnchangedCacheEntries<PublicUserProfile>(
      this.state.publicUserProfilesById,
      {
        ...this.state.publicUserProfilesById,
        ...profilesById,
      },
    );
    const hasLoadStateChange =
      includesCurrentUserProfile &&
      this.state.currentUserPublicProfileLoadState !== "success";
    if (!nextProfiles.changed && !hasLoadStateChange) {
      return;
    }

    this.deps.setSharedState({
      ...(nextProfiles.changed
        ? { publicUserProfilesById: nextProfiles.entries }
        : {}),
      ...(hasLoadStateChange
        ? { currentUserPublicProfileLoadState: "success" as TaskState }
        : {}),
    });
  };

  cachePublicUserProfile = (profile: PublicUserProfile): void => {
    this.cachePublicUserProfiles([profile]);
  };

  clearPublicUserProfileCache = (userId?: string): void => {
    const normalizedUserId = userId?.trim();
    const pending = this.pendingPublicUserProfileRequests;
    const clearCurrent =
      !normalizedUserId || this.state.user?.id.trim() === normalizedUserId;
    const profiles = { ...this.state.publicUserProfilesById };
    if (!normalizedUserId) {
      this.cancelPendingReads();
    } else {
      if (clearCurrent) this.cancelCurrentProfile();
      delete profiles[normalizedUserId];
      const read = pending.get(normalizedUserId);
      pending.delete(normalizedUserId);
      if (read && ![...pending.values()].includes(read)) read.cancel();
    }
    this.deps.setSharedState({
      publicUserProfilesById: normalizedUserId ? profiles : {},
      ...(clearCurrent
        ? {
            currentUserPublicProfileLoadState: "pristine" as const,
            currentUserPublicProfileLoadError: null,
          }
        : {}),
    });
  };

  loadPublicUserProfileById = (
    userId: string,
    viewer?: AbortSignal,
  ): Promise<PublicUserProfile | null> => {
    const id = userId.trim();
    return runCacheRead(
      this.loadProfiles([id]).pipe(
        Effect.map(() => this.state.publicUserProfilesById[id] ?? null),
      ),
      viewer,
    );
  };

  loadPublicUserProfilesByIds = (
    userIds: string[],
    viewer?: AbortSignal,
  ): Promise<void> => runCacheRead(this.loadProfiles(userIds), viewer);

  private loadProfiles(userIds: string[]) {
    return Effect.gen({ self: this }, function* () {
      const pending = this.pendingPublicUserProfileRequests;
      const waits = new Set<PendingCacheRead<void>>();
      const missing: string[] = [];
      for (const id of new Set(userIds.map((userId) => userId.trim()))) {
        if (!id || this.state.publicUserProfilesById[id]) continue;
        const read = pending.get(id);
        if (read) waits.add(read);
        else missing.push(id);
      }
      if (missing.length) {
        const read: PendingCacheRead<void> = startCacheRead(
          cacheRead(() =>
            this.deps.bgModules.pageInteractions.getUserProfilesByIds({
              userIds: missing,
            }),
          ).pipe(
            Effect.map(({ profilesByUserId }) => {
              const profiles = Object.values(profilesByUserId).filter(
                (profile) => pending.get(profile.userId.trim()) === read,
              );
              this.cachePublicUserProfiles(profiles);
            }),
          ),
          this.signal,
        );
        for (const id of missing) pending.set(id, read);
        read.promise = read.promise.finally(() => {
          for (const id of missing) {
            if (pending.get(id) === read) pending.delete(id);
          }
        });
        waits.add(read);
      }
      yield* cacheRead(() =>
        Promise.all([...waits].map((read) => read.promise)),
      );
    });
  }
}

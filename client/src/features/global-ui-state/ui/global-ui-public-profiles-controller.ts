import type { TaskState } from "@app/common/features/core/logic/logic";
import type { UserDoc } from "@app/common/features/users/types";
import type { PublicUserProfile } from "@app/common/features/users/handlers/types";
import { getAnonymousUserColor } from "@/features/core/utils/annotation-colors/anonymous-user-color";
import { keepUnchangedCacheEntries } from "./cache-equality";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUIPublicProfilesControllerDeps = Pick<
  GlobalUIPartDeps,
  "bgModules" | "getSignal" | "getState" | "services" | "setSharedState"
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
    Promise<Record<string, PublicUserProfile>>
  >();

  /** Records the user whose public profile the boot bundle hydrated. */
  setCurrentUserPublicProfileHydratedUserId(userId: string): void {
    this.currentUserPublicProfileHydratedUserId = userId;
  }

  hydrateCurrentUserPublicProfile = async (options?: {
    force?: boolean;
  }): Promise<PublicUserProfile | null> => {
    const userId = this.state.user?.id?.trim();
    if (!userId) {
      this.deps.setSharedState({
        currentUserPublicProfileLoadState: "pristine",
        currentUserPublicProfileLoadError: null,
      });
      return null;
    }

    if (
      !options?.force &&
      this.currentUserPublicProfileHydratedUserId === userId
    ) {
      this.deps.setSharedState({
        currentUserPublicProfileLoadState: "success",
        currentUserPublicProfileLoadError: null,
      });
      return this.state.publicUserProfilesById[userId] ?? null;
    }

    if (
      !options?.force &&
      this.currentUserPublicProfileHydration?.userId === userId
    ) {
      return this.currentUserPublicProfileHydration.promise;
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

    const hydration: {
      userId: string;
      promise: Promise<PublicUserProfile | null>;
    } = {
      userId,
      promise: Promise.resolve(null),
    };

    const promise = Promise.resolve()
      .then(() =>
        fetchCurrentPublicProfile.call(this.deps.bgModules.userProfile),
      )
      .then((profile) => {
        if (this.signal.aborted || this.state.user?.id?.trim() !== userId) {
          return null;
        }

        if (profile?.userId.trim() === userId) {
          this.currentUserPublicProfileHydratedUserId = userId;
          this.applyCurrentUserPublicProfile(profile);
          this.deps.setSharedState({
            currentUserPublicProfileLoadState: "success",
            currentUserPublicProfileLoadError: null,
          });
        } else {
          this.deps.setSharedState({
            currentUserPublicProfileLoadState: "error",
            currentUserPublicProfileLoadError:
              "Current user public profile was not found",
          });
        }

        return profile;
      })
      .catch((error) => {
        if (this.signal.aborted || this.state.user?.id?.trim() !== userId) {
          return null;
        }
        this.deps.setSharedState({
          currentUserPublicProfileLoadState: "error",
          currentUserPublicProfileLoadError:
            error instanceof Error ? error.message : String(error),
        });
        this.deps.services.logger.error(
          "Failed to hydrate current user public profile",
          { error },
        );
        return this.state.publicUserProfilesById[userId] ?? null;
      })
      .finally(() => {
        if (this.currentUserPublicProfileHydration === hydration) {
          this.currentUserPublicProfileHydration = null;
        }
      });

    hydration.promise = promise;
    this.currentUserPublicProfileHydration = hydration;
    this.deps.setSharedState({
      currentUserPublicProfileLoadState: "running",
      currentUserPublicProfileLoadError: null,
    });

    return promise;
  };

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
    if (!normalizedUserId) {
      this.deps.setSharedState({
        publicUserProfilesById: {},
      });
      this.pendingPublicUserProfileRequests.clear();
      return;
    }

    const nextProfilesById = {
      ...this.state.publicUserProfilesById,
    };
    delete nextProfilesById[normalizedUserId];
    this.pendingPublicUserProfileRequests.delete(normalizedUserId);
    this.deps.setSharedState({
      publicUserProfilesById: nextProfilesById,
    });
  };

  loadPublicUserProfileById = async (
    userId: string,
  ): Promise<PublicUserProfile | null> => {
    const normalizedUserId = userId.trim();
    if (!normalizedUserId) {
      return null;
    }

    const cachedProfile = this.state.publicUserProfilesById[normalizedUserId];
    if (cachedProfile) {
      return cachedProfile;
    }

    const pendingRequest =
      this.pendingPublicUserProfileRequests.get(normalizedUserId);
    if (pendingRequest) {
      const profiles = await pendingRequest;
      if (this.signal.aborted) return null;
      return profiles[normalizedUserId] ?? null;
    }

    await this.loadPublicUserProfilesByIds([normalizedUserId]);
    if (this.signal.aborted) return null;
    return this.state.publicUserProfilesById[normalizedUserId] ?? null;
  };

  loadPublicUserProfilesByIds = async (userIds: string[]): Promise<void> => {
    const normalizedUserIds = [
      ...new Set(userIds.map((userId) => userId.trim())),
    ].filter((userId) => userId.length > 0);
    const pendingRequests = normalizedUserIds
      .map((userId) => this.pendingPublicUserProfileRequests.get(userId))
      .filter((request) => request != null);
    const missingUserIds = normalizedUserIds.filter(
      (userId) =>
        this.state.publicUserProfilesById[userId] == null &&
        !this.pendingPublicUserProfileRequests.has(userId),
    );

    if (missingUserIds.length === 0) {
      await Promise.all(pendingRequests);
      return;
    }

    if (this.signal.aborted) return;
    const request = this.deps.bgModules.pageInteractions
      .getUserProfilesByIds({
        userIds: missingUserIds,
      })
      .then((result) => {
        if (!this.signal.aborted) {
          this.cachePublicUserProfiles(Object.values(result.profilesByUserId));
        }
        return result.profilesByUserId;
      })
      .finally(() => {
        for (const userId of missingUserIds) {
          if (this.pendingPublicUserProfileRequests.get(userId) === request) {
            this.pendingPublicUserProfileRequests.delete(userId);
          }
        }
      });

    for (const userId of missingUserIds) {
      this.pendingPublicUserProfileRequests.set(userId, request);
    }

    await Promise.all([...pendingRequests, request]);
  };
}

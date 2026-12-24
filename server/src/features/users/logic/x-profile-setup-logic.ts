import { Effect } from "effect";
import { getMemexUserAvatarAssetPath } from "~/features/users/utils/user-avatar-url";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  UserDoc,
  UserTwitterProfileMetadata,
} from "@app/common/features/users/types";
import { normalizeTwitterHandle } from "@app/common/features/social-media/utils/normalize-twitter-handle";
import type {
  BackendServicesModules,
  BackendStorageModules,
} from "../../core/types";
import type {
  SyncXProfileInput,
  SyncXProfileOutput,
} from "@app/common/features/users/handlers/types";
import type {
  ApplyXProfileSetupInput,
  ApplyXProfileSetupOutput,
  LinkedXIdentityProfile,
} from "../types";
import type {
  ResolveUserXApiAccess,
  TwitterAuthenticatedUserProfile,
} from "../../twitter/types";
import { UserBannerPlugin } from "./user-banner-plugin";
import {
  emptyXIdentityProfile,
  getHighQualityXProfileImageUrl,
  getLatestLinkedXIdentityProfile,
  getLinkedXIdentityProfilesFromAdminUser,
  normalizeText,
} from "../utils/x-identity-profile";

const MAX_MEMEX_HANDLE_ATTEMPTS = 100;
const TCO_URL_PATTERN = /https?:\/\/(?:www\.)?t\.co\/[A-Za-z0-9_-]+/gi;

type XProfileSetupDeps = {
  storage: Pick<BackendStorageModules, "user" | "users" | "twitterCredentials">;
  services: Pick<
    BackendServicesModules,
    "authAdmin" | "logger" | "twitter" | "users" | "xOwnKeys"
  >;
  resolveUserXApiAccess: ResolveUserXApiAccess;
  getServerTimestamp: () => number;
};

const attempt = <A>(run: () => Promise<A>): Effect.Effect<A, unknown> =>
  Effect.tryPromise({ try: run, catch: (error) => error });

/** An answer of X without the expected shape is an error, not a defect. */
const attemptSync = <A>(run: () => A): Effect.Effect<A, unknown> =>
  Effect.try({ try: run, catch: (error) => error });

function toLinkedXIdentityProfile(
  profile: TwitterAuthenticatedUserProfile,
): LinkedXIdentityProfile {
  return {
    bio: normalizeText(profile.description),
    displayName: normalizeText(profile.name),
    twitterHandle: normalizeTwitterHandle(profile.username),
    twitterUserId: normalizeText(profile.id),
    profileImageUrl: getHighQualityXProfileImageUrl(profile.profileImageUrl),
    profileBannerUrl: normalizeText(profile.profileBannerUrl),
  };
}

function fetchLinkedXIdentityProfile(
  userId: string,
  deps: XProfileSetupDeps,
): Effect.Effect<LinkedXIdentityProfile | null, unknown> {
  return Effect.gen(function* () {
    const { user: adminUser, error } = yield* attempt(() =>
      deps.services.authAdmin.getUserById(userId),
    );
    if (error) {
      return yield* Effect.fail(error);
    }
    return yield* attemptSync(() =>
      getLatestLinkedXIdentityProfile(
        getLinkedXIdentityProfilesFromAdminUser(adminUser),
      ),
    );
  });
}

function fetchPublicXProfile(
  params: {
    userId: string;
    twitterHandle?: string | null;
    twitterUserId?: string | null;
  },
  deps: XProfileSetupDeps,
  options: {
    throwOnError?: boolean;
  } = {},
): Effect.Effect<LinkedXIdentityProfile, unknown> {
  const twitterHandle = normalizeTwitterHandle(params.twitterHandle);
  const twitterUserId = normalizeText(params.twitterUserId);
  if (!twitterHandle && !twitterUserId) {
    return Effect.succeed(emptyXIdentityProfile());
  }

  return Effect.gen(function* () {
    const access = yield* attempt(() =>
      deps.resolveUserXApiAccess({
        twitterCredentials: deps.storage.twitterCredentials,
        xOwnKeys: deps.services.xOwnKeys,
        userId: params.userId,
      }),
    );
    const bearer =
      access.source === "own_keys"
        ? { bearerToken: access.keys.bearerToken }
        : undefined;
    const profile = yield* attempt(() =>
      twitterHandle
        ? deps.services.twitter.fetchPublicXUserProfileByUsername(
            twitterHandle,
            bearer,
          )
        : deps.services.twitter.fetchPublicXUserProfileByUserId(
            twitterUserId ?? "",
            bearer,
          ),
    );
    return yield* attemptSync(() => toLinkedXIdentityProfile(profile));
  }).pipe(
    Effect.catch((error) => {
      if (options.throwOnError) {
        return Effect.fail(error);
      }

      deps.services.logger.error("Failed to fetch public X profile", {
        error,
      });
      return Effect.succeed(
        emptyXIdentityProfile({
          twitterHandle,
          twitterUserId,
        }),
      );
    }),
  );
}

function mergeXProfiles(
  primary: LinkedXIdentityProfile,
  fallback: LinkedXIdentityProfile | null,
): LinkedXIdentityProfile {
  return {
    bio: primary.bio ?? fallback?.bio ?? null,
    displayName: primary.displayName ?? fallback?.displayName ?? null,
    twitterHandle: primary.twitterHandle ?? fallback?.twitterHandle ?? null,
    twitterUserId: primary.twitterUserId ?? fallback?.twitterUserId ?? null,
    profileImageUrl:
      primary.profileImageUrl ?? fallback?.profileImageUrl ?? null,
    profileBannerUrl:
      primary.profileBannerUrl ?? fallback?.profileBannerUrl ?? null,
  };
}

function resolveTcoUrlsInXBio(
  bio: string,
  deps: XProfileSetupDeps,
): Effect.Effect<string> {
  const urls = Array.from(new Set(bio.match(TCO_URL_PATTERN) ?? []));
  return Effect.forEach(
    urls,
    (url) =>
      attempt(() => deps.services.twitter.resolveTcoUrl(url)).pipe(
        Effect.catch((error) => {
          deps.services.logger.error("Failed to resolve X bio t.co URL", {
            error,
          });
          return Effect.succeed(url);
        }),
        Effect.map((resolvedUrl) => [url, resolvedUrl] as const),
      ),
    { concurrency: "unbounded" },
  ).pipe(
    Effect.map((entries) => {
      const resolvedUrls = new Map(entries);
      return bio.replace(
        TCO_URL_PATTERN,
        (url) => resolvedUrls.get(url) ?? url,
      );
    }),
  );
}

function resolveXProfileBioUrls(
  profile: LinkedXIdentityProfile | null,
  deps: XProfileSetupDeps,
): Effect.Effect<LinkedXIdentityProfile | null> {
  if (!profile?.bio) {
    return Effect.succeed(profile);
  }

  return resolveTcoUrlsInXBio(profile.bio, deps).pipe(
    Effect.map((bio) => ({ ...profile, bio })),
  );
}

function resolveXProfile(
  input: ApplyXProfileSetupInput,
  deps: XProfileSetupDeps,
): Effect.Effect<LinkedXIdentityProfile | null, unknown> {
  return Effect.gen(function* () {
    const providerToken = normalizeText(input.providerToken);
    const inputTwitterHandle = normalizeTwitterHandle(input.twitterHandle);
    const inputTwitterUserId = normalizeText(input.twitterUserId);

    if (providerToken) {
      const authenticatedProfile = yield* attempt(() =>
        deps.services.twitter.fetchAuthenticatedUserProfile({
          accessToken: providerToken,
        }),
      );
      const profile = yield* attemptSync(() =>
        toLinkedXIdentityProfile(authenticatedProfile),
      );

      if (
        profile.twitterHandle &&
        (!profile.bio ||
          !profile.displayName ||
          !profile.profileImageUrl ||
          !profile.profileBannerUrl)
      ) {
        const publicProfile = yield* fetchPublicXProfile(
          { userId: input.userId, twitterHandle: profile.twitterHandle },
          deps,
        );
        return mergeXProfiles(profile, publicProfile);
      }

      return profile;
    }

    if (inputTwitterHandle || inputTwitterUserId) {
      return yield* fetchPublicXProfile(
        {
          userId: input.userId,
          twitterHandle: inputTwitterHandle,
          twitterUserId: inputTwitterUserId,
        },
        deps,
        { throwOnError: input.requireFetchedProfile },
      );
    }

    const linkedProfile = yield* fetchLinkedXIdentityProfile(
      input.userId,
      deps,
    );
    if (!linkedProfile) {
      return null;
    }

    const publicProfile = yield* fetchPublicXProfile(
      {
        userId: input.userId,
        twitterHandle: linkedProfile.twitterHandle,
        twitterUserId: linkedProfile.twitterUserId,
      },
      deps,
    );

    return mergeXProfiles(publicProfile, linkedProfile);
  });
}

function replaceUserAvatarFromXProfileImage(
  userId: string,
  profileImageUrl: string | null,
  deps: XProfileSetupDeps,
): Effect.Effect<void> {
  if (!profileImageUrl) {
    return Effect.void;
  }

  const { users } = deps.storage;
  const path = getMemexUserAvatarAssetPath(userId);
  return Effect.gen(function* () {
    const { bytes, mimeType } = yield* attempt(() =>
      deps.services.users.fetchRemoteXAvatarImage(profileImageUrl),
    );

    if (yield* attempt(() => users.hasUserImageAsset(path))) {
      let backupIndex = 1;
      while (
        yield* attempt(() => users.hasUserImageAsset(`${path}_${backupIndex}`))
      ) {
        backupIndex += 1;
      }

      yield* attempt(() =>
        users.moveUserImageAsset(path, `${path}_${backupIndex}`),
      );
    }

    yield* attempt(() =>
      users.uploadUserImageAsset({ path, bytes, contentType: mimeType }),
    );
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() =>
        deps.services.logger.error(
          "Failed to store X profile image as user avatar",
          { error },
        ),
      ),
    ),
  );
}

function resolveAvailableMemexHandle(
  params: {
    twitterHandle: string;
    currentUserId: string;
  },
  deps: XProfileSetupDeps,
): Effect.Effect<string | null, unknown> {
  return Effect.gen(function* () {
    for (let index = 0; index < MAX_MEMEX_HANDLE_ATTEMPTS; index += 1) {
      const candidate =
        index === 0 ? params.twitterHandle : `${params.twitterHandle}_${index}`;
      const isAvailable = yield* attempt(() =>
        deps.storage.user.isMemexHandleAvailable({
          handle: candidate,
          currentUserId: params.currentUserId,
        }),
      );
      if (isAvailable) {
        return candidate;
      }
    }

    return null;
  });
}

function loadCurrentUserForMissingProfileUpdates(
  input: ApplyXProfileSetupInput,
  deps: XProfileSetupDeps,
): Effect.Effect<UserDoc | null, unknown> {
  if (!input.assignMemexHandleIfMissing && !input.assignDisplayNameIfMissing) {
    return Effect.succeed(null);
  }

  return deps.storage.user.getUserEffect(input.userId);
}

function resolveMissingMemexHandleUpdate(
  input: ApplyXProfileSetupInput,
  profile: LinkedXIdentityProfile,
  currentUser: UserDoc | null,
  deps: XProfileSetupDeps,
): Effect.Effect<string | null, unknown> {
  if (!input.assignMemexHandleIfMissing || !profile.twitterHandle) {
    return Effect.succeed(null);
  }

  if (normalizeText(currentUser?.memexHandle)) {
    return Effect.succeed(null);
  }

  return resolveAvailableMemexHandle(
    {
      twitterHandle: profile.twitterHandle,
      currentUserId: input.userId,
    },
    deps,
  );
}

function resolveMissingDisplayNameUpdate(
  input: ApplyXProfileSetupInput,
  profile: LinkedXIdentityProfile,
  currentUser: UserDoc | null,
): string | null {
  if (!input.assignDisplayNameIfMissing || !profile.displayName) {
    return null;
  }
  if (normalizeText(currentUser?.name)) {
    return null;
  }

  return profile.displayName;
}

function buildTwitterProfileMetadata(
  profile: LinkedXIdentityProfile,
): UserTwitterProfileMetadata {
  return {
    handle: profile.twitterHandle,
    displayName: profile.displayName,
    userId: profile.twitterUserId,
    bio: profile.bio,
    profilePictureUrl: profile.profileImageUrl,
    ...(profile.profileBannerUrl
      ? { profileBannerUrl: profile.profileBannerUrl }
      : {}),
  };
}

export class XProfileSetupLogic extends Logic<
  XProfileSetupDeps,
  Record<string, never>,
  never,
  { banner: UserBannerPlugin }
> {
  constructor(deps: XProfileSetupDeps) {
    super({
      deps,
      initialState: {},
      plugins: {
        banner: ({ storage }) =>
          new UserBannerPlugin({ storage: storage.users }),
      },
    });
  }

  sync({
    input,
    userId,
  }: {
    input: SyncXProfileInput;
    userId: string | null;
  }): Effect.Effect<SyncXProfileOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (!userId) {
        return yield* Effect.fail(new Error("User must be authenticated"));
      }

      const result = yield* this.applyProfile(
        {
          userId,
          providerToken: normalizeText(input.providerToken),
          assignMemexHandleIfMissing: true,
          assignDisplayNameIfMissing: true,
          requireProfileIdentifier: true,
        },
        this.deps.getServerTimestamp,
      );

      if (!result) {
        return yield* Effect.fail(
          new Error("Missing linked X profile metadata"),
        );
      }

      return {
        profile: {
          bio: result.profile.bio,
          twitterHandle: result.profile.twitterHandle,
          profileImageUrl: result.profile.profileImageUrl,
          profileBannerUrl: result.profile.profileBannerUrl,
        },
      };
    });
  }

  apply(
    input: ApplyXProfileSetupInput,
  ): Effect.Effect<ApplyXProfileSetupOutput | null, unknown> {
    return this.applyProfile(input);
  }

  private applyProfile(
    input: ApplyXProfileSetupInput,
    getServerTimestamp?: () => number,
  ): Effect.Effect<ApplyXProfileSetupOutput | null, unknown> {
    return Effect.gen({ self: this }, function* () {
      const deps = this.deps;
      const profile = yield* resolveXProfileBioUrls(
        yield* resolveXProfile(input, deps),
        deps,
      );
      if (!profile?.twitterHandle && !profile?.twitterUserId && !profile?.bio) {
        if (input.requireProfileIdentifier) {
          return yield* Effect.fail(
            new Error("Missing linked X profile metadata"),
          );
        }

        return null;
      }

      const currentUser = yield* loadCurrentUserForMissingProfileUpdates(
        input,
        deps,
      );
      const assignedMemexHandle = yield* resolveMissingMemexHandleUpdate(
        input,
        profile,
        currentUser,
        deps,
      );
      const assignedDisplayName = resolveMissingDisplayNameUpdate(
        input,
        profile,
        currentUser,
      );
      const updates: Partial<UserDoc> = {
        bio: profile.bio,
        twitterHandle: profile.twitterHandle,
        twitterUserId: profile.twitterUserId,
        twitterProfile: buildTwitterProfileMetadata(profile),
      };
      if (assignedMemexHandle) {
        updates.memexHandle = assignedMemexHandle;
      }
      if (assignedDisplayName) {
        updates.name = assignedDisplayName;
      }

      yield* this.storeProfile({
        userId: input.userId,
        profile,
        updates,
        getServerTimestamp,
      }).pipe(Effect.uninterruptible);

      return {
        profile,
        assignedMemexHandle,
      };
    });
  }

  private storeProfile({
    userId,
    profile,
    updates,
    getServerTimestamp,
  }: {
    userId: string;
    profile: LinkedXIdentityProfile;
    updates: Partial<UserDoc>;
    getServerTimestamp?: () => number;
  }): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      yield* attempt(() => this.deps.storage.user.updateUser(userId, updates));
      yield* replaceUserAvatarFromXProfileImage(
        userId,
        profile.profileImageUrl,
        this.deps,
      );
      yield* this.replaceUserBanner({
        userId,
        profileBannerUrl: profile.profileBannerUrl,
        getServerTimestamp,
      });
    });
  }

  private replaceUserBanner({
    userId,
    profileBannerUrl,
    getServerTimestamp,
  }: {
    userId: string;
    profileBannerUrl: string | null;
    getServerTimestamp?: () => number;
  }): Effect.Effect<void> {
    if (!profileBannerUrl) {
      return Effect.void;
    }

    return Effect.gen({ self: this }, function* () {
      const now = getServerTimestamp?.();
      const { bytes, mimeType } = yield* attempt(() =>
        this.deps.services.users.fetchRemoteXBannerImage(profileBannerUrl),
      );
      yield* this.plugins.banner.upload({
        userId,
        bytes,
        mimeType,
        backupExisting: true,
        now,
      });
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() =>
          this.deps.services.logger.error(
            "Failed to store X profile banner as user banner",
            { error },
          ),
        ),
      ),
    );
  }
}

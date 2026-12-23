import type { UsageEntitlement } from "@app/common/features/entitlements/types";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import { serializeUserSettingsForStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import type {
  UserDoc,
  UserProfileSocialLinks,
  UserSettings,
  UserTwitterProfileMetadata,
} from "@app/common/features/users/types";
import type { UserPublicProfileRow } from "@app/common/features/users/utils/user-row-mapping";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import { getNowIso } from "@app/common/features/core/database/database-helpers";
import type { TablesInsert } from "@app/common/features/core/database/database.types";
import type { CreateResult } from "@app/common/features/core/database/types";
import {
  getTwitterHandleFromPublicProfileMetadata,
  mapUserPublicProfileSocialLinks,
  normalizeNullableString,
  normalizeUserTwitterProfileMetadata,
  serializeUserPublicProfileMetadata,
} from "@app/common/features/core/utils/settings/public-profile-metadata";
import {
  isMissingBetaChannelColumnError,
  isMissingFeaturebaseSignedUpColumnError,
  isMissingOnboardingPathColumnError,
  isMissingSignupLocationMetadataColumnError,
  isUserProfileProvisioningDelayError,
} from "../utils/users-storage-errors";

/** What the profile writes need from the users storage. */
export interface UserProfileWriteDeps {
  storage: CommonDataClient;
  clearUserCache: (userId: string) => void;
  getPublicProfileRow: (userId: string) => Promise<UserPublicProfileRow | null>;
}

export interface NewUser {
  email: string;
  id: string;
  name?: string | null;
  bio?: string | null;
  memexHandle?: string | null;
  socialLinks?: UserProfileSocialLinks;
  picture?: string | null;
  featurebaseJwtToken?: string | null;
  featurebaseSignedUp?: boolean;
  betaChannel?: boolean;
  twitterUserId?: string | null;
  twitterHandle?: string | null;
  twitterProfile?: Partial<UserTwitterProfileMetadata> | null;
  isTwitterBotPlaceholder?: boolean;
  likelyTimeZone?: string | null;
  likelyTimeZoneSource?: string | null;
  signupIpAddress?: string | null;
  signupIpAddressSource?: string | null;
  settings?: UserSettings;
  entitlements?: UsageEntitlement;
  onboardingPath?: OnboardingPathDoc;
  now?: number;
}

export async function createUserProfiles(
  deps: UserProfileWriteDeps,
  user: NewUser,
): Promise<CreateResult> {
  const now = getNowIso(user.now);
  const row: TablesInsert<"user_profiles"> = {
    id: user.id,
    email: user.email,
    picture: user.picture ?? null,
    featurebase_jwt_token: user.featurebaseJwtToken ?? null,
    featurebase_signed_up: user.featurebaseSignedUp ?? false,
    beta_channel: user.betaChannel ?? false,
    twitter_user_id: user.twitterUserId ?? null,
    is_twitter_bot_placeholder: user.isTwitterBotPlaceholder ?? false,
    likely_time_zone: user.likelyTimeZone ?? null,
    likely_time_zone_source: user.likelyTimeZoneSource ?? null,
    signup_ip_address: user.signupIpAddress ?? null,
    signup_ip_address_source: user.signupIpAddressSource ?? null,
    settings: serializeUserSettingsForStorage(
      user.settings,
    ) as TablesInsert<"user_profiles">["settings"],
    entitlements: (user.entitlements ??
      {}) as TablesInsert<"user_profiles">["entitlements"],
    onboarding_path: (user.onboardingPath ??
      {}) as TablesInsert<"user_profiles">["onboarding_path"],
    created_at: now,
    updated_at: now,
  };
  const publicProfileRow = {
    user_id: user.id,
    display_name: user.name ?? null,
    bio: user.bio ?? null,
    memex_handle: normalizeNullableString(user.memexHandle),
    metadata: serializeUserPublicProfileMetadata({
      socialLinks: user.socialLinks,
      twitterHandle: user.twitterHandle,
      twitterUserId: user.twitterUserId,
      twitterProfile: user.twitterProfile,
    }),
    created_at: now,
    updated_at: now,
  };
  const maxAttempts = 50;
  let omitOnboardingPath = false;
  let omitFeaturebaseSignedUp = false;
  let omitBetaChannel = false;
  let omitSignupLocationMetadata = false;

  const buildPrivateProfileRow = () => {
    const nextRow: TablesInsert<"user_profiles"> = { ...row };
    if (omitOnboardingPath) {
      delete nextRow.onboarding_path;
    }
    if (omitFeaturebaseSignedUp) {
      delete nextRow.featurebase_signed_up;
    }
    if (omitBetaChannel) {
      delete nextRow.beta_channel;
    }
    if (omitSignupLocationMetadata) {
      delete nextRow.likely_time_zone;
      delete nextRow.likely_time_zone_source;
      delete nextRow.signup_ip_address;
      delete nextRow.signup_ip_address_source;
    }
    return nextRow;
  };

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    let error: unknown = null;
    while (true) {
      ({ error } = await deps.storage
        .from("user_profiles")
        .upsert(buildPrivateProfileRow()));

      if (
        error &&
        isMissingOnboardingPathColumnError(error) &&
        !omitOnboardingPath
      ) {
        console.warn(
          "user_profiles.onboarding_path missing in schema; retrying createUser without onboarding_path",
        );
        omitOnboardingPath = true;
        continue;
      }
      if (
        error &&
        isMissingFeaturebaseSignedUpColumnError(error) &&
        !omitFeaturebaseSignedUp
      ) {
        omitFeaturebaseSignedUp = true;
        continue;
      }
      if (error && isMissingBetaChannelColumnError(error) && !omitBetaChannel) {
        omitBetaChannel = true;
        continue;
      }
      if (
        error &&
        isMissingSignupLocationMetadataColumnError(error) &&
        !omitSignupLocationMetadata
      ) {
        omitSignupLocationMetadata = true;
        continue;
      }
      break;
    }
    if (!error) {
      const { error: publicProfileError } = await deps.storage
        .from("user_public_profiles")
        .upsert(publicProfileRow, { onConflict: "user_id" });
      if (publicProfileError) {
        throw publicProfileError;
      }

      deps.clearUserCache(user.id);
      return { id: user.id };
    }

    if (
      !isUserProfileProvisioningDelayError(error) ||
      attempt === maxAttempts - 1
    ) {
      const errorDetails =
        error && typeof error === "object"
          ? (error as { message?: unknown; code?: unknown })
          : {};
      console.error(
        "Failed to create user in database:",
        JSON.stringify(error, null, 2),
      );
      throw new Error(
        `Failed to create user: ${errorDetails.message || errorDetails.code || JSON.stringify(error)}`,
      );
    }

    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  return { id: user.id };
}

export async function updateUserProfiles(
  deps: UserProfileWriteDeps,
  userId: string,
  userData: Partial<UserDoc>,
): Promise<void> {
  deps.clearUserCache(userId);
  const { updated_at, created_at, id, ...rest } = userData;

  const privateUpdates: Record<string, unknown> = {
    updated_at: getNowIso(),
  };
  const publicUpdates: TablesInsert<"user_public_profiles"> = {
    user_id: userId,
    updated_at: getNowIso(),
  };
  let shouldUpdatePrivateProfile = false;
  let shouldUpdatePublicProfile = false;
  let shouldUpdatePublicMetadata = false;

  if (rest.email !== undefined) {
    privateUpdates.email = rest.email;
    shouldUpdatePrivateProfile = true;
  }
  if (rest.name !== undefined) {
    publicUpdates.display_name = rest.name;
    shouldUpdatePublicProfile = true;
  }
  if (rest.bio !== undefined) {
    publicUpdates.bio = rest.bio;
    shouldUpdatePublicProfile = true;
  }
  if (rest.memexHandle !== undefined) {
    publicUpdates.memex_handle = normalizeNullableString(rest.memexHandle);
    shouldUpdatePublicProfile = true;
  }
  if (rest.socialLinks !== undefined) {
    shouldUpdatePublicProfile = true;
    shouldUpdatePublicMetadata = true;
  }
  if (rest.picture !== undefined) {
    privateUpdates.picture = rest.picture;
    shouldUpdatePrivateProfile = true;
  }
  if (rest.featurebaseJwtToken !== undefined) {
    privateUpdates.featurebase_jwt_token = rest.featurebaseJwtToken;
    shouldUpdatePrivateProfile = true;
  }
  if (rest.featurebaseSignedUp !== undefined) {
    privateUpdates.featurebase_signed_up = rest.featurebaseSignedUp;
    shouldUpdatePrivateProfile = true;
  }
  if (rest.betaChannel !== undefined) {
    privateUpdates.beta_channel = rest.betaChannel;
    shouldUpdatePrivateProfile = true;
  }
  if (rest.twitterUserId !== undefined) {
    privateUpdates.twitter_user_id = rest.twitterUserId;
    shouldUpdatePrivateProfile = true;
    shouldUpdatePublicProfile = true;
    shouldUpdatePublicMetadata = true;
  }
  if (rest.twitterHandle !== undefined) {
    shouldUpdatePublicProfile = true;
    shouldUpdatePublicMetadata = true;
  }
  if (rest.twitterProfile !== undefined) {
    shouldUpdatePublicProfile = true;
    shouldUpdatePublicMetadata = true;
  }
  if (rest.isTwitterBotPlaceholder !== undefined) {
    privateUpdates.is_twitter_bot_placeholder = rest.isTwitterBotPlaceholder;
    shouldUpdatePrivateProfile = true;
  }
  if (rest.settings !== undefined) {
    privateUpdates.settings = rest.settings;
    shouldUpdatePrivateProfile = true;
  }
  if (rest.entitlements !== undefined) {
    privateUpdates.entitlements = rest.entitlements;
    shouldUpdatePrivateProfile = true;
  }
  if (rest.onboardingPath !== undefined) {
    privateUpdates.onboarding_path = rest.onboardingPath;
    shouldUpdatePrivateProfile = true;
  }

  if (shouldUpdatePublicMetadata) {
    const currentPublicProfile = await deps.getPublicProfileRow(userId);
    publicUpdates.metadata = serializeUserPublicProfileMetadata({
      socialLinks:
        rest.socialLinks !== undefined
          ? rest.socialLinks
          : mapUserPublicProfileSocialLinks(currentPublicProfile?.metadata),
      twitterHandle:
        rest.twitterHandle !== undefined
          ? rest.twitterHandle
          : getTwitterHandleFromPublicProfileMetadata(
              currentPublicProfile?.metadata,
            ),
      twitterUserId:
        rest.twitterUserId !== undefined
          ? rest.twitterUserId
          : normalizeUserTwitterProfileMetadata(currentPublicProfile?.metadata)
              .userId,
      twitterProfile: rest.twitterProfile,
      currentMetadata: currentPublicProfile?.metadata,
    });
  }

  const shouldTouchPrivateProfileAfterPublicUpdate =
    shouldUpdatePublicProfile && !shouldUpdatePrivateProfile;

  if (shouldUpdatePrivateProfile) {
    const legacyUpdate = { ...privateUpdates };
    while (true) {
      const { error } = await deps.storage
        .from("user_profiles")
        .update(legacyUpdate)
        .eq("id", userId);
      if (
        error &&
        isMissingOnboardingPathColumnError(error) &&
        "onboarding_path" in legacyUpdate
      ) {
        console.warn(
          "user_profiles.onboarding_path missing in schema; retrying updateUser without onboarding_path",
        );
        delete legacyUpdate.onboarding_path;
        continue;
      }
      if (
        error &&
        isMissingFeaturebaseSignedUpColumnError(error) &&
        "featurebase_signed_up" in legacyUpdate
      ) {
        delete legacyUpdate.featurebase_signed_up;
        continue;
      }
      if (
        error &&
        isMissingBetaChannelColumnError(error) &&
        "beta_channel" in legacyUpdate
      ) {
        delete legacyUpdate.beta_channel;
        continue;
      }
      if (error) {
        throw error;
      }
      break;
    }

    if (Object.keys(legacyUpdate).length === 1 && legacyUpdate.updated_at) {
      shouldUpdatePrivateProfile = false;
    }
  }

  if (shouldUpdatePublicProfile) {
    const { error } = await deps.storage
      .from("user_public_profiles")
      .upsert(publicUpdates, { onConflict: "user_id" });
    if (error) {
      throw error;
    }
  }

  if (shouldTouchPrivateProfileAfterPublicUpdate) {
    const { error } = await deps.storage
      .from("user_profiles")
      .update(privateUpdates)
      .eq("id", userId);
    if (error) {
      throw error;
    }
  }

  deps.clearUserCache(userId);
}

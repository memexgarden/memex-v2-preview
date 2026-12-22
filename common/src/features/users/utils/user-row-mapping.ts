import type { PublicUserProfile } from "@app/common/features/users/handlers/types";
import { sanitizeUserSettingsForProfileCache } from "@app/common/features/core/utils/settings/user-settings-serialization";
import {
  getTwitterHandleFromPublicProfileMetadata,
  getTwitterUserIdFromPublicProfileMetadata,
  mapUserPublicProfileSocialLinks,
  normalizeUserTwitterProfileMetadata,
} from "@app/common/features/core/utils/settings/public-profile-metadata";
import type {
  PageUserProfile,
  UserDoc,
} from "@app/common/features/users/types";
import type { UsageEntitlement } from "@app/common/features/entitlements/types";
import { resolveStoredBillingPlanId } from "@app/common/features/entitlements/types";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import { normalizeUsageMicros } from "@app/common/features/usage-pricing/types";
import { mapTimestamps } from "@app/common/features/core/database/database-helpers";

export type PageUserProfileRpcRow = {
  user_id: string | null;
  updated_at: string | null;
  entitlements: unknown;
  settings: unknown;
  featurebase_jwt_token: string | null;
  featurebase_signed_up: boolean | null;
  beta_channel: boolean | null;
  is_admin: boolean | null;
  likely_time_zone: string | null;
  likely_time_zone_source: string | null;
  signup_ip_address: string | null;
  signup_ip_address_source: string | null;
  onboarding_path: unknown;
};

export type UserPublicProfileRow = {
  user_id: string;
  display_name: string | null;
  bio: string | null;
  memex_handle: string | null;
  metadata: unknown;
  created_at?: string;
  updated_at?: string;
};

export function mapPublicProfileRowToPublicUserProfile(
  row: UserPublicProfileRow,
): PublicUserProfile {
  const socialLinks = mapUserPublicProfileSocialLinks(row.metadata);
  return {
    userId: row.user_id,
    name: row.display_name,
    bio: row.bio,
    socials: {
      memex: row.memex_handle,
      x_com: getTwitterHandleFromPublicProfileMetadata(row.metadata),
      website: socialLinks.website,
      facebook: socialLinks.facebook,
      reddit: socialLinks.reddit,
      tiktok: socialLinks.tiktok,
      instagram: socialLinks.instagram,
      substack: socialLinks.substack,
      youtube: socialLinks.youtube,
      other: socialLinks.other,
    },
  };
}

export function mapEntitlements(
  rawEntitlements: unknown,
): UsageEntitlement | undefined {
  if (
    !rawEntitlements ||
    typeof rawEntitlements !== "object" ||
    Array.isArray(rawEntitlements) ||
    Object.keys(rawEntitlements).length === 0
  ) {
    return undefined;
  }

  const record = rawEntitlements as Record<string, unknown>;
  const currentPlanId = resolveStoredBillingPlanId(record.currentPlanId);
  const usageBalancePaygMicros = normalizeUsageMicros(
    Number(record.usageBalancePaygMicros),
  );
  const usageBalanceSubscriptionMicros = normalizeUsageMicros(
    Number(record.usageBalanceSubscriptionMicros),
  );
  const selfHostPreorderedAt = Number(record.selfHostPreorderedAt);

  return {
    status:
      record.status === "cancelled"
        ? "cancelled"
        : record.status === "pristine"
          ? "pristine"
          : "active",
    usageBalancePaygMicros,
    usageBalanceSubscriptionMicros,
    ...(Number.isFinite(selfHostPreorderedAt) && selfHostPreorderedAt > 0
      ? { selfHostPreorderedAt }
      : {}),
    createdAt: Number(record.createdAt ?? Date.now()),
    updatedAt: Number(record.updatedAt ?? Date.now()),
    lemonsqueezyId:
      typeof record.lemonsqueezyId === "string"
        ? record.lemonsqueezyId
        : undefined,
    currentPlanId,
  };
}

export function mapPageUserProfile(
  row: PageUserProfileRpcRow | null | undefined,
): PageUserProfile | null {
  if (!row || typeof row.user_id !== "string") {
    return null;
  }
  const updatedAt =
    typeof row.updated_at === "string"
      ? Date.parse(row.updated_at)
      : Number.NaN;

  return {
    userId: row.user_id,
    updated_at: Number.isFinite(updatedAt) ? updatedAt : Date.now(),
    entitlements: mapEntitlements(row.entitlements) ?? null,
    featurebaseJwtToken: row.featurebase_jwt_token,
    featurebaseSignedUp: row.featurebase_signed_up === true,
    betaChannel: row.beta_channel === true,
    isAdmin: row.is_admin === true,
    likelyTimeZone: row.likely_time_zone,
    likelyTimeZoneSource: row.likely_time_zone_source,
    signupIpAddress: row.signup_ip_address,
    signupIpAddressSource: row.signup_ip_address_source,
    onboardingPath:
      row.onboarding_path &&
      typeof row.onboarding_path === "object" &&
      !Array.isArray(row.onboarding_path)
        ? (row.onboarding_path as OnboardingPathDoc)
        : undefined,
    settings:
      row.settings == null
        ? undefined
        : sanitizeUserSettingsForProfileCache(
            row.settings as Record<string, unknown> | null | undefined,
          ),
  };
}

export function mapRowsToUserDoc(
  row: Record<string, unknown>,
  publicProfile?: UserPublicProfileRow | null,
): UserDoc {
  const entitlements = mapEntitlements(row.entitlements);
  return {
    id: row.id as string,
    email: row.email as string,
    name: publicProfile?.display_name ?? null,
    bio:
      typeof publicProfile?.bio === "string"
        ? publicProfile.bio
        : publicProfile?.bio === null
          ? null
          : undefined,
    memexHandle:
      typeof publicProfile?.memex_handle === "string"
        ? publicProfile.memex_handle
        : null,
    socialLinks: mapUserPublicProfileSocialLinks(publicProfile?.metadata),
    picture: row.picture as string | null,
    featurebaseJwtToken:
      typeof row.featurebase_jwt_token === "string"
        ? row.featurebase_jwt_token
        : "",
    featurebaseSignedUp: row.featurebase_signed_up === true,
    betaChannel: row.beta_channel === true,
    isAdmin: row.is_admin === true,
    twitterUserId:
      getTwitterUserIdFromPublicProfileMetadata(publicProfile?.metadata) ??
      (typeof row.twitter_user_id === "string" ? row.twitter_user_id : null),
    twitterHandle: getTwitterHandleFromPublicProfileMetadata(
      publicProfile?.metadata,
    ),
    twitterProfile: normalizeUserTwitterProfileMetadata(
      publicProfile?.metadata,
    ),
    isTwitterBotPlaceholder: row.is_twitter_bot_placeholder === true,
    likelyTimeZone:
      typeof row.likely_time_zone === "string" ? row.likely_time_zone : null,
    likelyTimeZoneSource:
      typeof row.likely_time_zone_source === "string"
        ? row.likely_time_zone_source
        : null,
    signupIpAddress:
      typeof row.signup_ip_address === "string" ? row.signup_ip_address : null,
    signupIpAddressSource:
      typeof row.signup_ip_address_source === "string"
        ? row.signup_ip_address_source
        : null,
    settings:
      row.settings == null
        ? undefined
        : sanitizeUserSettingsForProfileCache(
            row.settings as Record<string, unknown> | null | undefined,
          ),
    entitlements,
    onboardingPath:
      row.onboarding_path &&
      typeof row.onboarding_path === "object" &&
      !Array.isArray(row.onboarding_path)
        ? (row.onboarding_path as OnboardingPathDoc)
        : undefined,
    ...mapTimestamps(row as { created_at?: string; updated_at?: string }),
  };
}

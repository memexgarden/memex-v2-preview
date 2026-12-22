import type { AuthUser } from "@app/common/features/auth/services/types";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import type {
  PageUserProfile,
  UserDoc,
} from "@app/common/features/users/types";

/** The user record of a session: its profile, with gaps from what is known. */
export function mapPageProfileToUserDoc({
  authUser,
  pageProfile,
  currentUser,
}: {
  authUser: AuthUser;
  pageProfile: PageUserProfile;
  currentUser: UserDoc | null;
}): UserDoc {
  const existingUser = currentUser?.id === authUser.uid ? currentUser : null;
  const user: UserDoc = {
    ...(existingUser ?? {}),
    id: pageProfile.userId ?? authUser.uid,
    created_at:
      existingUser?.created_at ??
      (authUser.created_at ? new Date(authUser.created_at).getTime() : 0),
    updated_at: pageProfile.updated_at ?? Date.now(),
    email: authUser.email ?? existingUser?.email ?? "",
    name:
      pageProfile.name !== undefined
        ? pageProfile.name
        : (existingUser?.name ?? authUser.displayName ?? null),
    picture: authUser.photoURL ?? existingUser?.picture ?? null,
    featurebaseJwtToken:
      pageProfile.featurebaseJwtToken !== undefined
        ? (pageProfile.featurebaseJwtToken ?? "")
        : (existingUser?.featurebaseJwtToken ?? ""),
    featurebaseSignedUp:
      pageProfile.featurebaseSignedUp ??
      existingUser?.featurebaseSignedUp ??
      false,
    betaChannel: pageProfile.betaChannel ?? existingUser?.betaChannel ?? false,
    isAdmin: pageProfile.isAdmin ?? existingUser?.isAdmin ?? false,
    settings:
      pageProfile.settings !== undefined
        ? pageProfile.settings
        : existingUser?.settings,
    entitlements:
      pageProfile.entitlements !== undefined
        ? (pageProfile.entitlements ?? undefined)
        : existingUser?.entitlements,
    onboardingPath: pageProfile.onboardingPath ?? existingUser?.onboardingPath,
  };
  if (pageProfile.likelyTimeZone !== undefined) {
    user.likelyTimeZone = pageProfile.likelyTimeZone;
  }
  if (pageProfile.likelyTimeZoneSource !== undefined) {
    user.likelyTimeZoneSource = pageProfile.likelyTimeZoneSource;
  }
  if (pageProfile.signupIpAddress !== undefined) {
    user.signupIpAddress = pageProfile.signupIpAddress;
  }
  if (pageProfile.signupIpAddressSource !== undefined) {
    user.signupIpAddressSource = pageProfile.signupIpAddressSource;
  }
  if (pageProfile.bio !== undefined) {
    user.bio = pageProfile.bio;
  }
  if (pageProfile.memexHandle !== undefined) {
    user.memexHandle = pageProfile.memexHandle;
  }
  if (pageProfile.socialLinks !== undefined) {
    user.socialLinks = pageProfile.socialLinks;
  }
  if (pageProfile.twitterUserId !== undefined) {
    user.twitterUserId = pageProfile.twitterUserId;
  }
  if (pageProfile.twitterHandle !== undefined) {
    user.twitterHandle = pageProfile.twitterHandle;
  }
  if (pageProfile.twitterProfile !== undefined) {
    user.twitterProfile = pageProfile.twitterProfile;
  }
  return user;
}

export function isCacheableUser(value: unknown): value is UserDoc {
  if (!value || typeof value !== "object") {
    return false;
  }
  const record = value as Partial<UserDoc>;
  return (
    typeof record.id === "string" &&
    typeof record.updated_at === "number" &&
    Number.isFinite(record.updated_at)
  );
}

export function areUserEntitlementsEquivalent(
  previous: UsageEntitlement | null,
  next: UsageEntitlement | null,
): boolean {
  if (!previous || !next) {
    return previous === next;
  }
  return (
    previous.updatedAt === next.updatedAt &&
    previous.status === next.status &&
    previous.currentPlanId === next.currentPlanId &&
    previous.usageBalancePaygMicros === next.usageBalancePaygMicros &&
    previous.usageBalanceSubscriptionMicros ===
      next.usageBalanceSubscriptionMicros &&
    previous.lemonsqueezyId === next.lemonsqueezyId
  );
}

import { Effect } from "effect";
import type {
  UpdateUserProfileInput,
  UpdateUserProfileOutput,
} from "@app/common/features/users/handlers/types";
import {
  DEFAULT_USER_PROFILE_SOCIAL_LINKS,
  type UserDoc,
  type UserProfileSocialLinks,
} from "@app/common/features/users/types";
import { isLifetimeBillingPlan } from "@app/common/features/core/utils/billing/billing-plan-catalog";
import { Logic } from "@app/common/features/core/logic/logic";
import type { BackendStorageModules } from "~/features/core/types";

function normalizeDisplayName(displayName: unknown): string | null {
  if (typeof displayName !== "string") {
    return null;
  }

  const trimmed = displayName.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeBio(bio: unknown): string | null {
  if (typeof bio !== "string") {
    return null;
  }

  const trimmed = bio.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeNullableString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function validateMemexHandleForProfileUpdate(
  memexHandle: string | null,
  user: UserDoc | null,
): void {
  if (!memexHandle) {
    return;
  }

  if (!/^[A-Za-z0-9._~-]+$/.test(memexHandle)) {
    throw new Error(
      "Handles may contain letters, numbers, hyphens, underscores, periods, and tildes.",
    );
  }

  if (memexHandle.length <= 3) {
    throw new Error("Handles with 1-3 characters are not available yet.");
  }

  if (
    memexHandle.length <= 5 &&
    !isLifetimeBillingPlan(user?.entitlements?.currentPlanId)
  ) {
    throw new Error("Handles with 4 or 5 characters require a lifetime plan.");
  }
}

function normalizeSocialLinks(
  socialLinks: UpdateUserProfileInput["socialLinks"],
): UserProfileSocialLinks {
  return {
    website: normalizeNullableString(socialLinks?.website),
    facebook: normalizeNullableString(socialLinks?.facebook),
    reddit: normalizeNullableString(socialLinks?.reddit),
    tiktok: normalizeNullableString(socialLinks?.tiktok),
    instagram: normalizeNullableString(socialLinks?.instagram),
    substack: normalizeNullableString(socialLinks?.substack),
    youtube: normalizeNullableString(socialLinks?.youtube),
    other: Array.isArray(socialLinks?.other)
      ? socialLinks.other
          .map((link) => normalizeNullableString(link))
          .filter((link): link is string => link != null)
      : [],
  };
}

type UpdateUserProfileDeps = {
  storage: Pick<BackendStorageModules, "user">;
};

export class UpdateUserProfileLogic extends Logic<
  UpdateUserProfileDeps,
  Record<string, never>
> {
  constructor(deps: UpdateUserProfileDeps) {
    super({ deps, initialState: {} });
  }

  execute({
    input,
    userId,
  }: {
    input: UpdateUserProfileInput;
    userId: string | null;
  }): Effect.Effect<UpdateUserProfileOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { storage } = this.deps;
      if (!userId) {
        return yield* Effect.fail(new Error("User must be authenticated"));
      }

      const readProfile = Effect.tryPromise({
        try: () => storage.user.getUserWithPublicProfile(userId),
        catch: (error) => error,
      });
      const updates: Partial<UserDoc> = {};
      if (Object.prototype.hasOwnProperty.call(input, "displayName")) {
        updates.name = normalizeDisplayName(input.displayName);
      }
      if (Object.prototype.hasOwnProperty.call(input, "bio")) {
        updates.bio = normalizeBio(input.bio);
      }
      if (Object.prototype.hasOwnProperty.call(input, "memexHandle")) {
        const memexHandle = normalizeNullableString(input.memexHandle);
        const currentProfile = yield* readProfile;
        yield* Effect.try({
          try: () =>
            validateMemexHandleForProfileUpdate(memexHandle, currentProfile),
          catch: (error) => error,
        });
        updates.memexHandle = memexHandle;
      }
      if (Object.prototype.hasOwnProperty.call(input, "socialLinks")) {
        updates.socialLinks = normalizeSocialLinks(input.socialLinks);
      }

      yield* Effect.tryPromise({
        try: () => storage.user.updateUser(userId, updates),
        catch: (error) => error,
      }).pipe(Effect.uninterruptible);

      const profile = yield* readProfile;
      if (!profile) {
        return yield* Effect.fail(new Error("Updated user profile not found"));
      }

      return {
        profile: {
          name: profile.name,
          bio: profile.bio ?? null,
          memexHandle: profile.memexHandle ?? null,
          socialLinks: profile.socialLinks ?? DEFAULT_USER_PROFILE_SOCIAL_LINKS,
        },
      };
    });
  }
}

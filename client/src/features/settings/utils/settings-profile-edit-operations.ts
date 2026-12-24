import { Effect, Result } from "effect";
import { runCacheRead } from "@/features/core/utils/cache-read";
import type { SettingsOperationContext } from "./settings-operation-context";
import {
  getMemexHandleProfileEditIssue,
  type MemexHandleValidationResult,
} from "@/features/core/utils/memex-handle-profile-edit";
import { isLifetimeBillingPlan } from "@app/common/features/core/utils/billing/billing-plan-catalog";
import {
  getEditableSocialLinks,
  getProfileEditSnapshotValues,
  getSavedOtherSocialLinkCount,
  mapPublicProfileToEditSource,
  type EditableSocialLinkKey,
  type ProfileEditSnapshot,
  type ProfileEditSource,
} from "./settings-profile-edit";
import type { UserDoc } from "@app/common/features/users/types";
import { mapUserDocToPublicProfile } from "../ui/public-profile";
import { showSavedMessage } from "./settings-route-operations";

function getCurrentProfileEditSnapshotValues(
  ctx: Pick<SettingsOperationContext, "getState">,
): Omit<ProfileEditSnapshot, "savedOtherSocialLinkCount"> {
  return {
    displayName: ctx.getState().editDisplayName,
    bio: ctx.getState().editBio,
    memexHandle: ctx.getState().editMemexHandle,
    twitterHandle: ctx.getState().editTwitterHandle,
    socialLinks: {
      ...ctx.getState().editSocialLinks,
      other: [...ctx.getState().editSocialLinks.other],
    },
  };
}

export function getCurrentProfileEditSnapshot(
  ctx: Pick<SettingsOperationContext, "getState">,
): ProfileEditSnapshot {
  return {
    ...getCurrentProfileEditSnapshotValues(ctx),
    savedOtherSocialLinkCount: ctx.getState().savedEditOtherSocialLinkCount,
  };
}

export function hasUnsavedProfileEdits(
  ctx: Pick<SettingsOperationContext, "getState">,
): boolean {
  const { profileEditSnapshot } = ctx.getState();
  if (!profileEditSnapshot) {
    return false;
  }
  return (
    JSON.stringify(getCurrentProfileEditSnapshotValues(ctx)) !==
    JSON.stringify(getProfileEditSnapshotValues(profileEditSnapshot))
  );
}

export function discardUserProfileEdits(
  ctx: Pick<SettingsOperationContext, "getState" | "setState">,
): void {
  const snapshot = ctx.getState().profileEditSnapshot;
  if (!snapshot) {
    return;
  }
  ctx.setState({
    editDisplayName: snapshot.displayName,
    editBio: snapshot.bio,
    editMemexHandle: snapshot.memexHandle,
    editTwitterHandle: snapshot.twitterHandle,
    editSocialLinks: {
      ...snapshot.socialLinks,
      other: [...snapshot.socialLinks.other],
    },
    savedEditOtherSocialLinkCount: snapshot.savedOtherSocialLinkCount,
    memexHandleValidation: {
      isValid: true,
      message: null,
      issueKind: null,
      availabilityState: "pristine",
    },
    profileEditError: null,
    updateUserProfileState: "pristine",
  });
}

function applyProfileEditSource(
  ctx: Pick<SettingsOperationContext, "setState">,
  user: ProfileEditSource | null,
): void {
  const editSocialLinks = getEditableSocialLinks(user);
  const profileEditSnapshot: ProfileEditSnapshot = {
    displayName: user?.name?.trim() ?? "",
    bio: user?.bio?.trim() ?? "",
    memexHandle: user?.memexHandle?.trim() ?? "",
    twitterHandle: user?.twitterHandle?.trim() ?? "",
    socialLinks: {
      ...editSocialLinks,
      other: [...editSocialLinks.other],
    },
    savedOtherSocialLinkCount: getSavedOtherSocialLinkCount(user),
  };
  ctx.setState({
    editDisplayName: profileEditSnapshot.displayName,
    editBio: profileEditSnapshot.bio,
    editMemexHandle: profileEditSnapshot.memexHandle,
    editTwitterHandle: profileEditSnapshot.twitterHandle,
    editSocialLinks,
    savedEditOtherSocialLinkCount: getSavedOtherSocialLinkCount(user),
    memexHandleValidation: {
      isValid: true,
      message: null,
      issueKind: null,
      availabilityState: "pristine",
    },
    profileEditSnapshot,
    profileEditError: null,
    updateUserProfileState: "pristine",
    uploadUserAvatarState: "pristine",
    uploadUserBannerState: "pristine",
    fetchXProfileState: "pristine",
    unlinkXProfileState: "pristine",
  });
}

type ProfileEditLoadContext = Pick<
  SettingsOperationContext,
  "deps" | "runtime" | "getSignal" | "getState" | "setState"
>;

export function beginUserProfileEdit(
  ctx: ProfileEditLoadContext,
  user: ProfileEditSource | null,
): Promise<void> {
  return runCacheRead(beginUserProfileEditEffect(ctx, user));
}

/**
 * Shows the known profile, then the public profile that the server has. A
 * closed page, a later edit start and another account ignore the answer.
 */
function beginUserProfileEditEffect(
  ctx: ProfileEditLoadContext,
  user: ProfileEditSource | null,
): Effect.Effect<void> {
  return Effect.gen(function* () {
    const signal = ctx.getSignal();
    const requestId = ++ctx.runtime.profileEditLoadRequestId;
    const userId = ctx.deps.globalLogic.state.user?.id;
    const isObsolete = () =>
      requestId !== ctx.runtime.profileEditLoadRequestId ||
      ctx.deps.globalLogic.state.user?.id !== userId;
    applyProfileEditSource(ctx, user);
    ctx.setState({
      profileEditLoadState: "running",
      profileEditLoadError: null,
    });
    const userProfileModule = ctx.deps.bgModules?.userProfile;
    if (typeof userProfileModule?.fetchCurrentPublicProfile !== "function") {
      ctx.setState({
        profileEditLoadState: "success",
      });
      return;
    }
    const fallbackSnapshot = JSON.stringify(getCurrentProfileEditSnapshot(ctx));
    const result = yield* Effect.tryPromise({
      try: () => userProfileModule.fetchCurrentPublicProfile(),
      catch: (error) => error,
    }).pipe(Effect.result);
    if (signal.aborted || isObsolete()) return;
    if (Result.isFailure(result)) {
      const error = result.failure;
      ctx.deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: {
          context: "settings:load-public-profile-for-editing",
          errorClass: "yellow",
        },
      });
      ctx.setState({
        profileEditLoadState: "error",
        profileEditLoadError:
          error instanceof Error ? error.message : String(error),
      });
      return;
    }
    ctx.setState({
      profileEditLoadState: "success",
    });
    const publicProfile = result.success;
    if (
      publicProfile == null ||
      JSON.stringify(getCurrentProfileEditSnapshot(ctx)) !== fallbackSnapshot
    ) {
      return;
    }
    ctx.deps.globalLogic.cachePublicUserProfile?.(publicProfile);
    applyProfileEditSource(ctx, mapPublicProfileToEditSource(publicProfile));
  });
}

export function setEditDisplayName(
  ctx: Pick<SettingsOperationContext, "setState">,
  displayName: string,
) {
  ctx.setState({
    editDisplayName: displayName,
    profileEditError: null,
  });
}

export function setEditBio(
  ctx: Pick<SettingsOperationContext, "setState">,
  bio: string,
) {
  ctx.setState({
    editBio: bio,
    profileEditError: null,
  });
}

export function setEditMemexHandle(
  ctx: Pick<SettingsOperationContext, "setState">,
  memexHandle: string,
) {
  ctx.setState({
    editMemexHandle: memexHandle,
    memexHandleValidation: {
      isValid: false,
      message: "Checking availability...",
      issueKind: null,
      availabilityState: "running",
    },
    profileEditError: null,
  });
}

export function setMemexHandleValidation(
  ctx: Pick<SettingsOperationContext, "setState">,
  validation: MemexHandleValidationResult,
) {
  ctx.setState({
    memexHandleValidation: validation,
  });
}

export function setEditSocialLink(
  ctx: Pick<SettingsOperationContext, "getState" | "setState">,
  key: EditableSocialLinkKey,
  value: string,
) {
  ctx.setState({
    editSocialLinks: {
      ...ctx.getState().editSocialLinks,
      [key]: value,
    },
    profileEditError: null,
  });
}

export function setEditOtherSocialLink(
  ctx: Pick<SettingsOperationContext, "getState" | "setState">,
  index: number,
  value: string,
) {
  ctx.setState({
    editSocialLinks: {
      ...ctx.getState().editSocialLinks,
      other: ctx
        .getState()
        .editSocialLinks.other.map((link, linkIndex) =>
          linkIndex === index ? value : link,
        ),
    },
    profileEditError: null,
  });
}

export function addEditOtherSocialLink(
  ctx: Pick<SettingsOperationContext, "getState" | "setState">,
) {
  ctx.setState({
    editSocialLinks: {
      ...ctx.getState().editSocialLinks,
      other: [...ctx.getState().editSocialLinks.other, ""],
    },
    profileEditError: null,
  });
}

export function removeEditOtherSocialLink(
  ctx: Pick<SettingsOperationContext, "getState" | "setState">,
  index: number,
) {
  const isSavedLink = index < ctx.getState().savedEditOtherSocialLinkCount;
  ctx.setState({
    editSocialLinks: {
      ...ctx.getState().editSocialLinks,
      other: ctx
        .getState()
        .editSocialLinks.other.filter((_, linkIndex) => linkIndex !== index),
    },
    savedEditOtherSocialLinkCount: isSavedLink
      ? ctx.getState().savedEditOtherSocialLinkCount - 1
      : ctx.getState().savedEditOtherSocialLinkCount,
    profileEditError: null,
  });
}

function isLifetimePlan(ctx: Pick<SettingsOperationContext, "deps">): boolean {
  const currentPlanId =
    ctx.deps.globalLogic.state.user?.entitlements?.currentPlanId;
  return isLifetimeBillingPlan(currentPlanId);
}

export function getMemexHandleEditError(
  ctx: Pick<SettingsOperationContext, "deps" | "getState">,
): string | null {
  return (
    getMemexHandleProfileEditIssue({
      handle: ctx.getState().editMemexHandle,
      isLifetimePlan: isLifetimePlan(ctx),
    })?.message ?? null
  );
}

function memexHandleAvailabilityErrorEffect(
  ctx: Pick<SettingsOperationContext, "deps" | "getState">,
): Effect.Effect<string | null> {
  const handle = ctx.getState().editMemexHandle.trim();
  const savedHandle =
    ctx.getState().profileEditSnapshot?.memexHandle.trim().toLowerCase() ?? "";
  if (!handle || handle.toLowerCase() === savedHandle) {
    return Effect.succeed(null);
  }
  return Effect.tryPromise({
    try: () =>
      ctx.deps.bgModules.userProfile.checkMemexHandleAvailability({
        handle,
        currentUserId: ctx.deps.globalLogic.state.user?.id ?? null,
      }),
    catch: (error) => error,
  }).pipe(
    Effect.match({
      onSuccess: (isAvailable) =>
        isAvailable ? null : "This handle is already taken.",
      onFailure: () => "Could not verify handle availability.",
    }),
  );
}

/** Fails once another account is signed in, because the server would save the edit of `userId` for that account. */
export function requireSameAccountEffect(
  { deps }: Pick<SettingsOperationContext, "deps">,
  userId: string | undefined,
): Effect.Effect<void, Error> {
  return Effect.suspend(() => {
    const { user } = deps.globalLogic.state;
    return user && user.id !== userId
      ? Effect.fail(new Error("The account changed before the save."))
      : Effect.void;
  });
}

/**
 * Makes the app user match the saved profile. The profile belongs to `userId`,
 * so the result is false and nothing changes after a sign-out or an account
 * change.
 */
export function showSavedUserEffect(
  { deps }: Pick<SettingsOperationContext, "deps">,
  { userId, user }: { userId: string | undefined; user: UserDoc | null },
): Effect.Effect<boolean, unknown> {
  return Effect.suspend(() => {
    const { globalLogic } = deps;
    if (globalLogic.state.user?.id !== userId) return Effect.succeed(false);
    if (user) {
      if (user.id !== userId) return Effect.succeed(false);
      globalLogic.setCurrentUser(user);
      globalLogic.cachePublicUserProfile?.(mapUserDocToPublicProfile(user));
      return Effect.succeed(true);
    }
    if (userId) globalLogic.clearPublicUserProfileCache?.(userId);
    return Effect.tryPromise({
      try: async () => globalLogic.getCurrentUser?.(),
      catch: (error) => error,
    }).pipe(Effect.as(true));
  });
}

export async function saveUserProfile(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "runtime" | "getSignal" | "getState" | "setState" | "executeTask"
  >,
  options?: {
    requireDisplayName?: boolean;
    requireDisplayNameError?: string;
  },
): Promise<boolean> {
  if (ctx.getState().updateUserProfileState === "running") return false;
  let didSave = false;
  await ctx.executeTask("updateUserProfile", () =>
    saveUserProfileEffect(ctx, options).pipe(
      Effect.map((isShown) => {
        didSave = isShown;
      }),
      Effect.mapError((error) =>
        error instanceof Error ? error : new Error("Failed to save profile"),
      ),
      Effect.tapError((error) =>
        Effect.sync(() => ctx.setState({ profileEditError: error.message })),
      ),
    ),
  );
  return didSave;
}

/**
 * A submitted profile is saved also after the page closes. The result is false
 * when another account is signed in after the save, so that no caller goes on
 * for that account.
 */
function saveUserProfileEffect(
  ctx: Pick<
    SettingsOperationContext,
    "deps" | "runtime" | "getSignal" | "getState" | "setState"
  >,
  options?: {
    requireDisplayName?: boolean;
    requireDisplayNameError?: string;
  },
): Effect.Effect<boolean, unknown> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const userId = ctx.deps.globalLogic.state.user?.id;
      if (
        options?.requireDisplayName &&
        !ctx.getState().editDisplayName.trim()
      ) {
        return yield* Effect.fail(
          new Error(
            options.requireDisplayNameError ??
              "Display name is required to share.",
          ),
        );
      }
      const handleError =
        getMemexHandleEditError(ctx) ??
        (yield* memexHandleAvailabilityErrorEffect(ctx));
      if (handleError) return yield* Effect.fail(new Error(handleError));
      yield* requireSameAccountEffect(ctx, userId);
      const { user } = yield* Effect.tryPromise({
        try: () =>
          ctx.deps.bgModules.userProfile.updateUserProfile({
            displayName: ctx.getState().editDisplayName,
            bio: ctx.getState().editBio,
            memexHandle: ctx.getState().editMemexHandle,
            socialLinks: ctx.getState().editSocialLinks,
          }),
        catch: (error) => error,
      });
      if (!(yield* showSavedUserEffect(ctx, { userId, user }))) return false;
      ctx.setState({
        profileEditSnapshot: getCurrentProfileEditSnapshot(ctx),
      });
      showSavedMessage(ctx);
      return true;
    }),
  );
}

import type { Effect } from "effect";
import type { DeleteUserAccountLogic } from "./logic/delete-user-account-logic";
import type { GetUserProfilesByIdsLogic } from "./logic/get-user-profiles-by-ids-logic";
import type { UnlinkXProfileLogic } from "./logic/unlink-x-profile-logic";
import type { UpdateUserProfileLogic } from "./logic/update-user-profile-logic";
import type { UploadUserAvatarLogic } from "./logic/upload-user-avatar-logic";
import type { UploadUserBannerLogic } from "./logic/upload-user-banner-logic";
import type { UsersLogic } from "./logic/users-logic";
import type { XProfileSetupLogic } from "./logic/x-profile-setup-logic";

export type UsersAccountLogic = Pick<
  UsersLogic,
  | "getUser"
  | "getUserEffect"
  | "getUserByEmail"
  | "updateUser"
  | "changeOnboardingPath"
  | "getEntitlement"
  | "getEntitlementResolution"
  | "consumeUsageBalanceAtomically"
  | "patchEntitlementAtomically"
>;

export type UsersWorkflow = {
  deleteUserAccount: Pick<DeleteUserAccountLogic, "execute">;
  getUserProfilesByIds: Pick<GetUserProfilesByIdsLogic, "execute">;
  unlinkXProfile: Pick<UnlinkXProfileLogic, "execute">;
  updateUserProfile: Pick<UpdateUserProfileLogic, "execute">;
  uploadUserAvatar: Pick<UploadUserAvatarLogic, "execute">;
  uploadUserBanner: Pick<UploadUserBannerLogic, "execute">;
  xProfileSetup: Pick<XProfileSetupLogic, "apply" | "sync">;
};

type UserSearchIndexTargets = {
  ownedContentIds: string[];
  libraryContentIds: string[];
};

export type UserDeletionSearchIndex = {
  collectTargets(
    userId: string,
  ): Effect.Effect<UserSearchIndexTargets, unknown>;
  syncAfterDeletion(
    targets: UserSearchIndexTargets,
  ): Effect.Effect<void, unknown>;
};

export type LinkedXIdentityProfile = {
  bio: string | null;
  displayName: string | null;
  twitterHandle: string | null;
  twitterUserId: string | null;
  profileImageUrl: string | null;
  profileBannerUrl: string | null;
};

export type ApplyXProfileSetupInput = {
  userId: string;
  providerToken?: string | null;
  twitterHandle?: string | null;
  twitterUserId?: string | null;
  assignMemexHandleIfMissing?: boolean;
  assignDisplayNameIfMissing?: boolean;
  requireProfileIdentifier?: boolean;
  requireFetchedProfile?: boolean;
};

export type ApplyXProfileSetupOutput = {
  profile: LinkedXIdentityProfile;
  assignedMemexHandle: string | null;
};

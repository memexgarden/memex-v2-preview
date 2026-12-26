import type {
  UpdateUserProfileInput,
  UpdateUserProfileOutput,
  SyncXProfileInput,
  SyncXProfileOutput,
  UnlinkXProfileOutput,
  PublicUserProfile,
  UploadUserAvatarInput,
  UploadUserAvatarOutput,
  UploadUserBannerInput,
  UploadUserBannerOutput,
} from "@app/common/features/users/handlers/types";
import type { UserDoc } from "@app/common/features/users/types";
import type { BackgroundModuleRemoteInterface } from "@/features/core/live/background-worker/common";

export type UserProfileBackgroundEvent = Record<string, unknown>;

/** The change fails when another account, or none, is signed in. */
export type ExpectedAccount = { expectedUserId: string | undefined };

export interface UserProfileBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<UserProfileBackgroundEvent> {
  checkMemexHandleAvailability(input: {
    handle: string;
    currentUserId?: string | null;
  }): Promise<boolean>;
  updateUserProfile(
    input: UpdateUserProfileInput,
  ): Promise<UpdateUserProfileOutput & { user: UserDoc | null }>;
  fetchCurrentPublicProfile(): Promise<PublicUserProfile | null>;
  uploadUserAvatar(
    input: UploadUserAvatarInput,
  ): Promise<UploadUserAvatarOutput>;
  uploadUserBanner(
    input: UploadUserBannerInput,
  ): Promise<UploadUserBannerOutput>;
  syncXProfile(
    input: SyncXProfileInput & ExpectedAccount,
  ): Promise<SyncXProfileOutput & { user: UserDoc | null }>;
  unlinkXProfile(
    input: ExpectedAccount,
  ): Promise<UnlinkXProfileOutput & { user: UserDoc | null }>;
}

export interface UserProfileBackgroundState {}

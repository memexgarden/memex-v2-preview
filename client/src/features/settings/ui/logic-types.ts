import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { UserProfileImageServiceInterface } from "@/features/user-profile/types";

export interface SettingsLogicDependencies extends ExtUIContextType {
  userProfileImageService: UserProfileImageServiceInterface;
}

export type SettingsLogicDeps = Pick<
  SettingsLogicDependencies,
  "services" | "globalLogic" | "bgModules" | "storage"
>;

/** Handlers read the user live from `globalLogic.state`, so there is no `globalState` input. */
export type SettingsLogicProps = Omit<
  SettingsLogicDependencies,
  keyof SettingsLogicDeps | "globalState"
> & { instanceAdminContext?: { publicOrigin: string; userId: string } };

export const RESTORE_PURCHASE_SOURCE = "settings-credits-restore";
export const USER_AVATAR_MAX_DIMENSION = 500;
export const USER_BANNER_MAX_DIMENSION = 1800;
export const USER_AVATAR_FALLBACK_MAX_BYTES = 600 * 1024;
export const USER_BANNER_FALLBACK_MAX_BYTES = 2 * 1024 * 1024;
export const USER_PROFILE_WEBP_MIME_TYPE = "image/webp";

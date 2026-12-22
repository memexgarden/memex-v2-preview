import type { SettingsOperationContext } from "./settings-operation-context";
import type { ProcessedUserAvatarImage } from "@/features/user-profile/types";
import {
  getMemexUserAvatarUrl,
  getMemexUserBannerUrl,
} from "@app/common/features/core/utils/settings/memex-user-avatar-url";
import {
  USER_AVATAR_FALLBACK_MAX_BYTES,
  USER_AVATAR_MAX_DIMENSION,
  USER_BANNER_FALLBACK_MAX_BYTES,
  USER_BANNER_MAX_DIMENSION,
  USER_PROFILE_WEBP_MIME_TYPE,
} from "../ui/logic-types";
import { showSavedMessage } from "./settings-route-operations";

export async function uploadUserAvatarFile(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "getInputs"
    | "runSettingsTask"
  >,
  file: File,
) {
  let taskFailure:
    | {
        error: unknown;
      }
    | undefined;
  await ctx
    .runSettingsTask("uploadUserAvatar", async () => {
      try {
        const processedImage = await processUserProfileImage(ctx, file, {
          maxDimension: USER_AVATAR_MAX_DIMENSION,
          fallbackMaxBytes: USER_AVATAR_FALLBACK_MAX_BYTES,
          outputName: "avatar.webp",
          imageLabel: "Avatar",
          fallbackError:
            "Could not optimize profile picture. Choose an image under 600kb.",
        });
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the avatar upload must finish also when the page has closed.
        await ctx.deps.bgModules.userProfile.uploadUserAvatar(processedImage);
        const user = ctx.deps.globalLogic.state.user;
        const userId = user?.id;
        if (userId) {
          const avatarUrl = getMemexUserAvatarUrl(
            userId,
            ctx.deps.services.runtimeConfig,
          );
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the cached avatar must match the upload also when the page has closed.
          await ctx.deps.bgModules.imageSupport.invalidateImage(avatarUrl);
        }
        ctx.setState({
          avatarRefreshKey: ctx.getState().avatarRefreshKey + 1,
        });
        showSavedMessage(ctx);
      } catch (error) {
        taskFailure = {
          error,
        };
        throw error;
      }
    })
    .then(() => {
      if (taskFailure) throw taskFailure.error;
    })
    .catch((error) => {
      ctx.setState({
        profileEditError:
          error instanceof Error
            ? error.message
            : "Failed to upload profile picture",
      });
    });
}

export async function uploadUserBannerFile(
  ctx: Pick<
    SettingsOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "getInputs"
    | "runSettingsTask"
  >,
  file: File,
) {
  let taskFailure:
    | {
        error: unknown;
      }
    | undefined;
  await ctx
    .runSettingsTask("uploadUserBanner", async () => {
      try {
        const processedImage = await processUserProfileImage(ctx, file, {
          maxDimension: USER_BANNER_MAX_DIMENSION,
          fallbackMaxBytes: USER_BANNER_FALLBACK_MAX_BYTES,
          outputName: "banner.webp",
          imageLabel: "Banner",
          fallbackError:
            "Could not optimize banner picture. Choose an image under 2mb.",
        });
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the banner upload must finish also when the page has closed.
        await ctx.deps.bgModules.userProfile.uploadUserBanner(processedImage);
        const user = ctx.deps.globalLogic.state.user;
        const userId = user?.id;
        if (userId) {
          const bannerUrl = getMemexUserBannerUrl(
            userId,
            ctx.deps.services.runtimeConfig,
          );
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the cached banner must match the upload also when the page has closed.
          await ctx.deps.bgModules.imageSupport.invalidateImage(bannerUrl);
        }
        ctx.setState({
          bannerRefreshKey: ctx.getState().bannerRefreshKey + 1,
        });
        showSavedMessage(ctx);
      } catch (error) {
        taskFailure = {
          error,
        };
        throw error;
      }
    })
    .then(() => {
      if (taskFailure) throw taskFailure.error;
    })
    .catch((error) => {
      ctx.setState({
        profileEditError:
          error instanceof Error
            ? error.message
            : "Failed to upload banner picture",
      });
    });
}

async function processUserProfileImage(
  ctx: Pick<SettingsOperationContext, "getInputs">,
  file: File,
  policy: {
    maxDimension: number;
    fallbackMaxBytes: number;
    outputName: string;
    imageLabel: string;
    fallbackError: string;
  },
): Promise<ProcessedUserAvatarImage> {
  try {
    const optimizedFile = await ctx
      .getInputs()
      .userProfileImageService.convertImage({
        file,
        maxDimension: policy.maxDimension,
        outputName: policy.outputName,
        imageLabel: policy.imageLabel,
        mimeType: USER_PROFILE_WEBP_MIME_TYPE,
      });
    return {
      bytesBase64:
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the upload reads its file also when the page has closed.
        await ctx
          .getInputs()
          .userProfileImageService.readFileAsBase64(optimizedFile),
      mimeType: optimizedFile.type || USER_PROFILE_WEBP_MIME_TYPE,
    };
  } catch {
    if (file.size > policy.fallbackMaxBytes) {
      throw new Error(policy.fallbackError);
    }
    return {
      bytesBase64:
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the upload reads its file also when the page has closed.
        await ctx.getInputs().userProfileImageService.readFileAsBase64(file),
      mimeType: file.type || "application/octet-stream",
    };
  }
}

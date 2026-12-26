import { Effect } from "effect";
import {
  reportActionFailure,
  request,
  type SettingsOperationContext,
} from "./settings-operation-context";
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
import { requireSameAccountEffect } from "./settings-profile-edit-operations";
import { showSavedMessage } from "./settings-route-operations";

type ProfileImageContext = Pick<
  SettingsOperationContext,
  | "deps"
  | "runtime"
  | "getSignal"
  | "getState"
  | "setState"
  | "getInputs"
  | "runSettingsWrite"
>;

interface ProfileImageKind {
  maxDimension: number;
  fallbackMaxBytes: number;
  outputName: string;
  imageLabel: string;
  fallbackError: string;
  getUrl: typeof getMemexUserAvatarUrl;
  upload: (
    userProfile: ProfileImageContext["deps"]["bgModules"]["userProfile"],
    image: ProcessedUserAvatarImage,
  ) => Promise<unknown>;
  refreshKey: "avatarRefreshKey" | "bannerRefreshKey";
}

const AVATAR: ProfileImageKind = {
  maxDimension: USER_AVATAR_MAX_DIMENSION,
  fallbackMaxBytes: USER_AVATAR_FALLBACK_MAX_BYTES,
  outputName: "avatar.webp",
  imageLabel: "Avatar",
  fallbackError:
    "Could not optimize profile picture. Choose an image under 600kb.",
  getUrl: getMemexUserAvatarUrl,
  upload: (userProfile, image) => userProfile.uploadUserAvatar(image),
  refreshKey: "avatarRefreshKey",
};

const BANNER: ProfileImageKind = {
  maxDimension: USER_BANNER_MAX_DIMENSION,
  fallbackMaxBytes: USER_BANNER_FALLBACK_MAX_BYTES,
  outputName: "banner.webp",
  imageLabel: "Banner",
  fallbackError:
    "Could not optimize banner picture. Choose an image under 2mb.",
  getUrl: getMemexUserBannerUrl,
  upload: (userProfile, image) => userProfile.uploadUserBanner(image),
  refreshKey: "bannerRefreshKey",
};

export async function uploadUserAvatarFile(
  ctx: ProfileImageContext,
  file: File,
): Promise<void> {
  await ctx
    .runSettingsWrite("uploadUserAvatar", () =>
      uploadProfileImageEffect(ctx, file, AVATAR),
    )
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
  ctx: ProfileImageContext,
  file: File,
): Promise<void> {
  await ctx
    .runSettingsWrite("uploadUserBanner", () =>
      uploadProfileImageEffect(ctx, file, BANNER),
    )
    .catch((error) => {
      ctx.setState({
        profileEditError:
          error instanceof Error
            ? error.message
            : "Failed to upload banner picture",
      });
    });
}

/** A chosen picture is uploaded also after the page closes, but only for the account that chose it. */
function uploadProfileImageEffect(
  ctx: ProfileImageContext,
  file: File,
  kind: ProfileImageKind,
): Effect.Effect<void, unknown> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const userId = ctx.deps.globalLogic.state.user?.id;
      const image = yield* processUserProfileImageEffect(ctx, file, kind);
      yield* requireSameAccountEffect(ctx, userId);
      yield* Effect.tryPromise({
        try: () => kind.upload(ctx.deps.bgModules.userProfile, image),
        catch: (error) => error,
      });
      if (userId) {
        yield* resetCachedProfileImage(ctx, { getUrl: kind.getUrl, userId });
      }
      ctx.setState({
        [kind.refreshKey]: ctx.getState()[kind.refreshKey] + 1,
      });
      showSavedMessage(ctx);
    }),
  );
}

/** The image is saved by then, so a failed reset is only reported. */
export function resetCachedProfileImage(
  ctx: Pick<SettingsOperationContext, "deps">,
  { getUrl, userId }: Pick<ProfileImageKind, "getUrl"> & { userId: string },
): Effect.Effect<void> {
  const { bgModules, services } = ctx.deps;
  return request(() =>
    bgModules.imageSupport.invalidateImage(
      getUrl(userId, services.runtimeConfig),
    ),
  ).pipe(
    reportActionFailure(ctx, {
      context: "settings-reset-cached-image",
      userId,
    }),
    Effect.ignore,
  );
}

/** Uploads the original file when the browser cannot optimize it and it is small enough. */
function processUserProfileImageEffect(
  ctx: Pick<SettingsOperationContext, "getInputs">,
  file: File,
  kind: ProfileImageKind,
): Effect.Effect<ProcessedUserAvatarImage, unknown> {
  const { userProfileImageService } = ctx.getInputs();
  const readImage = (source: File, fallbackMimeType: string) =>
    Effect.tryPromise({
      try: () => userProfileImageService.readFileAsBase64(source),
      catch: (error) => error,
    }).pipe(
      Effect.map((bytesBase64) => ({
        bytesBase64,
        mimeType: source.type || fallbackMimeType,
      })),
    );
  return Effect.tryPromise({
    try: () =>
      userProfileImageService.convertImage({
        file,
        maxDimension: kind.maxDimension,
        outputName: kind.outputName,
        imageLabel: kind.imageLabel,
        mimeType: USER_PROFILE_WEBP_MIME_TYPE,
      }),
    catch: (error) => error,
  }).pipe(
    Effect.flatMap((optimizedFile) =>
      readImage(optimizedFile, USER_PROFILE_WEBP_MIME_TYPE),
    ),
    Effect.catch(() =>
      file.size > kind.fallbackMaxBytes
        ? Effect.fail(new Error(kind.fallbackError))
        : readImage(file, "application/octet-stream"),
    ),
  );
}

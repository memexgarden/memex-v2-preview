import { Effect } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import {
  getMemexUserAvatarUrl,
  getMemexUserBannerUrl,
} from "@app/common/features/core/utils/settings/memex-user-avatar-url";
import type {
  UpdateUserProfileOutput,
  SyncXProfileOutput,
  UnlinkXProfileOutput,
  UploadUserAvatarOutput,
  UploadUserBannerOutput,
} from "@app/common/features/users/handlers/types";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import type {
  UserProfileBackgroundEvent,
  UserProfileBackgroundRemoteInterface,
  UserProfileBackgroundState,
} from "./types";

export interface Deps extends BackgroundModuleDeps {}

export class UserProfileBackgroundLogic extends LogicWithRPC<
  Deps,
  UserProfileBackgroundState,
  UserProfileBackgroundEvent,
  UserProfileBackgroundRemoteInterface
> {
  remoteInterface: UserProfileBackgroundRemoteInterface = {
    checkMemexHandleAvailability: this.checkMemexHandleAvailability,
    updateUserProfile: this.updateUserProfile,
    fetchCurrentPublicProfile: this.fetchCurrentPublicProfile,
    uploadUserAvatar: this.uploadUserAvatar,
    uploadUserBanner: this.uploadUserBanner,
    syncXProfile: this.syncXProfile,
    unlinkXProfile: this.unlinkXProfile,
    events: this.events,
  };

  constructor(deps: Deps) {
    super({ deps, initialState: {} });
  }

  checkMemexHandleAvailability(
    input: Parameters<
      UserProfileBackgroundRemoteInterface["checkMemexHandleAvailability"]
    >[0],
  ): ReturnType<
    UserProfileBackgroundRemoteInterface["checkMemexHandleAvailability"]
  > {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        cacheRead((readSignal) =>
          this.deps.storage.user.isMemexHandleAvailable(input, {
            signal: readSignal,
          }),
        ).pipe(
          Effect.tapError((error) =>
            Effect.sync(() => {
              if (signal.aborted) return;
              this.deps.services.errorHandling.captureError(error, {
                context: "user-profile:check-memex-handle-availability",
                errorClass: "yellow",
              });
            }),
          ),
        ),
        signal,
      ),
    );
  }

  async updateUserProfile(
    input: Parameters<
      UserProfileBackgroundRemoteInterface["updateUserProfile"]
    >[0],
  ): ReturnType<UserProfileBackgroundRemoteInterface["updateUserProfile"]> {
    const result =
      await this.deps.services.cloudFunctions.call<UpdateUserProfileOutput>(
        "update-user-profile",
        { ...input },
      );
    const user = await this.deps.services.auth.getCurrentUser();
    const hydratedUser = user
      ? await this.deps.storage.user.getUserWithPublicProfile(user.uid)
      : null;

    return {
      ...result,
      user: hydratedUser,
    };
  }

  fetchCurrentPublicProfile(): ReturnType<
    UserProfileBackgroundRemoteInterface["fetchCurrentPublicProfile"]
  > {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        Effect.gen({ self: this }, function* () {
          const user = yield* cacheRead(() =>
            this.deps.services.auth.getCurrentUser(),
          );
          if (!user) return null;
          return yield* cacheRead((readSignal) =>
            this.deps.storage.user.fetchProfile(user.uid, {
              signal: readSignal,
            }),
          );
        }),
        signal,
      ),
    );
  }

  async syncXProfile(
    input: Parameters<UserProfileBackgroundRemoteInterface["syncXProfile"]>[0],
  ): ReturnType<UserProfileBackgroundRemoteInterface["syncXProfile"]> {
    const result =
      await this.deps.services.cloudFunctions.call<SyncXProfileOutput>(
        "sync-x-profile",
        { ...input },
      );
    const user = await this.deps.services.auth.getCurrentUser();
    const hydratedUser = user
      ? await this.deps.storage.user.getUserWithPublicProfile(user.uid)
      : null;

    return {
      ...result,
      user: hydratedUser,
    };
  }

  async unlinkXProfile(): ReturnType<
    UserProfileBackgroundRemoteInterface["unlinkXProfile"]
  > {
    const result =
      await this.deps.services.cloudFunctions.call<UnlinkXProfileOutput>(
        "unlink-x-profile",
        {},
      );
    const user = await this.deps.services.auth.getCurrentUser();
    const hydratedUser = user
      ? await this.deps.storage.user.getUserWithPublicProfile(user.uid)
      : null;

    return {
      ...result,
      user: hydratedUser,
    };
  }

  async uploadUserAvatar(
    input: Parameters<
      UserProfileBackgroundRemoteInterface["uploadUserAvatar"]
    >[0],
  ): Promise<UploadUserAvatarOutput> {
    const user = await this.deps.services.auth.getCurrentUser();
    if (!user) {
      throw new Error("User is not authenticated");
    }

    const result =
      await this.deps.services.cloudFunctions.call<UploadUserAvatarOutput>(
        "upload-user-avatar",
        { ...input },
      );
    await this.deps.storage.imageSupport.cacheImage({
      url: getMemexUserAvatarUrl(user.uid, this.deps.services.runtimeConfig),
      bytesBase64: input.bytesBase64,
      mimeType: result.mimeType,
      fetchedAt: Date.now(),
      lastAccessed: Date.now(),
    });

    return result;
  }

  async uploadUserBanner(
    input: Parameters<
      UserProfileBackgroundRemoteInterface["uploadUserBanner"]
    >[0],
  ): Promise<UploadUserBannerOutput> {
    const user = await this.deps.services.auth.getCurrentUser();
    if (!user) {
      throw new Error("User is not authenticated");
    }

    const result =
      await this.deps.services.cloudFunctions.call<UploadUserBannerOutput>(
        "upload-user-banner",
        { ...input },
      );
    await this.deps.storage.imageSupport.cacheImage({
      url: getMemexUserBannerUrl(user.uid, this.deps.services.runtimeConfig),
      bytesBase64: input.bytesBase64,
      mimeType: result.mimeType,
      fetchedAt: Date.now(),
      lastAccessed: Date.now(),
    });

    return result;
  }
}

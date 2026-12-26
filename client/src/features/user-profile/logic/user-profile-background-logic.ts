import { Effect } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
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
import type { UserDoc } from "@app/common/features/users/types";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import type {
  ExpectedAccount,
  UserProfileBackgroundEvent,
  UserProfileBackgroundRemoteInterface,
  UserProfileBackgroundState,
} from "./types";

export interface Deps extends BackgroundModuleDeps {}

type AccountOptions = { accessToken: string };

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

  /**
   * Submits a profile change, then reads the profile of the account that asked
   * for it. The change is saved when that read fails, so `user` is then null.
   */
  private writeProfile<Output extends object>(
    change: (options?: AccountOptions) => Promise<Output>,
    expected?: ExpectedAccount,
  ): Promise<Output & { user: UserDoc | null }> {
    return runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        const account = yield* this.readAccount();
        if (expected && (!account || account.uid !== expected.expectedUserId)) {
          return yield* Effect.fail(new AccountChangedError());
        }
        const result = yield* cacheRead(() => change(account ?? undefined));
        const user = account
          ? yield* cacheRead(() =>
              this.deps.storage.user.getUserWithPublicProfile(account.uid),
            ).pipe(
              Effect.catch((error) =>
                Effect.sync(() => {
                  this.deps.services.errorHandling.captureError(error, {
                    context: "user-profile:read-saved-profile",
                    errorClass: "yellow",
                  });
                  return null;
                }),
              ),
            )
          : null;
        return { ...result, user };
      }),
    );
  }

  /** The access token pins a change to the account that asked for it. */
  private readAccount() {
    return cacheRead(() =>
      this.deps.services.auth.getCurrentUserWithAccessToken(),
    );
  }

  updateUserProfile(
    input: Parameters<
      UserProfileBackgroundRemoteInterface["updateUserProfile"]
    >[0],
  ): ReturnType<UserProfileBackgroundRemoteInterface["updateUserProfile"]> {
    return this.writeProfile((account) =>
      this.deps.services.cloudFunctions.call<UpdateUserProfileOutput>(
        "update-user-profile",
        { ...input },
        account && { accessToken: account.accessToken },
      ),
    );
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

  syncXProfile({
    expectedUserId,
    ...input
  }: Parameters<
    UserProfileBackgroundRemoteInterface["syncXProfile"]
  >[0]): ReturnType<UserProfileBackgroundRemoteInterface["syncXProfile"]> {
    return this.writeProfile(
      (account) =>
        this.deps.services.cloudFunctions.call<SyncXProfileOutput>(
          "sync-x-profile",
          { ...input },
          account && { accessToken: account.accessToken },
        ),
      { expectedUserId },
    );
  }

  unlinkXProfile(
    expected: ExpectedAccount,
  ): ReturnType<UserProfileBackgroundRemoteInterface["unlinkXProfile"]> {
    return this.writeProfile(
      (account) =>
        this.deps.services.cloudFunctions.call<UnlinkXProfileOutput>(
          "unlink-x-profile",
          {},
          account && { accessToken: account.accessToken },
        ),
      expected,
    );
  }

  /** Uploads a picture, then stores it for the account that chose it. */
  private uploadImage<Output extends { mimeType: string }>({
    bytesBase64,
    getUrl,
    upload,
  }: {
    bytesBase64: string;
    getUrl: typeof getMemexUserAvatarUrl;
    upload: (options: AccountOptions) => Promise<Output>;
  }): Promise<Output> {
    return runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        const user = yield* this.readAccount();
        if (!user) {
          return yield* Effect.fail(new Error("User is not authenticated"));
        }

        const result = yield* cacheRead(() => upload(user));
        yield* this.deps.storage.imageSupport.cacheImage({
          url: getUrl(user.uid, this.deps.services.runtimeConfig),
          bytesBase64,
          mimeType: result.mimeType,
          fetchedAt: Date.now(),
          lastAccessed: Date.now(),
        });
        return result;
      }),
    );
  }

  uploadUserAvatar(
    input: Parameters<
      UserProfileBackgroundRemoteInterface["uploadUserAvatar"]
    >[0],
  ): Promise<UploadUserAvatarOutput> {
    return this.uploadImage({
      bytesBase64: input.bytesBase64,
      getUrl: getMemexUserAvatarUrl,
      upload: ({ accessToken }) =>
        this.deps.services.cloudFunctions.call<UploadUserAvatarOutput>(
          "upload-user-avatar",
          { ...input },
          { accessToken },
        ),
    });
  }

  uploadUserBanner(
    input: Parameters<
      UserProfileBackgroundRemoteInterface["uploadUserBanner"]
    >[0],
  ): Promise<UploadUserBannerOutput> {
    return this.uploadImage({
      bytesBase64: input.bytesBase64,
      getUrl: getMemexUserBannerUrl,
      upload: ({ accessToken }) =>
        this.deps.services.cloudFunctions.call<UploadUserBannerOutput>(
          "upload-user-banner",
          { ...input },
          { accessToken },
        ),
    });
  }
}

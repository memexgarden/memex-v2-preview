import { Effect } from "effect";
import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import { getMemexUserBannerAssetPath } from "~/features/users/utils/user-avatar-url";
import type { UsersStorageInterface } from "../storage/types";
import { normalizeBannerMimeType } from "../utils/user-image-mime-type";

type UserBannerDeps = { storage: UsersStorageInterface };

export class UserBannerPlugin extends LogicPlugin<
  UserBannerDeps,
  Record<string, never>
> {
  constructor(deps: UserBannerDeps) {
    super({ deps, initialState: {} });
  }

  upload(params: {
    userId: string;
    bytes: ArrayBuffer | Buffer | Uint8Array;
    mimeType: string;
    backupExisting?: boolean;
    now?: number;
  }): Effect.Effect<{ path: string; mimeType: string }, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { storage } = this.deps;
      const path = getMemexUserBannerAssetPath(params.userId);
      const contentType = yield* Effect.try({
        try: () => normalizeBannerMimeType(params.mimeType),
        catch: (error) => error,
      });
      const hasBanner =
        params.backupExisting &&
        (yield* Effect.tryPromise({
          try: () => storage.hasUserImageAsset(path),
          catch: (error) => error,
        }));
      if (hasBanner) {
        const unixTimestamp = Math.floor((params.now ?? Date.now()) / 1000);
        yield* Effect.tryPromise({
          try: () =>
            storage.moveUserImageAsset(path, `${path}_${unixTimestamp}`),
          catch: (error) => error,
        });
      }

      yield* Effect.tryPromise({
        try: () =>
          storage.uploadUserImageAsset({
            path,
            bytes: params.bytes,
            contentType,
          }),
        catch: (error) => error,
      });

      return {
        path,
        mimeType: contentType,
      };
    }).pipe(Effect.uninterruptible);
  }
}

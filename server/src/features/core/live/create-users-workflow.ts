import type { QdrantChunkIndexingLogicPlugin } from "~/features/search/logic/qdrant-chunk-indexing-logic-plugin";
import { resolveUserXApiAccess } from "~/features/twitter/utils/user-x-api-access";
import { DeleteUserAccountLogic } from "~/features/users/logic/delete-user-account-logic";
import { GetUserProfilesByIdsLogic } from "~/features/users/logic/get-user-profiles-by-ids-logic";
import { UnlinkXProfileLogic } from "~/features/users/logic/unlink-x-profile-logic";
import { UpdateUserProfileLogic } from "~/features/users/logic/update-user-profile-logic";
import { UploadUserAvatarLogic } from "~/features/users/logic/upload-user-avatar-logic";
import { UploadUserBannerLogic } from "~/features/users/logic/upload-user-banner-logic";
import { XProfileSetupLogic } from "~/features/users/logic/x-profile-setup-logic";
import type { UsersWorkflow } from "~/features/users/types";
import type { BackendLogicDeps, BackendLogicProps } from "../handlers/types";

export function createUsersWorkflow({
  storage,
  services,
  getServerTimestamp,
  chunkIndexing,
}: BackendLogicProps<
  "searchQdrant" | "twitterCredentials" | "user" | "users",
  | "authAdmin"
  | "backendSentry"
  | "logger"
  | "stripe"
  | "twitter"
  | "users"
  | "xOwnKeys"
> &
  Pick<BackendLogicDeps, "getServerTimestamp"> & {
    chunkIndexing: Pick<
      QdrantChunkIndexingLogicPlugin,
      "collectUserSearchIndexTargets" | "syncDeletedUserSearchIndex"
    >;
  }): UsersWorkflow {
  return {
    deleteUserAccount: new DeleteUserAccountLogic({
      storage,
      services,
      searchIndex: {
        collectTargets: (userId) =>
          chunkIndexing.collectUserSearchIndexTargets({ userId }),
        syncAfterDeletion: (targets) =>
          chunkIndexing.syncDeletedUserSearchIndex(targets),
      },
    }),
    getUserProfilesByIds: new GetUserProfilesByIdsLogic({ storage }),
    unlinkXProfile: new UnlinkXProfileLogic({ storage, services }),
    updateUserProfile: new UpdateUserProfileLogic({ storage }),
    uploadUserAvatar: new UploadUserAvatarLogic({ storage }),
    uploadUserBanner: new UploadUserBannerLogic({ storage }),
    xProfileSetup: new XProfileSetupLogic({
      storage,
      services,
      resolveUserXApiAccess,
      getServerTimestamp,
    }),
  };
}

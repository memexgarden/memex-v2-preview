import type { UserSettings } from "@app/common/features/users/types";
import type { CommonJson } from "@app/common/storage/database-client-types";

export interface SettingsStorageInterface {
  getOpenRouterShortlistDetails(
    config: UserSettings["aiChat"]["config"],
  ): Promise<CommonJson>;
}

import type { UserSettings } from "@app/common/features/users/types";
import type { CommonJson } from "@app/common/features/core/database/database-client-types";

export interface SettingsStorageInterface {
  getOpenRouterShortlistDetails(
    config: UserSettings["aiChat"]["config"],
    signal?: AbortSignal,
  ): Promise<CommonJson>;
}

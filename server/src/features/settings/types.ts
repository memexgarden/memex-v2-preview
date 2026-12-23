import type { UserSettings } from "@app/common/features/users/types";

export interface CurrentUserSettingsLogicInterface {
  execute(userId: string): Promise<UserSettings>;
}

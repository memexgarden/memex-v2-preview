import type { Effect } from "effect";
import type { UserSettings } from "@app/common/features/users/types";

export interface CurrentUserSettingsLogicInterface {
  execute(userId: string): Effect.Effect<UserSettings, unknown>;
}

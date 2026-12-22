import { isSpecialTagType } from "@app/common/features/page-interactions/constants";
import type { XSyncFeed } from "../types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";

export interface XFeedSettingsDeps {
  storage: {
    user: Pick<
      FunctionHandlerDeps["storage"]["user"],
      "getUserSettingsForSettingsRoute" | "updateUserSettings"
    >;
  };
}

export async function getEnabledFeeds(
  deps: XFeedSettingsDeps,
  userId: string,
): Promise<XSyncFeed[]> {
  const settings =
    await deps.storage.user.getUserSettingsForSettingsRoute(userId);
  return (settings?.xIntegration?.config?.enabledSaveTypes ?? []).filter(
    isSpecialTagType,
  );
}

export async function enableFeed(
  deps: XFeedSettingsDeps,
  userId: string,
  feed: XSyncFeed,
): Promise<void> {
  const settings =
    await deps.storage.user.getUserSettingsForSettingsRoute(userId);
  if (!settings) {
    return;
  }
  await deps.storage.user.updateUserSettings(userId, {
    xIntegration: {
      ...settings.xIntegration,
      config: {
        ...settings.xIntegration.config,
        enabledSaveTypes: [
          ...new Set([...settings.xIntegration.config.enabledSaveTypes, feed]),
        ],
      },
    },
  });
}

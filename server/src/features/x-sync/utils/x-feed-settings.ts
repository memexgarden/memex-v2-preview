import { Effect } from "effect";
import { isSpecialTagType } from "@app/common/features/content-tags/types";
import type { XSyncFeed } from "../types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt } from "../../core/utils/attempt";

export interface XFeedSettingsDeps {
  storage: {
    user: Pick<
      FunctionHandlerDeps["storage"]["user"],
      "getUserSettingsForSettingsRoute" | "updateUserSettings"
    >;
  };
}

export function getEnabledFeeds(
  deps: XFeedSettingsDeps,
  userId: string,
): Effect.Effect<XSyncFeed[], unknown> {
  return attempt(() =>
    deps.storage.user.getUserSettingsForSettingsRoute(userId),
  ).pipe(
    Effect.map((settings) =>
      (settings?.xIntegration?.config?.enabledSaveTypes ?? []).filter(
        isSpecialTagType,
      ),
    ),
  );
}

export function enableFeed(
  deps: XFeedSettingsDeps,
  userId: string,
  feed: XSyncFeed,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const settings = yield* attempt(() =>
      deps.storage.user.getUserSettingsForSettingsRoute(userId),
    );
    if (!settings) {
      return;
    }
    const { xIntegration } = settings;
    yield* attempt(() =>
      deps.storage.user.updateUserSettings(userId, {
        xIntegration: {
          ...xIntegration,
          config: {
            ...xIntegration.config,
            enabledSaveTypes: [
              ...new Set([...xIntegration.config.enabledSaveTypes, feed]),
            ],
          },
        },
      }),
    );
  }).pipe(Effect.uninterruptible);
}

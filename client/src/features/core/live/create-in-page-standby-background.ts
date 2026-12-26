import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import type { CoreBackgroundModules } from "@/features/core/live/background-worker/types";
import type { GlobalUIUnsavedAnnotationSavesStorage } from "@/features/global-ui-state/storage/types";
import { InPageStandbyBackgroundLogic } from "@/features/in-page-ui/logic/in-page-standby-background-logic";
import { AUTO_MODE_STORAGE_KEY } from "@/features/in-page-ui/storage/auto-mode-storage";
import { isConfiguredExternalOrigin } from "@/features/self-hosting/utils/extension/backend-profiles";
import { backfillSettings } from "@/features/settings/utils/settings-backfill";

export function createInPageStandbyBackground(
  { services }: Pick<BackgroundModuleDeps, "services">,
  {
    auth,
    globalUI,
    pageInteractions,
    settings,
  }: Pick<
    CoreBackgroundModules,
    "auth" | "globalUI" | "pageInteractions" | "settings"
  >,
) {
  return new InPageStandbyBackgroundLogic({
    runtimeConfig: services.runtimeConfig,
    readCurrentUser: () => auth.getCurrentUser(false, { refreshIfStale: true }),
    readPersonalPageStatus: (params) =>
      pageInteractions.getPersonalPageStatus(params),
    completeSettings: backfillSettings,
    readThemePreference: () => settings.getLocalSetting("ui-theme"),
    isPermissionRequestPending: async () =>
      (await services.localStorage.getItem<string>(AUTO_MODE_STORAGE_KEY)) ===
      "true",
    readUnsavedAnnotationUserIds: async () => {
      const stored =
        (await globalUI.remoteInterface.getUnsavedAnnotationSaves()) as GlobalUIUnsavedAnnotationSavesStorage | null;
      return (stored?.entries ?? []).flatMap(
        ({ noteEntity }) => noteEntity.user_id ?? [],
      );
    },
    isMemexOrigin: isConfiguredExternalOrigin,
  });
}

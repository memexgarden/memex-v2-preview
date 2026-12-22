import type { ContentScriptGlobalUILogic } from "@/features/global-ui-state/ui/content-script-global-ui-logic";
import { AUTO_MODE_STORAGE_KEY } from "@/features/in-page-ui/storage/auto-mode-storage";
import type { LocalStorageStorageInterface } from "@/features/local-storage/storage/types";

export async function checkAndShowPermissionRequest(
  globalLogic: Pick<ContentScriptGlobalUILogic, "setPermissionRequestVisible">,
  localStorage: LocalStorageStorageInterface,
  isDisposed: () => boolean,
) {
  const shouldShowPermissionRequest =
    (await localStorage.getItem<string>(AUTO_MODE_STORAGE_KEY)) === "true";

  if (!shouldShowPermissionRequest || isDisposed()) {
    return;
  }

  globalLogic.setPermissionRequestVisible(true);
  await localStorage.removeItem(AUTO_MODE_STORAGE_KEY);
}

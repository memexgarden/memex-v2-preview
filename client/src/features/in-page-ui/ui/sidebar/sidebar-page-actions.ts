import { AUTO_MODE_STORAGE_KEY } from "@/features/in-page-ui/storage/auto-mode-storage";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import type { SidebarLogicDependencies } from "./logic-state";

type Services = SidebarLogicDependencies["services"];
type BgModules = SidebarLogicDependencies["bgModules"];

/** Turns on auto mode and reloads the page to apply it. */
export async function enableAutoModeAndReload(
  services: Pick<Services, "localStorage">,
) {
  await services.localStorage.setItem(AUTO_MODE_STORAGE_KEY, "true");
  // oxlint-disable-next-line architecture/logic-signal -- Rule W: the person turned on auto mode, and the reload applies it also when the sidebar closed meanwhile.
  window.location.reload();
}

/** Opens the Memex Dashboard in a new tab. */
export async function openMemexDashboard(
  bgModules: Pick<BgModules, "webExtension">,
) {
  const dashboardUrl = getMemexUrl("/dashboard");

  if (bgModules.webExtension?.openTab) {
    await bgModules.webExtension.openTab({
      url: dashboardUrl,
    });
    return;
  }

  // oxlint-disable-next-line architecture/logic-signal -- Rule W: the person asked to open the Dashboard, and no wait comes before this call on this path.
  window.open(dashboardUrl, "_blank", "noopener,noreferrer");
}

/** Asks for the auto update permission, then hides its request card. */
export async function grantAutoUpdatePermission(deps: {
  bgModules: Pick<BgModules, "onboarding">;
  globalLogic: Pick<
    SidebarLogicDependencies["globalLogic"],
    "setPermissionRequestVisible"
  >;
}): Promise<void> {
  try {
    await deps.bgModules.onboarding.requestAutoUpdatePermission();
  } catch (e) {
    if (
      e instanceof Error &&
      e.message.includes("Extension context invalidated")
    ) {
      // Ignore silently
    } else {
      throw e;
    }
  }
  // oxlint-disable-next-line architecture/logic-signal -- Rule W: the person granted the permission, so its request card hides also when the sidebar closed meanwhile.
  deps.globalLogic.setPermissionRequestVisible(false);
}

export function listenToPageInteractions(
  bgModules: Pick<BgModules, "pageInteractions">,
): () => void {
  return bgModules.pageInteractions.events.listen((data) => {
    switch (data.type) {
      case "pageInfo":
        break;
      case "tags":
        break;
      default:
        break;
    }
  });
}

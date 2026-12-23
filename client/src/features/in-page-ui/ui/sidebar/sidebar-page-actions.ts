import { Effect } from "effect";
import { AUTO_MODE_STORAGE_KEY } from "@/features/in-page-ui/storage/auto-mode-storage";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import type { SidebarLogicDependencies } from "./logic-state";
import {
  reportedSidebarWrite,
  type SidebarWriteReportDeps,
} from "./sidebar-write-report";

type Services = SidebarLogicDependencies["services"];
type BgModules = SidebarLogicDependencies["bgModules"];

/** Turns on auto mode and reloads the page to apply it. */
export function enableAutoModeAndReload(
  deps: SidebarWriteReportDeps & {
    services: Pick<Services, "localStorage">;
  },
): Effect.Effect<void, unknown> {
  return reportedSidebarWrite(deps, {
    write: () =>
      deps.services.localStorage.setItem(AUTO_MODE_STORAGE_KEY, "true"),
    context: "sidebar-enable-auto-mode",
    message: "Could not turn on auto mode.",
  }).pipe(
    Effect.andThen(Effect.sync(() => window.location.reload())),
    Effect.uninterruptible,
  );
}

/** Opens the Memex Dashboard in a new tab. */
export async function openMemexDashboard(
  bgModules: Pick<BgModules, "webExtension">,
): Promise<void> {
  const url = getMemexUrl("/dashboard");
  const { webExtension } = bgModules;
  if (!webExtension?.openTab) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  await webExtension.openTab({ url });
}

/**
 * Asks for the auto update permission, then hides its request card. An
 * extension that reloads ends the request without an error.
 */
export function grantAutoUpdatePermission(
  deps: SidebarWriteReportDeps & {
    bgModules: Pick<BgModules, "onboarding">;
    globalLogic: Pick<
      SidebarLogicDependencies["globalLogic"],
      "setPermissionRequestVisible"
    >;
  },
): Promise<void> {
  return Effect.runPromise(
    reportedSidebarWrite(deps, {
      write: () => requestAutoUpdatePermission(deps.bgModules),
      context: "sidebar-grant-auto-update-permission",
      message: "Could not get the permission for automatic updates.",
    }).pipe(
      Effect.andThen(
        Effect.sync(() => deps.globalLogic.setPermissionRequestVisible(false)),
      ),
    ),
  );
}

async function requestAutoUpdatePermission(
  bgModules: Pick<BgModules, "onboarding">,
): Promise<void> {
  try {
    await bgModules.onboarding.requestAutoUpdatePermission();
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !error.message.includes("Extension context invalidated")
    ) {
      throw error;
    }
  }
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

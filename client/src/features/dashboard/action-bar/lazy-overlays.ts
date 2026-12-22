import { lazySurface } from "@/features/global-ui-state/ui/full-screen-overlay/lazy-surface";
import {
  lazyAgentPluginSetup,
  lazyTagPicker,
} from "@/ui-scripts/lazy-ui-modules";

export const DashboardAddContentOverlay = lazySurface(async () => {
  // The overlay shows a tag picker at once, so both load together.
  const [module] = await Promise.all([
    import("../ui/action-bar/add-content-overlay"),
    lazyTagPicker.load(),
  ]);
  return module.DashboardAddContentOverlay;
});
export const DashboardAddContentMenuPopout = lazySurface(
  async () =>
    (await import("../ui/action-bar/add-content-menu-popout"))
      .DashboardAddContentMenuPopout,
);
export const DashboardImportProgressPopout = lazySurface(
  async () =>
    (await import("../ui/action-bar/import-progress-popout"))
      .DashboardImportProgressPopout,
);
export const DashboardKindleInstallOverlay = lazySurface(
  async () =>
    (await import("../ui/action-bar/integration-overlays"))
      .DashboardKindleInstallOverlay,
);
export const DashboardAgentPluginSetupOverlay = lazySurface(async () => {
  const [module] = await Promise.all([
    import("../ui/action-bar/integration-overlays"),
    lazyAgentPluginSetup.load(),
  ]);
  return module.DashboardAgentPluginSetupOverlay;
});
export const DashboardKindleImportStartingOverlay = lazySurface(
  async () =>
    (await import("../ui/action-bar/integration-overlays"))
      .DashboardKindleImportStartingOverlay,
);

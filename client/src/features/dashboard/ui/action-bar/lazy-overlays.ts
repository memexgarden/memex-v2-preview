import { lazySurface } from "@/features/core/ui/lazy-surface";
import { lazyAgentPluginSetup } from "@/features/core/live/ui/lazy-app-ui-modules";
import { lazyTagPicker } from "@/features/core/live/ui/lazy-ui-modules";

export const DashboardAddContentOverlay = lazySurface(async () => {
  // The overlay shows a tag picker at once, so both load together.
  const [module] = await Promise.all([
    import("./add-content-overlay"),
    lazyTagPicker.load(),
  ]);
  return module.DashboardAddContentOverlay;
});
export const DashboardAddContentMenuPopout = lazySurface(
  async () =>
    (await import("./add-content-menu-popout")).DashboardAddContentMenuPopout,
);
export const DashboardImportProgressPopout = lazySurface(
  async () =>
    (await import("./import-progress-popout")).DashboardImportProgressPopout,
);
export const DashboardKindleInstallOverlay = lazySurface(
  async () =>
    (await import("./integration-overlays")).DashboardKindleInstallOverlay,
);
export const DashboardAgentPluginSetupOverlay = lazySurface(async () => {
  const [module] = await Promise.all([
    import("./integration-overlays"),
    lazyAgentPluginSetup.load(),
  ]);
  return module.DashboardAgentPluginSetupOverlay;
});
export const DashboardKindleImportStartingOverlay = lazySurface(
  async () =>
    (await import("./integration-overlays"))
      .DashboardKindleImportStartingOverlay,
);

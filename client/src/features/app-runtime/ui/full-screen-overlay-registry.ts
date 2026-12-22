import type { FullScreenOverlayRegistry } from "@/features/core/ui/full-screen-overlay-context";
import { lazySurface } from "@/features/core/ui/lazy-surface";
import { getSelfHostedPublicOrigin } from "@/features/self-hosting/utils/self-hosted-public-origin";

// A self-hosted server sells no credits of its own: memex.garden's credits pay
// for what it fetches there, so both credit overlays show memex.garden instead.
// The direct import keeps the entries of `lazy-app-ui-modules.ts` out of the
// one-file viewer content runtime.
const loadMemexGardenCreditsPrompt = async () => {
  const [module] = await Promise.all([
    import("@/features/self-hosting/ui/memex-account/credits-prompt"),
    import("@/features/entitlements/ui/credit-price-table"),
  ]);
  return module.MemexGardenCreditsPrompt;
};

const AddCreditsOverlay = lazySurface(async () =>
  getSelfHostedPublicOrigin()
    ? loadMemexGardenCreditsPrompt()
    : (await import("@/features/entitlements/ui/add-credits"))
        .AddCreditsOverlay,
);

const VideoMiniPlayer = lazySurface(
  async () => (await import("@/features/video/ui/mini-player")).VideoMiniPlayer,
);
const ExtensionOnlyFeatureNotification = lazySurface(
  async () =>
    (
      await import("@/features/in-page-ui/ui/full-screen-overlay/extension-only-feature-notification")
    ).ExtensionOnlyFeatureNotification,
);
const UpgradeStatusOverlay = lazySurface(
  async () =>
    (
      await import("@/features/in-page-ui/ui/full-screen-overlay/upgrade-sync-loading")
    ).UpgradeStatusOverlay,
);
const OutOfCreditsOverlay = lazySurface(async () =>
  getSelfHostedPublicOrigin()
    ? loadMemexGardenCreditsPrompt()
    : (
        await import("@/features/in-page-ui/ui/full-screen-overlay/out-of-credits")
      ).OutOfCreditsOverlay,
);
const CurrentWindowTabImportOverlay = lazySurface(
  async () =>
    (await import("./current-window-tab-import-surface"))
      .CurrentWindowTabImportSurface,
);
const AIProviderConnectionRequiredOverlay = lazySurface(
  async () =>
    (await import("@/features/ai-chat/ui/ai-provider-connection-required"))
      .AIProviderConnectionRequiredOverlay,
);
const AISubscriptionSetupOverlay = lazySurface(
  async () =>
    (await import("./agent-plugin-setup")).AppAISubscriptionSetupOverlay,
);
const ReadOnlyDemoAccountOverlay = lazySurface(
  async () =>
    (
      await import("@/features/in-page-ui/ui/full-screen-overlay/read-only-demo-account")
    ).ReadOnlyDemoAccountOverlay,
);

type RegistryComponent = FullScreenOverlayRegistry[string];

export const fullScreenOverlayRegistry: FullScreenOverlayRegistry = {
  "add-credits": AddCreditsOverlay,
  "video-mini-player": VideoMiniPlayer as unknown as RegistryComponent,
  "extension-only-feature":
    ExtensionOnlyFeatureNotification as unknown as RegistryComponent,
  "upgrade-status": UpgradeStatusOverlay as unknown as RegistryComponent,
  "out-of-credits": OutOfCreditsOverlay as unknown as RegistryComponent,
  "current-window-tab-import": CurrentWindowTabImportOverlay,
  "ai-provider-connection-required":
    AIProviderConnectionRequiredOverlay as unknown as RegistryComponent,
  "ai-subscription-setup":
    AISubscriptionSetupOverlay as unknown as RegistryComponent,
  "read-only-demo-account":
    ReadOnlyDemoAccountOverlay as unknown as RegistryComponent,
};

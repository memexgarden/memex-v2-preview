import type { FullScreenOverlayRegistry } from '@/features/global-ui-state/ui/full-screen-overlay'
import { lazySurface } from '@/features/global-ui-state/ui/full-screen-overlay/lazy-surface'
import { getSelfHostedPublicOrigin } from '@/features/self-hosting/self-hosted-public-origin'

// A self-hosted server sells no credits of its own: memex.garden's credits pay
// for what it fetches there, so both credit overlays show memex.garden instead.
const loadMemexGardenCreditsPrompt = async () =>
    (await import('@/features/self-hosting/ui/memex-account/credits-prompt'))
        .MemexGardenCreditsPrompt

const AddCreditsOverlay = lazySurface(async () =>
    getSelfHostedPublicOrigin()
        ? loadMemexGardenCreditsPrompt()
        : (await import('@/features/entitlements/ui/add-credits'))
              .AddCreditsOverlay,
)

const VideoMiniPlayer = lazySurface(
    async () =>
        (await import('@/features/video/ui/mini-player')).VideoMiniPlayer,
)
const ExtensionOnlyFeatureNotification = lazySurface(
    async () =>
        (
            await import('@/features/in-page-ui/ui/full-screen-overlay/extension-only-feature-notification')
        ).ExtensionOnlyFeatureNotification,
)
const UpgradeStatusOverlay = lazySurface(
    async () =>
        (
            await import('@/features/in-page-ui/ui/full-screen-overlay/upgrade-sync-loading')
        ).UpgradeStatusOverlay,
)
const OutOfCreditsOverlay = lazySurface(async () =>
    getSelfHostedPublicOrigin()
        ? loadMemexGardenCreditsPrompt()
        : (
              await import('@/features/in-page-ui/ui/full-screen-overlay/out-of-credits')
          ).OutOfCreditsOverlay,
)
const CurrentWindowTabImportOverlay = lazySurface(
    async () =>
        (await import('./current-window-tab-import-surface'))
            .CurrentWindowTabImportSurface,
)
const AIProviderConnectionRequiredOverlay = lazySurface(
    async () =>
        (
            await import('@/features/agent-chat/ui/ai-provider-connection-required')
        ).AIProviderConnectionRequiredOverlay,
)
const AISubscriptionSetupOverlay = lazySurface(
    async () =>
        (
            await import('@/features/external-agent-handoff/ui/ai-subscription-setup')
        ).AISubscriptionSetupOverlay,
)
const ReadOnlyDemoAccountOverlay = lazySurface(
    async () =>
        (
            await import('@/features/in-page-ui/ui/full-screen-overlay/read-only-demo-account')
        ).ReadOnlyDemoAccountOverlay,
)

type RegistryComponent = FullScreenOverlayRegistry[string]

export const fullScreenOverlayRegistry: FullScreenOverlayRegistry = {
    'add-credits': AddCreditsOverlay,
    'video-mini-player': VideoMiniPlayer as unknown as RegistryComponent,
    'extension-only-feature':
        ExtensionOnlyFeatureNotification as unknown as RegistryComponent,
    'upgrade-status': UpgradeStatusOverlay as unknown as RegistryComponent,
    'out-of-credits': OutOfCreditsOverlay as unknown as RegistryComponent,
    'current-window-tab-import': CurrentWindowTabImportOverlay,
    'ai-provider-connection-required':
        AIProviderConnectionRequiredOverlay as unknown as RegistryComponent,
    'ai-subscription-setup':
        AISubscriptionSetupOverlay as unknown as RegistryComponent,
    'read-only-demo-account':
        ReadOnlyDemoAccountOverlay as unknown as RegistryComponent,
}

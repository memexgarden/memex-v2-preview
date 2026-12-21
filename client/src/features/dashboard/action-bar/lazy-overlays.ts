import { lazySurface } from '@/features/global-ui-state/ui/full-screen-overlay/lazy-surface'

export const DashboardAddContentOverlay = lazySurface(
    async () =>
        (await import('../ui/action-bar/add-content-overlay'))
            .DashboardAddContentOverlay,
)
export const DashboardAddContentMenuPopout = lazySurface(
    async () =>
        (await import('../ui/action-bar/add-content-menu-popout'))
            .DashboardAddContentMenuPopout,
)
export const DashboardImportProgressPopout = lazySurface(
    async () =>
        (await import('../ui/action-bar/import-progress-popout'))
            .DashboardImportProgressPopout,
)
export const DashboardKindleInstallOverlay = lazySurface(
    async () =>
        (await import('../ui/action-bar/integration-overlays'))
            .DashboardKindleInstallOverlay,
)
export const DashboardAgentPluginSetupOverlay = lazySurface(
    async () =>
        (await import('../ui/action-bar/integration-overlays'))
            .DashboardAgentPluginSetupOverlay,
)
export const DashboardKindleImportStartingOverlay = lazySurface(
    async () =>
        (await import('../ui/action-bar/integration-overlays'))
            .DashboardKindleImportStartingOverlay,
)
export const AutoTaggingManagerOverlay = lazySurface(
    async () =>
        (await import('@/features/auto-tagging/ui')).AutoTaggingManagerOverlay,
)
export const TagPicker = lazySurface(
    async () => (await import('@/features/tag-picker/ui')).TagPicker,
)

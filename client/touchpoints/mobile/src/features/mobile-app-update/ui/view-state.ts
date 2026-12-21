import type {
    MobileAppUpdateState,
    MobileAppUpdateLogicDependencies,
} from './mobile-app-update-logic'

export interface MobileAppUpdateViewState {
    hasAvailableUpdate: boolean
    hasDownloadedUpdateReady: boolean
    hasNativeAppUpdateAvailable: boolean
    isMobileShellReady: boolean
    isReloadAppButtonLoading: boolean
    shouldShowUpdateOverlay: boolean
}

export function deriveMobileAppUpdateViewState(
    state: MobileAppUpdateState,
    deps: Pick<
        MobileAppUpdateLogicDependencies,
        'updates' | 'isPresentationReady'
    >,
): MobileAppUpdateViewState {
    const hasAvailableUpdate =
        state.hasManualUpdateAvailable ||
        deps.updates.isUpdateAvailable ||
        Boolean(deps.updates.availableUpdate)
    const hasDownloadedUpdateReady =
        state.hasManualDownloadedUpdate ||
        deps.updates.isUpdatePending ||
        Boolean(deps.updates.downloadedUpdate)
    const hasNativeAppUpdateAvailable = state.nativeAppUpdate != null
    const isMobileShellReady = deps.isPresentationReady
    const isReloadAppButtonLoading = hasNativeAppUpdateAvailable
        ? state.openNativeStoreState === 'running'
        : state.isReloadingUpdate || state.shouldReloadWhenUpdatePending

    return {
        hasAvailableUpdate,
        hasDownloadedUpdateReady,
        hasNativeAppUpdateAvailable,
        isMobileShellReady,
        isReloadAppButtonLoading,
        shouldShowUpdateOverlay:
            isMobileShellReady &&
            (hasNativeAppUpdateAvailable ||
                hasDownloadedUpdateReady ||
                hasAvailableUpdate ||
                deps.updates.isDownloading ||
                state.fetchUpdateState === 'running' ||
                state.isReloadingUpdate ||
                state.shouldReloadWhenUpdatePending),
    }
}

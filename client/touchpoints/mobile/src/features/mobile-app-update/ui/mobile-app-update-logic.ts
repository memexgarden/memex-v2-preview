import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { LatestRequest } from '@app/common/features/cancellation/latest-request'
import type { Services } from '~/services/types'
import type { MobileContentScriptBackgroundRemoteInterface } from '~/features/mobile-content-script-cache/background/types'
import type {
    NativeAppUpdateCheckResult,
    NativeAppUpdateServiceInterface,
} from '~/features/native-app-update/services/types'
import type { NativeLinkingServiceInterface } from '~/features/welcome/services/types'
import type {
    AppLifecycleServiceInterface,
    ExpoUpdatesServiceInterface,
    ExpoUpdatesSnapshot,
    MobileSystemUIServiceInterface,
} from '../services'
import { deriveMobileAppUpdateViewState } from './view-state'
import type { MobileAppUpdateViewState } from './view-state'

const MOBILE_NATIVE_UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000
const FOREGROUND_OTA_CHECK_INTERVAL_MS = 5 * 60 * 1000
const INITIAL_SCREEN_SPLASH_TIMEOUT_MS = 1_200

function parseVersionSegments(version: string): number[] {
    return version
        .trim()
        .split(/[.-]/)
        .map((segment) => {
            const numericPrefix = segment.match(/^\d+/)?.[0]
            return numericPrefix ? Number(numericPrefix) : 0
        })
}

function compareNativeAppVersions(
    currentVersion: string,
    latestVersion: string,
): number {
    const currentSegments = parseVersionSegments(currentVersion)
    const latestSegments = parseVersionSegments(latestVersion)
    const segmentCount = Math.max(currentSegments.length, latestSegments.length)

    for (let index = 0; index < segmentCount; index += 1) {
        const currentSegment = currentSegments[index] ?? 0
        const latestSegment = latestSegments[index] ?? 0

        if (latestSegment > currentSegment) {
            return 1
        }

        if (latestSegment < currentSegment) {
            return -1
        }
    }

    return 0
}

export type NativeAppUpdateAvailableState = Extract<
    NativeAppUpdateCheckResult,
    { status: 'available' }
>

export interface MobileAppUpdateState {
    hasManualUpdateAvailable: boolean
    hasManualDownloadedUpdate: boolean
    fetchUpdateState: TaskState
    fetchUpdateError: string | null
    isReloadingUpdate: boolean
    nativeAppUpdate: NativeAppUpdateAvailableState | null
    openNativeStoreState: TaskState
    openNativeStoreError: string | null
    shouldReloadWhenUpdatePending: boolean
}

export interface MobileAppUpdateLogicDependencies {
    background: {
        mobileContentScriptCache: MobileContentScriptBackgroundRemoteInterface
    }
    services: {
        appLifecycle: AppLifecycleServiceInterface
        errorHandling: Services['errorHandling']
        expoUpdates: ExpoUpdatesServiceInterface
        mobileSystemUI: MobileSystemUIServiceInterface
        nativeAppUpdate: NativeAppUpdateServiceInterface
        nativeLinking: NativeLinkingServiceInterface
    }
    updates: ExpoUpdatesSnapshot
    isPresentationReady: boolean
    mobileShellBackground: string
    updateSpinnerColor: string
    systemColorScheme: string | null | undefined
    onSystemColorSchemeChanged(colorScheme: 'light' | 'dark'): void
}

type MobileAppUpdateLogicDeps = Pick<
    MobileAppUpdateLogicDependencies,
    'services'
>
type MobileAppUpdateLogicProps = Omit<
    MobileAppUpdateLogicDependencies,
    'services'
>

export class MobileAppUpdateLogic extends Logic<
    MobileAppUpdateLogicDeps & { initialInputs: MobileAppUpdateLogicProps },
    MobileAppUpdateState
> {
    private readonly systemUIRequest = new LatestRequest(this.signal)
    private lastNativeAppUpdateCheckStartedAt = -Infinity
    private lastManualCheckStartedAt = -Infinity
    private isCheckingForUpdate = false
    private isCheckingNativeUpdate = false
    private isRefreshingContentScript = false
    private startupUpdateChecksSignal?: AbortSignal
    private reportedCheckError: Error | undefined
    private reportedDownloadError: Error | undefined
    private lastSystemBackground: string | null = null
    private didHideSplash = false
    private splashHideRequest: Promise<void> | null = null
    private hasInitialScreenReady = false
    private hasSplashWaitTimedOut = false
    private splashWaitTimeout?: ReturnType<typeof setTimeout>
    private isRuntimeSyncScheduled = false

    constructor(
        deps: MobileAppUpdateLogicDeps & {
            initialInputs: MobileAppUpdateLogicProps
        },
    ) {
        super({
            deps,

            initialState: {
                hasManualUpdateAvailable: false,
                hasManualDownloadedUpdate: false,
                fetchUpdateState: 'pristine',
                fetchUpdateError: null,
                isReloadingUpdate: false,
                nativeAppUpdate: null,
                openNativeStoreState: 'pristine',
                openNativeStoreError: null,
                shouldReloadWhenUpdatePending: false,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.registerCleanup(() => {
            clearTimeout(this.splashWaitTimeout)
            this.splashWaitTimeout = undefined
        })
        this.syncRuntime()
        this.syncSystemColorScheme(this.currentInputs.systemColorScheme)
        this.registerCleanup(this.subscribe(this.scheduleRuntimeSync))
        this.registerCleanup(
            this.deps.services.appLifecycle.subscribeWhenActive(
                this.handleAppBecameActive,
            ),
        )
    }

    markInitialScreenReady = (): void => {
        if (this.hasInitialScreenReady) {
            return
        }
        this.hasInitialScreenReady = true
        clearTimeout(this.splashWaitTimeout)
        this.splashWaitTimeout = undefined
        this.syncRuntime()
    }

    protected onInputsChange(previous: MobileAppUpdateLogicProps): void {
        const inputs = this.currentInputs
        if (
            previous.isPresentationReady !== inputs.isPresentationReady ||
            previous.mobileShellBackground !== inputs.mobileShellBackground ||
            previous.updates !== inputs.updates
        ) {
            this.scheduleRuntimeSync()
        }
        if (previous.systemColorScheme !== inputs.systemColorScheme) {
            this.syncSystemColorScheme(inputs.systemColorScheme)
        }
    }

    /** Runs `syncRuntime` once after a burst of state or input changes. */
    private scheduleRuntimeSync = (): void => {
        if (this.isRuntimeSyncScheduled) {
            return
        }
        this.isRuntimeSyncScheduled = true
        queueMicrotask(() => {
            this.isRuntimeSyncScheduled = false
            this.syncRuntime()
        })
    }

    syncRuntime = (): void => {
        if (this.signal.aborted) return
        this.syncSystemUI()
        this.reportExpoUpdateErrors()

        const viewState = deriveMobileAppUpdateViewState(
            this.state,
            this.currentInputs,
        )
        if (!viewState.isMobileShellReady) {
            return
        }

        this.syncSplashVisibility(viewState)
        this.startStartupUpdateChecks()

        if (
            viewState.hasAvailableUpdate &&
            !viewState.hasDownloadedUpdateReady &&
            !this.currentInputs.updates.isDownloading &&
            this.state.fetchUpdateState === 'pristine'
        ) {
            this.startManualUpdateFetch({
                context: 'Failed to download Expo update during mobile startup',
            })
        }

        if (
            this.state.shouldReloadWhenUpdatePending &&
            viewState.hasDownloadedUpdateReady
        ) {
            this.reloadDownloadedUpdate({
                context: 'Failed to reload mobile app after Expo update fetch',
            })
        }
    }

    syncSystemColorScheme = (colorScheme: string | null | undefined): void => {
        if (colorScheme === 'light' || colorScheme === 'dark') {
            this.currentInputs.onSystemColorSchemeChanged(colorScheme)
        }
    }

    reloadFetchedUpdate = (): void => {
        if (this.state.isReloadingUpdate) {
            return
        }

        const viewState = deriveMobileAppUpdateViewState(
            this.state,
            this.currentInputs,
        )
        if (viewState.hasDownloadedUpdateReady) {
            this.reloadDownloadedUpdate({
                context: 'Failed to reload mobile app after Expo update fetch',
            })
            return
        }

        const { signal } = this
        this.setState({ shouldReloadWhenUpdatePending: true })
        if (
            !this.currentInputs.updates.isDownloading &&
            viewState.hasAvailableUpdate
        ) {
            this.deps.services.appLifecycle.runAfterPaint(() => {
                if (signal.aborted) return
                this.startManualUpdateFetch({
                    context:
                        'Failed to fetch Expo update after mobile reload prompt',
                    reloadWhenReady: true,
                })
            })
        }
    }

    openNativeAppUpdateStore = (): void => {
        if (
            !this.state.nativeAppUpdate ||
            this.state.openNativeStoreState === 'running'
        ) {
            return
        }

        const storeUrl = this.state.nativeAppUpdate.storeUrl
        void this.executeTask('openNativeStore', async () => {
            try {
                await this.deps.services.nativeLinking.openUrl(storeUrl)
            } catch (error) {
                this.captureError(
                    error,
                    'Failed to open native app update store URL',
                )
                throw error
            }
        })
    }

    private startStartupUpdateChecks(): void {
        if (this.startupUpdateChecksSignal === this.signal) {
            return
        }

        this.startupUpdateChecksSignal = this.signal
        const { signal } = this
        // Native `checkAutomatically` is "NEVER", so the native startup
        // procedure never checks for an update; this post-paint check is the
        // only startup OTA check. `lastCheckForUpdateTimeSinceRestart` is only
        // set once a JS-started check finished since restart.
        this.deps.services.appLifecycle.runAfterPaint(() => {
            if (signal.aborted) return
            const { updates } = this.currentInputs
            if (
                updates.lastCheckForUpdateTimeSinceRestart == null &&
                this.lastManualCheckStartedAt === -Infinity
            ) {
                void this.startManualUpdateCheck({
                    context:
                        'Failed to check for Expo update during mobile startup',
                })
            }
            void this.startNativeAppUpdateCheck(
                'Failed to check for native app update during startup',
            )
        })
    }

    private async startManualUpdateCheck(params: {
        context: string
    }): Promise<void> {
        const viewState = deriveMobileAppUpdateViewState(
            this.state,
            this.currentInputs,
        )
        const { updates } = this.currentInputs
        if (
            !this.deps.services.expoUpdates.isAvailable() ||
            viewState.hasDownloadedUpdateReady ||
            updates.isStartupProcedureRunning ||
            updates.isChecking ||
            updates.isDownloading ||
            this.isCheckingForUpdate
        ) {
            return
        }

        const { signal } = this
        this.isCheckingForUpdate = true
        this.lastManualCheckStartedAt = Date.now()
        try {
            const result = await this.deps.services.expoUpdates.checkForUpdate()
            if (!signal.aborted && result.isAvailable) {
                this.setState({ hasManualUpdateAvailable: true })
            }
        } catch (error) {
            this.captureError(error, params.context)
        } finally {
            this.isCheckingForUpdate = false
        }
    }

    private startManualUpdateFetch(params: {
        context: string
        reloadWhenReady?: boolean
    }): void {
        const viewState = deriveMobileAppUpdateViewState(
            this.state,
            this.currentInputs,
        )
        if (
            !this.deps.services.expoUpdates.isAvailable() ||
            viewState.hasDownloadedUpdateReady ||
            this.currentInputs.updates.isDownloading ||
            this.state.fetchUpdateState === 'running'
        ) {
            return
        }

        const { signal } = this
        void this.executeTask('fetchUpdate', async () => {
            try {
                const result =
                    await this.deps.services.expoUpdates.fetchUpdate()
                if (signal.aborted) return
                if (!result.isNew) {
                    this.setState({ shouldReloadWhenUpdatePending: false })
                    return
                }

                this.setState({
                    hasManualUpdateAvailable: true,
                    hasManualDownloadedUpdate: true,
                })
                if (params.reloadWhenReady) {
                    this.reloadDownloadedUpdate({ context: params.context })
                }
            } catch (error) {
                this.captureError(error, params.context)
                if (!signal.aborted) {
                    this.setState({ shouldReloadWhenUpdatePending: false })
                }
                throw error
            }
        })
    }

    private reloadDownloadedUpdate(params: { context: string }): void {
        if (
            this.state.isReloadingUpdate ||
            !this.deps.services.expoUpdates.isAvailable()
        ) {
            return
        }

        this.setState({ isReloadingUpdate: true })
        const { signal } = this
        this.deps.services.appLifecycle.runAfterPaint(() => {
            this.deps.services.appLifecycle.runAfterInteractions(async () => {
                if (signal.aborted) return
                try {
                    await this.deps.services.expoUpdates.reload({
                        backgroundColor:
                            this.currentInputs.mobileShellBackground,
                        spinnerColor: this.currentInputs.updateSpinnerColor,
                    })
                } catch (error) {
                    this.captureError(error, params.context)
                    if (signal.aborted) return
                    this.setState({
                        isReloadingUpdate: false,
                        shouldReloadWhenUpdatePending: false,
                    })
                }
            })
        })
    }

    private async startNativeAppUpdateCheck(context: string): Promise<void> {
        const now = Date.now()
        if (
            this.state.nativeAppUpdate ||
            this.isCheckingNativeUpdate ||
            now - this.lastNativeAppUpdateCheckStartedAt <
                MOBILE_NATIVE_UPDATE_CHECK_INTERVAL_MS
        ) {
            return
        }
        this.lastNativeAppUpdateCheckStartedAt = now
        this.isCheckingNativeUpdate = true
        const { signal } = this
        try {
            const result =
                await this.deps.services.nativeAppUpdate.checkForUpdate()
            if (signal.aborted) return
            if (result.status === 'ios_store_version') {
                const { currentVersion, latestVersion, storeUrl } = result
                if (
                    compareNativeAppVersions(currentVersion, latestVersion) > 0
                ) {
                    this.setState({
                        nativeAppUpdate: {
                            status: 'available',
                            platform: 'ios',
                            currentVersion,
                            latestVersion,
                            storeUrl,
                        },
                    })
                }
            } else if (result.status === 'available') {
                this.setState({ nativeAppUpdate: result })
            }
        } catch (error) {
            this.captureError(error, context)
        } finally {
            this.isCheckingNativeUpdate = false
        }
    }

    private handleAppBecameActive = (): void => {
        const viewState = deriveMobileAppUpdateViewState(
            this.state,
            this.currentInputs,
        )
        if (!viewState.isMobileShellReady) return

        this.syncSystemColorScheme(
            this.deps.services.appLifecycle.getSystemColorScheme(),
        )
        const { signal } = this
        this.deps.services.appLifecycle.runAfterPaint(() => {
            if (signal.aborted) return
            const lastCheckTime = Math.max(
                this.lastManualCheckStartedAt,
                this.currentInputs.updates.lastCheckForUpdateTimeSinceRestart?.getTime() ??
                    -Infinity,
            )
            if (
                Date.now() - lastCheckTime >=
                FOREGROUND_OTA_CHECK_INTERVAL_MS
            ) {
                void this.startManualUpdateCheck({
                    context:
                        'Failed to check for Expo update when mobile app became active',
                })
            }
            void this.startNativeAppUpdateCheck(
                'Failed to check for native app update when mobile app became active',
            )
            void this.refreshContentScript()
        })
    }

    private async refreshContentScript(): Promise<void> {
        if (this.isRefreshingContentScript) return
        this.isRefreshingContentScript = true
        try {
            await this.currentInputs.background.mobileContentScriptCache.refreshIfStale(
                'app-active',
            )
        } catch (error) {
            this.captureError(
                error,
                'Failed to refresh mobile content script after app activation',
            )
        } finally {
            this.isRefreshingContentScript = false
        }
    }

    private syncSystemUI(): void {
        if (
            this.lastSystemBackground ===
            this.currentInputs.mobileShellBackground
        ) {
            return
        }
        this.lastSystemBackground = this.currentInputs.mobileShellBackground
        const signal = this.systemUIRequest.start()
        void this.deps.services.mobileSystemUI
            .setBackgroundColor(this.currentInputs.mobileShellBackground)
            .catch((error: unknown) => {
                if (signal.aborted) return
                this.captureError(
                    error,
                    'Failed to set the mobile system background color',
                )
            })
    }

    private syncSplashVisibility(viewState: MobileAppUpdateViewState): void {
        if (this.didHideSplash) {
            return
        }
        if (
            this.hasInitialScreenReady ||
            this.hasSplashWaitTimedOut ||
            viewState.shouldShowUpdateOverlay
        ) {
            clearTimeout(this.splashWaitTimeout)
            this.splashWaitTimeout = undefined
            this.hideSplash()
            return
        }
        if (this.splashWaitTimeout == null) {
            this.splashWaitTimeout = setTimeout(() => {
                this.splashWaitTimeout = undefined
                this.hasSplashWaitTimedOut = true
                this.syncRuntime()
            }, INITIAL_SCREEN_SPLASH_TIMEOUT_MS)
        }
    }

    private hideSplash(): void {
        if (this.didHideSplash || this.splashHideRequest) {
            return
        }
        clearTimeout(this.splashWaitTimeout)
        this.splashWaitTimeout = undefined
        this.splashHideRequest = this.deps.services.mobileSystemUI
            .hideSplash()
            .then(() => {
                this.didHideSplash = true
            })
            .catch((error: unknown) => {
                this.captureError(
                    error,
                    'Failed to hide the mobile splash screen',
                )
            })
            .finally(() => {
                this.splashHideRequest = null
            })
    }

    private reportExpoUpdateErrors(): void {
        if (
            this.currentInputs.updates.checkError &&
            this.reportedCheckError !== this.currentInputs.updates.checkError
        ) {
            this.reportedCheckError = this.currentInputs.updates.checkError
            this.captureError(
                this.currentInputs.updates.checkError,
                'Expo update check failed during mobile startup',
            )
        }

        if (
            this.currentInputs.updates.downloadError &&
            this.reportedDownloadError !==
                this.currentInputs.updates.downloadError
        ) {
            this.reportedDownloadError =
                this.currentInputs.updates.downloadError
            this.captureError(
                this.currentInputs.updates.downloadError,
                'Expo update download failed during mobile startup',
            )
        }
    }

    private captureError(error: unknown, context: string): void {
        this.deps.services.errorHandling.captureError(error, {
            context,
            errorClass: 'yellow',
        })
    }
}

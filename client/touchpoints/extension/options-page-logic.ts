import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import { Logic } from '@app/common/features/core/logic/logic'
import type { BackgroundModuleRemoteInterfaces } from '@/background-worker/types'
import { getMemexUrl } from '@/utils/memex-url-utils'
import {
    DEFAULT_UI_THEME_PREFERENCE,
    resolveUIThemePreference,
} from '@/utils/ui-theme-bootstrap'
import { buildSharedExternalUrlPath } from '@app/common/features/sharing/shared-link-url'

export type PermissionReason = 'auto-update' | 'video-transcription'

const getRequestedPermissionReason = (): PermissionReason | null => {
    const requestedReason = new URLSearchParams(window.location.search).get(
        'request_permissions',
    )

    if (
        requestedReason === 'auto-update' ||
        requestedReason === 'video-transcription'
    ) {
        return requestedReason
    }

    return null
}

const getRequestedTabId = (): number | null => {
    const rawTabId = new URLSearchParams(window.location.search).get('tabId')
    if (!rawTabId) {
        return null
    }

    const parsedTabId = Number.parseInt(rawTabId, 10)
    return Number.isNaN(parsedTabId) ? null : parsedTabId
}

function getRouteFromHash(hash: string): string {
    const rawRoute = hash.slice(1)
    if (!rawRoute) {
        return 'help'
    }
    return rawRoute.split('?')[0] || 'help'
}

function getViewerUrlFromSearch(search: string): string | null {
    const params = new URLSearchParams(search)
    return (
        params.get('viewerUrl')?.trim() ||
        params.get('viewer_url')?.trim() ||
        null
    )
}

function getRouteFromLocation(): string {
    return getRouteFromHash(window.location.hash)
}

function getViewerSearchFromHash(hash: string): string {
    const rawRoute = hash.slice(1)
    const queryIndex = rawRoute.indexOf('?')
    if (queryIndex === -1) {
        return ''
    }
    return rawRoute.slice(queryIndex + 1)
}

export function getViewerRedirectUrlFromLocation(): string | null {
    const viewerUrl = getViewerUrlFromSearch(window.location.search)
    if (viewerUrl) {
        return getMemexUrl(
            buildSharedExternalUrlPath({ url: viewerUrl, mode: 'notes' }),
        )
    }

    if (getRouteFromHash(window.location.hash) !== 'viewer') {
        return null
    }

    const viewerSearch = getViewerSearchFromHash(window.location.hash)
    const viewerParams = new URLSearchParams(viewerSearch)
    const hashViewerUrl = viewerParams.get('url')?.trim()
    if (hashViewerUrl) {
        return getMemexUrl(
            buildSharedExternalUrlPath({
                url: hashViewerUrl,
                mode: 'notes',
            }),
        )
    }

    const contentId = viewerParams.get('contentId')?.trim()
    return contentId
        ? getMemexUrl(`/read/${encodeURIComponent(contentId)}`)
        : null
}

async function reinjectContentScriptIfNeeded(logger: LoggerServiceInterface) {
    try {
        let targetTabId = getRequestedTabId() ?? undefined

        if (!targetTabId) {
            const tabs = await chrome.tabs.query({ active: true })
            const currentWindow = await chrome.windows.getCurrent()
            const targetTab = tabs.find(
                (tab) => tab.windowId !== currentWindow.id,
            )
            targetTabId = targetTab?.id
        }

        if (targetTabId) {
            await chrome.scripting.executeScript({
                target: { tabId: targetTabId },
                files: ['content-script.js'],
            })
        }
    } catch (error) {
        logger.error('Failed to reinject content script', { error })
    }
}

export interface OptionsPageState {
    route: string
    showPermissionPrompt: boolean
    autoAttemptFailed: boolean
    isPermissionProcessing: boolean
    permissionReason: PermissionReason | null
    initialTheme: 'light' | 'dark' | null
}

export interface OptionsPageLogicDependencies {
    logger: LoggerServiceInterface
    bgModules: BackgroundModuleRemoteInterfaces
}

export class OptionsPageLogic extends Logic<
    OptionsPageLogicDependencies,
    OptionsPageState
> {
    constructor(deps: OptionsPageLogicDependencies) {
        super({
            deps,
            initialState: {
                route: getRouteFromLocation(),
                showPermissionPrompt: false,
                autoAttemptFailed: false,
                isPermissionProcessing: false,
                permissionReason: null,
                initialTheme: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        const viewerRedirectUrl = getViewerRedirectUrlFromLocation()
        if (viewerRedirectUrl) {
            window.location.replace(viewerRedirectUrl)
            return
        }

        void this.loadInitialTheme()

        const isAutoUpdateReq =
            new URLSearchParams(window.location.search).get(
                'request_auto_update',
            ) === 'true'
        const requestedReason = getRequestedPermissionReason()

        if (isAutoUpdateReq || requestedReason) {
            this.setState({
                permissionReason: requestedReason || 'auto-update',
                showPermissionPrompt: true,
                isPermissionProcessing: true,
            })

            chrome.permissions
                .request({
                    origins: ['<all_urls>'],
                    permissions: ['scripting'],
                })
                .then(async (granted) => {
                    if (!granted) {
                        this.markPermissionAttemptFailed()
                        return
                    }

                    await this.completePermissionGrant()
                })
                .catch(() => {
                    this.markPermissionAttemptFailed()
                })
        }

        window.addEventListener('hashchange', this.handleHashChange)
        this.registerCleanup(() =>
            window.removeEventListener('hashchange', this.handleHashChange),
        )
    }

    private handleHashChange = (): void => {
        const viewerRedirectUrl = getViewerRedirectUrlFromLocation()
        if (viewerRedirectUrl) {
            window.location.replace(viewerRedirectUrl)
            return
        }
        this.setState({ route: getRouteFromLocation() })
    }

    private async loadInitialTheme(): Promise<void> {
        try {
            let storedTheme = null
            for (let i = 0; i < 5; i++) {
                try {
                    storedTheme =
                        await this.deps.bgModules.settings.getLocalSetting(
                            'ui-theme',
                        )
                    if (storedTheme) break
                } catch (e) {
                    // Ignore and retry
                }
                await new Promise((resolve) => setTimeout(resolve, 100))
            }

            if (
                storedTheme === 'light' ||
                storedTheme === 'dark' ||
                storedTheme === 'system'
            ) {
                this.setState({
                    initialTheme: resolveUIThemePreference(storedTheme),
                })
            } else {
                this.setState({
                    initialTheme: resolveUIThemePreference(
                        DEFAULT_UI_THEME_PREFERENCE,
                    ),
                })
            }
        } catch (e) {
            this.deps.logger.error('Failed to load initial theme', { error: e })
            this.setState({
                initialTheme: resolveUIThemePreference(
                    DEFAULT_UI_THEME_PREFERENCE,
                ),
            })
        }
    }

    private markPermissionAttemptFailed(): void {
        this.setState({
            isPermissionProcessing: false,
            autoAttemptFailed: true,
        })
    }

    private async completePermissionGrant(): Promise<void> {
        await this.deps.bgModules.onboarding.onAutoUpdatePermissionGranted()
        await reinjectContentScriptIfNeeded(this.deps.logger)
        window.close()
    }

    private async requestPermissionAccess(): Promise<void> {
        try {
            const granted = await chrome.permissions.request({
                origins: ['<all_urls>'],
                permissions: ['scripting'],
            })

            if (!granted) {
                this.markPermissionAttemptFailed()
                return
            }

            await this.completePermissionGrant()
        } catch (error) {
            this.markPermissionAttemptFailed()
        }
    }

    grantPermission = async (): Promise<void> => {
        this.setState({ isPermissionProcessing: true })
        await this.requestPermissionAccess()
    }

    cancelPermissionPrompt = (): void => {
        this.setState({ showPermissionPrompt: false })
        window.close()
    }
}

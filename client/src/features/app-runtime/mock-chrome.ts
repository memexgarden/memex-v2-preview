import { ConsoleLoggerService } from '@app/common/features/core/services/console-logger-service'
import { MockWebExtAPIs } from '@/setup/web-ext-apis-mock'
import { requestInstalledExtensionSelfUninstall } from '@/features/settings/extension-uninstall-bridge'
import { ExtensionUninstallBridgeService } from '@/features/settings/services/extension-uninstall-bridge-service'
import { WebChromeLocalStorageAdapter } from '@/features/local-storage/storage/chrome-local'

type MutableChromeRuntime = typeof chrome.runtime & {
    onMessage: typeof chrome.runtime.onMessage
    onMessageExternal: typeof chrome.runtime.onMessageExternal
    onInstalled: typeof chrome.runtime.onInstalled
    onUpdateAvailable: typeof chrome.runtime.onUpdateAvailable
}

type MutableChromeStorage = typeof chrome.storage & {
    local: typeof chrome.storage.local
}

type MutableChromeTabs = typeof chrome.tabs & {
    onActivated: typeof chrome.tabs.onActivated
    onUpdated: typeof chrome.tabs.onUpdated
    onRemoved: typeof chrome.tabs.onRemoved
}

type MutableChromeAction = typeof chrome.action & {
    onClicked: typeof chrome.action.onClicked
}

type MutableChromeContextMenus = typeof chrome.contextMenus & {
    onClicked: typeof chrome.contextMenus.onClicked
    removeAll: typeof chrome.contextMenus.removeAll
}

export function setupMockChrome(options: {
    tabId: number
    memoryOnly?: boolean
    baseUrl: string
    resolveRuntimeUrl?: (path: string) => string | null
}) {
    const { tabId, baseUrl, resolveRuntimeUrl } = options
    const logger = new ConsoleLoggerService({ minLevel: 'debug' })
    const realChrome =
        !options.memoryOnly && typeof chrome !== 'undefined'
            ? chrome
            : undefined
    const storageLocal = realChrome?.storage?.local
    const browserAPIs = new MockWebExtAPIs()

    browserAPIs.setExtensionBaseUrl(`${baseUrl}/`)
    browserAPIs.setMockTabs([
        {
            id: tabId,
            url: window.location.href,
            title: document.title,
            active: true,
        },
    ])

    const mockChrome = browserAPIs as unknown as typeof chrome
    const mutableRuntime = mockChrome.runtime as MutableChromeRuntime
    const mutableStorage = mockChrome.storage as MutableChromeStorage
    const mutableTabs = mockChrome.tabs as MutableChromeTabs
    const mutableAction = mockChrome.action as MutableChromeAction
    const mutableContextMenus =
        mockChrome.contextMenus as MutableChromeContextMenus

    Object.assign(mockChrome.runtime, {
        id: realChrome?.runtime?.id || mockChrome.runtime.id,
        getURL: (path: string) => {
            const resolvedRuntimeUrl = resolveRuntimeUrl?.(path)
            if (resolvedRuntimeUrl != null) {
                return resolvedRuntimeUrl
            }
            if (realChrome?.runtime?.getURL) {
                return realChrome.runtime.getURL(path)
            }
            const cleanPath = path.startsWith('/') ? path.slice(1) : path
            return `${baseUrl}/${cleanPath}`
        },
        sendMessage:
            realChrome?.runtime?.sendMessage?.bind(realChrome.runtime) ||
            (async () => ({})),
        connect:
            realChrome?.runtime?.connect?.bind(realChrome.runtime) ||
            mockChrome.runtime.connect.bind(mockChrome.runtime),
    })

    if (realChrome?.runtime?.onMessage) {
        mutableRuntime.onMessage = realChrome.runtime.onMessage
    }
    if (realChrome?.runtime?.onMessageExternal) {
        mutableRuntime.onMessageExternal = realChrome.runtime.onMessageExternal
    }
    if (realChrome?.runtime?.onInstalled) {
        mutableRuntime.onInstalled = realChrome.runtime.onInstalled
    }
    if (realChrome?.runtime?.onUpdateAvailable) {
        mutableRuntime.onUpdateAvailable = realChrome.runtime.onUpdateAvailable
    }

    // MockWebExtAPIs already provides a fresh in-memory storage area.
    if (!options.memoryOnly) {
        const webStorage = new WebChromeLocalStorageAdapter(localStorage)
        mutableStorage.local = {
            ...mockChrome.storage.local,
            get:
                storageLocal?.get?.bind(storageLocal) ??
                webStorage.get.bind(webStorage),
            set:
                storageLocal?.set?.bind(storageLocal) ??
                webStorage.set.bind(webStorage),
            remove:
                storageLocal?.remove?.bind(storageLocal) ??
                webStorage.remove.bind(webStorage),
        } as typeof chrome.storage.local
    }

    Object.assign(mockChrome.tabs, {
        query: async () => [
            {
                id: tabId,
                url: window.location.href,
                title: document.title,
                active: true,
            },
        ],
        get: async () => ({
            id: tabId,
            url: window.location.href,
            title: document.title,
        }),
        create: async (
            createProperties?: NonNullable<
                Parameters<typeof chrome.tabs.create>[0]
            >,
        ) => ({
            id: tabId,
            url: createProperties?.url ?? window.location.href,
            active: true,
        }),
        sendMessage: async () => ({}),
    })

    if (realChrome?.tabs?.onActivated) {
        mutableTabs.onActivated = realChrome.tabs.onActivated
    }
    if (realChrome?.tabs?.onUpdated) {
        mutableTabs.onUpdated = realChrome.tabs.onUpdated
    }
    if (realChrome?.tabs?.onRemoved) {
        mutableTabs.onRemoved = realChrome.tabs.onRemoved
    }
    if (realChrome?.action?.onClicked) {
        mutableAction.onClicked = realChrome.action.onClicked
    }
    if (realChrome?.contextMenus?.onClicked) {
        mutableContextMenus.onClicked = realChrome.contextMenus.onClicked
    }

    mutableContextMenus.removeAll = ((callback?: () => void) => {
        callback?.()
        if (!callback) {
            return Promise.resolve()
        }
    }) as typeof chrome.contextMenus.removeAll
    mockChrome.management.uninstallSelf = async () => {
        if (realChrome?.management?.uninstallSelf) {
            await realChrome.management.uninstallSelf()
            return
        }

        try {
            await requestInstalledExtensionSelfUninstall({
                bridgeService: new ExtensionUninstallBridgeService(
                    typeof window === 'undefined' ? undefined : window,
                ),
            })
        } catch (error) {
            logger.warn(
                'Installed extension self-uninstall bridge unavailable',
                { error },
            )
        }
    }

    return mockChrome
}

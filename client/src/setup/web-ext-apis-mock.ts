/// <reference types="chrome-types" />
/* oxlint-disable typescript/no-explicit-any */

export interface MockTab {
    id: number
    url?: string
    title?: string
    favIconUrl?: string
    active?: boolean
    windowId?: number
    status?: 'loading' | 'complete'
}

export interface MockStorageData {
    [key: string]: unknown
}

export type MockMessageHandler = (
    message: unknown,
    tabId: number,
) => Promise<unknown> | unknown

type ChromeTabUpdateProperties = {
    url?: string
    active?: boolean
}

type ChromeRuntimeManifest = ReturnType<typeof chrome.runtime.getManifest>

type ChromeWindowCreateData = NonNullable<
    Parameters<typeof chrome.windows.create>[0]
>

type ChromeWindowUpdateInfo = NonNullable<
    Parameters<typeof chrome.windows.update>[1]
>

export class MockWebExtAPIs {
    private mockTabs: MockTab[] = []
    private tabUpdateListeners: Array<
        (tabId: number, changeInfo: any, tab: chrome.tabs.Tab) => void
    > = []
    private tabRemovedListeners: Array<(tabId: number) => void> = []
    private messageHandlers: Map<number, MockMessageHandler> = new Map()
    private _contextMenus: chrome.contextMenus.CreateProperties[] = []
    private storageData: MockStorageData = {}

    private runtimeMessageListeners: Array<
        (
            message: unknown,
            sender: chrome.runtime.MessageSender,
            sendResponse: (response?: unknown) => void,
        ) => boolean | void
    > = []
    private runtimeConnectListeners: Array<
        (port: chrome.runtime.Port) => void
    > = []
    private installedListeners: Array<(details: any) => void> = []
    private extensionBaseUrl = 'chrome-extension://memex-mock-extension-id/'
    private onUpdateAvailableListeners: Array<(details: any) => void> = []
    private webNavigationBeforeNavigateListeners: Array<
        (details: any) => void
    > = []
    private webNavigationHistoryStateUpdatedListeners: Array<
        (details: any) => void
    > = []
    private webNavigationCommittedListeners: Array<(details: any) => void> = []
    private tabActivatedListeners: Array<(activeInfo: any) => void> = []
    private scriptExecutionResults: Map<number, unknown> = new Map()
    private actionClickedListeners: Array<(tab: chrome.tabs.Tab) => void> = []

    setMockTabs(tabs: MockTab[]): void {
        this.mockTabs = tabs.map((tab) => ({
            id: tab.id,
            url: tab.url ?? 'https://example.com',
            title: tab.title ?? 'Mock Tab',
            favIconUrl: tab.favIconUrl,
            active: tab.active ?? false,
            windowId: tab.windowId ?? 1,
            status: tab.status ?? 'complete',
        }))
    }

    addMockTab(tab: MockTab): void {
        this.mockTabs.push({
            id: tab.id,
            url: tab.url ?? 'https://example.com',
            title: tab.title ?? 'Mock Tab',
            favIconUrl: tab.favIconUrl,
            active: tab.active ?? false,
            windowId: tab.windowId ?? 1,
            status: tab.status ?? 'complete',
        })
    }

    removeMockTab(tabId: number): void {
        this.mockTabs = this.mockTabs.filter((tab) => tab.id !== tabId)
        this.tabRemovedListeners.forEach((listener) => listener(tabId))
    }

    updateMockTab(tabId: number, updates: Partial<MockTab>): void {
        const tab = this.mockTabs.find((t) => t.id === tabId)
        if (!tab) {
            return
        }

        const changeInfo: any = {}
        if (updates.status !== undefined) {
            changeInfo.status = updates.status
        }
        if (updates.url !== undefined) {
            changeInfo.url = updates.url
        }

        Object.assign(tab, updates)

        const chromeTab: chrome.tabs.Tab = {
            id: tab.id,
            url: tab.url,
            title: tab.title,
            favIconUrl: tab.favIconUrl,
            active: tab.active,
            windowId: tab.windowId,
            status: tab.status,
        } as chrome.tabs.Tab

        this.tabUpdateListeners.forEach((listener) =>
            listener(tabId, changeInfo, chromeTab),
        )
    }

    setTabMessageHandler(tabId: number, handler: MockMessageHandler): void {
        this.messageHandlers.set(tabId, handler)
    }

    clearTabMessageHandlers(): void {
        this.messageHandlers.clear()
    }

    tabs = {
        query: async (queryInfo: any): Promise<chrome.tabs.Tab[]> => {
            let filtered = [...this.mockTabs]

            if (queryInfo.active !== undefined) {
                filtered = filtered.filter(
                    (tab) => tab.active === queryInfo.active,
                )
            }

            if (
                queryInfo.currentWindow !== undefined &&
                queryInfo.currentWindow
            ) {
                filtered = filtered.filter((tab) => tab.windowId === 1)
            }

            if (queryInfo.windowId !== undefined) {
                filtered = filtered.filter(
                    (tab) => tab.windowId === queryInfo.windowId,
                )
            }

            if (queryInfo.url !== undefined) {
                filtered = filtered.filter((tab) => {
                    if (!tab.url) return false
                    if (typeof queryInfo.url === 'string') {
                        return tab.url === queryInfo.url
                    }
                    if (Array.isArray(queryInfo.url)) {
                        return queryInfo.url.some((pattern: any) => {
                            if (typeof pattern === 'string') {
                                return tab.url === pattern
                            }
                            const regex = new RegExp(
                                pattern
                                    .replace(/\*/g, '.*')
                                    .replace(/\?/g, '.'),
                            )
                            return regex.test(tab.url ?? '')
                        })
                    }
                    return false
                })
            }

            return filtered.map((tab) => ({
                id: tab.id,
                url: tab.url,
                title: tab.title,
                favIconUrl: tab.favIconUrl,
                active: tab.active,
                windowId: tab.windowId,
                status: tab.status,
            })) as chrome.tabs.Tab[]
        },

        get: async (tabId: number): Promise<chrome.tabs.Tab> => {
            const tab = this.mockTabs.find((t) => t.id === tabId)
            if (!tab) {
                throw new Error(`Tab ${tabId} not found`)
            }
            return {
                id: tab.id,
                url: tab.url,
                title: tab.title,
                favIconUrl: tab.favIconUrl,
                active: tab.active,
                windowId: tab.windowId,
                status: tab.status,
            } as chrome.tabs.Tab
        },

        sendMessage: async (
            tabId: number,
            message: unknown,
        ): Promise<unknown> => {
            const handler = this.messageHandlers.get(tabId)
            if (handler) {
                const result = handler(message, tabId)
                return result instanceof Promise
                    ? result
                    : Promise.resolve(result)
            }
            return Promise.resolve(undefined)
        },

        create: async (createProperties: any): Promise<chrome.tabs.Tab> => {
            const newTab: MockTab = {
                id: Date.now(),
                url: createProperties.url,
                title: 'New Tab',
                active: true,
                windowId: 1,
                status: 'complete',
            }
            this.addMockTab(newTab)
            return {
                id: newTab.id,
                url: newTab.url,
                title: newTab.title,
                favIconUrl: newTab.favIconUrl,
                active: newTab.active,
                windowId: newTab.windowId,
                status: newTab.status,
            } as chrome.tabs.Tab
        },

        remove: async (tabIds: number | number[]): Promise<void> => {
            const ids = Array.isArray(tabIds) ? tabIds : [tabIds]
            ids.forEach((tabId) => this.removeMockTab(tabId))
        },

        update: async (
            tabId: number,
            updateProperties: ChromeTabUpdateProperties,
        ): Promise<chrome.tabs.Tab> => {
            this.updateMockTab(tabId, {
                ...(updateProperties.url !== undefined && {
                    url: updateProperties.url,
                }),
                ...(updateProperties.active !== undefined && {
                    active: updateProperties.active,
                }),
            })
            return this.tabs.get(tabId)
        },

        reload: async (): Promise<void> => {},

        onUpdated: {
            addListener: (
                callback: (
                    tabId: number,
                    changeInfo: any,
                    tab: chrome.tabs.Tab,
                ) => void,
            ): void => {
                this.tabUpdateListeners.push(callback)
            },
            removeListener: (
                callback: (
                    tabId: number,
                    changeInfo: any,
                    tab: chrome.tabs.Tab,
                ) => void,
            ): void => {
                const index = this.tabUpdateListeners.indexOf(callback)
                if (index > -1) {
                    this.tabUpdateListeners.splice(index, 1)
                }
            },
            hasListener: (): boolean => {
                return this.tabUpdateListeners.length > 0
            },
        } as any,

        onRemoved: {
            addListener: (callback: (tabId: number) => void): void => {
                this.tabRemovedListeners.push(callback)
            },
            removeListener: (callback: (tabId: number) => void): void => {
                const index = this.tabRemovedListeners.indexOf(callback)
                if (index > -1) {
                    this.tabRemovedListeners.splice(index, 1)
                }
            },
            hasListener: (): boolean => {
                return this.tabRemovedListeners.length > 0
            },
        } as any,

        onActivated: {
            addListener: (callback: (activeInfo: any) => void): void => {
                this.tabActivatedListeners.push(callback)
            },
            removeListener: (callback: (activeInfo: any) => void): void => {
                const index = this.tabActivatedListeners.indexOf(callback)
                if (index > -1) {
                    this.tabActivatedListeners.splice(index, 1)
                }
            },
            hasListener: (): boolean => {
                return this.tabActivatedListeners.length > 0
            },
        } as any,
    } as typeof chrome.tabs

    setMockStorage(data: MockStorageData): void {
        this.storageData = { ...data }
    }

    getMockStorage(): MockStorageData {
        return { ...this.storageData }
    }

    clearMockStorage(): void {
        this.storageData = {}
    }

    storage = {
        local: {
            get: async (
                keys?: string | string[] | { [key: string]: unknown } | null,
            ): Promise<{ [key: string]: unknown }> => {
                if (keys === null || keys === undefined) {
                    return { ...this.storageData }
                }

                if (typeof keys === 'string') {
                    return { [keys]: this.storageData[keys] }
                }

                if (Array.isArray(keys)) {
                    const result: { [key: string]: unknown } = {}
                    keys.forEach((key) => {
                        result[key] = this.storageData[key]
                    })
                    return result
                }

                const result: { [key: string]: unknown } = {}
                Object.keys(keys).forEach((key) => {
                    result[key] =
                        this.storageData[key] !== undefined
                            ? this.storageData[key]
                            : keys[key]
                })
                return result
            },

            set: async (items: { [key: string]: unknown }): Promise<void> => {
                Object.assign(this.storageData, items)
            },

            remove: async (keys: string | string[]): Promise<void> => {
                const keysToRemove = Array.isArray(keys) ? keys : [keys]
                keysToRemove.forEach((key) => {
                    delete this.storageData[key]
                })
            },

            clear: async (): Promise<void> => {
                this.storageData = {}
            },
        },
    } as typeof chrome.storage

    setExtensionBaseUrl(url: string): void {
        this.extensionBaseUrl = url
    }

    simulateRuntimeMessage(
        message: unknown,
        sender?: Partial<chrome.runtime.MessageSender>,
    ): void {
        const mockSender: chrome.runtime.MessageSender = {
            tab: sender?.tab,
            frameId: sender?.frameId,
            id: sender?.id ?? 'memex-mock-extension-id',
            url: sender?.url,
            tlsChannelId: sender?.tlsChannelId,
        } as chrome.runtime.MessageSender

        this.runtimeMessageListeners.forEach((listener) => {
            const sendResponse = () => {}
            listener(message, mockSender, sendResponse)
        })
    }

    simulateRuntimeConnect(portName?: string): chrome.runtime.Port {
        const port: chrome.runtime.Port = {
            name: portName ?? 'mock-port',
            sender: undefined,
            onDisconnect: {
                addListener: () => {},
                removeListener: () => {},
                hasListener: () => false,
            } as any,
            onMessage: {
                addListener: () => {},
                removeListener: () => {},
                hasListener: () => false,
            } as any,
            disconnect: () => {},
            postMessage: () => {},
        } as chrome.runtime.Port

        this.runtimeConnectListeners.forEach((listener) => listener(port))
        return port
    }

    simulateInstallation(
        reason: 'install' | 'update' | 'chrome_update' = 'install',
    ): void {
        const details: any = {
            reason,
            previousVersion: reason === 'update' ? '1.0.0' : undefined,
        }
        this.installedListeners.forEach((listener) => listener(details))
    }

    runtime = {
        getURL: (path: string): string => {
            return `${this.extensionBaseUrl}${path}`
        },

        sendMessage: async (
            message: unknown,
            options?: any,
        ): Promise<unknown> => {
            return Promise.resolve(undefined)
        },

        onMessage: {
            addListener: (
                callback: (
                    message: unknown,
                    sender: chrome.runtime.MessageSender,
                    sendResponse: (response?: unknown) => void,
                ) => boolean | void,
            ): void => {
                this.runtimeMessageListeners.push(callback)
            },
            removeListener: (
                callback: (
                    message: unknown,
                    sender: chrome.runtime.MessageSender,
                    sendResponse: (response?: unknown) => void,
                ) => boolean | void,
            ): void => {
                const index = this.runtimeMessageListeners.indexOf(callback)
                if (index > -1) {
                    this.runtimeMessageListeners.splice(index, 1)
                }
            },
            hasListener: (): boolean => {
                return this.runtimeMessageListeners.length > 0
            },
        } as any,

        onConnect: {
            addListener: (
                callback: (port: chrome.runtime.Port) => void,
            ): void => {
                this.runtimeConnectListeners.push(callback)
            },
            removeListener: (
                callback: (port: chrome.runtime.Port) => void,
            ): void => {
                const index = this.runtimeConnectListeners.indexOf(callback)
                if (index > -1) {
                    this.runtimeConnectListeners.splice(index, 1)
                }
            },
            hasListener: (): boolean => {
                return this.runtimeConnectListeners.length > 0
            },
        } as any,

        onInstalled: {
            addListener: (callback: (details: any) => void): void => {
                this.installedListeners.push(callback)
            },
            removeListener: (callback: (details: any) => void): void => {
                const index = this.installedListeners.indexOf(callback)
                if (index > -1) {
                    this.installedListeners.splice(index, 1)
                }
            },
            hasListener: (): boolean => {
                return this.installedListeners.length > 0
            },
        } as any,

        onUpdateAvailable: {
            addListener: (callback: (details: any) => void): void => {
                this.onUpdateAvailableListeners.push(callback)
            },
            removeListener: (callback: (details: any) => void): void => {
                const index = this.onUpdateAvailableListeners.indexOf(callback)
                if (index > -1) {
                    this.onUpdateAvailableListeners.splice(index, 1)
                }
            },
            hasListener: (): boolean => {
                return this.onUpdateAvailableListeners.length > 0
            },
        } as any,

        connect: (
            extensionId?: string,
            connectInfo?: any,
        ): chrome.runtime.Port => {
            return this.simulateRuntimeConnect(connectInfo?.name)
        },

        lastError: undefined,
        id: 'memex-mock-extension-id',
        getManifest: (): ChromeRuntimeManifest => {
            return {
                manifest_version: 3,
                name: 'Mock Memex Extension',
                version: '0.0.0',
            }
        },
        reload: (): void => {},
        MessageSender: {} as any,
    } as unknown as typeof chrome.runtime

    setScriptExecutionResult(tabId: number, result: unknown): void {
        this.scriptExecutionResults.set(tabId, result)
    }

    clearScriptExecutionResults(): void {
        this.scriptExecutionResults.clear()
    }

    simulateBeforeNavigate(
        tabId: number,
        url: string,
        frameId: number = 0,
    ): void {
        const details: any = {
            tabId,
            url,
            frameId,
            timeStamp: Date.now(),
            processId: 1,
            frameType: 'outermost_frame',
            parentFrameId: -1,
        }

        this.webNavigationBeforeNavigateListeners.forEach((listener) =>
            listener(details),
        )
    }

    webNavigation = {
        onCommitted: {
            addListener: (callback: (details: any) => void): void => {
                this.webNavigationCommittedListeners.push(callback)
            },
            removeListener: (callback: (details: any) => void): void => {
                const index =
                    this.webNavigationCommittedListeners.indexOf(callback)
                if (index > -1) {
                    this.webNavigationCommittedListeners.splice(index, 1)
                }
            },
            hasListener: (): boolean => {
                return this.webNavigationCommittedListeners.length > 0
            },
        } as any,
        onHistoryStateUpdated: {
            addListener: (callback: (details: any) => void): void => {
                this.webNavigationHistoryStateUpdatedListeners.push(callback)
            },
            removeListener: (callback: (details: any) => void): void => {
                const index =
                    this.webNavigationHistoryStateUpdatedListeners.indexOf(
                        callback,
                    )
                if (index > -1) {
                    this.webNavigationHistoryStateUpdatedListeners.splice(
                        index,
                        1,
                    )
                }
            },
            hasListener: (): boolean => {
                return this.webNavigationHistoryStateUpdatedListeners.length > 0
            },
        } as any,
        onBeforeNavigate: {
            addListener: (callback: (details: any) => void): void => {
                this.webNavigationBeforeNavigateListeners.push(callback)
            },
            removeListener: (callback: (details: any) => void): void => {
                const index =
                    this.webNavigationBeforeNavigateListeners.indexOf(callback)
                if (index > -1) {
                    this.webNavigationBeforeNavigateListeners.splice(index, 1)
                }
            },
            hasListener: (): boolean => {
                return this.webNavigationBeforeNavigateListeners.length > 0
            },
        } as any,
    } as typeof chrome.webNavigation

    alarms = {
        onAlarm: {
            addListener: () => {},
            removeListener: () => {},
            hasListener: () => false,
        },
        create: async () => {},
        clear: async () => true,
        clearAll: async () => true,
        get: async () => undefined,
        getAll: async () => [],
    } as any
    bookmarks = {} as any
    commands = {
        onCommand: {
            addListener: () => {},
            removeListener: () => {},
            hasListener: () => false,
        },
    } as any
    action = {
        setBadgeText: async (details: any) => {},
        setTitle: async (details: any) => {},
        setBadgeBackgroundColor: async (details: any) => {},
        onClicked: {
            addListener: (callback: (tab: chrome.tabs.Tab) => void): void => {
                this.actionClickedListeners.push(callback)
            },
            removeListener: (
                callback: (tab: chrome.tabs.Tab) => void,
            ): void => {
                const index = this.actionClickedListeners.indexOf(callback)
                if (index > -1) {
                    this.actionClickedListeners.splice(index, 1)
                }
            },
            hasListener: (): boolean => {
                return this.actionClickedListeners.length > 0
            },
        } as any,
    } as typeof chrome.action
    contextMenus = {
        create: async (createProperties: any): Promise<void> => {},
        removeAll: async (): Promise<void> => {},
        onClicked: {
            addListener: (
                callback: (info: any, tab: chrome.tabs.Tab) => void,
            ): void => {},
            removeListener: (
                callback: (info: any, tab: chrome.tabs.Tab) => void,
            ): void => {},
            hasListener: (): boolean => {
                return false
            },
        } as any,
    } as any
    cookies = {} as any
    declarativeContent = {} as any
    desktopCapture = {} as any
    devtools = {} as any
    downloads = {} as any
    extension = {} as any
    fileBrowserHandler = {} as any
    fontSettings = {} as any
    gcm = {} as any
    history = {} as any
    i18n = {} as any
    idle = {} as any
    input = {} as any
    management = {
        uninstallSelf: async () => {},
    } as any
    omnibox = {} as any
    pageCapture = {} as any
    permissions = {
        contains: async () => false,
        request: async () => false,
    } as any
    platformKeys = {} as any
    power = {} as any
    printerProvider = {} as any
    privacy = {} as any
    proxy = {} as any
    sessions = {} as any
    sidePanel = {} as any
    system = {} as any
    topSites = {} as any
    tts = {} as any
    ttsEngine = {} as any
    webRequest = {} as any
    scripting = {
        executeScript: async () => [],
    } as any
    windows = {
        getAll: async (): Promise<chrome.windows.Window[]> => {
            return [
                {
                    id: 1,
                    focused: true,
                    tabs: await this.tabs.query({ currentWindow: true }),
                } as chrome.windows.Window,
            ]
        },
        get: async (
            windowId: number,
            getInfo?: any,
        ): Promise<chrome.windows.Window> => {
            return {
                id: windowId,
                focused: true,
                tabs: getInfo?.populate
                    ? await this.tabs.query({ windowId })
                    : undefined,
            } as chrome.windows.Window
        },
        getLastFocused: async (
            getInfo?: any,
        ): Promise<chrome.windows.Window> => {
            return {
                id: 1,
                focused: true,
                tabs: getInfo?.populate
                    ? await this.tabs.query({ currentWindow: true })
                    : undefined,
            } as chrome.windows.Window
        },
        create: async (
            createData?: ChromeWindowCreateData,
        ): Promise<chrome.windows.Window> => {
            if (createData?.url) {
                const urls = Array.isArray(createData.url)
                    ? createData.url
                    : [createData.url]
                urls.forEach((url) => {
                    this.addMockTab({
                        id: Date.now(),
                        url,
                        active: true,
                        windowId: 1,
                    })
                })
            }
            return {
                id: 1,
                focused: createData?.focused ?? true,
                tabs: await this.tabs.query({ currentWindow: true }),
            } as chrome.windows.Window
        },
        update: async (
            windowId: number,
            updateInfo: ChromeWindowUpdateInfo,
        ): Promise<chrome.windows.Window> => {
            return {
                id: windowId,
                focused: updateInfo.focused ?? true,
                tabs: await this.tabs.query({ windowId }),
            } as chrome.windows.Window
        },
        onCreated: {
            addListener: () => {},
            removeListener: () => {},
            hasListener: () => false,
        },
    } as any
}

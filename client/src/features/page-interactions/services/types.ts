import type {
    MemexExtensionCommand,
    MemexExtensionCommandResponse,
} from '@app/common/features/web-extension-api/command-bridge-protocol'
import type {
    PageEntity,
    SubstackPostEntity,
} from '@app/common/features/page-interactions/types'
import type { PageContent } from '../types'

export interface SupportedCurrentWindowTabImportPreview {
    tabId: number
    title: string
    url: string
    faviconUrl?: string
}

export interface UnsupportedCurrentWindowTabImportPreview {
    tabId?: number
    title: string
    url?: string
    faviconUrl?: string
    reason: string
}

export interface CurrentWindowTabImportPreview {
    supportedTabs: SupportedCurrentWindowTabImportPreview[]
    unsupportedTabs: UnsupportedCurrentWindowTabImportPreview[]
}

export interface PageInteractionsServicesInterface {
    getPageEntityDataFromTab(
        tabId: number,
    ): Promise<Partial<PageEntity | SubstackPostEntity>>
    getCurrentWindowTabImportPreview(
        callingTabId?: number,
    ): Promise<CurrentWindowTabImportPreview>
    extractPageContentFromTabId(tabId: number): Promise<PageContent>
    scrollToSelector(selectorId: string, tabId?: number): Promise<void>
}

export type PageNavigationListener = (details: {
    tabId: number
    frameId: number
    url: string
}) => void

export type PageRuntimeMessageListener = (event: {
    message: MemexExtensionCommand | null | undefined
    sender: { id?: string; frameId?: number; origin?: string; url?: string }
    sendResponse: (response: MemexExtensionCommandResponse) => void
}) => boolean | undefined

export interface PageInteractionsBrowserServiceInterface {
    getRuntimeId(): string
    onRuntimeMessage(listener: PageRuntimeMessageListener): () => void
    onHistoryStateUpdated(listener: PageNavigationListener): () => void
    onNavigationCommitted(listener: PageNavigationListener): () => void
    onTabUpdated(
        listener: (event: {
            tabId: number
            changedUrl?: string
            url?: string
        }) => void,
    ): () => void
    onTabRemoved(listener: (tabId: number) => void): () => void
    onRepeatingAlarm(listener: (name: string) => void): (() => void) | undefined
    createRepeatingAlarm(name: string, periodInMinutes: number): void
    setBadgeText(params: { text: string; tabId?: number }): Promise<void>
    getTab(tabId: number): Promise<{ url?: string }>
    getActiveTab(): Promise<{ id?: number; url?: string } | undefined>
    createTab(url: string): Promise<{ id?: number }>
    openExtensionPage(path: string): void
    openWindow(url: string): void
}

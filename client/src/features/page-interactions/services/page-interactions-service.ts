import type { BackgroundServicesDeps } from '@/services/background/types'
import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type {
    CurrentWindowTabImportPreview,
    PageInteractionsServicesInterface,
} from './types'
import type {
    PageEntity,
    SubstackPostEntity,
} from '@app/common/features/page-interactions/types'
import { normalizeUrl } from '@app/common/utils/url-utils/normalize'

export interface Deps extends Pick<
    BackgroundServicesDeps,
    'webExtAPIs' | 'contentScriptRpcClient'
> {
    logger: LoggerServiceInterface
}

export class PageInteractionsService implements PageInteractionsServicesInterface {
    constructor(private readonly deps: Deps) {}

    private getUnsupportedTabReason(url?: string): string {
        const trimmedUrl = url?.trim()
        if (!trimmedUrl) {
            return 'This tab has no URL to import.'
        }

        try {
            const parsedUrl = new URL(trimmedUrl)
            if (
                parsedUrl.protocol === 'chrome:' ||
                parsedUrl.protocol === 'edge:' ||
                parsedUrl.protocol === 'brave:' ||
                parsedUrl.protocol === 'about:'
            ) {
                return 'Browser pages cannot be imported.'
            }
            if (
                parsedUrl.protocol === 'chrome-extension:' ||
                parsedUrl.protocol === 'moz-extension:'
            ) {
                return 'Extension pages cannot be imported.'
            }
            if (parsedUrl.protocol === 'file:') {
                return 'Local files cannot be imported.'
            }
        } catch {
            return 'This tab URL is invalid.'
        }

        return 'Only http and https pages can be imported.'
    }

    private async getTabsForCurrentWindow(
        callingTabId?: number,
    ): Promise<chrome.tabs.Tab[]> {
        if (callingTabId != null) {
            const callingTab = await this.deps.webExtAPIs.tabs.get(callingTabId)
            if (callingTab.windowId != null) {
                return this.deps.webExtAPIs.tabs.query({
                    windowId: callingTab.windowId,
                })
            }
        }

        const [activeTab] = await this.deps.webExtAPIs.tabs.query({
            active: true,
            currentWindow: true,
        })
        if (activeTab?.windowId != null) {
            return this.deps.webExtAPIs.tabs.query({
                windowId: activeTab.windowId,
            })
        }

        return this.deps.webExtAPIs.tabs.query({ currentWindow: true })
    }

    getPageEntityDataFromTab: PageInteractionsServicesInterface['getPageEntityDataFromTab'] =
        async (tabId: number) => {
            try {
                return await this.deps
                    .contentScriptRpcClient({ tabId })
                    .contentExtraction.getCurrentPageData()
            } catch (error) {
                this.deps.logger.error(
                    'Failed to get page entity data via messaging',
                    { error },
                )
                // Fallback to basic tab data if content script is not available
                const tab = await this.deps.webExtAPIs.tabs.get(tabId)
                return {
                    url: tab.url ?? '',
                    user_id: '',
                    title: tab.title ?? '',
                    favicon_url: tab.favIconUrl,
                    normalized_url: normalizeUrl(tab.url ?? ''),
                    created_at: Date.now(),
                    updated_at: Date.now(),
                } as Partial<PageEntity | SubstackPostEntity>
            }
        }

    getCurrentWindowTabImportPreview: PageInteractionsServicesInterface['getCurrentWindowTabImportPreview'] =
        async (callingTabId) => {
            const tabs = await this.getTabsForCurrentWindow(callingTabId)
            const preview: CurrentWindowTabImportPreview = {
                supportedTabs: [],
                unsupportedTabs: [],
            }

            for (const tab of tabs) {
                const title = tab.title?.trim() || tab.url || 'Untitled tab'
                const faviconUrl = tab.favIconUrl

                if (tab.id == null) {
                    preview.unsupportedTabs.push({
                        title,
                        url: tab.url,
                        faviconUrl,
                        reason: 'This tab has no browser tab id.',
                    })
                    continue
                }

                const url = tab.url?.trim()
                if (!url) {
                    preview.unsupportedTabs.push({
                        tabId: tab.id,
                        title,
                        faviconUrl,
                        reason: this.getUnsupportedTabReason(url),
                    })
                    continue
                }

                let parsedUrl: URL
                try {
                    parsedUrl = new URL(url)
                } catch {
                    preview.unsupportedTabs.push({
                        tabId: tab.id,
                        title,
                        url,
                        faviconUrl,
                        reason: this.getUnsupportedTabReason(url),
                    })
                    continue
                }

                if (
                    parsedUrl.protocol !== 'http:' &&
                    parsedUrl.protocol !== 'https:'
                ) {
                    preview.unsupportedTabs.push({
                        tabId: tab.id,
                        title,
                        url,
                        faviconUrl,
                        reason: this.getUnsupportedTabReason(url),
                    })
                    continue
                }

                preview.supportedTabs.push({
                    tabId: tab.id,
                    title,
                    url,
                    faviconUrl,
                })
            }

            return preview
        }

    extractPageContentFromTabId: PageInteractionsServicesInterface['extractPageContentFromTabId'] =
        async (tabId) => {
            try {
                return await this.deps
                    .contentScriptRpcClient({ tabId })
                    .contentExtraction.extractPageContent()
            } catch (error) {
                this.deps.logger.error(
                    'Failed to extract page content via messaging',
                    { error },
                )
                throw error
            }
        }

    scrollToSelector: PageInteractionsServicesInterface['scrollToSelector'] =
        async (contentId: string, providedTabId?: number) => {
            let tabIdToFind = providedTabId

            if (!tabIdToFind) {
                const currentTab = await this.deps.webExtAPIs.tabs.query({
                    active: true,
                    currentWindow: true,
                })
                tabIdToFind = currentTab[0]?.id
            }
            if (!tabIdToFind) {
                throw new Error('Unable to determine tab ID for current page')
            }

            try {
                await this.deps
                    .contentScriptRpcClient({ tabId: tabIdToFind })
                    .ui.anchorAndScrollToSelector({
                        contentId,
                    })
            } catch (error) {
                this.deps.logger.error(
                    'Failed to send scroll to selector message',
                    {
                        error,
                    },
                )
                throw error
            }
        }
}

import type { PageEntity } from '@app/common/features/page-interactions/types'
import type { PageInteractionsServicesInterface } from './types'

export class TestPageInteractionsServices implements PageInteractionsServicesInterface {
    getPageEntityDataFromTab: PageInteractionsServicesInterface['getPageEntityDataFromTab'] =
        async (_tabId) => {
            return {
                id: 'test-page-id',
                type: 'web' as const,
                tag_ids: [],
                title: 'Test Page',
                url: 'https://example.com',
                normalized_url: 'https://example.com',
                created_at: Date.now(),
                updated_at: Date.now(),
            } satisfies Partial<PageEntity>
        }

    getCurrentWindowTabImportPreview: PageInteractionsServicesInterface['getCurrentWindowTabImportPreview'] =
        async () => ({
            supportedTabs: [
                {
                    tabId: 1,
                    title: 'Test Page',
                    url: 'https://example.com',
                },
            ],
            unsupportedTabs: [],
        })

    extractPageContentFromTabId: PageInteractionsServicesInterface['extractPageContentFromTabId'] =
        async (_tabId) => {
            return {
                cleanedHtml: '<html><body>Test page content</body></html>',
                innerText: 'Test page content',
            }
        }

    scrollToSelector: PageInteractionsServicesInterface['scrollToSelector'] =
        async (_selectorId, _tabId) => {}
}

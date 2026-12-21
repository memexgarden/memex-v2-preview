import type { ContentEntity } from '@app/common/features/page-interactions/types'
import { getContentEntityUrl } from '@/utils/page-interactions'
import type { ViewerBackend } from '../../types'
import { WebDocumentRenderer } from './renderer'
import { hasStaticDemoWebViewerHtml } from './demo-pages'
import {
    type WebViewerDocument,
    type WebViewerPageInteractions,
    resolveWebViewerDocument,
} from './resolve'

export const webViewerBackend: ViewerBackend<
    ContentEntity,
    WebViewerDocument,
    WebViewerPageInteractions
> = {
    key: 'web',
    supportedContentTypes: ['web', 'substack', 'chatgpt', 'claude', 'twitter'],
    capabilities: {
        textHighlights: true,
        areaHighlights: false,
    },
    isFallback: true,
    matches: ({
        contentId,
        demoId,
        contentType,
        contentEntity,
        detectedContentType,
        url,
        runtimeConfig,
    }) =>
        contentType === 'web' ||
        contentType === 'substack' ||
        contentType === 'chatgpt' ||
        contentType === 'claude' ||
        contentType === 'twitter' ||
        contentEntity?.type === 'web' ||
        contentEntity?.type === 'substack' ||
        contentEntity?.type === 'chatgpt' ||
        contentEntity?.type === 'claude' ||
        contentEntity?.type === 'twitter' ||
        detectedContentType === 'web' ||
        detectedContentType === 'substack' ||
        detectedContentType === 'chatgpt' ||
        detectedContentType === 'claude' ||
        (contentEntity != null &&
            getContentEntityUrl(contentEntity, runtimeConfig) != null) ||
        hasStaticDemoWebViewerHtml({
            contentId,
            demoId,
            sourceUrl: contentEntity?.url ?? url,
        }) ||
        (!!url && !contentType && !contentEntity),
    resolveDocument: resolveWebViewerDocument,
    DocumentRenderer: WebDocumentRenderer,
}

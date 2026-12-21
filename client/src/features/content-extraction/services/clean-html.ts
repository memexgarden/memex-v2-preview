import { cleanHtmlDocument } from '@app/common/features/page-interactions/utils/clean-html-document'
import type { PageContent } from '@/features/page-interactions/types'

export function cleanHtml(html: string): PageContent {
    if (!html.trim().length) {
        return {
            cleanedHtml: '',
            innerText: '',
        }
    }

    const parser = new DOMParser()
    const doc = parser.parseFromString(html, 'text/html')

    return cleanHtmlDocument(doc)
}

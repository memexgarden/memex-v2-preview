import { cleanHtml } from './clean-html'
import type { PageContent } from '@/features/page-interactions/types'
import type {
    PageEntity,
    SubstackPostEntity,
} from '@app/common/features/page-interactions/types'
import type { UIServicesDeps } from '@/services/content-script/types'
import type { FetchImageResult } from '@/features/image-support/background/types'
function isClaudeChatPage(document: Document): boolean {
    try {
        const url = new URL(document.location.href)
        return (
            (url.hostname === 'claude.ai' ||
                url.hostname.endsWith('.claude.ai')) &&
            url.pathname.split('/').filter(Boolean)[0] === 'chat'
        )
    } catch {
        return false
    }
}

function escapeHtmlText(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
}

function getClaudeChatContainer(document: Document): Element | null {
    const selectors = [
        'main [data-testid="conversation"]',
        'main [data-testid="chat-messages"]',
        'main [data-testid*="conversation"]',
        'main [data-testid*="messages"]',
        'main [aria-live]',
    ]

    const candidates = selectors
        .map((selector) => document.querySelector(selector))
        .filter((element): element is Element => Boolean(element))
        .map((element) => ({
            element,
            textLength: element.textContent?.replace(/\s+/g, ' ').trim().length,
        }))
        .filter((candidate) => (candidate.textLength ?? 0) >= 80)
        .sort((left, right) => (right.textLength ?? 0) - (left.textLength ?? 0))

    return candidates[0]?.element ?? document.querySelector('main')
}

function removeClaudeSnapshotChrome(container: Element): void {
    container
        .querySelectorAll(
            [
                'script',
                'style',
                'noscript',
                'template',
                'iframe',
                'canvas',
                'svg',
                'button',
                'input',
                'textarea',
                'select',
                'form',
                'nav',
                'aside',
                'header',
                'footer',
                '[contenteditable="true"]',
                '[data-memex-root]',
                '[id^="memex"]',
                '[class*="memex"]',
            ].join(', '),
        )
        .forEach((element) => element.remove())
}

function buildClaudeChatSnapshotHtml(document: Document): string | null {
    const container = getClaudeChatContainer(document)
    if (!container) {
        return null
    }

    const snapshot = container.cloneNode(true) as Element
    removeClaudeSnapshotChrome(snapshot)

    const text = snapshot.textContent?.replace(/\s+/g, ' ').trim() ?? ''
    if (text.length < 80) {
        return null
    }

    const headElements = Array.from(
        document.head.querySelectorAll(
            [
                'meta[name="description"]',
                'meta[property^="og:"]',
                'meta[name^="twitter:"]',
                'link[rel~="icon"]',
                'link[rel="canonical"]',
            ].join(', '),
        ),
    )
        .map((element) => element.outerHTML)
        .join('\n')

    return [
        '<!doctype html>',
        '<html>',
        '<head>',
        '<meta charset="utf-8">',
        `<title>${escapeHtmlText(document.title || 'Claude chat')}</title>`,
        headElements,
        '</head>',
        '<body>',
        '<main data-memex-claude-chat-snapshot="true">',
        snapshot.innerHTML,
        '</main>',
        '</body>',
        '</html>',
    ].join('\n')
}

export interface ContentExtractionServiceInterface {
    fetchImage(url: string): Promise<FetchImageResult>
    getCurrentPageContent(): PageContent
    getCurrentPageText(): string
    getPageMetadata(): Promise<
        Omit<
            PageEntity,
            'id' | 'type' | 'user_id' | 'tag_ids' | 'html' | 'full_text'
        >
    >
    getPageEntityData(): Promise<Partial<PageEntity | SubstackPostEntity>>
}

export class ContentExtractionService implements ContentExtractionServiceInterface {
    constructor(private deps: UIServicesDeps) {}

    private arrayBufferToBase64(buffer: ArrayBuffer | Uint8Array): string {
        const bytes =
            buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
        let binary = ''
        const len = bytes.byteLength
        for (let i = 0; i < len; i++) {
            binary += String.fromCharCode(bytes[i])
        }
        return btoa(binary)
    }

    async fetchImage(url: string): Promise<FetchImageResult> {
        const response = await fetch(url)
        if (!response.ok) {
            throw new Error(`Failed to fetch image: ${response.statusText}`)
        }

        const arrayBuffer = await response.arrayBuffer()

        return {
            bytesBase64: this.arrayBufferToBase64(arrayBuffer),
            mimeType: response.headers.get('content-type') || 'image/jpeg',
        }
    }

    getCurrentPageContent(): PageContent {
        const claudeChatHtml = isClaudeChatPage(this.deps.document)
            ? buildClaudeChatSnapshotHtml(this.deps.document)
            : null
        const html =
            claudeChatHtml ?? this.deps.document.documentElement.outerHTML
        let content: PageContent
        try {
            content = cleanHtml(html)
        } catch (error) {
            content = {
                cleanedHtml: html,
                innerText: this.deps.document.body.innerText,
            }
        }

        return content
    }

    getCurrentPageText(): string {
        return this.deps.document.body?.innerText ?? ''
    }

    async getPageMetadata(): Promise<
        Omit<
            PageEntity,
            'id' | 'type' | 'user_id' | 'tag_ids' | 'html' | 'full_text'
        >
    > {
        const { getPageMetadata } = await import('./page-metadata')
        return getPageMetadata(this.deps.document)
    }

    /**
     * Build a minimal `PageEntity` for the current page based on
     * unified metadata extraction.
     */
    async getPageEntityData(): Promise<
        Partial<PageEntity | SubstackPostEntity>
    > {
        const metadata = await this.getPageMetadata()
        const html = this.deps.document.documentElement.outerHTML
        const { detectSubstackPost } =
            await import('@app/common/features/page-interactions/substack-detection')
        return detectSubstackPost({ url: metadata.url, html })
            ? {
                  ...metadata,
                  type: 'substack',
              }
            : metadata
    }
}

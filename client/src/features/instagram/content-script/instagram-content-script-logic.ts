import type { InstagramSaveType } from '@app/common/features/page-interactions/constants'
import {
    parseInstagramContentUrl,
    type ParsedInstagramUrl,
} from '@app/common/utils/url-utils/instagram-url'
import { EventEmitter } from '@app/common/features/core/events/event-emitter'
import type { ContentScriptServicesDeps } from '@/services/content-script/types'

export interface InstagramContentScriptInteractionEvent {
    type: 'interaction'
    interaction: {
        saveType: InstagramSaveType
        url: string
    }
}

const ACTION_LABEL_TO_SAVE_TYPE: Record<string, InstagramSaveType> = {
    like: 'like',
    repost: 'repost',
    share: 'share',
    save: 'save',
}

const POST_LINK_SELECTOR = [
    'a[href*="/p/"]',
    'a[href*="/reel/"]',
    'a[href*="/reels/"]',
].join(', ')

function isInstagramHost(hostname: string | undefined): boolean {
    return (
        hostname === 'instagram.com' ||
        hostname?.endsWith('.instagram.com') === true
    )
}

function buildCanonicalInstagramPostUrl(
    parsed: Extract<ParsedInstagramUrl, { type: 'post' }>,
): string {
    const path = parsed.kind === 'reel' ? 'reel' : 'p'
    return `https://www.instagram.com/${path}/${parsed.shortcode}/`
}

function getPostUrlFromUrl(url: string): string | null {
    const parsed = parseInstagramContentUrl(url)
    if (parsed?.type !== 'post') {
        return null
    }

    return buildCanonicalInstagramPostUrl(parsed)
}

export class InstagramContentScriptLogic {
    readonly events = new EventEmitter<InstagramContentScriptInteractionEvent>()

    constructor(public deps: ContentScriptServicesDeps) {
        this.setup()
    }

    private setup(): void {
        if (!isInstagramHost(window.location?.hostname)) {
            return
        }

        this.deps.document.addEventListener(
            'click',
            (event) => this.handleClick(event),
            true,
        )
    }

    private handleClick(event: MouseEvent): void {
        const interaction = this.resolveInteractionFromTarget(event.target)
        if (!interaction) {
            return
        }

        this.events.emitDetached({ type: 'interaction', interaction })
    }

    private resolveInteractionFromTarget(target: EventTarget | null): {
        saveType: InstagramSaveType
        url: string
    } | null {
        if (!(target instanceof Element)) {
            return null
        }

        const actionElement = this.findActionElement(target)
        if (!actionElement) {
            return null
        }

        const saveType = this.getSaveTypeFromActionElement(actionElement)
        if (!saveType) {
            return null
        }

        const url = this.resolvePostUrl(actionElement)
        if (!url) {
            return null
        }

        return { saveType, url }
    }

    private findActionElement(target: Element): Element | null {
        const interactiveBoundary = target.closest('button, [role="button"]')
        if (interactiveBoundary) {
            return this.findSaveActionInElement(interactiveBoundary)
        }

        let current: Element | null = target

        while (current && current !== this.deps.document.body) {
            if (this.getSaveTypeFromActionElement(current)) {
                return current
            }

            if (this.hasOwnActionLabel(current)) {
                return null
            }

            current = current.parentElement
        }

        return null
    }

    private findSaveActionInElement(element: Element): Element | null {
        if (this.getSaveTypeFromActionElement(element)) {
            return element
        }

        for (const labeledElement of Array.from(
            element.querySelectorAll('svg[aria-label], [aria-label]'),
        )) {
            if (this.getSaveTypeFromActionElement(labeledElement)) {
                return labeledElement
            }
        }

        return null
    }

    private hasOwnActionLabel(element: Element): boolean {
        return (
            element.hasAttribute('aria-label') ||
            (element.tagName.toLowerCase() === 'svg' &&
                element.querySelector('title') != null)
        )
    }

    private getSaveTypeFromActionElement(
        element: Element,
    ): InstagramSaveType | null {
        const ariaLabel = element.getAttribute('aria-label')
        const title =
            element.tagName.toLowerCase() === 'svg'
                ? element.querySelector('title')?.textContent
                : undefined
        const normalizedLabel = (ariaLabel ?? title ?? '').trim().toLowerCase()

        return ACTION_LABEL_TO_SAVE_TYPE[normalizedLabel] ?? null
    }

    private resolvePostUrl(actionElement: Element): string | null {
        const container = actionElement.closest('article, [role="dialog"]')
        if (container) {
            const postUrl = this.findPostUrlInContainer(container)
            if (postUrl) {
                return postUrl
            }
        }

        return getPostUrlFromUrl(window.location.href)
    }

    private findPostUrlInContainer(container: Element): string | null {
        const links = Array.from(
            container.querySelectorAll<HTMLAnchorElement>(POST_LINK_SELECTOR),
        )

        for (const link of links) {
            const postUrl = getPostUrlFromUrl(link.href)
            if (postUrl) {
                return postUrl
            }
        }

        return null
    }
}

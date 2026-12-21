import { Effect } from 'effect'
import type { HighlightElement } from '../highlighter'
import type {
    HighlightHoverUser,
    HighlightUserBubbleContext,
    HighlightUserBubblesMountParams,
} from '@/features/annotations/ui/highlight-user-bubbles'
/**
 * Loads the module that mounts the avatars of a shared highlight's authors.
 * A runtime without it renders highlights without avatars and never bundles
 * the avatar UI.
 */
export type LoadHighlightUserBubbles = () => Promise<{
    mountHighlightUserBubbles(
        params: HighlightUserBubblesMountParams,
    ): () => void
}>
export class HighlightUserBubbles {
    private highlightUserBubbleUnmounts = new WeakMap<HTMLElement, () => void>()
    private activeHighlightUserBubbleList: HTMLElement | null = null

    constructor(private readonly loadUserBubbles?: LoadHighlightUserBubbles) {}
    unmountBubbleList(bubbleList: HTMLElement) {
        this.highlightUserBubbleUnmounts.get(bubbleList)?.()
        this.highlightUserBubbleUnmounts.delete(bubbleList)
        if (this.activeHighlightUserBubbleList === bubbleList) {
            this.activeHighlightUserBubbleList = null
        }
    }

    bind(
        highlights: HighlightElement[],
        users?: HighlightHoverUser[],
        hoverContext?: HighlightUserBubbleContext,
        isCurrent?: () => boolean,
    ): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            const loadUserBubbles = this.loadUserBubbles
            if (!loadUserBubbles || !highlights.length) return
            const uniqueUsers = this.normalizeHighlightHoverUsers(users)
            const anchorHighlight =
                highlights
                    .toReversed()
                    .find((highlight) => !highlight.svgHighlight) ??
                highlights[highlights.length - 1]
            if (anchorHighlight.hasAttribute('data-user-bubbles-bound')) {
                if (!isCurrent) return
                const previous = anchorHighlight.querySelector<HTMLElement>(
                    ':scope > .memex-highlight-user-bubbles',
                )
                if (previous) {
                    this.unmountBubbleList(previous)
                    previous.remove()
                }
            }
            if (!uniqueUsers.length) return
            const { mountHighlightUserBubbles } = yield* Effect.tryPromise({
                try: () => loadUserBubbles(),
                catch: (error) => error,
            })
            if (isCurrent?.() === false) return

            anchorHighlight.style.position = 'relative'
            anchorHighlight.style.zIndex ||= '1'
            const bubbleList = this.createHighlightUserBubbleList(
                anchorHighlight.ownerDocument,
            )
            anchorHighlight.appendChild(bubbleList)
            const unmountBubbleList = mountHighlightUserBubbles({
                container: bubbleList,
                users: uniqueUsers,
                context: hoverContext,
            })

            const hoveredTargets = new Set<EventTarget>()
            // Not the highlight's own window: timers do not fire in a scriptless frame.
            let hideTimeout: number | null = null
            const showBubbleList = () => {
                if (hideTimeout != null) {
                    window.clearTimeout(hideTimeout)
                    hideTimeout = null
                }
                if (
                    this.activeHighlightUserBubbleList &&
                    this.activeHighlightUserBubbleList !== bubbleList
                ) {
                    this.activeHighlightUserBubbleList.style.display = 'none'
                }
                this.activeHighlightUserBubbleList = bubbleList
                bubbleList.style.display = 'flex'
            }
            const scheduleHideBubbleList = () => {
                if (hideTimeout != null) {
                    window.clearTimeout(hideTimeout)
                }
                hideTimeout = window.setTimeout(() => {
                    hideTimeout = null
                    if (hoveredTargets.size === 0) {
                        bubbleList.style.display = 'none'
                        if (this.activeHighlightUserBubbleList === bubbleList) {
                            this.activeHighlightUserBubbleList = null
                        }
                    }
                }, 250)
            }

            const listeners = new AbortController()
            this.highlightUserBubbleUnmounts.set(bubbleList, () => {
                listeners.abort()
                if (hideTimeout != null) window.clearTimeout(hideTimeout)
                for (const highlight of highlights)
                    highlight.removeAttribute('data-user-bubbles-bound')
                unmountBubbleList()
            })
            for (const highlight of highlights) {
                highlight.addEventListener(
                    'mouseenter',
                    () => {
                        hoveredTargets.add(highlight)
                        showBubbleList()
                    },
                    { signal: listeners.signal },
                )
                highlight.addEventListener(
                    'mouseleave',
                    () => {
                        hoveredTargets.delete(highlight)
                        scheduleHideBubbleList()
                    },
                    { signal: listeners.signal },
                )
            }
            bubbleList.addEventListener('mouseenter', () => {
                hoveredTargets.add(bubbleList)
                showBubbleList()
            })
            bubbleList.addEventListener('mouseleave', () => {
                hoveredTargets.delete(bubbleList)
                scheduleHideBubbleList()
            })
            highlights.forEach((highlight) => {
                highlight.setAttribute('data-user-bubbles-bound', 'true')
            })
        })
    }

    private normalizeHighlightHoverUsers(
        users?: HighlightHoverUser[],
    ): HighlightHoverUser[] {
        const usersById = new Map<string, HighlightHoverUser>()
        for (const user of users ?? []) {
            const userId = user.id.trim()
            if (!userId || usersById.has(userId)) {
                continue
            }
            usersById.set(userId, {
                id: userId,
                name: user.name,
                annotationId: user.annotationId,
                hasAnnotationNote: user.hasAnnotationNote,
            })
        }
        return [...usersById.values()]
    }

    private createHighlightUserBubbleList(
        ownerDocument: Document,
    ): HTMLElement {
        const list = ownerDocument.createElement('span')
        list.className = 'memex-highlight-user-bubbles'
        list.style.position = 'absolute'
        list.style.left = 'calc(100% + 4px)'
        list.style.top = '50%'
        list.style.transform = 'translateY(-50%)'
        list.style.display = 'none'
        list.style.alignItems = 'center'
        list.style.gap = '0'
        list.style.padding = '0'
        list.style.pointerEvents = 'auto'
        list.style.zIndex = '2147483647'
        list.dataset.memexHighlightUserBubbleRoot = 'true'
        const stopBubbleEvent = (event: Event) => {
            event.stopPropagation()
        }
        for (const eventName of [
            'click',
            'dblclick',
            'mousedown',
            'mouseup',
            'pointerdown',
            'pointerup',
            'touchstart',
            'touchend',
        ]) {
            list.addEventListener(eventName, stopBubbleEvent)
        }

        return list
    }
}

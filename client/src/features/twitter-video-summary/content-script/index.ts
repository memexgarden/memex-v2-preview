import { ICON_EXT_PATH_REGISTRY } from '@/features/icons/constants'
import type { ContentScriptServicesDeps } from '@/services/content-script/types'
import type { EventEmitter } from '@app/common/features/core/events/event-emitter'
import type { ExtUIEvent } from '@/ui-scripts/types'
import type { TweetContentEntity } from '@app/common/features/page-interactions/types'
import { getContentIdForUrl } from '@/utils/page-interactions'
import { mapSharedContentIdDeterministic } from '@app/common/features/page-interactions/id-policy'
import { buildVideoTimestampSelector } from '@/features/media-transcription/utils/video-timestamp-note'
import { pickActiveVideo } from '@/features/media-transcription/utils/social-post-video'
import { getTweetIdFromUrl } from '@app/common/utils/url-utils/twitter-url'
import { getTweetUrlFromElement } from '@/features/twitter/utils.ts/extract-twitter-metadata'
import type { TwitterVideoSummaryAssetServiceInterface } from '../services/assets'
import { isXVideoSummaryHost } from './host'
import type { VideoSummaryGlobalReader } from '../types'

// X also puts an empty, full-size click-to-play button over the video with
// the same labels. Only the control-bar button has an icon. Before a video
// loads, X can instead show a `playButton` ("Play this video") with no
// `<video>` element yet.
const PREVIEW_PLAY_BUTTON_SELECTOR = 'button[data-testid="playButton"]:has(svg)'
const VIDEO_CONTROL_BUTTON_SELECTOR = `button[aria-label="Play"]:has(svg), button[aria-label="Pause"]:has(svg), ${PREVIEW_PLAY_BUTTON_SELECTOR}`
const PREVIEW_PLAY_BUTTON_GAP_PX = 8
const PREVIEW_PLAY_ICON_SIZE_PX = 26
const SUMMARY_BUTTON_CLASS = 'memex-x-video-summary-button'
const INJECTED_ATTRIBUTE = 'data-memex-x-video-summary-injected'
const SUMMARY_BUTTON_LABEL = 'Memex video actions'
const DEFAULT_TWEET_TEXT = 'X video'
const DEFAULT_TWEET_AUTHOR = 'X'
const DEFAULT_TWEET_AUTHOR_HANDLE = 'x'

let previewPlayAnchorCount = 0

type SelectorReferenceRouting = 'new-note' | 'last-active-editor'

export class XVideoSummaryContentScriptLogic {
    private observer: MutationObserver | null = null
    private memexLogoUrl: string
    private events?: EventEmitter<ExtUIEvent>
    private globalReader?: VideoSummaryGlobalReader
    private memexLogoSvgPromise: Promise<SVGSVGElement | null> | null = null
    private unsubscribeEvents: (() => void) | null = null

    constructor(
        private deps: ContentScriptServicesDeps,
        private readonly assetService: TwitterVideoSummaryAssetServiceInterface,
    ) {
        this.memexLogoUrl = this.deps.webExtAPIs.runtime.getURL(
            ICON_EXT_PATH_REGISTRY.memexLogoSolid ?? '',
        )
        this.setup()
    }

    attachEvents(
        events: EventEmitter<ExtUIEvent>,
        globalReader: VideoSummaryGlobalReader,
    ): void {
        this.events = events
        this.globalReader = globalReader
        this.unsubscribeEvents?.()
        this.unsubscribeEvents = events.listen((event) => {
            if (event.type === 'videoActionRequested') {
                if (
                    !(event.targetElement instanceof HTMLButtonElement) ||
                    !event.targetElement.classList.contains(
                        SUMMARY_BUTTON_CLASS,
                    )
                ) {
                    return
                }
                if (event.action === 'ask') {
                    void this.handleSummaryButtonClick(event.targetElement, {
                        shiftKey: event.shiftKey,
                    })
                    return
                }
                if (event.action === 'transcript') {
                    this.showTranscript(event.targetElement)
                    return
                }
                if (event.startTime != null) {
                    void this.addTimestampNote({
                        button: event.targetElement,
                        startTime: event.startTime,
                        routing: 'new-note',
                    })
                }
                return
            }
            if (
                event.type === 'videoTimestampReferenceRequested' &&
                this.shouldRun()
            ) {
                this.addTimestampNoteForActiveVideo(event.routing)
            }
        })
    }

    dispose(): void {
        this.deps.document.removeEventListener(
            'DOMContentLoaded',
            this.initialize,
        )
        this.observer?.disconnect()
        this.observer = null
        this.unsubscribeEvents?.()
        this.unsubscribeEvents = null
    }

    private setup(): void {
        if (!this.shouldRun()) {
            return
        }

        if (this.deps.document.body) {
            this.initialize()
            return
        }

        this.deps.document.addEventListener(
            'DOMContentLoaded',
            this.initialize,
            {
                once: true,
            },
        )
    }

    private initialize = (): void => {
        this.injectIntoPlayButtons(this.deps.document)
        this.setupMutationObserver()
    }

    private shouldRun(): boolean {
        return isXVideoSummaryHost(window.location)
    }

    private setupMutationObserver(): void {
        if (this.observer || !this.deps.document.body) {
            return
        }

        this.observer = new MutationObserver((mutations) => {
            for (const mutation of mutations) {
                if (
                    mutation.type === 'attributes' &&
                    mutation.target instanceof HTMLButtonElement
                ) {
                    this.injectNextToPlayButton(mutation.target)
                    continue
                }

                mutation.addedNodes.forEach((node) => {
                    this.injectIntoPlayButtons(node)
                })
            }
        })

        this.observer.observe(this.deps.document.body, {
            attributes: true,
            attributeFilter: ['aria-label'],
            childList: true,
            subtree: true,
        })
    }

    private injectIntoPlayButtons(root: ParentNode | Node): void {
        for (const button of this.getPlayButtonsFromNode(root)) {
            this.injectNextToPlayButton(button)
        }
    }

    private getPlayButtonsFromNode(
        root: ParentNode | Node,
    ): HTMLButtonElement[] {
        if (!(root instanceof Element) && root !== this.deps.document) {
            return []
        }

        const buttons: HTMLButtonElement[] = []

        // X can add a button's icon after the button itself, so an added
        // node may be what makes its surrounding button match.
        const owner =
            root instanceof Element
                ? root.closest<HTMLButtonElement>(VIDEO_CONTROL_BUTTON_SELECTOR)
                : null
        if (owner) {
            buttons.push(owner)
        }

        if ('querySelectorAll' in root) {
            buttons.push(
                ...Array.from(
                    root.querySelectorAll<HTMLButtonElement>(
                        VIDEO_CONTROL_BUTTON_SELECTOR,
                    ),
                ),
            )
        }

        return buttons
    }

    private injectNextToPlayButton(playButton: HTMLButtonElement): void {
        if (!playButton.matches(VIDEO_CONTROL_BUTTON_SELECTOR)) {
            return
        }

        if (this.hasExistingSummaryButton(playButton)) {
            playButton.setAttribute(INJECTED_ATTRIBUTE, 'true')
            return
        }

        const summaryButton = this.createSummaryButton(playButton)
        playButton.insertAdjacentElement('afterend', summaryButton)
        playButton.setAttribute(INJECTED_ATTRIBUTE, 'true')
    }

    private hasExistingSummaryButton(playButton: HTMLButtonElement): boolean {
        if (
            playButton.nextElementSibling?.classList.contains(
                SUMMARY_BUTTON_CLASS,
            ) ||
            playButton.previousElementSibling?.classList.contains(
                SUMMARY_BUTTON_CLASS,
            )
        ) {
            return true
        }

        return Array.from(playButton.parentElement?.children ?? []).some(
            (element) => element.classList.contains(SUMMARY_BUTTON_CLASS),
        )
    }

    private createSummaryButton(
        sourceButton: HTMLButtonElement,
    ): HTMLButtonElement {
        const button = sourceButton.cloneNode(true) as HTMLButtonElement
        button.type = 'button'
        button.classList.add(SUMMARY_BUTTON_CLASS)
        button.setAttribute('aria-label', SUMMARY_BUTTON_LABEL)
        button.title = SUMMARY_BUTTON_LABEL
        button.removeAttribute('id')
        button.removeAttribute('data-testid')
        button.removeAttribute(INJECTED_ATTRIBUTE)
        button.style.backgroundColor = 'transparent'

        const icon = this.deps.document.createElement('img')
        icon.alt = ''
        icon.src = this.memexLogoUrl
        icon.width = 18
        icon.height = 18
        icon.style.display = 'block'
        icon.style.filter = 'brightness(0) invert(1)'
        icon.style.objectFit = 'contain'

        const sourceIcon = button.querySelector('svg')
        if (sourceIcon && sourceButton.matches(PREVIEW_PLAY_BUTTON_SELECTOR)) {
            this.replacePreviewPlayIcon(button, sourceIcon, icon)
            this.placeNextTo(sourceButton, button)
        } else if (sourceIcon) {
            sourceIcon.replaceWith(icon)
        } else {
            button.replaceChildren(icon)
        }

        button.addEventListener('click', (event) => {
            event.preventDefault()
            event.stopPropagation()
            if (event.shiftKey) {
                void this.handleSummaryButtonClick(button, { shiftKey: true })
                return
            }
            this.openActionMenu(button)
        })
        button.addEventListener('mouseenter', () => {
            button.style.backgroundColor =
                getComputedStyle(button).getPropertyValue('--accent')
        })
        button.addEventListener('mouseleave', () => {
            button.style.backgroundColor = 'transparent'
        })
        void this.replaceFallbackIconWithSvg(icon)

        return button
    }

    private openActionMenu(button: HTMLButtonElement): void {
        const video = this.findVideoForButton(button)
        const currentTime = video?.currentTime
        this.events?.emit({
            type: 'videoActionMenuRequested',
            targetElement: button,
            video,
            startTime:
                currentTime != null && Number.isFinite(currentTime)
                    ? currentTime
                    : null,
        })
    }

    private showTranscript(button: HTMLButtonElement): void {
        const article = button.closest('article')
        const tweetUrl = article
            ? this.resolveTweetUrlForButton({ article, button })
            : null
        if (!tweetUrl) {
            this.events?.emit({
                type: 'showError',
                errorCategory: 'yellow',
                message: 'Could not find the X post for this video.',
            })
            return
        }
        this.events?.emit({
            type: 'sidebarOpen',
            route: 'transcript',
            mode: 'sidebar',
            forceOpen: true,
            readerContent: {
                type: 'twitter-video-transcript',
                sourceUrl: tweetUrl,
            },
        })
    }

    private findVideoForButton(
        button: HTMLButtonElement,
    ): HTMLVideoElement | null {
        let current: HTMLElement | null = button.parentElement
        while (current && current.tagName !== 'ARTICLE') {
            const video = current.querySelector('video')
            if (video) {
                return video
            }
            current = current.parentElement
        }
        return current?.querySelector('video') ?? null
    }

    private findButtonForVideo(
        video: HTMLVideoElement,
    ): HTMLButtonElement | null {
        let current: HTMLElement | null = video.parentElement
        while (current) {
            const button = current.querySelector<HTMLButtonElement>(
                `.${SUMMARY_BUTTON_CLASS}`,
            )
            if (button) {
                return button
            }
            if (current.tagName === 'ARTICLE') {
                return null
            }
            current = current.parentElement
        }
        return null
    }

    private addTimestampNoteForActiveVideo(
        routing: SelectorReferenceRouting,
    ): void {
        const video =
            pickActiveVideo(
                Array.from(
                    this.deps.document.querySelectorAll<HTMLVideoElement>(
                        'video',
                    ),
                ).map((candidate) => ({ video: candidate })),
            )?.video ?? null
        const button = video ? this.findButtonForVideo(video) : null
        if (!video || !button || !Number.isFinite(video.currentTime)) {
            this.events?.emit({
                type: 'showError',
                errorCategory: 'yellow',
                message: 'Could not find an X video on this page.',
            })
            return
        }

        void this.addTimestampNote({
            button,
            startTime: video.currentTime,
            routing,
        })
    }

    private async addTimestampNote(params: {
        button: HTMLButtonElement
        startTime: number
        routing: SelectorReferenceRouting
    }): Promise<void> {
        if (!this.events) {
            return
        }

        try {
            const article = params.button.closest('article')
            const tweetUrl = article
                ? this.resolveTweetUrlForButton({
                      article,
                      button: params.button,
                  })
                : null
            if (!article || !tweetUrl) {
                this.events.emit({
                    type: 'showError',
                    errorCategory: 'yellow',
                    message: 'Could not find the X post for this video.',
                })
                return
            }

            if (!this.globalReader?.getUserId()) {
                throw new Error('You need to be logged in to add notes')
            }

            const tweetEntity = await this.resolveTweetEntity({
                article,
                tweetUrl,
            })
            const externalId =
                tweetEntity.external_id ?? getContentIdForUrl(tweetUrl)
            const selector = await buildVideoTimestampSelector({
                target: tweetEntity,
                externalId,
                startTime: params.startTime,
                color: this.globalReader.getHighlightColor() ?? 1,
            })

            this.globalReader.cacheEntities([tweetEntity, selector])
            this.events.emit({ type: 'entityCreated', entity: tweetEntity })
            this.events.emit({
                type: 'sidebarOpen',
                tab: 'notes',
                selectorReferenceRouting: params.routing,
                initEditor: {
                    'memex-reference': {
                        contentId: selector.id,
                    },
                },
            })
        } catch (error) {
            this.events.emit({
                type: 'showError',
                errorCategory: 'red',
                message:
                    'Failed to add video timestamp: ' +
                    (error as Error).message,
            })
        }
    }

    private async handleSummaryButtonClick(
        button: HTMLButtonElement,
        options?: { shiftKey?: boolean },
    ): Promise<void> {
        if (!this.events) {
            return
        }

        const article = button.closest('article')
        const tweetUrl = article
            ? this.resolveTweetUrlForButton({ article, button })
            : null

        if (!article || !tweetUrl) {
            this.events.emitDetached({
                type: 'showError',
                errorCategory: 'yellow',
                message: 'Could not find the X post for this video.',
            })
            return
        }

        let entity: Awaited<ReturnType<typeof this.resolveTweetEntity>>
        try {
            entity = await this.resolveTweetEntity({ article, tweetUrl })
        } catch (error) {
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'twitter-video-summary:resolve-tweet-entity',
                    errorClass: 'red',
                },
            })
            this.events.emitDetached({
                type: 'showError',
                errorCategory: 'red',
                message: 'Could not load the X post for this video.',
            })
            return
        }
        this.globalReader?.cacheEntities([entity])
        this.events.emitDetached({
            type: 'entityCreated',
            entity,
        })

        this.events.emitDetached({
            type: 'sidebarOpen',
            tab: 'summarize',
            selectorReferenceRouting:
                options?.shiftKey === true ? 'last-active-editor' : undefined,
            initEditor: {
                'memex-reference': {
                    contentId: entity.id,
                },
            },
            instantExecute: options?.shiftKey !== true,
        })

        if (options?.shiftKey !== true) {
            void this.deps.bgModules.onboarding
                .trackSummarizeStart({ url: tweetUrl })
                .catch((error) => {
                    this.deps.bgModules.errorHandling.events.emitDetached({
                        type: 'captureError',
                        error,
                        options: {
                            context: 'onboarding X summary progress',
                            errorClass: 'red',
                        },
                    })
                })
        }
    }

    private async resolveTweetEntity(params: {
        article: Element
        tweetUrl: string
    }): Promise<TweetContentEntity & { unsaved: boolean }> {
        const externalId = getContentIdForUrl(params.tweetUrl)
        const contentInfo =
            await this.deps.bgModules.pageInteractions.getContentInfoByExternalId(
                {
                    externalId,
                },
            )
        if (contentInfo.page?.type === 'twitter') {
            return { ...contentInfo.page, unsaved: false }
        }
        const id = await mapSharedContentIdDeterministic({
            type: 'twitter',
            externalId,
        })
        const now = Date.now()
        return {
            id,
            external_id: externalId,
            type: 'twitter',
            url: params.tweetUrl,
            author_name: DEFAULT_TWEET_AUTHOR,
            author_handle: DEFAULT_TWEET_AUTHOR_HANDLE,
            text: this.extractArticleText(params.article),
            media: [{ type: 'video' }],
            tag_ids: [],
            created_at: now,
            updated_at: now,
            unsaved: true,
        }
    }

    private extractArticleText(article: Element): string {
        return (
            article.textContent?.replace(/\s+/g, ' ').trim() ||
            DEFAULT_TWEET_TEXT
        )
    }

    private resolveTweetUrlForButton(params: {
        article: Element
        button: HTMLButtonElement
    }): string | null {
        const tweetUrlFromContainingArticle = getTweetUrlFromElement(
            params.button,
        )
        const normalizedContainingArticleTweetUrl =
            tweetUrlFromContainingArticle
                ? this.parseStatusUrl(tweetUrlFromContainingArticle)
                : null
        const statusUrls = this.getUniqueStatusUrls(params.article)
        if (statusUrls.length === 0) {
            return normalizedContainingArticleTweetUrl
        }

        const hasMultipleVideos =
            params.article.querySelectorAll('video').length > 1
        if (!hasMultipleVideos) {
            return normalizedContainingArticleTweetUrl ?? statusUrls[0] ?? null
        }

        const summaryButtons = Array.from(
            params.article.querySelectorAll<HTMLButtonElement>(
                `.${SUMMARY_BUTTON_CLASS}`,
            ),
        )
        const buttonIndex = summaryButtons.indexOf(params.button)
        if (buttonIndex === 0) {
            return statusUrls[1] ?? statusUrls[0] ?? null
        }
        if (buttonIndex === 1) {
            return statusUrls[0] ?? null
        }

        return statusUrls[0] ?? null
    }

    private getUniqueStatusUrls(article: Element): string[] {
        const seenTweetIds = new Set<string>()
        const urls: string[] = []

        for (const link of Array.from(
            article.querySelectorAll<HTMLAnchorElement>('a[href]'),
        )) {
            const statusUrl = this.parseStatusUrl(
                link.getAttribute('href') ?? link.href,
            )
            if (!statusUrl) {
                continue
            }

            const tweetId = getTweetIdFromUrl(statusUrl)
            if (!tweetId || seenTweetIds.has(tweetId)) {
                continue
            }

            seenTweetIds.add(tweetId)
            urls.push(statusUrl)
        }

        return urls
    }

    private parseStatusUrl(href: string): string | null {
        try {
            const url = new URL(href, window.location.href)
            const hostname = url.hostname.toLowerCase()
            if (
                hostname !== 'x.com' &&
                hostname !== 'twitter.com' &&
                !hostname.endsWith('.x.com') &&
                !hostname.endsWith('.twitter.com')
            ) {
                return null
            }

            if (!url.pathname.includes('/status/')) {
                return null
            }

            const tweetId = getTweetIdFromUrl(url.toString())
            if (!tweetId) {
                return null
            }

            const pathSegments = url.pathname.split('/').filter(Boolean)
            const statusIndex = pathSegments.indexOf('status')
            if (statusIndex <= 0) {
                return null
            }

            const statusOwnerPath = pathSegments.slice(0, statusIndex).join('/')
            return `https://x.com/${statusOwnerPath}/status/${tweetId}`
        } catch {
            return null
        }
    }

    /**
     * X's preview play button draws its round background inside its SVG, so
     * keep that circle and put the Memex logo where the play triangle was.
     */
    private replacePreviewPlayIcon(
        button: HTMLButtonElement,
        sourceIcon: SVGSVGElement,
        icon: HTMLImageElement,
    ): void {
        for (const path of Array.from(sourceIcon.querySelectorAll('path'))) {
            path.remove()
        }
        icon.width = PREVIEW_PLAY_ICON_SIZE_PX
        icon.height = PREVIEW_PLAY_ICON_SIZE_PX
        const slot = this.deps.document.createElement('span')
        slot.style.cssText =
            'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none'
        slot.appendChild(icon)
        button.appendChild(slot)
    }

    /**
     * X stacks the preview play button's siblings in a column. Shift the
     * play button left by half of the Memex button and the gap, and anchor
     * the Memex button to its right, so the pair stays centred where X
     * centred the play button. Without CSS anchor positioning the Memex
     * button stays below the play button.
     */
    private placeNextTo(
        sourceButton: HTMLButtonElement,
        button: HTMLButtonElement,
    ): void {
        if (!CSS.supports('anchor-name: --memex-x-play')) {
            return
        }
        const anchorName = `--memex-x-play-${++previewPlayAnchorCount}`
        const gap = PREVIEW_PLAY_BUTTON_GAP_PX
        // Both buttons have the play button's size, so half the Memex button
        // is half of the play button's own width.
        sourceButton.style.setProperty('anchor-name', anchorName)
        sourceButton.style.setProperty('translate', `calc(-50% - ${gap / 2}px)`)
        button.style.setProperty('position', 'absolute')
        button.style.setProperty('position-anchor', anchorName)
        button.style.setProperty('top', 'anchor(top)')
        button.style.setProperty('left', `calc(anchor(right) + ${gap}px)`)
    }

    private async replaceFallbackIconWithSvg(
        fallbackIcon: HTMLImageElement,
    ): Promise<void> {
        const svg = await this.getMemexLogoSvg()
        if (!svg || !fallbackIcon.isConnected) {
            return
        }

        // Keep the size the fallback was given for its button.
        svg.setAttribute('width', String(fallbackIcon.width))
        svg.setAttribute('height', String(fallbackIcon.height))
        fallbackIcon.replaceWith(svg)
    }

    private async getMemexLogoSvg(): Promise<SVGSVGElement | null> {
        if (!this.memexLogoSvgPromise) {
            this.memexLogoSvgPromise = this.loadMemexLogoSvg()
        }

        const svg = await this.memexLogoSvgPromise
        return svg ? (svg.cloneNode(true) as SVGSVGElement) : null
    }

    private async loadMemexLogoSvg(): Promise<SVGSVGElement | null> {
        try {
            const svgText = await this.assetService.fetchSvg(this.memexLogoUrl)
            const parsed = new DOMParser().parseFromString(
                svgText,
                'image/svg+xml',
            )
            const svg = parsed.documentElement
            if (!(svg instanceof SVGSVGElement)) {
                return null
            }

            this.forceSvgWhite(svg)
            return svg
        } catch {
            return null
        }
    }

    private forceSvgWhite(svg: SVGSVGElement): void {
        svg.setAttribute('aria-hidden', 'true')
        svg.setAttribute('focusable', 'false')
        svg.setAttribute('width', '18')
        svg.setAttribute('height', '18')
        svg.style.display = 'block'
        // The button sits on the video, so the logo stays white in every theme.
        svg.style.color = 'white'

        for (const element of Array.from(svg.querySelectorAll('*'))) {
            if (element.hasAttribute('fill')) {
                element.setAttribute('fill', 'currentColor')
            }
            if (element.hasAttribute('stroke')) {
                element.setAttribute('stroke', 'currentColor')
            }
            element.removeAttribute('fill-opacity')
            element.removeAttribute('stroke-opacity')
        }
    }
}

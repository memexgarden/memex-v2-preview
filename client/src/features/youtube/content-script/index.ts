import { Effect } from 'effect'
import type { EventEmitter } from '@app/common/features/core/events/event-emitter'
import type { YoutubeShortsSaveType } from '@app/common/features/page-interactions/constants'
import { hydrateUserSettingsFromStorage } from '@app/common/features/users/settings-storage'
import { generateUUID } from '@app/common/utils/generate-uuid'
import {
    extractYoutubeIdFromUrl,
    isYoutubeShortsUrl,
} from '@app/common/utils/url-utils/youtube-url'
import type { ContentScriptServicesDeps } from '@/services/content-script/types'
import type { ExtUIEvent } from '@/ui-scripts/types'

const SHORTS_ACTIONS_CONTAINER_SELECTOR = [
    'reel-action-bar-view-model',
    'ytd-reel-video-renderer #actions',
    'ytm-reel-item-renderer #actions',
].join(', ')

const SHORTS_OVERLAY_SELECTOR = [
    SHORTS_ACTIONS_CONTAINER_SELECTOR,
    'ytd-reel-player-overlay-renderer',
    'ytd-reel-player-overlay-renderer-cow',
    'yt-reel-player-overlay-view-model',
    'ytm-reel-player-overlay-renderer',
].join(', ')

const COMMENT_CONTAINER_SELECTOR = [
    'ytd-comments',
    'ytd-comment-engagement-bar',
    'ytd-comment-view-model',
    'ytm-comment-thread-renderer',
].join(', ')

const LIKE_BUTTON_SELECTOR = 'like-button-view-model, #like-button'
const DISLIKE_BUTTON_SELECTOR = 'dislike-button-view-model, #dislike-button'
const NON_BOOKMARK_TOGGLE_SELECTOR = [
    'like-button-view-model',
    'dislike-button-view-model',
    '#like-button',
    '#dislike-button',
    'subscribe-button-view-model',
    'yt-subscribe-button-view-model',
    '#subscribe-button',
    'ytd-shorts-player-controls',
].join(', ')
const BOOKMARK_ARIA_LABEL_PATTERN = /^(Save|Bookmark)\b/i
const BOOKMARK_EXCLUDED_ARIA_LABEL_PATTERN = /^(Saved|Remove)\b/i

export class YoutubeShortsContentScriptLogic {
    private events?: EventEmitter<ExtUIEvent>
    private pendingSaves = new Set<string>()

    constructor(private deps: ContentScriptServicesDeps) {
        const hostname = deps.window.location.hostname.toLowerCase()
        if (hostname === 'youtube.com' || hostname.endsWith('.youtube.com')) {
            deps.document.addEventListener('click', this.handleClick, true)
        }
    }

    attachEvents(events: EventEmitter<ExtUIEvent>): void {
        this.events = events
    }

    dispose(): void {
        this.deps.document.removeEventListener('click', this.handleClick, true)
    }

    private getCurrentShortsUrl(): string | null {
        const currentUrl = this.deps.window.location.href
        if (!isYoutubeShortsUrl(currentUrl)) {
            return null
        }
        const videoId = extractYoutubeIdFromUrl(currentUrl)
        return videoId ? `https://www.youtube.com/shorts/${videoId}` : null
    }

    private resolveSaveType(button: Element): YoutubeShortsSaveType | null {
        if (
            !button.closest(SHORTS_OVERLAY_SELECTOR) ||
            button.closest(COMMENT_CONTAINER_SELECTOR) ||
            button.closest(DISLIKE_BUTTON_SELECTOR)
        ) {
            return null
        }

        if (button.closest(LIKE_BUTTON_SELECTOR)) {
            return 'like'
        }

        const ariaLabel = button.getAttribute('aria-label')?.trim() ?? ''
        if (BOOKMARK_EXCLUDED_ARIA_LABEL_PATTERN.test(ariaLabel)) {
            return null
        }

        // In live Shorts DOM, Save is the only direct <toggle-button-view-model>
        // inside the action bar; matching by structure works across UI locales.
        if (
            button.closest(SHORTS_ACTIONS_CONTAINER_SELECTOR) &&
            button.closest('toggle-button-view-model') &&
            !button.closest(NON_BOOKMARK_TOGGLE_SELECTOR)
        ) {
            return 'bookmark'
        }

        if (BOOKMARK_ARIA_LABEL_PATTERN.test(ariaLabel)) {
            return 'bookmark'
        }

        return null
    }

    private handleClick = (event: MouseEvent): void => {
        if (!(event.target instanceof Element)) {
            return
        }

        const shortsUrl = this.getCurrentShortsUrl()
        if (!shortsUrl) {
            return
        }

        const button = event.target.closest('button, [role="button"]')
        if (
            !button ||
            button.getAttribute('aria-disabled') === 'true' ||
            (button instanceof HTMLButtonElement && button.disabled) ||
            button.getAttribute('aria-pressed') === 'true'
        ) {
            return
        }

        const saveType = this.resolveSaveType(button)
        if (!saveType) {
            return
        }

        void Effect.runPromise(this.saveShortEffect(shortsUrl, saveType))
    }

    private saveShortEffect(
        url: string,
        saveType: YoutubeShortsSaveType,
    ): Effect.Effect<void, unknown> {
        const saveKey = `${saveType}:${url}`
        return Effect.gen({ self: this }, function* () {
            if (this.pendingSaves.has(saveKey)) {
                return
            }
            this.pendingSaves.add(saveKey)

            let saveRequest: { id: string; url: string } | undefined
            yield* Effect.gen({ self: this }, function* () {
                const storedSettings = yield* Effect.tryPromise({
                    try: () =>
                        this.deps.bgModules.settings.getSettingsForSettingsRoute(),
                    catch: (error) => error,
                })
                const settings = yield* Effect.try({
                    try: () => hydrateUserSettingsFromStorage(storedSettings),
                    catch: (error) => error,
                })
                if (
                    !settings.youtubeShortsIntegration.config.enabledSaveTypes.includes(
                        saveType,
                    )
                ) {
                    return
                }

                const pendingRequest = { id: generateUUID(), url }
                saveRequest = pendingRequest
                this.events?.emitDetached({
                    type: 'showSaveNotification',
                    notificationType: 'youtubeShorts',
                    status: 'saving',
                    saveRequest: pendingRequest,
                })
                const receipt = yield* Effect.tryPromise({
                    try: () =>
                        this.deps.bgModules.pageInteractions.saveYoutubeShortFromFeed(
                            { url, saveType },
                        ),
                    catch: (error) => error,
                })
                this.events?.emitDetached({
                    type: 'showSaveNotification',
                    notificationType: 'youtubeShorts',
                    status: 'success',
                    saveRequest: {
                        ...pendingRequest,
                        processingRequestId: receipt.processingRequestId,
                    },
                })
            }).pipe(
                Effect.catch((error) =>
                    this.handleSaveErrorEffect(error, saveRequest),
                ),
                Effect.ensuring(
                    Effect.sync(() => this.pendingSaves.delete(saveKey)),
                ),
            )
        })
    }

    private handleSaveErrorEffect(
        error: unknown,
        saveRequest: { id: string; url: string } | undefined,
    ): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            this.events?.emitDetached({
                type: 'showSaveNotification',
                notificationType: 'youtubeShorts',
                status: 'error',
                saveRequest,
            })
            const errorCode =
                error instanceof Error
                    ? (error as Error & { errorCode?: string }).errorCode
                    : undefined
            if (
                errorCode === 'INSUFFICIENT_CREDITS' ||
                errorCode === 'SAVE_CONTENT_INSUFFICIENT_CREDITS'
            ) {
                yield* Effect.tryPromise({
                    try: () =>
                        this.deps.getServices().upgradeFlow.requestUpgradeFlow({
                            source: 'youtube-shorts-save',
                            pricingHeaderTitle: "You're out of credits",
                        }),
                    catch: (upgradeError) => upgradeError,
                })
                return
            }
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'cs-youtube-short-save',
                    errorClass: 'red',
                },
            })
        })
    }
}

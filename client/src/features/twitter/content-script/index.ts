import type { ContentScriptServicesDeps } from '@/services/content-script/types'
import {
    getTweetIdFromUrl,
    getTweetUrlFromElement,
} from '@/features/twitter/utils.ts/extract-twitter-metadata'
import { isMemexTutorialPage, isMemexUrl } from '@/utils/memex-url-utils'
import type { TwitterSaveType } from '@app/common/features/page-interactions/types'
import { EventEmitter } from '@app/common/features/core/events/event-emitter'
import { isUrlOnDomain } from '@app/common/utils/url-utils/url-host'
import {
    parseTwitterMetadataMessage,
    TWITTER_ISOLATED_WORLD_MESSAGE_SOURCE,
    type TwitterPageTweetMetadata,
} from './network-bridge'

export interface TwitterContentScriptInteractionEvent {
    type: 'interaction'
    interaction: {
        url: string
        saveType: TwitterSaveType
    }
}

const RETWEET_CONFIRMATION_SELECTOR = [
    '[data-testid="retweetConfirm"]',
    '[data-testid="retweetConfirmConfirmButton"]',
    '[data-testid="repostDropdownRepostBtn"]',
].join(', ')
const RETWEET_CONFIRMATION_WAIT_MS = 0

const INTERACTION_TEST_IDS = [
    'like',
    'bookmark',
    'retweet',
    'retweetConfirm',
    'retweetConfirmConfirmButton',
    'repostDropdownRepostBtn',
    'unlike',
    'removeBookmark',
    'unretweet',
    'unretweetConfirm',
]

// X dropped data-testid from post actions (Dec 2026). Each action now sits in
// a wrapper with data-engagement-action="<action>", and its button carries
// aria-pressed="true" when the action is already on. Click listeners run in
// the capture phase, before X toggles the button, so a pressed button means
// the click undoes the action.
const INTERACTION_BY_ENGAGEMENT_ACTION: Record<
    string,
    { on: string; off: string }
> = {
    like: { on: 'like', off: 'unlike' },
    bookmark: { on: 'bookmark', off: 'removeBookmark' },
}

/** Only a click on the action's button counts, never one on its wrapper. */
function getEngagementInteraction(target: HTMLElement): {
    element: HTMLElement
    interaction: string
} | null {
    const button = target.closest<HTMLElement>('button, [role="button"]')
    const container = button?.closest<HTMLElement>('[data-engagement-action]')
    if (!button || !container) {
        return null
    }
    const mapping =
        INTERACTION_BY_ENGAGEMENT_ACTION[
            container.getAttribute('data-engagement-action') ?? ''
        ]
    if (!mapping) {
        return null
    }
    return {
        element: button,
        interaction:
            button.getAttribute('aria-pressed') === 'true'
                ? mapping.off
                : mapping.on,
    }
}

/**
 * X's repost button only opens a menu (outside the post, role="menu",
 * labelled by that button) whose first item reposts and whose second quotes.
 * The items carry only their translated text, so the first item counts.
 * Returns the repost button when the click confirms a repost.
 */
function getRepostConfirmTrigger(target: HTMLElement): HTMLElement | null {
    const item = target.closest<HTMLElement>('[role="menuitem"]')
    const menu = item?.closest<HTMLElement>('[role="menu"]')
    const triggerId = menu?.getAttribute('aria-labelledby')
    const trigger = triggerId
        ? target.ownerDocument.getElementById(triggerId)
        : null
    if (
        !item ||
        !menu ||
        !trigger?.closest('[data-engagement-action="retweet"]') ||
        trigger.getAttribute('aria-pressed') === 'true' ||
        menu.querySelector('[role="menuitem"]') !== item
    ) {
        return null
    }
    return trigger
}

export class TwitterContentScriptLogic {
    readonly events = new EventEmitter<TwitterContentScriptInteractionEvent>()
    readonly metadataEvents = new EventEmitter<TwitterPageTweetMetadata>()
    private pendingRetweetUrl: string | null = null
    private tweetMetadataById = new Map<string, TwitterPageTweetMetadata>()

    constructor(public deps: ContentScriptServicesDeps) {
        this.setup()
    }

    private async resolveInteractionFromTarget(target: HTMLElement): Promise<{
        saveType: TwitterSaveType
        tweetUrl: string | null
    } | null> {
        const repostTrigger = getRepostConfirmTrigger(target)
        if (repostTrigger) {
            return {
                saveType: 'retweet',
                tweetUrl: getTweetUrlFromElement(repostTrigger),
            }
        }

        const testIdElement = target.closest<HTMLElement>(
            INTERACTION_TEST_IDS.map((id) => `[data-testid="${id}"]`).join(
                ', ',
            ),
        )
        const engagement = testIdElement
            ? null
            : getEngagementInteraction(target)
        const interactionElement = testIdElement ?? engagement?.element
        const testId = testIdElement
            ? testIdElement.getAttribute('data-testid')
            : (engagement?.interaction ?? null)

        if (!interactionElement || !testId) {
            return null
        }

        if (testId === 'like') {
            return {
                saveType: 'like',
                tweetUrl: getTweetUrlFromElement(interactionElement),
            }
        }
        if (testId === 'bookmark') {
            return {
                saveType: 'bookmark',
                tweetUrl: getTweetUrlFromElement(interactionElement),
            }
        }
        if (testId === 'retweet') {
            const tweetUrl = getTweetUrlFromElement(interactionElement)
            this.pendingRetweetUrl = tweetUrl

            await new Promise((resolve) =>
                setTimeout(resolve, RETWEET_CONFIRMATION_WAIT_MS),
            )

            if (this.hasRetweetConfirmationStep()) {
                return null
            }

            return {
                saveType: 'retweet',
                tweetUrl,
            }
        }
        if (testId === 'retweetConfirm') {
            return {
                saveType: 'retweet',
                tweetUrl:
                    getTweetUrlFromElement(interactionElement) ??
                    this.pendingRetweetUrl,
            }
        }
        if (
            testId === 'retweetConfirmConfirmButton' ||
            testId === 'repostDropdownRepostBtn'
        ) {
            return {
                saveType: 'retweet',
                tweetUrl: this.pendingRetweetUrl ?? window.location.href,
            }
        }

        if (
            testId === 'unlike' ||
            testId === 'removeBookmark' ||
            testId === 'unretweet' ||
            testId === 'unretweetConfirm'
        ) {
            this.pendingRetweetUrl = null
        }

        return null
    }

    private hasRetweetConfirmationStep(): boolean {
        return (
            this.deps.document.querySelector(RETWEET_CONFIRMATION_SELECTOR) !=
            null
        )
    }

    private setup() {
        const url = window.location.href
        const isTwitter = isUrlOnDomain(url, ['twitter.com', 'x.com'])
        const isMemex = isMemexUrl(url) || isMemexTutorialPage(url)

        if (!isTwitter && !isMemex) {
            return
        }

        if (isTwitter) {
            this.setupTweetMetadataBridge()
        }

        this.deps.document.addEventListener(
            'click',
            async (event) => {
                const target = event.target as HTMLElement
                const interaction =
                    await this.resolveInteractionFromTarget(target)
                if (!interaction) {
                    return
                }

                const tweetUrl = interaction.tweetUrl
                this.pendingRetweetUrl = null

                if (!tweetUrl) {
                    throw new Error('Could not find tweet url')
                }

                this.events.emitDetached({
                    type: 'interaction',
                    interaction: {
                        url: tweetUrl,
                        saveType: interaction.saveType,
                    },
                })
            },
            true,
        )
    }

    private setupTweetMetadataBridge(): void {
        this.deps.window.addEventListener('message', (event) => {
            if (
                event.source !== this.deps.window ||
                event.origin !== this.deps.window.location.origin
            ) {
                return
            }

            const message = parseTwitterMetadataMessage(event.data)
            if (!message) {
                return
            }

            for (const tweet of message.tweets) {
                this.tweetMetadataById.set(tweet.external_id, tweet)
                this.metadataEvents.emitDetached(tweet)
            }
        })

        const tweetId = getTweetIdFromUrl(this.deps.window.location.href)
        if (tweetId) {
            this.requestTweetMetadata(tweetId)
        }
    }

    getTweetMetadata(tweetId: string): TwitterPageTweetMetadata | null {
        return this.tweetMetadataById.get(tweetId) ?? null
    }

    requestTweetMetadata(tweetId: string): void {
        this.deps.window.postMessage(
            {
                source: TWITTER_ISOLATED_WORLD_MESSAGE_SOURCE,
                type: 'request-tweet-metadata',
                tweetId,
            },
            this.deps.window.location.origin,
        )
    }

    async waitForTweetMetadata(
        tweetId: string,
        timeoutMs = 5_000,
    ): Promise<TwitterPageTweetMetadata | null> {
        const cachedMetadata = this.getTweetMetadata(tweetId)
        if (cachedMetadata) {
            return cachedMetadata
        }

        return new Promise((resolve) => {
            let timeout: ReturnType<typeof setTimeout> | null = null
            const unsubscribe = this.metadataEvents.listen((metadata) => {
                if (metadata.external_id !== tweetId) {
                    return
                }

                unsubscribe()
                if (timeout) {
                    clearTimeout(timeout)
                }
                resolve(metadata)
            })

            timeout = setTimeout(() => {
                unsubscribe()
                resolve(this.getTweetMetadata(tweetId))
            }, timeoutMs)
            this.requestTweetMetadata(tweetId)
        })
    }
}

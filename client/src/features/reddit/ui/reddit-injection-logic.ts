import { toastManager } from '@/features/core/ui/coss/toast'
import { Logic } from '@app/common/features/core/logic/logic'
import { generateUUID } from '@app/common/utils/generate-uuid'
import type { TaskState } from '@app/common/features/core/logic/logic'
import {
    getRedditPermalinkFromUrl,
    isRedditPost,
} from '@app/common/features/reddit/utils/reddit-extraction'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { isMemexTutorialPage } from '@/utils/memex-url-utils'

import { attachUiStylesToShadowRoot } from '@/features/ui-theme/shadow-root-styles'

const REDDIT_POST_HYDRATION_EVENT = 'memex:reddit-posts-hydrated'
const REDDIT_ACTION_ROW_SELECTOR =
    '[data-testid="action-row"], [slot="actionRow"]'
const REDDIT_STANDALONE_INFO_ROW_SELECTOR =
    '[data-testid="seeker-post-info-row"], [data-test-id="seeker-post-info-row"]'

export interface RedditInjectionLogicState {
    connectState: TaskState
    connectError: string | null
    posts: Array<{
        id: string
        permalink: string
        container: HTMLElement
    }>
}

export interface RedditInjectionLogicDependencies extends ExtUIContextType {}

export type RedditInjectionLogicDeps = Pick<
    RedditInjectionLogicDependencies,
    'services' | 'globalLogic' | 'bgModules' | 'storage'
>
export type RedditInjectionLogicProps = Omit<
    RedditInjectionLogicDependencies,
    keyof RedditInjectionLogicDeps | 'globalState'
>

export class RedditInjectionLogic extends Logic<
    RedditInjectionLogicDeps & { initialInputs: RedditInjectionLogicProps },
    RedditInjectionLogicState
> {
    private observer: MutationObserver | null = null
    private observedRoots = new WeakSet<Node>()
    private scanAnimationFrame: number | null = null

    constructor(
        deps: RedditInjectionLogicDeps & {
            initialInputs: RedditInjectionLogicProps
        },
    ) {
        super({
            deps,
            initialState: {
                connectState: 'pristine',
                connectError: null,
                posts: [],
            },
        })
    }

    async connectInjection() {
        if (!this.isRedditPage()) {
            return
        }
        const signal = this.signal
        await this.executeTask('connect', async () => {
            try {
                this.setupMutationObserver()
                const hostname = window.location.hostname
                if (
                    hostname === 'reddit.com' ||
                    hostname.endsWith('.reddit.com')
                ) {
                    await this.deps.bgModules.webExtension.notifyWhenCustomElementDefined(
                        {
                            tagName: 'shreddit-post',
                            eventName: REDDIT_POST_HYDRATION_EVENT,
                        },
                    )
                }
            } catch (error) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'reddit:connect-injection',
                        errorClass: 'yellow',
                    },
                })
                if (!signal.aborted) {
                    toastManager.add({
                        type: 'error',
                        title: 'Could not connect Memex to Reddit',
                    })
                }
                throw error
            }
        })
    }

    private isRedditPage() {
        return (
            window.location.hostname.includes('reddit.com') ||
            window.location.hostname.includes('memex.garden') ||
            window.location.hostname.includes('localhost') ||
            isMemexTutorialPage(window.location.href)
        )
    }

    private setupMutationObserver() {
        this.observer = new MutationObserver((mutations) => {
            let shouldCheck = false
            for (const mutation of mutations) {
                if (mutation.type === 'childList') {
                    mutation.addedNodes.forEach((node) => {
                        if (node instanceof HTMLElement) {
                            shouldCheck = true
                        }
                    })
                }
            }
            if (shouldCheck) this.scheduleActionRowScan()
        })

        this.observeNode(document.body)
        document.addEventListener(
            REDDIT_POST_HYDRATION_EVENT,
            this.scheduleActionRowScan,
        )
        this.scheduleActionRowScan()
    }

    private scheduleActionRowScan = () => {
        if (this.scanAnimationFrame != null) return
        this.scanAnimationFrame = window.requestAnimationFrame(() => {
            this.scanAnimationFrame = null
            if (this.observer) this.findAndProcessActionRows(document.body)
        })
    }

    private observeNode(node: Node) {
        if (this.observedRoots.has(node) || !this.observer) {
            return
        }
        this.observer.observe(node, {
            childList: true,
            subtree: true,
        })
        this.observedRoots.add(node)
    }

    private findAndProcessActionRows(node: HTMLElement) {
        const newPosts = this.state.posts.filter(
            (post) => post.container.isConnected,
        )
        let changed = newPosts.length !== this.state.posts.length

        const processInjectionTarget = (target: HTMLElement) => {
            if (target.querySelector('.memex-reddit-button-container')) {
                return
            }

            const commentEl = this.findClosestElementInComposedTree(
                target,
                'shreddit-comment',
            )
            if (commentEl) {
                return
            }

            const postEl = this.findClosestElementInComposedTree(
                target,
                'shreddit-post',
            )
            if (postEl?.querySelector('.memex-reddit-button-container')) {
                return
            }

            const standaloneInfoRow = postEl
                ? this.findStandaloneInfoRow(postEl)
                : null
            const isStandaloneInfoRow = this.isStandaloneInfoRow(target)

            if (!isStandaloneInfoRow && standaloneInfoRow) {
                return
            }

            const permalink = this.resolvePostPermalink(postEl)

            if (permalink) {
                const id = generateUUID()
                const container = document.createElement('div')
                container.className = 'memex-reddit-button-container'
                container.style.zIndex = '1'
                attachUiStylesToShadowRoot(
                    container.attachShadow({ mode: 'open' }),
                )
                target.prepend(container)

                newPosts.push({ id, permalink, container })
                changed = true
            }
        }

        const search = (el: HTMLElement) => {
            if (el.shadowRoot) {
                this.observeNode(el.shadowRoot)
                el.shadowRoot
                    .querySelectorAll(REDDIT_STANDALONE_INFO_ROW_SELECTOR)
                    .forEach((row) =>
                        processInjectionTarget(row as HTMLElement),
                    )
                el.shadowRoot
                    .querySelectorAll(REDDIT_ACTION_ROW_SELECTOR)
                    .forEach((row) =>
                        processInjectionTarget(row as HTMLElement),
                    )
                el.shadowRoot.childNodes.forEach((child) => {
                    if (child instanceof HTMLElement) search(child)
                })
            }

            if (this.isStandaloneInfoRow(el) || this.isActionRow(el)) {
                processInjectionTarget(el)
            } else {
                el.querySelectorAll(
                    REDDIT_STANDALONE_INFO_ROW_SELECTOR,
                ).forEach((row) => processInjectionTarget(row as HTMLElement))
                el.querySelectorAll(REDDIT_ACTION_ROW_SELECTOR).forEach((row) =>
                    processInjectionTarget(row as HTMLElement),
                )
            }

            el.childNodes.forEach((child) => {
                if (child instanceof HTMLElement) search(child)
            })
        }

        search(node)

        if (changed) {
            this.setState({ posts: newPosts })
        }
    }

    private isActionRow(el: HTMLElement): boolean {
        return (
            el.getAttribute('data-testid') === 'action-row' ||
            el.getAttribute('slot') === 'actionRow'
        )
    }

    private isStandaloneInfoRow(el: HTMLElement): boolean {
        return (
            el.getAttribute('data-testid') === 'seeker-post-info-row' ||
            el.getAttribute('data-test-id') === 'seeker-post-info-row'
        )
    }

    private findStandaloneInfoRow(postEl: HTMLElement): HTMLElement | null {
        return postEl.querySelector(REDDIT_STANDALONE_INFO_ROW_SELECTOR)
    }

    private findClosestElementInComposedTree(
        start: HTMLElement,
        tagName: string,
    ): HTMLElement | null {
        let current: Node | null = start

        while (current) {
            if (
                current instanceof HTMLElement &&
                current.tagName.toLowerCase() === tagName
            ) {
                return current
            }

            current =
                current.parentNode ??
                (current instanceof ShadowRoot ? current.host : null)
        }

        return null
    }

    private resolvePostPermalink(postEl: HTMLElement | null): string | null {
        const permalink =
            postEl?.getAttribute('permalink') ??
            postEl?.getAttribute('content-href')

        if (permalink) {
            return permalink
        }

        if (isRedditPost(window.location.href)) {
            return getRedditPermalinkFromUrl(window.location.href)
        }

        return null
    }

    disconnectInjection = () => {
        this.disposeInjection()
        this.setState({ posts: [] })
    }

    private disposeInjection(): void {
        document.removeEventListener(
            REDDIT_POST_HYDRATION_EVENT,
            this.scheduleActionRowScan,
        )
        this.observer?.disconnect()
        this.observer = null
        this.observedRoots = new WeakSet<Node>()
        if (this.scanAnimationFrame != null) {
            window.cancelAnimationFrame(this.scanAnimationFrame)
            this.scanAnimationFrame = null
        }
        for (const post of this.state.posts) post.container.remove()
    }

    protected async onInitialize(): Promise<void> {
        void this.connectInjection()
    }

    protected async onCleanup(): Promise<void> {
        this.disposeInjection()
    }
}

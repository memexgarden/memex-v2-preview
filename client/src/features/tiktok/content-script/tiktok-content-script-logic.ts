import type { TaskState } from '@app/common/features/core/logic/logic'
import type { TikTokSaveType } from '@app/common/features/page-interactions/constants'
import { hydrateUserSettingsFromStorage } from '@app/common/features/users/settings-storage'
import type { EventEmitter } from '@app/common/features/core/events/event-emitter'
import { generateUUID } from '@app/common/utils/generate-uuid'
import {
    getTikTokProfileHandleFromUrl,
    getTikTokVideoIdFromUrl,
} from '@app/common/utils/url-utils/tiktok-url'
import { ICON_EXT_PATH_REGISTRY } from '@/features/icons/constants'
import type { ContentScriptServicesDeps } from '@/services/content-script/types'
import type { ExtUIEvent } from '@/ui-scripts/types'
import { isTikTokHost } from './host'

const TIKTOK_HOSTNAME = 'www.tiktok.com'
const MENU_SELECTOR = 'div.TUXPopover-content.context-menu.TUXMenu'
const POPOVER_SELECTOR = '.TUXPopover-popover'
const MENU_ITEM_CLASS = 'memex-tiktok-save-menu-item'
const VIDEO_LINK_SELECTOR = 'a.link-a11y-focus[href*="/video/"]'
const FEED_ACTION_SELECTOR =
    '[data-e2e="like-icon"], [data-e2e="favorite-icon"]'
const FEED_CARD_SELECTOR = '[data-e2e="recommend-list-item-container"]'
const DEFAULT_BUTTON_LABEL = 'Save to Memex'
const LOADING_BUTTON_LABEL = 'Saving...'
const SUCCESS_BUTTON_LABEL = 'Saved to Memex'
const ERROR_BUTTON_LABEL = 'Error'
const LOADING_SPINNER_SIZE_PX = 20
// The spinner sits in TikTok's page, which has no Memex token variables, so it
// uses CSS system colours.
const LOADING_SPINNER_BORDER_COLOR = 'GrayText'
const LOADING_SPINNER_ACTIVE_COLOR = 'CanvasText'
const INSUFFICIENT_CREDITS_ERROR_CODE = 'INSUFFICIENT_CREDITS'
const SAVE_CONTENT_INSUFFICIENT_CREDITS_ERROR_CODE =
    'SAVE_CONTENT_INSUFFICIENT_CREDITS'
const OUT_OF_CREDITS_PRICING_TITLE = "You're out of credits"

export class TikTokContentScriptLogic {
    private observer: MutationObserver | null = null
    private events?: EventEmitter<ExtUIEvent>
    private memexLogoUrl: string
    private checkIconUrl: string
    private warningIconUrl: string
    private pendingFeedSaves = new Set<string>()

    constructor(public deps: ContentScriptServicesDeps) {
        this.memexLogoUrl = this.deps.webExtAPIs.runtime.getURL(
            ICON_EXT_PATH_REGISTRY.memexLogo ?? '',
        )
        this.checkIconUrl = this.deps.webExtAPIs.runtime.getURL(
            '/public/files/icons/check.svg',
        )
        this.warningIconUrl = this.deps.webExtAPIs.runtime.getURL(
            '/public/files/icons/alertRound.svg',
        )
        this.setup()
    }

    dispose(): void {
        this.deps.document.removeEventListener(
            'DOMContentLoaded',
            this.initialize,
        )
        this.observer?.disconnect()
        this.observer = null
        this.deps.document.removeEventListener(
            'click',
            this.handleFeedClick,
            true,
        )
    }

    attachEvents(events: EventEmitter<ExtUIEvent>): void {
        this.events = events
    }

    private setup() {
        if (!this.shouldRun()) {
            return
        }

        this.deps.document.addEventListener('click', this.handleFeedClick, true)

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
        this.injectIntoMenus(this.deps.document)
        this.setupMutationObserver()
    }

    private shouldRun(): boolean {
        return isTikTokHost(window.location)
    }

    private handleFeedClick = (event: MouseEvent): void => {
        if (!(event.target instanceof Element)) {
            return
        }

        const action = event.target.closest(FEED_ACTION_SELECTOR)
        const card = action?.closest(FEED_CARD_SELECTOR)
        if (
            !action ||
            !card ||
            action.getAttribute('aria-pressed') === 'true'
        ) {
            return
        }

        if (
            action.getAttribute('data-e2e') === 'favorite-icon' &&
            !/^Add to Favou?rites\b/i.test(
                action.getAttribute('aria-label') ?? '',
            )
        ) {
            return
        }

        const videoId = card
            .querySelector('[data-more-menu-item-id]')
            ?.getAttribute('data-more-menu-item-id')
        const authorHref = card
            .querySelector('a[data-e2e="video-author-avatar"]')
            ?.getAttribute('href')
        const author = authorHref
            ? getTikTokProfileHandleFromUrl(authorHref)
            : undefined

        void this.saveFeedVideo(
            videoId && /^\d+$/.test(videoId) && author
                ? `https://${TIKTOK_HOSTNAME}/@${author}/video/${videoId}`
                : null,
            action.getAttribute('data-e2e') === 'like-icon'
                ? 'like'
                : 'bookmark',
        )
    }

    private async saveFeedVideo(
        videoUrl: string | null,
        saveType: TikTokSaveType,
    ): Promise<void> {
        const saveKey = videoUrl ? `${saveType}:${videoUrl}` : null
        if (saveKey && this.pendingFeedSaves.has(saveKey)) {
            return
        }

        if (saveKey) {
            this.pendingFeedSaves.add(saveKey)
        }

        let saveRequest: { id: string; url: string } | undefined
        try {
            const settings = hydrateUserSettingsFromStorage(
                await this.deps.bgModules.settings.getSettingsForSettingsRoute(),
            )
            if (
                !settings.tiktokIntegration.config.enabledSaveTypes.includes(
                    saveType,
                )
            ) {
                return
            }

            if (!videoUrl) {
                throw new Error(
                    'Could not find TikTok video URL from feed card',
                )
            }

            saveRequest = { id: generateUUID(), url: videoUrl }
            this.events?.emitDetached({
                type: 'showSaveNotification',
                notificationType: 'tiktok',
                status: 'saving',
                saveRequest,
            })
            const receipt =
                await this.deps.bgModules.pageInteractions.saveTikTokFromFeed({
                    url: videoUrl,
                    saveType,
                })
            this.events?.emitDetached({
                type: 'showSaveNotification',
                notificationType: 'tiktok',
                status: 'success',
                saveRequest: {
                    ...saveRequest,
                    processingRequestId: receipt.processingRequestId,
                },
            })
            void this.trackOnboardingSave(videoUrl)
        } catch (error) {
            this.events?.emitDetached({
                type: 'showSaveNotification',
                notificationType: 'tiktok',
                status: 'error',
                saveRequest,
            })
            await this.reportSaveFailure(error, 'tiktok-feed-save')
        } finally {
            if (saveKey) {
                this.pendingFeedSaves.delete(saveKey)
            }
        }
    }

    private setupMutationObserver() {
        if (this.observer || !this.deps.document.body) {
            return
        }

        this.observer = new MutationObserver((mutations) => {
            for (const mutation of mutations) {
                mutation.addedNodes.forEach((node) => {
                    this.injectIntoMenus(node)
                })
            }
        })

        this.observer.observe(this.deps.document.body, {
            childList: true,
            subtree: true,
        })
    }

    private injectIntoMenus(root: ParentNode | Node): void {
        for (const menu of this.getMenusFromNode(root)) {
            this.injectMenuItem(menu)
        }
    }

    private getMenusFromNode(root: ParentNode | Node): HTMLElement[] {
        if (!(root instanceof Element) && root !== this.deps.document) {
            return []
        }

        const menus: HTMLElement[] = []

        if (root instanceof HTMLElement && root.matches(MENU_SELECTOR)) {
            menus.push(root)
        }

        if ('querySelectorAll' in root) {
            menus.push(
                ...Array.from(
                    root.querySelectorAll<HTMLElement>(MENU_SELECTOR),
                ),
            )
        }

        return menus
    }

    private injectMenuItem(menu: HTMLElement): void {
        if (menu.querySelector(`.${MENU_ITEM_CLASS}`)) {
            return
        }

        const menuItem = this.deps.document.createElement('div')
        menuItem.className = `TUXMenuItem ${MENU_ITEM_CLASS}`
        menuItem.setAttribute('role', 'menuitem')
        menuItem.tabIndex = 0
        menuItem.style.cursor = 'pointer'

        const iconContainer = this.deps.document.createElement('div')
        iconContainer.className = 'TUXMenuItem-leadingIcon'

        const iconImage = this.deps.document.createElement('img')
        iconImage.className = 'memex-tiktok-save-icon'
        iconImage.alt = ''
        iconImage.width = 20
        iconImage.style.display = 'block'
        iconImage.style.objectFit = 'contain'

        const spinner = this.deps.document.createElement('span')
        spinner.className = 'memex-tiktok-save-spinner'
        spinner.setAttribute('aria-hidden', 'true')
        spinner.style.display = 'none'
        spinner.style.width = `${LOADING_SPINNER_SIZE_PX}px`
        spinner.style.height = `${LOADING_SPINNER_SIZE_PX}px`
        spinner.style.boxSizing = 'border-box'
        spinner.style.border = '2px solid'
        spinner.style.borderColor = LOADING_SPINNER_BORDER_COLOR
        spinner.style.borderBottomColor = LOADING_SPINNER_ACTIVE_COLOR
        spinner.style.borderRadius = '50%'
        spinner.style.animation = 'memex-tiktok-save-spin 0.8s linear infinite'

        iconContainer.appendChild(iconImage)
        iconContainer.appendChild(spinner)

        const label = this.deps.document.createElement('span')
        label.className =
            'TUXText TUXText--tiktok-sans TUXText--weight-medium TUXText--truncate TUXMenuItem-label'

        menuItem.appendChild(iconContainer)
        menuItem.appendChild(label)
        menuItem.addEventListener('click', () => {
            void this.handleMenuItemClick(menuItem)
        })
        menuItem.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') {
                return
            }

            event.preventDefault()
            void this.handleMenuItemClick(menuItem)
        })

        this.setMenuItemState(menuItem, 'pristine')
        menu.appendChild(menuItem)
    }

    private async handleMenuItemClick(menuItem: HTMLElement): Promise<void> {
        if (menuItem.dataset.loadState === 'running') {
            return
        }

        const videoUrl = this.resolveVideoUrl(menuItem)
        if (!videoUrl) {
            this.setMenuItemState(menuItem, 'error')
            await this.reportSaveFailure(
                new Error('Could not find TikTok video URL from context menu'),
            )
            return
        }

        this.dismissContextMenu(menuItem)
        this.setMenuItemState(menuItem, 'running')
        const saveRequest = { id: generateUUID(), url: videoUrl }
        this.events?.emitDetached({
            type: 'showSaveNotification',
            notificationType: 'tiktok',
            status: 'saving',
            saveRequest,
        })

        try {
            if (!this.events) {
                throw new Error('TikTok save events are not attached')
            }

            const receipt =
                await this.deps.bgModules.pageInteractions.saveContentEntity({
                    data: { url: videoUrl },
                    responseMode: 'receipt',
                })
            this.setMenuItemState(menuItem, 'success')
            this.events?.emitDetached({
                type: 'showSaveNotification',
                notificationType: 'tiktok',
                status: 'success',
                saveRequest: {
                    ...saveRequest,
                    processingRequestId: receipt.processingRequestId,
                },
            })
            void this.trackOnboardingSave(videoUrl)
        } catch (error) {
            this.setMenuItemState(menuItem, 'error')
            this.events?.emitDetached({
                type: 'showSaveNotification',
                notificationType: 'tiktok',
                status: 'error',
                saveRequest,
            })
            await this.reportSaveFailure(error)
        }
    }

    private dismissContextMenu(menuItem: HTMLElement): void {
        const popover = menuItem.closest<HTMLElement>(POPOVER_SELECTOR)
        if (popover) {
            popover.remove()
            return
        }

        const menu = menuItem.closest<HTMLElement>(MENU_SELECTOR)
        menu?.remove()
    }

    private findSiblingVideoHref(menuItem: HTMLElement): string | null {
        const parent = menuItem.parentElement
        if (!parent) {
            return null
        }

        for (const sibling of Array.from(parent.children)) {
            if (sibling === menuItem) {
                continue
            }

            const directLink =
                sibling instanceof HTMLAnchorElement &&
                sibling.matches(VIDEO_LINK_SELECTOR)
                    ? sibling
                    : null
            if (directLink) {
                return directLink.getAttribute('href') ?? directLink.href
            }

            const nestedLink =
                sibling instanceof Element
                    ? sibling.querySelector<HTMLAnchorElement>(
                          VIDEO_LINK_SELECTOR,
                      )
                    : null
            if (nestedLink) {
                return nestedLink.getAttribute('href') ?? nestedLink.href
            }
        }

        return (
            parent
                .querySelector<HTMLAnchorElement>(VIDEO_LINK_SELECTOR)
                ?.getAttribute('href') ??
            parent.querySelector<HTMLAnchorElement>(VIDEO_LINK_SELECTOR)
                ?.href ??
            null
        )
    }

    private resolveVideoUrl(menuItem: HTMLElement): string | null {
        const siblingHref = this.findSiblingVideoHref(menuItem)
        if (siblingHref) {
            return new URL(siblingHref, `https://${TIKTOK_HOSTNAME}`).toString()
        }

        return getTikTokVideoIdFromUrl(window.location.href)
            ? window.location.href
            : null
    }

    private async trackOnboardingSave(videoUrl: string): Promise<void> {
        try {
            await this.deps.bgModules.onboarding.trackAction({
                action: 'save-page',
                url: videoUrl,
            })
        } catch (error) {
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'tiktok-onboarding-save',
                    errorClass: 'yellow',
                },
            })
        }
    }

    private async reportSaveFailure(
        error: unknown,
        source = 'tiktok-context-menu-save',
    ): Promise<void> {
        if (this.isInsufficientCreditsError(error)) {
            await this.deps.getServices().upgradeFlow.requestUpgradeFlow({
                source,
                pricingHeaderTitle: OUT_OF_CREDITS_PRICING_TITLE,
            })
            return
        }

        console.error('Memex: Failed to save TikTok video:', error)

        await this.deps.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: `cs-${source}`,
                errorClass: 'red',
            },
        })
    }

    private isInsufficientCreditsError(
        error: unknown,
    ): error is Error & { errorCode: string } {
        const errorCode =
            error instanceof Error
                ? (error as Error & { errorCode?: unknown }).errorCode
                : undefined

        return (
            error instanceof Error &&
            (errorCode === INSUFFICIENT_CREDITS_ERROR_CODE ||
                errorCode === SAVE_CONTENT_INSUFFICIENT_CREDITS_ERROR_CODE)
        )
    }

    private setMenuItemState(menuItem: HTMLElement, state: TaskState): void {
        const label = menuItem.querySelector<HTMLElement>('.TUXText')
        const iconImage = menuItem.querySelector<HTMLImageElement>(
            '.memex-tiktok-save-icon',
        )
        const spinner = menuItem.querySelector<HTMLElement>(
            '.memex-tiktok-save-spinner',
        )

        if (!label) {
            return
        }

        menuItem.dataset.loadState = state

        if (state === 'running') {
            menuItem.setAttribute('aria-busy', 'true')
            menuItem.setAttribute('aria-disabled', 'true')
            menuItem.style.pointerEvents = 'none'
            if (iconImage) {
                iconImage.style.display = 'none'
            }
            if (spinner) {
                spinner.style.display = 'block'
            }
            label.textContent = LOADING_BUTTON_LABEL
            return
        }

        menuItem.removeAttribute('aria-busy')
        if (iconImage) {
            iconImage.style.display = 'block'
        }
        if (spinner) {
            spinner.style.display = 'none'
        }

        if (state === 'success') {
            menuItem.setAttribute('aria-disabled', 'true')
            menuItem.style.pointerEvents = 'none'
            if (iconImage) {
                iconImage.src = this.checkIconUrl
            }
            label.textContent = SUCCESS_BUTTON_LABEL
            return
        }

        menuItem.removeAttribute('aria-disabled')
        menuItem.style.pointerEvents = ''

        if (state === 'error') {
            if (iconImage) {
                iconImage.src = this.warningIconUrl
            }
            label.textContent = ERROR_BUTTON_LABEL
            return
        }

        if (iconImage) {
            iconImage.src = this.memexLogoUrl
        }
        label.textContent = DEFAULT_BUTTON_LABEL
    }
}

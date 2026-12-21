import type { ContentScriptServicesDeps } from '@/services/content-script/types'
import checkSvgMarkup from '@/files/icons/check.svg?raw'
import memexLogoSolidSvgMarkup from '@/files/icons/memexlogosolid.svg?raw'
import openSvgMarkup from '@/files/icons/open.svg?raw'
import type { EventEmitter } from '@app/common/features/core/events/event-emitter'
import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import { generateUUID } from '@app/common/utils/generate-uuid'
import type { ExtUIEvent } from '@/ui-scripts/types'
import { isLinkedInHost } from './host'

const EMBED_MENU_ITEM_SELECTOR =
    'a[role="menuitem"][href*="/preload/embed-modal/"][href*="targetUrn="]'
const PRIVATE_POST_REPORT_MENU_ITEM_SELECTOR =
    'a[role="menuitem"][href*="/preload/report-in-modal/"]'
const DETAIL_CONTROL_MENU_SELECTOR =
    '.feed-shared-control-menu__content.artdeco-dropdown__content--is-open[aria-hidden="false"][aria-label="Control Menu Options"]'
const SAVE_POST_MENU_ITEM_CLASS = 'memex-linkedin-save-post-menu-item'
const OPEN_POST_MENU_ITEM_CLASS = 'memex-linkedin-open-post-menu-item'
const PRIVATE_POST_MENU_ITEM_CLASS = 'memex-linkedin-private-post-menu-item'
const ADD_TAGS_PILL_CLASS = 'memex-linkedin-add-tags-pill'
const LINKEDIN_MENU_ITEM_ICON_SIZE = '24'
const ADD_TAGS_EVENT_NAMES = [
    'pointerdown',
    'pointerup',
    'mousedown',
    'mouseup',
    'touchstart',
    'touchend',
] as const
const ADD_TAGS_WINDOW_EVENT_NAMES = [
    'pointerdown',
    'pointerup',
    'mousedown',
    'mouseup',
    'touchstart',
    'touchend',
    'click',
    'keydown',
] as const
const SAVE_POST_LABEL = 'Save to Memex'
const OPEN_POST_LABEL = 'Open Post in new Tab'
const SAVING_POST_LABEL = 'Saving...'
const SAVED_POST_LABEL = 'Saved to Memex'
const SAVE_ERROR_LABEL = 'Error saving'
const PRIVATE_POST_LABEL = "Private post - can't be saved to Memex"
const LINKEDIN_POST_URN_PATTERN = /^urn:li:(activity|share|ugcPost):\d+$/i
const LINKEDIN_DETAIL_POST_URN_PATTERN =
    /^urn:li:(activity|share|ugcPost):\d+$/i
const LINKEDIN_POST_SLUG_PATTERN =
    /(?:^|[-/])(activity|share|ugcPost)-(\d+)(?:[-/?#]|$)/i
const LINKEDIN_POST_CONTAINER_SELECTOR =
    'article, .feed-shared-update-v2, .occludable-update'
const LINKEDIN_RESHARED_POST_SELECTOR =
    '[data-test-id="feed-reshare-content"], article[aria-label="Reshared post"], .feed-reshare-content'
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'

export class LinkedInContentScriptLogic {
    private observer: MutationObserver | null = null
    private events?: EventEmitter<ExtUIEvent>
    private readonly pendingSaves = new WeakMap<HTMLElement, string>()
    private addTagsEventController: AbortController | null = null
    private addTagsActivationTimeoutId: number | null = null
    private lastAddTagsActivationAt = 0

    constructor(
        public deps: ContentScriptServicesDeps & {
            services: { logger: LoggerServiceInterface }
        },
    ) {
        this.setup()
    }

    attachEvents(events: EventEmitter<ExtUIEvent>): void {
        this.events = events
    }

    dispose(): void {
        this.deps.document.removeEventListener(
            'DOMContentLoaded',
            this.initializeMenus,
        )
        this.observer?.disconnect()
        this.observer = null
        this.addTagsEventController?.abort()
        this.addTagsEventController = null
        if (this.addTagsActivationTimeoutId != null) {
            this.deps.document.defaultView?.clearTimeout(
                this.addTagsActivationTimeoutId,
            )
            this.addTagsActivationTimeoutId = null
        }
    }

    private setup(): void {
        if (!this.shouldRun()) {
            return
        }
        this.setupAddTagsEventInterception()

        if (this.deps.document.body) {
            this.initializeMenus()
            return
        }

        this.deps.document.addEventListener(
            'DOMContentLoaded',
            this.initializeMenus,
            { once: true },
        )
    }

    private initializeMenus = (): void => {
        this.injectIntoMenus(this.deps.document)
        this.setupMutationObserver()
    }

    private shouldRun(): boolean {
        return isLinkedInHost(this.deps.document.location)
    }

    private setupAddTagsEventInterception(): void {
        const win = this.deps.document.defaultView
        if (this.addTagsEventController || !win) {
            return
        }

        this.addTagsEventController = new AbortController()
        for (const eventName of ADD_TAGS_WINDOW_EVENT_NAMES) {
            win.addEventListener(
                eventName,
                (event) => this.handleAddTagsWindowEvent(event),
                {
                    capture: true,
                    signal: this.addTagsEventController.signal,
                },
            )
        }
    }

    private handleAddTagsWindowEvent(event: Event): void {
        const pill = this.getAddTagsPillFromEvent(event)
        if (!pill) {
            return
        }

        this.stopLinkedInMenuEvent(event)
        if (this.shouldActivateAddTagsPill(event)) {
            this.scheduleAddTagsPillActivation(pill)
        }
    }

    private getAddTagsPillFromEvent(event: Event): HTMLElement | null {
        for (const pathItem of event.composedPath()) {
            if (this.isAddTagsPillElement(pathItem)) {
                return pathItem
            }
        }

        return null
    }

    private isAddTagsPillElement(value: EventTarget): value is HTMLElement {
        const classList = (value as HTMLElement).classList
        return (
            typeof classList?.contains === 'function' &&
            classList.contains(ADD_TAGS_PILL_CLASS)
        )
    }

    private shouldActivateAddTagsPill(event: Event): boolean {
        if (
            event instanceof KeyboardEvent &&
            event.key !== 'Enter' &&
            event.key !== ' '
        ) {
            return false
        }
        if (
            !(
                event.type === 'click' ||
                event.type === 'keydown' ||
                event.type === 'pointerup' ||
                event.type === 'mouseup' ||
                event.type === 'touchend'
            )
        ) {
            return false
        }

        const now = Date.now()
        if (now - this.lastAddTagsActivationAt < 600) {
            return false
        }
        this.lastAddTagsActivationAt = now
        return true
    }

    private scheduleAddTagsPillActivation(pill: HTMLElement): void {
        const win = this.deps.document.defaultView
        if (!win) {
            this.handleAddTagsPillClick(pill)
            return
        }

        if (this.addTagsActivationTimeoutId != null) {
            win.clearTimeout(this.addTagsActivationTimeoutId)
        }

        this.addTagsActivationTimeoutId = win.setTimeout(() => {
            this.addTagsActivationTimeoutId = null
            if (pill.isConnected) {
                this.handleAddTagsPillClick(pill)
            }
        }, 0)
    }

    private setupMutationObserver(): void {
        if (this.observer || !this.deps.document.body) {
            return
        }

        this.observer = new MutationObserver((mutations) => {
            for (const mutation of mutations) {
                if (
                    mutation.type === 'attributes' &&
                    mutation.target instanceof Node
                ) {
                    this.injectIntoMenus(mutation.target)
                }

                mutation.addedNodes.forEach((node) => {
                    this.injectIntoMenus(node)
                })
            }
        })

        this.observer.observe(this.deps.document.body, {
            attributeFilter: ['aria-hidden', 'class'],
            attributes: true,
            childList: true,
            subtree: true,
        })
    }

    private injectIntoMenus(root: ParentNode | Node): void {
        for (const detailMenu of this.getDetailControlMenusFromNode(root)) {
            this.injectIntoDetailControlMenu(detailMenu)
        }

        for (const embedMenuItem of this.getEmbedMenuItemsFromNode(root)) {
            this.injectSavePostMenuItem(embedMenuItem)
        }

        for (const reportMenuItem of this.getPrivatePostReportMenuItemsFromNode(
            root,
        )) {
            this.injectPrivatePostMenuItem(reportMenuItem)
        }
    }

    private getDetailControlMenusFromNode(root: ParentNode | Node): Element[] {
        if (!(root instanceof Element) && root !== this.deps.document) {
            return []
        }

        const menus = new Set<Element>()
        if (
            root instanceof Element &&
            root.matches(DETAIL_CONTROL_MENU_SELECTOR)
        ) {
            menus.add(root)
        }

        if (root instanceof Element) {
            const closestMenu = root.closest(DETAIL_CONTROL_MENU_SELECTOR)
            if (closestMenu) {
                menus.add(closestMenu)
            }
        }

        if ('querySelectorAll' in root) {
            for (const menu of root.querySelectorAll<Element>(
                DETAIL_CONTROL_MENU_SELECTOR,
            )) {
                menus.add(menu)
            }
        }

        return Array.from(menus)
    }

    private injectIntoDetailControlMenu(menu: Element): void {
        const targetUrn = this.getCurrentPostDetailUrn()
        if (!targetUrn) {
            return
        }

        const nativeSaveMenuItem = this.getNativeSaveMenuItem(
            menu,
            '[role="menuitem"], [role="button"]',
        )
        if (!nativeSaveMenuItem) {
            return
        }

        this.injectSavePostMenuItemFromTemplate({
            parent: menu,
            templateMenuItem: nativeSaveMenuItem,
            templateRow: this.getMenuItemRow(nativeSaveMenuItem),
            targetUrn,
            nativeSaveMenuItem,
        })
    }

    private getEmbedMenuItemsFromNode(
        root: ParentNode | Node,
    ): HTMLAnchorElement[] {
        if (!(root instanceof Element) && root !== this.deps.document) {
            return []
        }

        const menuItems: HTMLAnchorElement[] = []

        if (
            root instanceof HTMLAnchorElement &&
            this.getTargetUrnFromEmbedMenuItem(root)
        ) {
            menuItems.push(root)
        }

        if ('querySelectorAll' in root) {
            menuItems.push(
                ...Array.from(
                    root.querySelectorAll<HTMLAnchorElement>(
                        EMBED_MENU_ITEM_SELECTOR,
                    ),
                ).filter((menuItem) =>
                    Boolean(this.getTargetUrnFromEmbedMenuItem(menuItem)),
                ),
            )
        }

        return menuItems
    }

    private injectSavePostMenuItem(embedMenuItem: HTMLAnchorElement): void {
        const targetUrn = this.getTargetUrnFromEmbedMenuItem(embedMenuItem)
        const parent = embedMenuItem.parentElement
        if (!targetUrn || !parent) {
            return
        }

        const nativeSaveMenuItem = this.getNativeSaveMenuItem(parent)
        if (!nativeSaveMenuItem) {
            return
        }

        this.removeInjectedMenuItems(parent, PRIVATE_POST_MENU_ITEM_CLASS)

        const postUrl = this.buildPostUrl(targetUrn)
        const existingMenuItem = parent.querySelector<HTMLAnchorElement>(
            `.${SAVE_POST_MENU_ITEM_CLASS}`,
        )
        if (existingMenuItem) {
            const previousTargetUrn = existingMenuItem.dataset.linkedinPostUrn
            existingMenuItem.href = postUrl
            existingMenuItem.dataset.linkedinPostUrn = targetUrn
            existingMenuItem.dataset.linkedinPostUrl = postUrl
            const quotedPostUrl = this.getQuotedPostUrlForMenuItem(
                embedMenuItem,
                targetUrn,
            )
            if (quotedPostUrl) {
                existingMenuItem.dataset.linkedinQuotedPostUrl = quotedPostUrl
            } else {
                delete existingMenuItem.dataset.linkedinQuotedPostUrl
            }
            if (
                previousTargetUrn !== targetUrn ||
                (existingMenuItem.dataset.loadState !== 'success' &&
                    existingMenuItem.dataset.loadState !== 'running')
            ) {
                this.setMenuItemState(existingMenuItem, 'pristine')
            } else if (existingMenuItem.dataset.loadState === 'success') {
                this.setMenuItemIcon(existingMenuItem, 'check')
            }
            this.setMenuItemAddTagsPill(existingMenuItem, postUrl)
            const openPostMenuItem = this.ensureOpenPostMenuItem(
                parent,
                embedMenuItem,
                postUrl,
                targetUrn,
            )
            this.placeInjectedMenuItems(
                nativeSaveMenuItem,
                existingMenuItem,
                openPostMenuItem,
            )
            return
        }

        const savePostMenuItem = embedMenuItem.cloneNode(
            true,
        ) as HTMLAnchorElement
        savePostMenuItem.classList.add(SAVE_POST_MENU_ITEM_CLASS)
        savePostMenuItem.href = postUrl
        savePostMenuItem.dataset.linkedinPostUrn = targetUrn
        savePostMenuItem.dataset.linkedinPostUrl = postUrl
        const quotedPostUrl = this.getQuotedPostUrlForMenuItem(
            embedMenuItem,
            targetUrn,
        )
        if (quotedPostUrl) {
            savePostMenuItem.dataset.linkedinQuotedPostUrl = quotedPostUrl
        }
        savePostMenuItem.removeAttribute('componentkey')
        savePostMenuItem.removeAttribute('target')
        savePostMenuItem.removeAttribute('rel')
        savePostMenuItem
            .querySelectorAll('[componentkey]')
            .forEach((element) => element.removeAttribute('componentkey'))
        savePostMenuItem
            .querySelectorAll('#embed-small')
            .forEach((element) => element.removeAttribute('id'))
        this.setMenuItemIcon(savePostMenuItem)
        this.setMenuItemState(savePostMenuItem, 'pristine')
        this.setMenuItemAddTagsPill(savePostMenuItem, postUrl)
        savePostMenuItem.addEventListener('click', (event) => {
            event.preventDefault()
            event.stopPropagation()
            void this.handleSaveMenuItemClick(savePostMenuItem)
        })
        savePostMenuItem.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') {
                return
            }

            event.preventDefault()
            event.stopPropagation()
            void this.handleSaveMenuItemClick(savePostMenuItem)
        })

        const openPostMenuItem = this.ensureOpenPostMenuItem(
            parent,
            embedMenuItem,
            postUrl,
            targetUrn,
        )
        this.placeInjectedMenuItems(
            nativeSaveMenuItem,
            savePostMenuItem,
            openPostMenuItem,
        )
    }

    private getPrivatePostReportMenuItemsFromNode(
        root: ParentNode | Node,
    ): HTMLAnchorElement[] {
        if (!(root instanceof Element) && root !== this.deps.document) {
            return []
        }

        const menuItems: HTMLAnchorElement[] = []

        if (
            root instanceof HTMLAnchorElement &&
            this.isPrivatePostReportMenuItem(root)
        ) {
            menuItems.push(root)
        }

        if ('querySelectorAll' in root) {
            menuItems.push(
                ...Array.from(
                    root.querySelectorAll<HTMLAnchorElement>(
                        PRIVATE_POST_REPORT_MENU_ITEM_SELECTOR,
                    ),
                ).filter((menuItem) =>
                    this.isPrivatePostReportMenuItem(menuItem),
                ),
            )
        }

        return menuItems
    }

    private injectPrivatePostMenuItem(reportMenuItem: HTMLAnchorElement): void {
        const parent = reportMenuItem.parentElement
        if (!parent) {
            return
        }

        const nativeSaveMenuItem = this.getNativeSaveMenuItem(parent)
        if (!nativeSaveMenuItem) {
            return
        }

        this.removeInjectedMenuItems(parent, SAVE_POST_MENU_ITEM_CLASS)
        this.removeInjectedMenuItems(parent, OPEN_POST_MENU_ITEM_CLASS)

        const existingMenuItem = parent.querySelector<HTMLElement>(
            `.${PRIVATE_POST_MENU_ITEM_CLASS}`,
        )
        if (existingMenuItem) {
            if (
                this.isMenuItemPlacedAfter(nativeSaveMenuItem, existingMenuItem)
            ) {
                return
            }

            this.placeInjectedMenuItems(
                nativeSaveMenuItem,
                existingMenuItem,
                undefined,
            )
            return
        }

        const privatePostMenuItem = nativeSaveMenuItem.cloneNode(
            true,
        ) as HTMLElement
        privatePostMenuItem.classList.add(PRIVATE_POST_MENU_ITEM_CLASS)
        privatePostMenuItem.removeAttribute('componentkey')
        privatePostMenuItem.removeAttribute('href')
        privatePostMenuItem.removeAttribute('target')
        privatePostMenuItem.removeAttribute('rel')
        privatePostMenuItem.setAttribute('aria-disabled', 'true')
        privatePostMenuItem
            .querySelectorAll('[componentkey]')
            .forEach((element) => element.removeAttribute('componentkey'))
        privatePostMenuItem
            .querySelectorAll('#embed-small')
            .forEach((element) => element.removeAttribute('id'))
        this.setMenuItemIcon(privatePostMenuItem)
        this.setMenuItemLabel(privatePostMenuItem, PRIVATE_POST_LABEL)
        privatePostMenuItem.addEventListener('click', (event) => {
            event.preventDefault()
            event.stopPropagation()
        })
        privatePostMenuItem.addEventListener('keydown', (event) => {
            event.preventDefault()
            event.stopPropagation()
        })

        this.placeInjectedMenuItems(
            nativeSaveMenuItem,
            privatePostMenuItem,
            undefined,
        )
    }

    private injectSavePostMenuItemFromTemplate(params: {
        parent: Element
        templateMenuItem: HTMLElement
        templateRow?: HTMLElement
        targetUrn: string
        nativeSaveMenuItem: HTMLElement
    }): void {
        const postUrl = this.buildPostUrl(params.targetUrn)
        const existingMenuItem = params.parent.querySelector<HTMLElement>(
            `.${SAVE_POST_MENU_ITEM_CLASS}`,
        )
        if (existingMenuItem) {
            const existingRow = this.getMenuItemRow(existingMenuItem)
            const placementAnchor = this.getMenuItemPlacementAnchor(
                params.nativeSaveMenuItem,
            )
            const placementItem = existingRow ?? existingMenuItem
            const isCurrentTarget =
                existingMenuItem.dataset.linkedinPostUrn === params.targetUrn
            if (
                isCurrentTarget &&
                this.isMenuItemPlacedAfter(placementAnchor, placementItem)
            ) {
                return
            }

            if (!isCurrentTarget) {
                this.setMenuItemHref(existingMenuItem, postUrl)
                existingMenuItem.dataset.linkedinPostUrn = params.targetUrn
                existingMenuItem.dataset.linkedinPostUrl = postUrl
                this.setMenuItemState(existingMenuItem, 'pristine')
                this.setMenuItemAddTagsPill(existingMenuItem, postUrl)
            }

            this.placeInjectedMenuItems(
                placementAnchor,
                placementItem,
                undefined,
            )
            return
        }

        const clonedTemplate = (
            params.templateRow ?? params.templateMenuItem
        ).cloneNode(true) as HTMLElement
        const savePostMenuItem =
            this.getMenuItemControl(clonedTemplate) ?? clonedTemplate
        savePostMenuItem.classList.add(SAVE_POST_MENU_ITEM_CLASS)
        this.setMenuItemHref(savePostMenuItem, postUrl)
        savePostMenuItem.dataset.linkedinPostUrn = params.targetUrn
        savePostMenuItem.dataset.linkedinPostUrl = postUrl
        savePostMenuItem.removeAttribute('componentkey')
        savePostMenuItem.removeAttribute('target')
        savePostMenuItem.removeAttribute('rel')
        savePostMenuItem
            .querySelectorAll('[componentkey]')
            .forEach((element) => element.removeAttribute('componentkey'))
        savePostMenuItem
            .querySelectorAll('#embed-small')
            .forEach((element) => element.removeAttribute('id'))
        this.setMenuItemIcon(savePostMenuItem)
        this.setMenuItemState(savePostMenuItem, 'pristine')
        this.setMenuItemAddTagsPill(savePostMenuItem, postUrl)
        savePostMenuItem.addEventListener('click', (event) => {
            event.preventDefault()
            event.stopPropagation()
            void this.handleSaveMenuItemClick(savePostMenuItem)
        })
        savePostMenuItem.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') {
                return
            }

            event.preventDefault()
            event.stopPropagation()
            void this.handleSaveMenuItemClick(savePostMenuItem)
        })

        this.placeInjectedMenuItems(
            this.getMenuItemPlacementAnchor(params.nativeSaveMenuItem),
            clonedTemplate,
            undefined,
        )
    }

    private getMenuItemsContainer(menuItem: HTMLElement): Element | null {
        if (menuItem instanceof HTMLAnchorElement) {
            return menuItem.parentElement
        }

        return menuItem.closest('ul') ?? menuItem.parentElement
    }

    private getMenuItemRow(menuItem: HTMLElement): HTMLElement | undefined {
        const row = menuItem.closest<HTMLElement>(
            '.feed-shared-control-menu__item',
        )
        return row ?? undefined
    }

    private getMenuItemControl(row: HTMLElement): HTMLElement | undefined {
        if (row.matches('[role="menuitem"], [role="button"]')) {
            return row
        }

        return (
            row.querySelector<HTMLElement>(
                '[role="menuitem"], [role="button"]',
            ) ?? undefined
        )
    }

    private getMenuItemPlacementAnchor(menuItem: HTMLElement): HTMLElement {
        return this.getMenuItemRow(menuItem) ?? menuItem
    }

    private isMenuItemPlacedAfter(
        anchor: HTMLElement,
        menuItem: HTMLElement,
    ): boolean {
        return anchor.nextElementSibling === menuItem
    }

    private removeInjectedMenuItems(parent: Element, className: string): void {
        for (const menuItem of parent.querySelectorAll<HTMLElement>(
            `.${className}`,
        )) {
            const menuItemRow = this.getMenuItemRow(menuItem)
            const elementToRemove = menuItemRow ?? menuItem
            elementToRemove.remove()
        }
    }

    private getNativeSaveMenuItem(
        parent: Element,
        selector = '[role="menuitem"]',
    ): HTMLElement | null {
        for (const menuItem of parent.querySelectorAll<HTMLElement>(selector)) {
            if (
                menuItem.classList.contains(SAVE_POST_MENU_ITEM_CLASS) ||
                menuItem.classList.contains(OPEN_POST_MENU_ITEM_CLASS) ||
                menuItem.classList.contains(PRIVATE_POST_MENU_ITEM_CLASS)
            ) {
                continue
            }

            if (this.getMenuItemPrimaryLabel(menuItem) === 'Save') {
                return menuItem
            }
        }

        return null
    }

    private getMenuItemPrimaryLabel(menuItem: Element): string {
        const label = this.getMenuItemLabelElement(menuItem)
        const labelText =
            label?.textContent ??
            menuItem.getAttribute('aria-label') ??
            menuItem.textContent ??
            ''

        return labelText.replace(/\s+/g, ' ').trim()
    }

    private getMenuItemLabelElement(menuItem: Element): HTMLElement | null {
        return (
            Array.from(
                menuItem.querySelectorAll<HTMLElement>(
                    'h5.feed-shared-control-menu__headline, p',
                ),
            ).find((element) => element.textContent?.trim()) ?? null
        )
    }

    private placeInjectedMenuItems(
        nativeSaveMenuItem: HTMLElement,
        savePostMenuItem: HTMLElement,
        openPostMenuItem: HTMLElement | undefined,
    ): void {
        nativeSaveMenuItem.insertAdjacentElement('afterend', savePostMenuItem)
        if (openPostMenuItem) {
            savePostMenuItem.insertAdjacentElement('afterend', openPostMenuItem)
        }
    }

    private shouldAddOpenPostMenuItem(menuItem: HTMLElement): boolean {
        return menuItem instanceof HTMLAnchorElement
    }

    private ensureOpenPostMenuItem(
        parent: Element,
        embedMenuItem: HTMLElement,
        postUrl: string,
        targetUrn: string,
    ): HTMLElement {
        const existingMenuItem = parent.querySelector<HTMLElement>(
            `.${OPEN_POST_MENU_ITEM_CLASS}`,
        )
        if (existingMenuItem) {
            this.updateOpenPostMenuItem(existingMenuItem, postUrl, targetUrn)
            return existingMenuItem
        }

        const openPostMenuItem = embedMenuItem.cloneNode(true) as HTMLElement
        openPostMenuItem.classList.add(OPEN_POST_MENU_ITEM_CLASS)
        openPostMenuItem.removeAttribute('componentkey')
        openPostMenuItem
            .querySelectorAll('[componentkey]')
            .forEach((element) => element.removeAttribute('componentkey'))
        openPostMenuItem
            .querySelectorAll('#embed-small')
            .forEach((element) => element.removeAttribute('id'))
        this.updateOpenPostMenuItem(openPostMenuItem, postUrl, targetUrn)
        openPostMenuItem.addEventListener('click', (event) => {
            event.preventDefault()
            event.stopPropagation()
            this.handleOpenPostMenuItemClick(openPostMenuItem)
        })
        openPostMenuItem.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') {
                return
            }

            event.preventDefault()
            event.stopPropagation()
            this.handleOpenPostMenuItemClick(openPostMenuItem)
        })

        return openPostMenuItem
    }

    private updateOpenPostMenuItem(
        menuItem: HTMLElement,
        postUrl: string,
        targetUrn: string,
    ): void {
        this.setMenuItemHref(menuItem, postUrl)
        if (menuItem instanceof HTMLAnchorElement) {
            menuItem.target = '_blank'
            menuItem.rel = 'noopener noreferrer'
        }
        menuItem.dataset.linkedinPostUrn = targetUrn
        menuItem.dataset.linkedinPostUrl = postUrl
        this.setOpenPostMenuItemIcon(menuItem)
        this.setMenuItemLabel(menuItem, OPEN_POST_LABEL)
    }

    private setMenuItemHref(menuItem: HTMLElement, postUrl: string): void {
        if (menuItem instanceof HTMLAnchorElement) {
            menuItem.href = postUrl
        }
    }

    private setMenuItemAddTagsPill(
        menuItem: HTMLElement,
        postUrl: string,
    ): void {
        const label = this.getMenuItemLabelElement(menuItem)
        const labelContainer = label?.parentElement
        if (!labelContainer) {
            return
        }

        this.styleMenuItemLabelRow(labelContainer, label)
        const existingPill = labelContainer.querySelector<HTMLElement>(
            `.${ADD_TAGS_PILL_CLASS}`,
        )
        if (existingPill) {
            existingPill.dataset.linkedinPostUrl = postUrl
            return
        }

        const pill = this.deps.document.createElement('span')
        pill.className = ADD_TAGS_PILL_CLASS
        pill.textContent = 'Add tags'
        pill.dataset.linkedinPostUrl = postUrl
        pill.setAttribute('role', 'button')
        pill.setAttribute('tabindex', '0')
        pill.setAttribute('aria-label', 'Add tags to saved Memex post')
        this.styleAddTagsPill(pill)
        for (const eventName of ADD_TAGS_EVENT_NAMES) {
            pill.addEventListener(
                eventName,
                (event) => this.stopLinkedInMenuEvent(event),
                { capture: true },
            )
        }
        pill.addEventListener(
            'keydown',
            (event) => {
                if (event.key !== 'Enter' && event.key !== ' ') {
                    return
                }

                this.stopLinkedInMenuEvent(event)
                this.handleAddTagsPillClick(pill)
            },
            { capture: true },
        )

        label.insertAdjacentElement('afterend', pill)
    }

    private styleMenuItemLabelRow(
        labelContainer: HTMLElement,
        label: HTMLElement,
    ): void {
        Object.assign(labelContainer.style, {
            alignItems: 'center',
            columnGap: '8px',
            display: 'flex',
            flexDirection: 'row',
            flexWrap: 'nowrap',
            minWidth: '0',
        })
        Object.assign(label.style, {
            flex: '0 1 auto',
            minWidth: '0',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
        })
    }

    private styleAddTagsPill(pill: HTMLElement): void {
        Object.assign(pill.style, {
            alignItems: 'center',
            boxSizing: 'border-box',
            cursor: 'pointer',
            display: 'inline-flex',
            height: '22px',
            marginLeft: '0',
            padding: '2px 8px',
            position: 'relative',
            whiteSpace: 'nowrap',
            zIndex: '1',
        })
    }

    private stopLinkedInMenuEvent(event: Event): void {
        event.preventDefault()
        event.stopPropagation()
        event.stopImmediatePropagation()
    }

    private handleAddTagsPillClick(pill: HTMLElement): void {
        const postUrl = pill.dataset.linkedinPostUrl
        if (!postUrl) {
            this.deps.services.logger.error(
                'Memex: Could not find LinkedIn post URL to tag',
            )
            return
        }

        if (!this.events) {
            this.deps.services.logger.error(
                'Memex: Could not open LinkedIn tag picker',
            )
            return
        }

        this.events.emitDetached({
            type: 'linkedinPostTagPickerRequested',
            postUrl,
            targetElement: pill,
        })
    }

    private async handleSaveMenuItemClick(
        menuItem: HTMLElement,
    ): Promise<void> {
        if (
            menuItem.dataset.loadState === 'running' ||
            menuItem.dataset.loadState === 'success'
        ) {
            return
        }

        const postUrl = menuItem.dataset.linkedinPostUrl
        if (!postUrl) {
            this.setMenuItemState(menuItem, 'error')
            this.deps.services.logger.error(
                'Memex: Could not find LinkedIn post URL to save',
            )
            return
        }

        this.setMenuItemState(menuItem, 'running')
        const saveRequest = { id: generateUUID(), url: postUrl }
        this.pendingSaves.set(menuItem, saveRequest.id)
        const isCurrentSave = () =>
            menuItem.dataset.linkedinPostUrl === postUrl &&
            this.pendingSaves.get(menuItem) === saveRequest.id
        this.events?.emitDetached({
            type: 'showSaveNotification',
            notificationType: 'linkedin',
            status: 'saving',
            saveRequest,
        })
        try {
            const quotedPostUrl = menuItem.dataset.linkedinQuotedPostUrl
            const saveData = {
                type: 'linkedin' as const,
                url: postUrl,
                ...(quotedPostUrl ? { quoted_post_url: quotedPostUrl } : {}),
            }
            const entity =
                await this.deps.bgModules.pageInteractions.saveContentEntity({
                    data: saveData,
                    responseMode: 'content',
                    waitForFetch: true,
                    waitForEnrichment: false,
                })
            if (isCurrentSave()) {
                this.setMenuItemState(menuItem, 'success')
            }
            this.events?.emitDetached({
                type: 'showSaveNotification',
                notificationType: 'linkedin',
                status: 'success',
                saveRequest: { ...saveRequest, entity },
            })
            this.events?.emitDetached({
                type: 'onboarding_completeSubsteps',
                substepIds: ['save-content-linkedin'],
            })
        } catch (error) {
            if (isCurrentSave()) {
                this.setMenuItemState(menuItem, 'error')
            }
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'linkedin:save-post',
                    errorClass: 'red',
                },
            })
            this.events?.emitDetached({
                type: 'showSaveNotification',
                notificationType: 'linkedin',
                status: 'error',
                saveRequest,
            })
            this.deps.services.logger.error(
                'Memex: Failed to save LinkedIn post',
                {
                    error,
                },
            )
        } finally {
            if (this.pendingSaves.get(menuItem) === saveRequest.id) {
                this.pendingSaves.delete(menuItem)
            }
        }
    }

    private handleOpenPostMenuItemClick(menuItem: HTMLElement): void {
        const postUrl = menuItem.dataset.linkedinPostUrl
        if (!postUrl) {
            this.deps.services.logger.error(
                'Memex: Could not find LinkedIn post URL to open',
            )
            return
        }

        const win = this.deps.document.defaultView
        if (!win) {
            this.deps.services.logger.error(
                'Memex: Could not open LinkedIn post',
            )
            return
        }

        win.open(postUrl, '_blank', 'noopener,noreferrer')
    }

    private setMenuItemIcon(
        menuItem: HTMLElement,
        icon: 'memex' | 'check' = 'memex',
    ): void {
        const copiedIconHost = this.getCopiedIconHost(menuItem)
        if (!copiedIconHost) {
            return
        }

        const copiedIcon = this.ensureSvgIconHost(copiedIconHost)
        copiedIcon.setAttribute('aria-hidden', 'true')
        if (icon === 'check') {
            this.replaceCopiedSvgWithCheckIcon(copiedIcon)
            return
        }

        this.replaceCopiedSvgWithMemexLogo(copiedIcon)
    }

    private setOpenPostMenuItemIcon(menuItem: HTMLElement): void {
        const copiedIconHost = this.getCopiedIconHost(menuItem)
        if (!copiedIconHost) {
            return
        }

        const copiedIcon = this.ensureSvgIconHost(copiedIconHost)
        copiedIcon.setAttribute('aria-hidden', 'true')
        this.replaceCopiedSvgWithOpenIcon(copiedIcon)
    }

    private getCopiedIconHost(menuItem: HTMLElement): Element | null {
        const copiedSvg = menuItem.querySelector<SVGSVGElement>('svg')
        if (copiedSvg) {
            return copiedSvg
        }

        const label = this.getMenuItemLabelElement(menuItem)
        const labelContainer = label?.parentElement
        if (labelContainer?.previousElementSibling) {
            return labelContainer.previousElementSibling
        }

        return menuItem.querySelector(
            '[aria-hidden="true"], [data-supported-dps], [data-token-id]',
        )
    }

    private ensureSvgIconHost(iconHost: Element): SVGSVGElement {
        if (iconHost instanceof SVGSVGElement) {
            this.stabilizeMenuItemIconHost(iconHost)
            return iconHost
        }

        const svg = this.deps.document.createElementNS(
            SVG_NAMESPACE,
            'svg',
        ) as SVGSVGElement

        Array.from(iconHost.attributes).forEach((attribute) => {
            if (attribute.name === 'id') {
                return
            }

            svg.setAttribute(attribute.name, attribute.value)
        })
        if (!svg.getAttribute('width')) {
            svg.setAttribute('width', '16')
        }
        if (!svg.getAttribute('height')) {
            svg.setAttribute('height', '16')
        }
        this.stabilizeMenuItemIconHost(svg)

        iconHost.replaceWith(svg)
        return svg
    }

    private stabilizeMenuItemIconHost(svg: SVGSVGElement): void {
        const width = LINKEDIN_MENU_ITEM_ICON_SIZE
        const height = LINKEDIN_MENU_ITEM_ICON_SIZE

        svg.setAttribute('width', width)
        svg.setAttribute('height', height)
        svg.setAttribute('data-supported-dps', `${width}x${height}`)
        svg.style.display = 'block'
        svg.style.width = this.toCssLength(width)
        svg.style.height = this.toCssLength(height)
        svg.style.flex = `0 0 ${this.toCssLength(width)}`
        svg.style.minWidth = this.toCssLength(width)
    }

    private toCssLength(value: string): string {
        return /^\d+(\.\d+)?$/.test(value) ? `${value}px` : value
    }

    private replaceCopiedSvgWithMemexLogo(copiedIcon: SVGSVGElement): void {
        const logoSvg = this.getMemexLogoSvg()
        if (!logoSvg) {
            return
        }

        const viewBox = logoSvg.getAttribute('viewBox')
        if (viewBox) {
            copiedIcon.setAttribute('viewBox', viewBox)
        }

        copiedIcon.replaceChildren(
            ...Array.from(logoSvg.childNodes, (node) =>
                this.deps.document.importNode(node, true),
            ),
        )
        this.setSvgToCurrentColor(copiedIcon)
    }

    private getMemexLogoSvg(): SVGSVGElement | undefined {
        const logoDocument = new DOMParser().parseFromString(
            memexLogoSolidSvgMarkup,
            'image/svg+xml',
        )
        if (logoDocument.querySelector('parsererror')) {
            this.deps.services.logger.error(
                'Memex: Could not parse LinkedIn menu logo SVG',
            )
            return undefined
        }

        return logoDocument.querySelector<SVGSVGElement>('svg') ?? undefined
    }

    private replaceCopiedSvgWithCheckIcon(copiedIcon: SVGSVGElement): void {
        const checkSvg = this.getCheckSvg()
        if (!checkSvg) {
            return
        }

        const viewBox = checkSvg.getAttribute('viewBox')
        if (viewBox) {
            copiedIcon.setAttribute('viewBox', viewBox)
        }

        copiedIcon.replaceChildren(
            ...Array.from(checkSvg.childNodes, (node) =>
                this.deps.document.importNode(node, true),
            ),
        )
        this.setSvgToCurrentColor(copiedIcon)
    }

    private getCheckSvg(): SVGSVGElement | undefined {
        const checkDocument = new DOMParser().parseFromString(
            checkSvgMarkup,
            'image/svg+xml',
        )
        if (checkDocument.querySelector('parsererror')) {
            this.deps.services.logger.error(
                'Memex: Could not parse LinkedIn check SVG',
            )
            return undefined
        }

        return checkDocument.querySelector<SVGSVGElement>('svg') ?? undefined
    }

    private replaceCopiedSvgWithOpenIcon(copiedIcon: SVGSVGElement): void {
        const openSvg = this.getOpenPostSvg()
        if (!openSvg) {
            return
        }

        const viewBox = openSvg.getAttribute('viewBox')
        if (viewBox) {
            copiedIcon.setAttribute('viewBox', viewBox)
        }

        copiedIcon.replaceChildren(
            ...Array.from(openSvg.childNodes, (node) =>
                this.deps.document.importNode(node, true),
            ),
        )
        this.setSvgToCurrentColor(copiedIcon)
    }

    private getOpenPostSvg(): SVGSVGElement | undefined {
        const openDocument = new DOMParser().parseFromString(
            openSvgMarkup,
            'image/svg+xml',
        )
        if (openDocument.querySelector('parsererror')) {
            this.deps.services.logger.error(
                'Memex: Could not parse LinkedIn open post SVG',
            )
            return undefined
        }

        return openDocument.querySelector<SVGSVGElement>('svg') ?? undefined
    }

    private setSvgToCurrentColor(svg: SVGSVGElement): void {
        svg.setAttribute('fill', 'currentColor')
        svg.querySelectorAll<SVGElement>('[fill]').forEach((element) => {
            if (element.getAttribute('fill')?.toLowerCase() !== 'none') {
                element.setAttribute('fill', 'currentColor')
            }
        })
        svg.querySelectorAll<SVGElement>('[stroke]').forEach((element) => {
            if (element.getAttribute('stroke')?.toLowerCase() !== 'none') {
                element.setAttribute('stroke', 'currentColor')
            }
        })
    }

    private getTargetUrnFromEmbedMenuItem(
        menuItem: HTMLElement,
    ): string | undefined {
        if (menuItem instanceof HTMLAnchorElement) {
            const href = menuItem.getAttribute('href') ?? menuItem.href
            try {
                const url = new URL(href, this.deps.document.location.origin)
                const targetUrn = url.searchParams.get('targetUrn')
                if (!targetUrn || !LINKEDIN_POST_URN_PATTERN.test(targetUrn)) {
                    return undefined
                }

                return targetUrn
            } catch {
                return undefined
            }
        }

        return undefined
    }

    private isPrivatePostReportMenuItem(menuItem: HTMLAnchorElement): boolean {
        if (menuItem.closest(DETAIL_CONTROL_MENU_SELECTOR)) {
            return false
        }

        const parent = menuItem.parentElement
        if (parent && this.getEmbedMenuItemsFromNode(parent).length > 0) {
            return false
        }

        const href = menuItem.getAttribute('href') ?? menuItem.href
        try {
            const url = new URL(href, this.deps.document.location.origin)
            return url.searchParams.get('contentSource') === 'GROUPS_POST'
        } catch {
            return false
        }
    }

    private buildPostUrl(targetUrn: string): string {
        return `https://www.linkedin.com/feed/update/${targetUrn}/`
    }

    private getCurrentPostDetailUrn(): string | undefined {
        return this.getPostUrnFromHref(this.deps.document.location.href)
    }

    private getQuotedPostUrlForMenuItem(
        menuItem: HTMLElement,
        targetUrn: string,
    ): string | undefined {
        const root = this.getPostSearchRoot(menuItem, targetUrn)
        if (!root || !('querySelectorAll' in root)) {
            return undefined
        }

        const resharedPostUrl = this.getResharedPostUrl(root, targetUrn)
        if (resharedPostUrl) {
            return resharedPostUrl
        }

        const targetPostUrl = this.buildPostUrl(targetUrn)
        for (const selector of [
            'a.update-components-mini-update-v2__link-to-details-page[href*="/feed/update/urn:li:"]',
            'a[href*="/feed/update/urn:li:"]',
        ]) {
            for (const link of root.querySelectorAll<HTMLAnchorElement>(
                selector,
            )) {
                const quotedUrn = this.getPostUrnFromHref(
                    link.getAttribute('href') ?? link.href,
                )
                if (!quotedUrn || quotedUrn === targetUrn) {
                    continue
                }

                const quotedPostUrl = this.buildPostUrl(quotedUrn)
                if (quotedPostUrl === targetPostUrl) {
                    continue
                }

                return quotedPostUrl
            }
        }

        return undefined
    }

    private getPostSearchRoot(
        menuItem: HTMLElement,
        targetUrn: string,
    ): ParentNode | null {
        const closestPost = menuItem.closest(LINKEDIN_POST_CONTAINER_SELECTOR)
        if (closestPost) {
            return closestPost
        }

        for (const candidate of this.deps.document.querySelectorAll<Element>(
            LINKEDIN_POST_CONTAINER_SELECTOR,
        )) {
            if (candidate.outerHTML.includes(targetUrn)) {
                return candidate
            }
        }

        return null
    }

    private getResharedPostUrl(
        root: ParentNode,
        targetUrn: string,
    ): string | undefined {
        if (!('querySelectorAll' in root)) {
            return undefined
        }

        for (const element of root.querySelectorAll<HTMLElement>(
            LINKEDIN_RESHARED_POST_SELECTOR,
        )) {
            for (const attributeName of [
                'data-attributed-urn',
                'data-activity-urn',
            ]) {
                const quotedUrn = this.getPostUrnFromValue(
                    element.getAttribute(attributeName),
                )
                if (!quotedUrn || quotedUrn === targetUrn) {
                    continue
                }

                return this.buildPostUrl(quotedUrn)
            }
        }

        return undefined
    }

    private getPostUrnFromHref(href: string): string | undefined {
        try {
            const url = new URL(href, this.deps.document.location.origin)
            return this.getPostUrnFromValue(decodeURIComponent(url.pathname))
        } catch {
            return undefined
        }
    }

    private getPostUrnFromValue(
        value: string | null | undefined,
    ): string | undefined {
        const match = value?.match(/urn:li:(activity|share|ugcPost):\d+/i)
        const urn = match?.[0]
        if (urn && LINKEDIN_DETAIL_POST_URN_PATTERN.test(urn)) {
            return urn
        }

        const slugMatch = value?.match(LINKEDIN_POST_SLUG_PATTERN)
        if (!slugMatch?.[1] || !slugMatch[2]) {
            return undefined
        }

        const urnType =
            slugMatch[1].toLowerCase() === 'ugcpost'
                ? 'ugcPost'
                : slugMatch[1].toLowerCase()
        return `urn:li:${urnType}:${slugMatch[2]}`
    }

    private setMenuItemState(
        menuItem: HTMLElement,
        state: 'pristine' | 'running' | 'success' | 'error',
    ): void {
        menuItem.dataset.loadState = state
        menuItem.removeAttribute('aria-busy')
        menuItem.removeAttribute('aria-disabled')
        menuItem.style.pointerEvents = ''

        if (state === 'running') {
            menuItem.setAttribute('aria-busy', 'true')
            this.setMenuItemIcon(menuItem)
            this.setMenuItemLabel(menuItem, SAVING_POST_LABEL)
            return
        }

        if (state === 'success') {
            menuItem.setAttribute('aria-disabled', 'true')
            this.setMenuItemIcon(menuItem, 'check')
            this.setMenuItemLabel(menuItem, SAVED_POST_LABEL)
            return
        }

        if (state === 'error') {
            this.setMenuItemIcon(menuItem)
            this.setMenuItemLabel(menuItem, SAVE_ERROR_LABEL)
            return
        }

        this.setMenuItemIcon(menuItem)
        this.setMenuItemLabel(menuItem, SAVE_POST_LABEL)
    }

    private setMenuItemLabel(menuItem: HTMLElement, labelText: string): void {
        const label = this.getMenuItemLabelElement(menuItem)
        if (label) {
            label.textContent = labelText
            return
        }

        menuItem.textContent = labelText
    }
}

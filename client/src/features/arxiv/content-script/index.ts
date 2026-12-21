import type { ContentScriptServicesDeps } from '@/services/content-script/types'
import { getMemexUrl } from '@/utils/memex-url-utils'
import { buildSharedExternalUrlPath } from '@app/common/features/sharing/shared-link-url'
import { isArxivHost } from './host'

const PDF_BUTTON_SELECTOR = 'a.abs-button.download-pdf[href]'
const SAVE_LIST_ITEM_CLASS = 'memex-arxiv-save-list-item'
const SAVE_BUTTON_CLASS = 'memex-arxiv-save-button'
const VIEWER_LIST_ITEM_CLASS = 'memex-arxiv-viewer-list-item'
const VIEWER_BUTTON_CLASS = 'memex-arxiv-viewer-button'
const LIST_PDF_LINK_SELECTOR = 'dt a[href^="/pdf/"]'
const LIST_MEMEX_LINK_CLASS = 'memex-arxiv-list-viewer-link'
const SAVE_BUTTON_LABEL = 'Save to Memex'
const SAVED_BUTTON_LABEL = 'Saved to Memex'
const SAVE_FAILED_BUTTON_LABEL = 'Save failed. Try again'
const VIEWER_BUTTON_LABEL = 'View in Memex'
const LIST_VIEWER_LINK_LABEL = 'memex'

export class ArxivContentScriptLogic {
    constructor(public deps: ContentScriptServicesDeps) {
        this.setup()
    }

    injectButtons(): void {
        if (!this.shouldRun()) {
            return
        }

        if (window.location.pathname.startsWith('/list')) {
            this.injectListPageViewerLinks()
            return
        }

        this.injectAbsPageButtons()
    }

    private injectAbsPageButtons(): void {
        if (!window.location.pathname.startsWith('/abs')) {
            return
        }

        const pdfButton =
            this.deps.document.querySelector<HTMLAnchorElement>(
                PDF_BUTTON_SELECTOR,
            )
        const pdfListItem = pdfButton?.closest('li')
        if (!pdfButton || !pdfListItem || pdfListItem.parentElement == null) {
            return
        }

        const pdfUrl = new URL(
            pdfButton.getAttribute('href') ?? pdfButton.href,
            window.location.origin,
        ).toString()
        const viewerUrl = this.getViewerUrl(pdfUrl)

        const parentList = pdfListItem.parentElement
        let insertAfter = pdfListItem

        if (!parentList.querySelector(`li.${SAVE_LIST_ITEM_CLASS}`)) {
            const saveListItem = this.clonePdfListItem({
                pdfListItem,
                listItemClass: SAVE_LIST_ITEM_CLASS,
                buttonClass: SAVE_BUTTON_CLASS,
                label: SAVE_BUTTON_LABEL,
                href: pdfUrl,
            })
            if (saveListItem) {
                saveListItem.button.addEventListener('click', (event) => {
                    event.preventDefault()
                    void this.savePdfUrl({
                        pdfUrl,
                        button: saveListItem.button,
                    })
                })
                insertAfter.insertAdjacentElement(
                    'afterend',
                    saveListItem.listItem,
                )
                insertAfter = saveListItem.listItem
            }
        }

        if (!parentList.querySelector(`li.${VIEWER_LIST_ITEM_CLASS}`)) {
            const viewerListItem = this.clonePdfListItem({
                pdfListItem,
                listItemClass: VIEWER_LIST_ITEM_CLASS,
                buttonClass: VIEWER_BUTTON_CLASS,
                label: VIEWER_BUTTON_LABEL,
                href: viewerUrl,
            })
            if (viewerListItem) {
                viewerListItem.button.addEventListener('click', (event) => {
                    event.preventDefault()
                    void this.deps.bgModules.webExtension.openTab({
                        url: viewerUrl,
                    })
                })
                insertAfter.insertAdjacentElement(
                    'afterend',
                    viewerListItem.listItem,
                )
            }
        }
    }

    private injectListPageViewerLinks(): void {
        for (const pdfLink of this.deps.document.querySelectorAll<HTMLAnchorElement>(
            LIST_PDF_LINK_SELECTOR,
        )) {
            const listItem = pdfLink.closest('dt')
            if (
                !listItem ||
                listItem.querySelector(`.${LIST_MEMEX_LINK_CLASS}`)
            ) {
                continue
            }

            const pdfUrl = new URL(
                pdfLink.getAttribute('href') ?? pdfLink.href,
                window.location.origin,
            ).toString()
            const viewerUrl = this.getViewerUrl(pdfUrl)
            const memexLink = this.deps.document.createElement('a')
            memexLink.className = LIST_MEMEX_LINK_CLASS
            memexLink.href = viewerUrl
            memexLink.textContent = LIST_VIEWER_LINK_LABEL
            memexLink.title = 'View in Memex'
            memexLink.addEventListener('click', (event) => {
                event.preventDefault()
                void this.deps.bgModules.webExtension.openTab({
                    url: viewerUrl,
                })
            })

            const insertionTarget = this.getListViewerInsertionTarget({
                listItem,
                pdfLink,
            })
            insertionTarget.after(
                this.deps.document.createTextNode(', '),
                memexLink,
            )
        }
    }

    private setup(): void {
        if (!this.shouldRun()) {
            return
        }

        if (this.deps.document.readyState === 'loading') {
            this.deps.document.addEventListener(
                'DOMContentLoaded',
                () => this.injectButtons(),
                { once: true },
            )
            return
        }

        this.injectButtons()
    }

    private clonePdfListItem(params: {
        pdfListItem: HTMLLIElement
        listItemClass: string
        buttonClass: string
        label: string
        href: string
    }): { listItem: HTMLLIElement; button: HTMLAnchorElement } | null {
        const listItem = params.pdfListItem.cloneNode(true) as HTMLLIElement
        const button =
            listItem.querySelector<HTMLAnchorElement>(PDF_BUTTON_SELECTOR) ??
            listItem.querySelector<HTMLAnchorElement>('a[href]')
        if (!button) {
            return null
        }

        listItem.classList.add(params.listItemClass)
        button.classList.add(params.buttonClass)
        button.textContent = params.label
        button.href = params.href
        button.removeAttribute('accesskey')

        return { listItem, button }
    }

    private getListViewerInsertionTarget(params: {
        listItem: HTMLElement
        pdfLink: HTMLAnchorElement
    }): HTMLAnchorElement {
        const arxivId = params.pdfLink.id.replace(/^pdf-/, '')
        const otherFormatLink = Array.from(
            params.listItem.querySelectorAll<HTMLAnchorElement>(
                'a[href^="/format/"]',
            ),
        ).find((link) => link.getAttribute('href') === `/format/${arxivId}`)

        return otherFormatLink ?? params.pdfLink
    }

    private getViewerUrl(pdfUrl: string): string {
        return getMemexUrl(
            buildSharedExternalUrlPath({ url: pdfUrl, mode: 'notes' }),
        )
    }

    private shouldRun(): boolean {
        return (
            isArxivHost(window.location) &&
            (window.location.pathname.startsWith('/abs') ||
                window.location.pathname.startsWith('/list'))
        )
    }

    private async savePdfUrl({
        pdfUrl,
        button,
    }: {
        pdfUrl: string
        button: HTMLAnchorElement
    }): Promise<void> {
        if (button.getAttribute('aria-busy') === 'true') {
            return
        }
        button.setAttribute('aria-busy', 'true')
        button.textContent = SAVED_BUTTON_LABEL
        try {
            await this.deps.bgModules.pageInteractions.saveContentEntity({
                data: {
                    url: pdfUrl,
                },
            })
        } catch (error) {
            button.textContent = SAVE_FAILED_BUTTON_LABEL
            this.deps
                .getServices()
                .logger.error('Memex: Failed to save arXiv PDF', { error })
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'arxiv-save-pdf',
                    errorClass: 'yellow',
                },
            })
        } finally {
            button.removeAttribute('aria-busy')
        }
    }
}

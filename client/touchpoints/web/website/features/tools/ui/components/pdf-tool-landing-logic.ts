import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { getPreservedMobileViewerSearch } from '@/utils/open-in-viewer'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import { buildSharedReadPath } from '@app/common/features/sharing/shared-link-url'
import { isNativeTouchPresentation } from '@/features/ui-environment/host-environment'
import { normalizeWebsiteToolUrl } from './website-tool-landing-logic'

const PDF_MIME_TYPE = 'application/pdf'

export function getPdfToolFileError(file: File | null): string | null {
    if (!file) {
        return 'Choose a PDF file.'
    }
    const hasPdfMimeType = file.type === PDF_MIME_TYPE
    const hasPdfExtension = file.name.toLowerCase().endsWith('.pdf')
    return hasPdfMimeType || hasPdfExtension
        ? null
        : 'Choose a PDF file to annotate.'
}

export function buildPdfToolViewerUrl(input: {
    contentId: string
    search?: string
    window?: Window
}): string {
    const preservedSearch = getPreservedMobileViewerSearch(input.search ?? '')
    const params = new URLSearchParams(preservedSearch)
    params.set('contentId', input.contentId)

    const windowObject =
        input.window ?? (typeof window === 'undefined' ? undefined : window)
    if (windowObject && isNativeTouchPresentation(windowObject)) {
        params.set('mobileViewer', '1')
        return `/dashboard?${params.toString().replace(/\+/g, '%20')}`
    }

    params.delete('contentId')
    const queryString = params.toString().replace(/\+/g, '%20')
    const readPath = buildSharedReadPath({ contentId: input.contentId })
    return `${readPath}${queryString ? `?${queryString}` : ''}`
}

function getEntityId(entity: ContentEntity): string {
    if (!entity.id) {
        throw new Error('Imported PDF is missing a content ID')
    }
    return entity.id
}

export interface PdfToolLandingLogicDependencies {
    autoOpen?: boolean
    window: Window
}

export interface PdfToolLandingLogicState {
    importError: string | null
    isAutoOpening: boolean
    importState: TaskState
    url: string
}

export class PdfToolLandingLogic extends Logic<
    { initialInputs: PdfToolLandingLogicDependencies },
    PdfToolLandingLogicState
> {
    private redirectedContentId: string | null = null

    constructor(deps: { initialInputs: PdfToolLandingLogicDependencies }) {
        const props = deps.initialInputs
        super({
            deps,

            initialState: {
                importError: null,
                isAutoOpening:
                    props.autoOpen === true &&
                    typeof props.window !== 'undefined' &&
                    new URLSearchParams(props.window.location.search).has(
                        'openUrl',
                    ),
                importState: 'pristine',
                url: '',
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        if (!this.currentInputs.autoOpen) {
            return
        }

        const currentUrl = new URL(this.currentInputs.window.location.href)
        const openUrl = normalizeWebsiteToolUrl(
            currentUrl.searchParams.get('openUrl') ?? '',
        )
        if (!openUrl) {
            this.setState({ isAutoOpening: false })
            return
        }

        currentUrl.searchParams.delete('openUrl')
        this.currentInputs.window.history.replaceState(
            this.currentInputs.window.history.state,
            '',
            `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`,
        )
        this.setState({ url: openUrl })
        void this.importPdf({ url: openUrl })
    }

    importPdfFile = (file: File | null): void => {
        const error = getPdfToolFileError(file)
        if (error || !file) {
            this.setState({ importError: error })
            return
        }
        void this.importPdf({ localFile: file })
    }

    setUrl = (url: string): void => {
        this.setState({
            url,
            ...(this.state.importError ? { importError: null } : {}),
        })
    }

    submitUrl = (): void => {
        const normalizedUrl = normalizeWebsiteToolUrl(this.state.url)
        if (!normalizedUrl) {
            this.setState({ importError: 'Paste a valid public PDF URL.' })
            return
        }
        void this.importPdf({ url: normalizedUrl })
    }

    private async importPdf(params: {
        localFile?: File
        url?: string
    }): Promise<void> {
        await this.executeTask('import', async () => {
            try {
                const { setupWebPlatformContext } =
                    await import('../../../../../web-platform-setup')
                const context = await setupWebPlatformContext({
                    disableExtensionAuthSync: true,
                })
                await context.bgModules.auth.ensureAnonymousUser()
                if (params.url) {
                    const { importUrlToLibrary } =
                        await import('@/features/content-viewer/import-url-to-library')
                    const { libraryEntryId } = await importUrlToLibrary({
                        url: params.url,
                        pageInteractions: context.bgModules.pageInteractions,
                        forcePdf: true,
                    })
                    if (!this.signal.aborted)
                        this.openImportedPdf(libraryEntryId)
                    return
                }

                const { importPdfToLibrary } =
                    await import('@/features/content-viewer/backends/pdf/import')
                const importedEntity = await importPdfToLibrary({
                    ...params,
                    pageInteractions: context.bgModules.pageInteractions,
                })
                if (!this.signal.aborted)
                    this.openImportedPdf(getEntityId(importedEntity))
            } catch (error) {
                console.error('Failed to import PDF tool file', error)
                this.setState({ isAutoOpening: false })
                throw new Error(
                    error instanceof Error
                        ? error.message
                        : 'Failed to open this PDF.',
                )
            }
        })
    }

    private openImportedPdf(contentId: string): void {
        if (this.redirectedContentId === contentId) {
            return
        }
        this.redirectedContentId = contentId
        this.currentInputs.window.location.href = buildPdfToolViewerUrl({
            contentId,
            search: this.currentInputs.window.location.search,
            window: this.currentInputs.window,
        })
    }
}

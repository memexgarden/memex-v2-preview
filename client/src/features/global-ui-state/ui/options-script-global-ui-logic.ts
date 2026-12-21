import { getUIFrontendRuntime } from '@/ui-scripts/frontend-app-runtime'
import type { HighlightUserBubbleContext } from '@/features/annotations/ui/highlight-user-bubbles'
import { createAppUICapabilities } from '@/ui-scripts/app-ui-capabilities'
import { isEmulator } from '@/utils/env'
import type { OptionsScriptEvent } from '@/options-script/events'
import type { OptionsScriptRemoteInterface } from '@/options-script/types'
import type { SaveContentUnsavedReference } from '@app/common/features/page-interactions/cloud-functions/types'
import type {
    ContentEntity,
    PdfContentEntity,
} from '@app/common/features/page-interactions/types'
import {
    BaseGlobalUILogic,
    getBaseGlobalUIInitialState,
    type ExtUIProps,
    resolveCurrentContentEntity,
    type CachedContentEntity,
    type ExtGlobalUIState,
    type ExtUIDependencies,
    type ExtUIPlugins,
} from './base-logic'
import { savePdfUrlToLibrary } from '@/utils/save-pdf-url'
import { ContentViewerFilesStorage } from '@/features/content-viewer/storage'

export interface OptionsScriptGlobalUIState extends ExtGlobalUIState {}

export interface OptionsScriptPlugins extends ExtUIPlugins {}

export interface Dependencies extends ExtUIDependencies {
    disposeDemoContext?: () => Promise<void>
}

export interface Props extends ExtUIProps {
    closeTab: () => void
}

type PdfUnsavedReferenceProvider =
    | SaveContentUnsavedReference
    | (() => Promise<SaveContentUnsavedReference | undefined>)
    | undefined

export class OptionsScriptGlobalUILogic extends BaseGlobalUILogic<
    Dependencies,
    OptionsScriptGlobalUIState,
    OptionsScriptEvent,
    OptionsScriptRemoteInterface,
    OptionsScriptPlugins,
    Props
> {
    protected getHighlightUserBubbleContext(): HighlightUserBubbleContext {
        return {
            app: getUIFrontendRuntime(this.deps).app,
            services: this.deps.services,
            bgModules: this.deps.bgModules,
            events: this.events,
            globalLogic: this,
            globalState: this.state,
            uiCapabilities: createAppUICapabilities(),
        }
    }

    readonly contentViewerFilesStorage = new ContentViewerFilesStorage({
        logger: this.deps.services.logger,
    })
    private currentPdfUnsavedReferenceProvider: PdfUnsavedReferenceProvider

    constructor(deps: Dependencies & { initialInputs: Props }) {
        const baseState = getBaseGlobalUIInitialState(deps.initialInputs)
        super({
            deps,
            initialState: { ...baseState },
        })
    }

    protected async onCleanup() {
        await this.deps.disposeDemoContext?.()
        this.currentPdfUnsavedReferenceProvider = undefined
        await super.onCleanup()
    }

    private async getCurrentPdfUnsavedReference(
        targetContentId: string,
    ): Promise<SaveContentUnsavedReference | undefined> {
        const reference =
            typeof this.currentPdfUnsavedReferenceProvider === 'function'
                ? await this.currentPdfUnsavedReferenceProvider()
                : this.currentPdfUnsavedReferenceProvider

        return reference?.clientReferenceId === targetContentId
            ? reference
            : undefined
    }

    private async saveUnsavedPdfCurrentPage(params: {
        currentContentEntity: CachedContentEntity
        sourceUrl: string
    }): Promise<ContentEntity> {
        const unsavedReference = await this.getCurrentPdfUnsavedReference(
            params.currentContentEntity.id,
        )

        if (unsavedReference) {
            const pdfEntity =
                unsavedReference.entity as Partial<PdfContentEntity>
            return this.deps.bgModules.pageInteractions.saveContentEntity({
                data: {
                    ...pdfEntity,
                    type: 'pdf',
                    url: pdfEntity.url ?? params.sourceUrl,
                    source_urls:
                        pdfEntity.source_urls ??
                        (params.sourceUrl ? [params.sourceUrl] : undefined),
                },
                ...(unsavedReference.pdfSource
                    ? { pdfSource: unsavedReference.pdfSource }
                    : {}),
            })
        }

        return savePdfUrlToLibrary({
            url: params.sourceUrl,
            pageInteractions: this.deps.bgModules.pageInteractions,
        })
    }

    private applySavedPdfCurrentPageEntity(params: {
        previousEntity: CachedContentEntity
        savedEntity: ContentEntity
    }): void {
        const contentEntities = { ...this.state.contentEntities }
        if (params.previousEntity.id !== params.savedEntity.id) {
            delete contentEntities[params.previousEntity.id]
        }

        contentEntities[params.savedEntity.id] = {
            ...params.savedEntity,
            unsaved: false,
        }

        this.currentPdfUnsavedReferenceProvider = undefined
        this.addContentEntitiesToCache([params.savedEntity])
        this.setState({
            contentEntities,
            currentContentEntity: params.savedEntity.id,
            pageReadyForStorageOps: true,
        })
    }

    saveCurrentPage = async () => {
        const currentContentEntity = resolveCurrentContentEntity(this.state)
        if (!currentContentEntity) {
            return
        }

        if (
            currentContentEntity.type !== 'pdf' ||
            currentContentEntity.unsaved !== true
        ) {
            return
        }

        const sourceUrl = currentContentEntity.url?.trim()
        if (!sourceUrl) {
            throw new Error('PDF URL is required to save this document')
        }

        this.setState({
            contentEntities: {
                ...this.state.contentEntities,
                [currentContentEntity.id]: {
                    ...currentContentEntity,
                    unsaved: false,
                },
            },
        })

        try {
            const savedEntity = await this.withTabBlocking(() =>
                this.saveUnsavedPdfCurrentPage({
                    currentContentEntity,
                    sourceUrl,
                }),
            )

            this.applySavedPdfCurrentPageEntity({
                previousEntity: currentContentEntity,
                savedEntity,
            })
        } catch (error) {
            if (this.state.currentContentEntity === currentContentEntity.id) {
                this.setState({
                    contentEntities: {
                        ...this.state.contentEntities,
                        [currentContentEntity.id]: {
                            ...currentContentEntity,
                            unsaved: true,
                        },
                    },
                })
            }
            throw error
        }
    }

    setCurrentPdfUnsavedReference(
        reference: PdfUnsavedReferenceProvider,
    ): void {
        this.currentPdfUnsavedReferenceProvider = reference
    }

    protected async buildSourceContentUnsavedReferenceForNoteSave(
        targetContentId: string,
    ): Promise<SaveContentUnsavedReference | undefined> {
        const currentContentEntity = resolveCurrentContentEntity(this.state)
        if (
            this.state.currentContentEntity !== targetContentId ||
            !currentContentEntity ||
            (currentContentEntity.unsaved !== true &&
                !this.hasInFlightSourceContentSave(targetContentId))
        ) {
            return undefined
        }

        if (currentContentEntity.type === 'pdf') {
            return (
                (await this.getCurrentPdfUnsavedReference(targetContentId)) ??
                super.buildSourceContentUnsavedReferenceForNoteSave(
                    targetContentId,
                )
            )
        }

        return super.buildSourceContentUnsavedReferenceForNoteSave(
            targetContentId,
        )
    }

    protected clearSourceContentUnsavedReferenceForNoteSave(
        _targetContentId: string,
    ): void {
        this.currentPdfUnsavedReferenceProvider = undefined
    }

    remoteInterface: OptionsScriptRemoteInterface = {
        events: this.events,
        auth: {
            handleOAuthSuccess: async (params: {
                newUserLandingUrl: string | null
            }) => {
                if (
                    params.newUserLandingUrl != null &&
                    !isEmulator(this.deps.services.runtimeConfig)
                ) {
                    window.location.href = params.newUserLandingUrl
                } else {
                    this.currentInputs.closeTab()
                }
            },
            handleOAuthError: async (providerId, error) => {
                // TODO: Do something. e.g., display an error message to the user.
            },
        },
    }
}

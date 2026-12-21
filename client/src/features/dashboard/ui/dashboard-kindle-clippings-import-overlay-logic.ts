import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type {
    KindleClippingsToolModule,
    KindleDashboardImportModule,
} from '@/ui-scripts/ui-capabilities'
import type { KindleClippingsToolLandingLogic } from '@/features/kindle-clippings/ui/kindle-clippings-tool-landing-logic'

interface DashboardKindleClippingsImportOverlayLogicDependencies {
    sourceText: string
    manualImportStartedAt: number
    previousManualImportStartedAt: number | null
    uiContext: ExtUIContextType
    onClose: () => void
    tool: KindleClippingsToolModule
    landingLogic: KindleClippingsToolLandingLogic
    landingState: KindleClippingsToolLandingLogic['state']
}

interface DashboardKindleClippingsImportOverlayLogicState {
    processState: TaskState
    processError: string | null
    saveState: TaskState
    saveError: string | null
}

export class DashboardKindleClippingsImportOverlayLogic extends Logic<
    { initialInputs: DashboardKindleClippingsImportOverlayLogicDependencies },
    DashboardKindleClippingsImportOverlayLogicState
> {
    private didProcess = false

    constructor(deps: {
        initialInputs: DashboardKindleClippingsImportOverlayLogicDependencies
    }) {
        super({
            deps,

            initialState: {
                processState: 'pristine',
                processError: null,
                saveState: 'pristine',
                saveError: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        if (this.didProcess) {
            return
        }
        this.didProcess = true
        this.currentInputs.landingLogic.onEnrichChange(true)
        if (this.currentInputs.previousManualImportStartedAt != null) {
            this.currentInputs.landingLogic.setDateFilterFromTimestamp(
                this.currentInputs.previousManualImportStartedAt + 1,
            )
        }
        await this.executeTask('process', () =>
            this.currentInputs.landingLogic.processText(
                this.currentInputs.sourceText,
            ),
        )
    }

    handleImport = async (): Promise<void> => {
        const landingState = this.currentInputs.landingState
        if (
            !landingState.parsed ||
            !landingState.canExport ||
            this.state.saveState === 'running'
        ) {
            return
        }

        const parsed = landingState.parsed
        await this.executeTask('save', async () => {
            const signal = this.signal
            try {
                const dashboardImport = await this.loadKindleDashboardImport()
                const preparedImport =
                    await dashboardImport.prepareDashboardImport({
                        savedAt: this.currentInputs.manualImportStartedAt,
                        manualImportStartedAt:
                            this.currentInputs.manualImportStartedAt,
                        previousManualImportStartedAt:
                            this.currentInputs.previousManualImportStartedAt,
                        parsed,
                        bookMetadata:
                            this.currentInputs.tool.getBookMetadataForStorage(
                                landingState.books,
                            ),
                    })

                this.currentInputs.uiContext.globalLogic.addContentEntitiesAndReferencesToCache(
                    {
                        entities: preparedImport.contentEntities,
                        referencesByContentEntityId:
                            preparedImport.referencesByContentEntityId,
                    },
                )
                const skippedBooksMessage =
                    dashboardImport.formatSkippedBooksMessage(
                        preparedImport.skippedBooks,
                    )
                if (skippedBooksMessage) {
                    this.emitMessage('yellow', skippedBooksMessage)
                }

                await this.currentInputs.uiContext.globalLogic.runWithTabBlocking(
                    () =>
                        dashboardImport.savePreparedDashboardImport({
                            importData: preparedImport,
                            cloudFunctions: {
                                callFunction: (_name, input) =>
                                    this.currentInputs.uiContext.bgModules.pageInteractions.saveContentEntityBatch(
                                        input,
                                    ),
                            },
                            contentLookup: {
                                getContentEntities: ({ contentIds }) =>
                                    this.currentInputs.uiContext.bgModules.pageInteractions.getContentEntities(
                                        { contentIds },
                                    ),
                            },
                        }),
                )
                this.currentInputs.uiContext.globalLogic.addContentEntitiesToCache(
                    dashboardImport.updateDashboardImportContentEntitySaveState(
                        {
                            contentEntitiesById:
                                this.currentInputs.uiContext.globalLogic.state
                                    .contentEntities,
                            importContentEntityIds:
                                preparedImport.importContentEntityIds,
                        },
                    ),
                )
                await this.currentInputs.uiContext.bgModules.kindleClippingsTool.saveLastManualImportStartedAt(
                    this.currentInputs.manualImportStartedAt,
                )
                if (signal.aborted) return
                this.emitMessage(
                    'green',
                    'Imported Kindle clippings into Memex.',
                )
                this.currentInputs.onClose()
            } catch (error) {
                const message =
                    error instanceof Error
                        ? error.message
                        : 'Failed to import Kindle clippings.'
                this.emitMessage('red', message)
                throw new Error(message)
            }
        })
    }

    /** The import code loads only when the person imports. */
    private async loadKindleDashboardImport(): Promise<KindleDashboardImportModule> {
        const { uiContext } = this.currentInputs
        try {
            return await uiContext.uiCapabilities.kindleImport.loadDashboardImport()
        } catch (error) {
            uiContext.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'Failed to load the Kindle import',
                    errorClass: 'yellow',
                },
            })
            throw error
        }
    }

    private emitMessage(
        errorCategory: 'green' | 'yellow' | 'red',
        message: string,
    ): void {
        this.currentInputs.uiContext.events.emitDetached({
            type: 'showError',
            errorCategory,
            message,
        })
    }
}

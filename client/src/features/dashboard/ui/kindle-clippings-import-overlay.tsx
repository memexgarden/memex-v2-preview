import { ScrollArea } from '@/features/core/ui/coss/scroll-area'
import { ExtUIContextType } from '@/ui-scripts/types'
import {
    Card,
    CardHeader,
    CardAction,
    CardPanel,
} from '@/features/core/ui/coss/card'
import { Alert } from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'
import { CardDescription } from '@/features/core/ui/coss/card'
import { CardTitle } from '@/features/core/ui/coss/card'
import { Suspense } from 'react'
import type React from 'react'
import { useLogic } from '@/features/core/logic/use-logic'
import { useFrontendApp } from '@/features/core/ui/frontend-app-context'
import type { KindleClippingsToolLandingLogicDependencies } from '@/features/kindle-clippings/ui/kindle-clippings-tool-landing-logic'
import { DashboardKindleClippingsImportOverlayLogic } from './dashboard-kindle-clippings-import-overlay-logic'
import { KindleClippingsToolLoaderLogic } from './kindle-clippings-tool-loader-logic'
import type { KindleClippingsToolModule } from '@/ui-scripts/ui-capabilities'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { XIcon } from '@/features/icons'

export interface DashboardKindleClippingsImportOverlayProps {
    fileName: string
    sourceText: string
    manualImportStartedAt: number
    previousManualImportStartedAt: number | null
    uiContext: ExtUIContextType
    onClose: () => void
}
export const DashboardKindleClippingsImportOverlay: React.FC<
    DashboardKindleClippingsImportOverlayProps
> = (props) => {
    const { state } = useLogic({
        LogicClass: KindleClippingsToolLoaderLogic,
        deps: {},
        initialInputs: { uiContext: props.uiContext },
    })
    if (state.tool) {
        return (
            <KindleClippingsImportOverlayContent {...props} tool={state.tool} />
        )
    }
    if (state.loadError) {
        return (
            <Alert role="alert" variant="error">
                {state.loadError}
            </Alert>
        )
    }
    return <Spinner role="status" aria-label="Loading" />
}

const KindleClippingsImportOverlayContent: React.FC<
    DashboardKindleClippingsImportOverlayProps & {
        tool: KindleClippingsToolModule
    }
> = ({
    fileName,
    sourceText,
    manualImportStartedAt,
    previousManualImportStartedAt,
    uiContext,
    onClose,
    tool,
}) => {
    const { browserFile } = useFrontendApp().services
    const kindleClippingsTool = uiContext.uiCapabilities.kindleClippingsTool
    const ownedLogicInputs1: KindleClippingsToolLandingLogicDependencies = {
        ...tool.createLandingLogicDependencies({
            browserFile,
            persistence: uiContext.bgModules.kindleClippingsTool,
            imageSupport: uiContext.bgModules.imageSupport,
            persistImportState: false,
            uiCapabilities: uiContext.uiCapabilities,
        }),
        enrichBooks: tool.createBookEnricher(async (books) => {
            const result =
                await uiContext.bgModules.kindleImport.enrichClippingBookMetadata(
                    {
                        books,
                    },
                )
            return result.books
        }),
        now: () => new Date(manualImportStartedAt),
    }
    // The landing Logic keeps the inputs it was created with.
    const { logic, state: landingState } = useLogic({
        LogicClass: tool.LandingLogic,
        deps: {
            bgModules: uiContext.bgModules,
            services: { logger: uiContext.services.logger },
        },
        initialInputs: ownedLogicInputs1,
    })
    const { logic: overlayLogic, state: overlayState } = useLogic({
        LogicClass: DashboardKindleClippingsImportOverlayLogic,
        deps: {},
        inputs: {
            sourceText,
            manualImportStartedAt,
            previousManualImportStartedAt,
            uiContext,
            onClose,
            tool,
            landingLogic: logic,
            landingState,
        },
    })
    const isBusy =
        landingState.status === 'restoring' ||
        landingState.status === 'parsing' ||
        landingState.status === 'enriching'
    return (
        <div className="relative flex w-full max-w-6xl max-h-dvh flex-col">
            <ScrollArea className={'flex flex-col'}>
                <div className={'flex flex-col'}>
                    <CardHeader>
                        <CardTitle>Import Kindle clippings</CardTitle>
                        <CardDescription>
                            {fileName}
                            {previousManualImportStartedAt != null
                                ? ` · since ${new Date(previousManualImportStartedAt).toLocaleString()}`
                                : ''}
                        </CardDescription>
                        <CardAction>
                            <Button
                                onClick={onClose}
                                disabled={overlayState.saveState === 'running'}
                                variant={'outline'}
                                size="sm"
                            >
                                {<XIcon className="shrink-0" />}
                                {'Close'}
                            </Button>
                        </CardAction>
                    </CardHeader>
                    <CardPanel>
                        <div className="flex flex-col gap-4">
                            {landingState.error ? (
                                <Alert role="alert" variant="error">
                                    {landingState.error}
                                </Alert>
                            ) : null}
                            {landingState.saveTimestampError ? (
                                <Alert role="alert" variant="error">
                                    {landingState.saveTimestampError}
                                </Alert>
                            ) : null}
                            {overlayState.saveError ? (
                                <Alert role="alert" variant="error">
                                    {overlayState.saveError}
                                </Alert>
                            ) : null}
                            {landingState.notice ? (
                                <Alert variant="info">
                                    {landingState.notice}
                                </Alert>
                            ) : null}
                            <Suspense fallback={null}>
                                {isBusy ? (
                                    <kindleClippingsTool.ResultsSkeleton />
                                ) : landingState.canExport ? (
                                    <kindleClippingsTool.ResultsViewer
                                        visibleBooks={landingState.visibleBooks}
                                        query={landingState.query}
                                        selectedBook={landingState.selectedBook}
                                        selectedBookKey={
                                            landingState.selectedBookKey
                                        }
                                        resultCardContext={
                                            landingState.resultCardContext
                                        }
                                        resultEntities={
                                            landingState.resultEntities
                                        }
                                        visibleClippingEntities={
                                            landingState.visibleClippingEntities
                                        }
                                        disabled={
                                            overlayState.saveState === 'running'
                                        }
                                        saveButtonLabel={
                                            overlayState.saveState === 'running'
                                                ? 'Importing...'
                                                : 'Import'
                                        }
                                        hideExportActions
                                        hideNewAction
                                        onExportCsvClick={() => undefined}
                                        onExportJsonClick={() => undefined}
                                        onNewClick={onClose}
                                        onSaveAndSearchClick={() => {
                                            void overlayLogic.handleImport()
                                        }}
                                        onQueryChange={logic.setQuery}
                                        onSelectedBookKeyChange={
                                            logic.setSelectedBookKey
                                        }
                                    />
                                ) : null}
                            </Suspense>
                        </div>
                    </CardPanel>
                </div>
            </ScrollArea>
        </div>
    )
}

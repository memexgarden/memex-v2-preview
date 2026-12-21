import { lazy, Suspense, type ComponentProps } from 'react'
import {
    ContentEntityNotesOverlay,
    ContentEntityOverlayFrame,
} from '@/features/content-entity-actions/overlays'
import type { ReaderSidebar as ReaderSidebarComponent } from '@/features/reader-sidebar/ui'
import { getOverlayMeta } from '../../utils/dashboard-overlay-meta'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import type { DashboardInnerProps } from '../../types'
import type { DashboardLogic } from '../dashboard-logic'
import type { DashboardOverlayType } from '../../utils/dashboard-overlay-meta'
import DashboardMobileSheet from '../dashboard-mobile-sheet'

const ReaderSidebar = lazy(() =>
    import('@/features/reader-sidebar/ui').then((module) => ({
        default: module.ReaderSidebar,
    })),
)

type ContentEntityNotesOverlayProps = ComponentProps<
    typeof ContentEntityNotesOverlay
>

/**
 * Notes and transcript shown as an overlay: a mobile notes overlay or sheet on
 * single-route layouts, an animated overlay frame on wide layouts.
 */
export function DashboardRouteOverlays(props: {
    dashboardProps: DashboardInnerProps
    logic: DashboardLogic
    activeOverlayType: Exclude<DashboardOverlayType, 'settings'> | null
    shouldUseSingleRouteLayout: boolean
    selectedNotesContentId: string | undefined
    selectedOverlayContentTitle: string | undefined
    dashboardViewType: ContentEntityNotesOverlayProps['dashboardViewType']
    portalContainer: HTMLElement | null
    transcriptContent: ComponentProps<
        typeof ReaderSidebarComponent
    >['readerContent']
    onClose: () => void
    shouldClose: () => boolean
}) {
    const { logic, activeOverlayType, selectedNotesContentId } = props
    const state = useLogicState(logic)
    const renderTranscriptBody = () => {
        if (activeOverlayType !== 'transcript') {
            return null
        }
        return (
            <Suspense fallback={null}>
                <ReaderSidebar
                    {...props.dashboardProps}
                    readerContent={props.transcriptContent}
                />
            </Suspense>
        )
    }
    return (
        <>
            {activeOverlayType === 'notes' &&
            props.shouldUseSingleRouteLayout &&
            selectedNotesContentId != null ? (
                <ContentEntityNotesOverlay
                    isMobile
                    isOpen
                    contentEntityId={selectedNotesContentId}
                    title={props.selectedOverlayContentTitle}
                    initialEditNoteId={state.initialEditNoteId}
                    initialSidebarSection={state.initialNotesSidebarSection}
                    sourceContext={
                        state.notesSourceContextByContentEntityId[
                            selectedNotesContentId
                        ]
                    }
                    forceLoadRequestKey={
                        state.notesForceLoadRequestKeyByContentEntityId[
                            selectedNotesContentId
                        ]
                    }
                    canNavigateBack={state.notesContentStack.length > 1}
                    onNavigateBack={logic.navigateBackFromNotes}
                    onSourceContextChange={(sourceContext) =>
                        logic.updateNotesSourceContext(
                            selectedNotesContentId,
                            sourceContext,
                        )
                    }
                    onOpenNestedNotes={logic.openNestedNotes}
                    onClose={props.onClose}
                    shouldClose={props.shouldClose}
                    dashboardViewType={props.dashboardViewType}
                />
            ) : activeOverlayType === 'transcript' &&
              props.shouldUseSingleRouteLayout ? (
                <DashboardMobileSheet
                    isOpen
                    ariaLabel={getOverlayMeta(activeOverlayType).ariaLabel}
                    portalContainer={props.portalContainer}
                    onClose={props.onClose}
                >
                    {renderTranscriptBody()}
                </DashboardMobileSheet>
            ) : null}
            {!props.shouldUseSingleRouteLayout ? (
                <>
                    {activeOverlayType === 'notes' &&
                    selectedNotesContentId != null ? (
                        <ContentEntityNotesOverlay
                            key="notes"
                            isMobile={false}
                            isOpen
                            contentEntityId={selectedNotesContentId}
                            title={props.selectedOverlayContentTitle}
                            initialEditNoteId={state.initialEditNoteId}
                            initialSidebarSection={
                                state.initialNotesSidebarSection
                            }
                            sourceContext={
                                state.notesSourceContextByContentEntityId[
                                    selectedNotesContentId
                                ]
                            }
                            forceLoadRequestKey={
                                state.notesForceLoadRequestKeyByContentEntityId[
                                    selectedNotesContentId
                                ]
                            }
                            canNavigateBack={state.notesContentStack.length > 1}
                            onNavigateBack={logic.navigateBackFromNotes}
                            onSourceContextChange={(sourceContext) =>
                                logic.updateNotesSourceContext(
                                    selectedNotesContentId,
                                    sourceContext,
                                )
                            }
                            onOpenNestedNotes={logic.openNestedNotes}
                            onClose={props.onClose}
                            shouldClose={props.shouldClose}
                            dashboardViewType={props.dashboardViewType}
                        />
                    ) : activeOverlayType === 'transcript' ? (
                        <ContentEntityOverlayFrame
                            key="transcript"
                            isMobile={false}
                            isOpen
                            title={getOverlayMeta(activeOverlayType).title}
                            ariaLabel={
                                getOverlayMeta(activeOverlayType).ariaLabel
                            }
                            hideDesktopHeader
                            onClose={props.onClose}
                        >
                            {renderTranscriptBody()}
                        </ContentEntityOverlayFrame>
                    ) : null}
                </>
            ) : null}
        </>
    )
}

import type { ComponentProps } from 'react'
import {
    useUICapabilities,
    type ExtUICapabilities,
} from '@/ui-scripts/ui-capabilities'
import { resolveUserLibraryIdByAnyId } from '@/ui-scripts/content-entity-cache'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Button } from '@/features/core/ui/coss/button'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import type { DashboardLogic } from '../dashboard-logic'
import type { DashboardDisplayContext } from '../../action-bar/layout'
import { FrozenDashboardSurface } from '../frozen-dashboard-surface'
import {
    DashboardSurfacePane,
    type DashboardSurfacePlacement,
} from './dashboard-surface-pane'
import { ChevronLeftIcon } from '@/features/icons'

type NotesSidebarSurfaceProps = ComponentProps<
    ExtUICapabilities['dashboard']['NotesSidebarSurface']
>

export function DashboardNotesRouteSurface(props: {
    logic: DashboardLogic
    globalLogic: ExtUIContextType['globalLogic']
    dashboardContext: DashboardDisplayContext
    placement: DashboardSurfacePlacement
    sideColumnWidth: number
    selectedNotesContentId: string
    selectedOverlayContentTitle: string | undefined
    dashboardViewType: NotesSidebarSurfaceProps['dashboardViewType']
    onReferenceSearchStateChange: NotesSidebarSurfaceProps['onReferenceSearchStateChange']
    onOpenSearchRoute: () => void
}) {
    const { NotesSidebarSurface } = useUICapabilities().dashboard
    const { logic, selectedNotesContentId } = props
    const state = useLogicState(logic)
    const globalState = useLogicState(props.globalLogic)
    const isVisible = props.placement !== 'hidden'
    const currentPageNotesContentId =
        globalState.currentContentEntity == null
            ? undefined
            : (resolveUserLibraryIdByAnyId(
                  globalState,
                  globalState.currentContentEntity,
              ) ?? globalState.currentContentEntity)
    const selectedResolvedNotesContentId =
        resolveUserLibraryIdByAnyId(globalState, selectedNotesContentId) ??
        selectedNotesContentId
    const shouldShowSidebarNotesRouteHeader =
        props.dashboardContext === 'sidebar' &&
        state.notesContentStack.length <= 1 &&
        selectedResolvedNotesContentId !== currentPageNotesContentId
    return (
        <DashboardSurfacePane
            testId="dashboard-notes-route"
            placement={props.placement}
            isFocused={isVisible}
            sideColumnWidth={props.sideColumnWidth}
        >
            <FrozenDashboardSurface isActive={isVisible}>
                <div
                    className={cn(
                        'flex-auto w-full h-full min-w-0 min-h-0 flex overflow-hidden *:flex-auto *:w-full *:min-w-0 *:min-h-0',
                        'flex-col',
                    )}
                >
                    {shouldShowSidebarNotesRouteHeader ? (
                        <div
                            className={
                                'flex-none flex items-center gap-2 min-h-10 p-2 bg-background'
                            }
                        >
                            <Button
                                onClick={() =>
                                    logic.handleNotesRouteBack({
                                        openSearch: props.onOpenSearchRoute,
                                    })
                                }
                                variant={'secondary'}
                                size="default"
                            >
                                {<ChevronLeftIcon className="shrink-0" />}
                                {'Back'}
                            </Button>
                            {props.selectedOverlayContentTitle ? (
                                <h3
                                    className={
                                        'min-w-0 overflow-hidden text-ellipsis whitespace-nowrap'
                                    }
                                >
                                    {props.selectedOverlayContentTitle}
                                </h3>
                            ) : null}
                        </div>
                    ) : null}
                    <NotesSidebarSurface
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
                        onReferenceSearchStateChange={
                            props.onReferenceSearchStateChange
                        }
                        dashboardViewType={props.dashboardViewType}
                    />
                </div>
            </FrozenDashboardSurface>
        </DashboardSurfacePane>
    )
}

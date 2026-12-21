import { type DragEvent } from 'react'
import { cn } from '@/features/core/ui/coss/lib/utils'
import type { DashboardInnerProps } from '../../types'
import type { DashboardLogic } from '../dashboard-logic'
import type { DashboardDisplayContext } from '../../action-bar/layout'
import type { DashboardNotesRequest } from '../../event-router'
import { FrozenDashboardSurface } from '../frozen-dashboard-surface'
import {
    DashboardSearchSurface,
    type ControlledDashboardSidebarState,
    type DashboardSearchSurfaceProps,
} from '../dashboard-search-surface'
import {
    DashboardSurfacePane,
    type DashboardSurfacePlacement,
} from './dashboard-surface-pane'
import { DASHBOARD_COLUMN_RESIZE_HANDLE_WIDTH } from '../../utils/dashboard-layout-constants'

export function DashboardSearchColumnRouteSurface(props: {
    dashboardProps: DashboardInnerProps
    logic: DashboardLogic
    placement: DashboardSurfacePlacement
    sideColumnWidth: number
    isFocused: boolean
    isResizing: boolean
    dashboardContext: DashboardDisplayContext
    isForceMobile: boolean
    hasMobileTopBar: boolean
    topBarActionsHost: DashboardSearchSurfaceProps['topBarActionsHost']
    topBarLeadingHost: DashboardSearchSurfaceProps['topBarLeadingHost']
    dashboardOrientation: DashboardSearchSurfaceProps['dashboardOrientation']
    dashboardViewType: DashboardSearchSurfaceProps['dashboardViewType']
    dashboardViewportWidth: number
    filterPosition: 'left' | 'right'
    controlledSidebarState: ControlledDashboardSidebarState | undefined
    sidebarHostElement: HTMLElement | null
    hideSearchFilterToggleButton: boolean
    searchQuerySeed: DashboardSearchSurfaceProps['externalQuerySeed']
    searchViewFilterSeed: DashboardSearchSurfaceProps['externalViewFilterSeed']
    searchLibrarySourceSeed: DashboardSearchSurfaceProps['externalLibrarySourceSeed']
    searchResetSeed: DashboardSearchSurfaceProps['externalSearchResetSeed']
    searchDefinitionSeed: DashboardSearchSurfaceProps['externalSearchDefinitionSeed']
    focusSearchInputRequestKey: DashboardSearchSurfaceProps['focusSearchInputRequestKey']
    currentContentEntityId?: string
    kindleImportContentEntitySet: DashboardSearchSurfaceProps['contentEntitySet']
    selectionController: DashboardSearchSurfaceProps['selectionController']
    onFileDrop: (event: DragEvent<HTMLDivElement>) => boolean
    onReferenceSearchStateChange: DashboardSearchSurfaceProps['onReferenceSearchStateChange']
    onFiltersToggle: DashboardSearchSurfaceProps['onFiltersToggle']
    onOpenNotesOverlayOrRoute: (request?: DashboardNotesRequest) => void
    onOpenViewsEditor: DashboardSearchSurfaceProps['onOpenViewsEditor']
    onOpenAsk: DashboardSearchSurfaceProps['onOpenAsk']
    onAddViewToAIChat: DashboardSearchSurfaceProps['onAddViewToAIChat']
}) {
    const isVisible = props.placement !== 'hidden'
    // The first grid layout uses this width until the container is measured;
    // beside another column the search gets only its own column's share.
    const fullColumnAreaWidth = props.dashboardProps.initialSearchContainerWidth
    const initialContainerWidth =
        props.placement === 'secondary'
            ? props.sideColumnWidth
            : props.placement === 'primary'
              ? Math.max(
                    0,
                    fullColumnAreaWidth -
                        props.sideColumnWidth -
                        DASHBOARD_COLUMN_RESIZE_HANDLE_WIDTH,
                )
              : fullColumnAreaWidth
    return (
        <DashboardSurfacePane
            testId="dashboard-surface-search"
            placement={props.placement}
            isFocused={props.isFocused}
            sideColumnWidth={props.sideColumnWidth}
        >
            <FrozenDashboardSurface isActive={isVisible}>
                <div
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(event) => {
                        if (props.onFileDrop(event)) {
                            return
                        }
                        props.logic.onDrop('search')
                    }}
                    className={'flex-auto w-full flex flex-col min-w-0'}
                >
                    <div
                        className={cn(
                            'relative flex-1 w-full min-w-0 overflow-hidden',
                            props.isResizing && 'pointer-events-none',
                        )}
                    >
                        <DashboardSearchSurface
                            dashboardContext={props.dashboardContext}
                            isMobileDashboardPreview={props.isForceMobile}
                            hasMobileTopBar={props.hasMobileTopBar}
                            topBarActionsHost={props.topBarActionsHost}
                            topBarLeadingHost={props.topBarLeadingHost}
                            isSurfaceActive={isVisible}
                            dashboardOrientation={props.dashboardOrientation}
                            dashboardViewType={props.dashboardViewType}
                            dashboardViewportWidth={
                                props.dashboardViewportWidth
                            }
                            onReferenceSearchStateChange={
                                props.onReferenceSearchStateChange
                            }
                            onImportSharedImages={
                                props.logic.uploadDroppedFiles
                            }
                            onFiltersToggle={props.onFiltersToggle}
                            onSearchResultsScrollTopChange={() => undefined}
                            filterPosition={props.filterPosition}
                            initialContainerWidth={initialContainerWidth}
                            initialCollapsedFilterSections={
                                props.dashboardProps
                                    .initialCollapsedFilterSections
                            }
                            initialDashboardSearchState={
                                props.dashboardProps.initialDashboardSearchState
                            }
                            initialDashboardFilterSidebarState={
                                props.dashboardProps
                                    .initialDashboardFilterSidebarState
                            }
                            controlledSidebarState={
                                props.controlledSidebarState
                            }
                            hideSearchFilterToggleButton={
                                props.hideSearchFilterToggleButton
                            }
                            externalOverlaySidebarHost={
                                props.sidebarHostElement
                            }
                            externalQuerySeed={props.searchQuerySeed}
                            externalViewFilterSeed={props.searchViewFilterSeed}
                            externalLibrarySourceSeed={
                                props.searchLibrarySourceSeed
                            }
                            externalSearchResetSeed={props.searchResetSeed}
                            externalSearchDefinitionSeed={
                                props.searchDefinitionSeed
                            }
                            initialSelectedDashboardViewId={
                                props.dashboardProps
                                    .initialSelectedDashboardViewId
                            }
                            defaultSearchContentScope={
                                props.dashboardProps.defaultSearchContentScope
                            }
                            pageScopeContentEntityId={
                                props.currentContentEntityId
                            }
                            isDirectViewRoute={
                                props.dashboardProps.isDirectViewRoute
                            }
                            focusSearchInputRequestKey={
                                props.focusSearchInputRequestKey
                            }
                            contentEntitySet={
                                props.kindleImportContentEntitySet
                            }
                            onOpenNotes={(
                                contentEntityId,
                                sourceContext,
                                initialSidebarSection,
                            ) =>
                                props.onOpenNotesOverlayOrRoute({
                                    contentEntityId,
                                    sourceContext,
                                    initialSidebarSection,
                                })
                            }
                            onOpenViewsEditor={props.onOpenViewsEditor}
                            onOpenAsk={props.onOpenAsk}
                            onAddViewToAIChat={props.onAddViewToAIChat}
                            selectionController={props.selectionController}
                        />
                    </div>
                </div>
            </FrozenDashboardSurface>
        </DashboardSurfacePane>
    )
}

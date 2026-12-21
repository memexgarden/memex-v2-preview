import { cn } from '@/features/core/ui/coss/lib/utils'
import type { ComponentType } from 'react'
import type { UnifiedAskSearchSurfaceFrameProps } from '@/features/shared-composer/types'
import { SearchComponent } from '@/features/search/ui/search-container'
import type { ContextSidebarShellProps } from '@/features/context-sidebar/types'
import { useUIContext } from '@/ui-scripts/context-provider'
import type {
    DashboardOrientation,
    DashboardViewType,
} from '@/features/dashboard/types'
import type { ExternalReferenceSearchRequest } from '@/features/editor/types'
import { useLogic } from '@/features/core/logic/use-logic'
import { ReferenceSearchOverlayLogic } from './reference-search-overlay-logic'

export interface ReferenceSearchOverlaySurfaceProps {
    request: ExternalReferenceSearchRequest
    dashboardOrientation: DashboardOrientation
    dashboardViewType: DashboardViewType
    dashboardViewportWidth: number
    onClose: () => void
}

export const ReferenceSearchOverlaySurface = (
    props: ReferenceSearchOverlaySurfaceProps & {
        ContextSidebarShell: ComponentType<ContextSidebarShellProps>
        UnifiedAskSearchSurfaceFrame: ComponentType<UnifiedAskSearchSurfaceFrameProps>
    },
) => {
    const { ContextSidebarShell, UnifiedAskSearchSurfaceFrame } = props
    const context = useUIContext()
    const { logic, state } = useLogic({
        LogicClass: ReferenceSearchOverlayLogic,
        deps: { events: context.events },
    })
    const { setFilterSidebarHost } = logic
    return (
        <div
            className={cn(
                'relative flex-1 min-h-0 min-w-0 flex flex-col',
                undefined,
            )}
        >
            <ContextSidebarShell
                displayContext="dashboard"
                filterPosition="left"
                isOpen={state.isFilterSidebarOpen}
                mode="overlay"
                isDockedInline={false}
                outsideClickLayerTestId="search-filter-sidebar-outside-click-layer"
                outsideClickIgnoreSelector="[data-search-filters-toggle='true'], [data-dashboard-mode-toggle='true']"
                onToggleOpen={logic.toggleFilterSidebar}
            >
                <div
                    ref={setFilterSidebarHost}
                    className={cn(
                        'flex-1 min-w-0 min-h-0 h-full flex flex-col',
                        undefined,
                    )}
                />
            </ContextSidebarShell>
            <UnifiedAskSearchSurfaceFrame>
                {({ renderFrame, setSearchScrolled }) => (
                    <SearchComponent
                        displayContext="dashboard"
                        isUnifiedSurface
                        isUnifiedComposerActive
                        autoFocusSearchInput
                        renderUnifiedSurface={renderFrame}
                        dashboardOrientation={props.dashboardOrientation}
                        dashboardViewType={props.dashboardViewType}
                        dashboardViewportWidth={props.dashboardViewportWidth}
                        filterPosition="left"
                        externalFilterSidebarHost={state.filterSidebarHost}
                        controlledFilterSidebarState={{
                            isOpen: state.isFilterSidebarOpen,
                            mode: 'overlay',
                            onToggleOpen: logic.toggleFilterSidebar,
                        }}
                        editorInstanceId="reference-search-overlay"
                        maxExpandedResultCardHeight="80vh"
                        showReferenceSearchSyntheticResults
                        showReferenceSearchCurrentPageResult
                        selectOnlyResultInteractions
                        onSelect={(entity) => {
                            logic.handleSelect({
                                entity,
                                request: props.request,
                            })
                            props.onClose()
                        }}
                        onEscape={props.onClose}
                        onSearchResultsScrollTopChange={() => undefined}
                        onSearchResultsScrolledChange={setSearchScrolled}
                    />
                )}
            </UnifiedAskSearchSurfaceFrame>
        </div>
    )
}

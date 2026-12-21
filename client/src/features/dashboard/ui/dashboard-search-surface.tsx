import { useDomHost, type DomHost } from '@/features/core/logic/dom-host'
import type { DashboardDisplayContext } from '../action-bar/layout'
import type {
    DashboardOrientation,
    DashboardViewType,
} from '../utils/get-dashboard-view-state'
import type { ExternalReferenceSearchRequest } from '@/features/editor/types'
import type {
    FilterSectionKey,
    DashboardSearchStateCache,
    DashboardFilterSidebarStateCache,
} from '../state-cache'
import type { DashboardContentScope } from '@/features/search/types'
import { ViewEntity, ViewListItem } from '@app/common/features/views/types'
import { SharedSearchScopeDefinition } from '@app/common/features/sharing/types'
import type { DashboardNotesRequest } from '../event-router'
import type { ViewsRouteOpenRequest } from '@/features/views/types'
import type { ReactNode } from 'react'
import type { SearchSelectionController } from '../types'
import { useUIContext } from '@/ui-scripts/context-provider'
import { useUICapabilities } from '@/ui-scripts/ui-capabilities'
import { DashboardActionBarLogic } from '../action-bar/logic'
import { useDashboardActionBarLogicInputs } from '../action-bar/global-subscriptions'
import { useLogic } from '@/features/core/logic/use-logic'
import { AnnotationEditorReferenceSearchProvider } from '@/features/annotations/ui/annotation-editor'
import { UnifiedAskSearchSurfaceFrame } from '@/features/shared-composer/ui/unified-ask-search-surface-frame'
import { buildAgentChatDraftTextCommand } from '../utils/dashboard-initial-editor-command'
import { DashboardAddContentOverlay } from '../action-bar/lazy-overlays'
export type DashboardSearchSurfaceProps = {
    dashboardContext: DashboardDisplayContext
    isMobileDashboardPreview: boolean
    /** The add/Library/menu bar is at the top, so the search toolbar sits at the bottom. */
    hasMobileTopBar: boolean
    /** Slot in the mobile top bar that holds the failed saves and sort buttons. */
    topBarActionsHost: DomHost<HTMLDivElement>
    topBarLeadingHost: DomHost<HTMLDivElement>
    isSurfaceActive: boolean
    dashboardOrientation: DashboardOrientation
    dashboardViewType: DashboardViewType
    dashboardViewportWidth: number
    onReferenceSearchStateChange: (
        request: ExternalReferenceSearchRequest | null,
    ) => void
    onImportSharedImages: (
        files: File[],
        expectedUserId?: string,
    ) => Promise<void>
    onFiltersToggle: (isOpen: boolean) => void
    onSearchResultsScrollTopChange: (scrollTop: number) => void
    filterPosition: 'left' | 'right'
    controlledSidebarState?: ControlledDashboardSidebarState
    externalOverlaySidebarHost?: HTMLElement | null
    hideSearchFilterControls?: boolean
    hideSearchFilterToggleButton?: boolean
    initialContainerWidth?: number
    initialCollapsedFilterSections?: Record<FilterSectionKey, boolean> | null
    initialDashboardSearchState?: DashboardSearchStateCache
    initialDashboardFilterSidebarState?: DashboardFilterSidebarStateCache
    externalQuerySeed?: {
        id: number
        query: string
    } | null
    externalViewFilterSeed?: {
        id: number
        view: ViewEntity
    } | null
    externalLibrarySourceSeed?: {
        id: number
    } | null
    externalSearchResetSeed?: {
        id: number
    } | null
    externalSearchDefinitionSeed?: {
        id: number
        definition: SharedSearchScopeDefinition
    } | null
    initialSelectedDashboardViewId?: string
    defaultSearchContentScope?: 'page'
    pageScopeContentEntityId?: string
    isDirectViewRoute?: boolean
    focusSearchInputRequestKey?: string | number
    contentEntitySet?: {
        key?: string
        ids: string[]
    }
    onOpenNotes: (
        contentEntityId: string,
        sourceContext?: DashboardNotesRequest['sourceContext'],
        initialSidebarSection?: DashboardNotesRequest['initialSidebarSection'],
    ) => void
    onOpenViewsEditor: (request: ViewsRouteOpenRequest) => void
    onOpenAsk: (query: string) => void
    onAddViewToAIChat: (view: ViewListItem) => void
    renderResultsHeader?: () => ReactNode
    selectionController: SearchSelectionController
}
export type ControlledDashboardSidebarState = {
    isOpen: boolean
    mode: 'locked' | 'overlay'
    /** Width of the docked column; only the locked mode uses it. */
    width?: number
    onPreviewOpen: () => void
    onToggleLocked: () => void
    onToggleOpen: () => void
    onMouseEnter?: () => void
    onMouseLeave?: () => void
}
export const DashboardSearchSurface = ({
    dashboardContext,
    isMobileDashboardPreview,
    hasMobileTopBar,
    topBarActionsHost,
    topBarLeadingHost,
    isSurfaceActive,
    dashboardOrientation,
    dashboardViewType,
    dashboardViewportWidth,
    onReferenceSearchStateChange,
    onImportSharedImages,
    onFiltersToggle,
    onSearchResultsScrollTopChange,
    filterPosition,
    controlledSidebarState,
    externalOverlaySidebarHost,
    hideSearchFilterControls,
    hideSearchFilterToggleButton,
    initialContainerWidth,
    initialCollapsedFilterSections,
    initialDashboardSearchState,
    initialDashboardFilterSidebarState,
    externalQuerySeed,
    externalViewFilterSeed,
    externalLibrarySourceSeed,
    externalSearchResetSeed,
    externalSearchDefinitionSeed,
    initialSelectedDashboardViewId,
    defaultSearchContentScope,
    pageScopeContentEntityId,
    isDirectViewRoute,
    focusSearchInputRequestKey,
    contentEntitySet,
    onOpenNotes,
    onOpenViewsEditor,
    onOpenAsk,
    onAddViewToAIChat,
    renderResultsHeader,
    selectionController,
}: DashboardSearchSurfaceProps) => {
    const context = useUIContext()
    const topBarActionsHostElement = useDomHost(
        topBarActionsHost,
        hasMobileTopBar && isSurfaceActive,
    )
    const topBarLeadingHostElement = useDomHost(
        topBarLeadingHost,
        hasMobileTopBar && isSurfaceActive,
    )
    const capabilities = useUICapabilities()
    const { SearchComponent } = capabilities.search
    const { DashboardInitialEmptyStateContent } = capabilities.dashboard
    const ownedLogicInputs2 = useDashboardActionBarLogicInputs(context)
    const { logic, state } = useLogic({
        LogicClass: DashboardActionBarLogic,
        deps: {
            services: context.services,
            bgModules: context.bgModules,
            storage: context.storage,
            globalLogic: context.globalLogic,
        },
        inputs: ownedLogicInputs2,
    })
    const renderInitialEmptyState = (
        selectedContentScope: DashboardContentScope,
    ) => {
        return (
            <DashboardInitialEmptyStateContent
                variant={selectedContentScope === 'views' ? 'views' : 'library'}
                onAddContent={logic.openAddContent}
                onCreateView={() =>
                    onOpenViewsEditor({
                        createDraft: {},
                    })
                }
            />
        )
    }
    return (
        <AnnotationEditorReferenceSearchProvider
            onReferenceSearchStateChange={onReferenceSearchStateChange}
        >
            <UnifiedAskSearchSurfaceFrame
                barPlacement={hasMobileTopBar ? 'bottom' : 'top'}
            >
                {({ renderFrame, setSearchScrolled }) => (
                    <SearchComponent
                        isMobileDashboardPreview={isMobileDashboardPreview}
                        isDashboardToolbarAtBottom={hasMobileTopBar}
                        externalTopBarActionsHost={topBarActionsHostElement}
                        externalTopBarLeadingHost={topBarLeadingHostElement}
                        dashboardOrientation={dashboardOrientation}
                        dashboardViewType={dashboardViewType}
                        dashboardViewportWidth={dashboardViewportWidth}
                        displayContext="dashboard"
                        persistDashboardViewMode={
                            dashboardContext !== 'sidebar'
                        }
                        persistDashboardResultViewMode={
                            dashboardContext !== 'sidebar'
                        }
                        isUnifiedSurface
                        isUnifiedComposerActive
                        isSurfaceActive={isSurfaceActive}
                        autoFocusSearchInput={
                            dashboardViewType !== 'mobilePhone' &&
                            isSurfaceActive
                        }
                        useExternalInnerColumn
                        initialContainerWidth={initialContainerWidth}
                        initialCollapsedFilterSections={
                            initialCollapsedFilterSections ?? undefined
                        }
                        initialDashboardSearchState={
                            initialDashboardSearchState
                        }
                        initialDashboardFilterSidebarState={
                            initialDashboardFilterSidebarState
                        }
                        externalQuerySeed={externalQuerySeed}
                        externalViewFilterSeed={externalViewFilterSeed}
                        externalLibrarySourceSeed={externalLibrarySourceSeed}
                        externalSearchResetSeed={externalSearchResetSeed}
                        externalSearchDefinitionSeed={
                            externalSearchDefinitionSeed
                        }
                        initialSelectedDashboardViewId={
                            initialSelectedDashboardViewId
                        }
                        defaultSearchContentScope={defaultSearchContentScope}
                        pageScopeContentEntityId={pageScopeContentEntityId}
                        isDirectViewRoute={isDirectViewRoute}
                        focusSearchInputRequestKey={focusSearchInputRequestKey}
                        contentEntitySet={contentEntitySet}
                        selectionController={selectionController}
                        renderUnifiedSurface={renderFrame}
                        externalFilterSidebarHost={externalOverlaySidebarHost}
                        hideFilterSidebarControls={hideSearchFilterControls}
                        hideFilterToggleButton={hideSearchFilterToggleButton}
                        onOpenNotes={onOpenNotes}
                        onOpenViewsEditor={onOpenViewsEditor}
                        onOpenAsk={onOpenAsk}
                        onAddViewToAIChat={onAddViewToAIChat}
                        controlledFilterSidebarState={
                            controlledSidebarState != null
                                ? {
                                      isOpen: controlledSidebarState.isOpen,
                                      mode: controlledSidebarState.mode,
                                      width: controlledSidebarState.width,
                                      onToggleOpen:
                                          controlledSidebarState.onToggleOpen,
                                      onMouseLeave:
                                          controlledSidebarState.onMouseLeave,
                                  }
                                : undefined
                        }
                        onImportSharedImages={onImportSharedImages}
                        onFiltersToggle={onFiltersToggle}
                        onRequestModeChange={(request) => {
                            context.events.emitDetached({
                                type: 'editorCommandRequested',
                                ...buildAgentChatDraftTextCommand(
                                    request.query,
                                ),
                            })
                        }}
                        onSearchResultsScrollTopChange={
                            onSearchResultsScrollTopChange
                        }
                        onSearchResultsScrolledChange={setSearchScrolled}
                        filterPosition={filterPosition}
                        renderResultsHeader={renderResultsHeader}
                        renderInitialEmptyState={renderInitialEmptyState}
                    />
                )}
            </UnifiedAskSearchSurfaceFrame>
            {state.isAddContentOpen && (
                <DashboardAddContentOverlay
                    isMobile={dashboardViewType === 'mobilePhone'}
                    logic={logic}
                    state={state}
                />
            )}
        </AnnotationEditorReferenceSearchProvider>
    )
}

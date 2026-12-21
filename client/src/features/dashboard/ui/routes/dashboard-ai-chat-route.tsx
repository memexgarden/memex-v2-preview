import { type ComponentProps, type DragEvent } from 'react'
import { DASHBOARD_EMPTY_AI_CHAT_CENTER_MIN_WIDTH } from '../../utils/dashboard-layout-constants'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { UnifiedAskSearchSurfaceFrame } from '@/features/shared-composer/ui/unified-ask-search-surface-frame'
import { Suspense } from 'react'
import { useDomHost, type DomHost } from '@/features/core/logic/dom-host'
import type { DashboardInnerProps } from '../../types'
import type { DashboardLogic } from '../dashboard-logic'
import type { DashboardDisplayContext } from '../../action-bar/layout'
import type { DashboardViewType } from '../../utils/get-dashboard-view-state'
import { FrozenDashboardSurface } from '../frozen-dashboard-surface'
import type { ControlledDashboardSidebarState } from '../dashboard-search-surface'
import {
    DashboardSurfacePane,
    type DashboardSurfacePlacement,
} from './dashboard-surface-pane'

type AgentChatViewProps = ComponentProps<
    DashboardInnerProps['uiCapabilities']['agentChat']['AgentChatView']
>

export function DashboardAIChatRouteSurface(props: {
    dashboardProps: DashboardInnerProps
    logic: DashboardLogic
    placement: DashboardSurfacePlacement
    sideColumnWidth: number
    isFocused: boolean
    isResizing: boolean
    dashboardContext: DashboardDisplayContext
    dashboardViewType: DashboardViewType
    isMobilePhone: boolean
    hasMobileTopBar: boolean
    topBarActionsHost: DomHost<HTMLDivElement>
    topBarLeadingHost: DomHost<HTMLDivElement>
    columnAvailableWidth: number
    activeAgentSessionId: AgentChatViewProps['agentSessionId']
    sidebarControlledState: ControlledDashboardSidebarState | undefined
    sidebarHostElement: HTMLElement | null
    isSharedSidebarControlledState: boolean
    onFileDrop: (event: DragEvent<HTMLDivElement>) => boolean
    onAgentSessionChange: AgentChatViewProps['onAgentSessionChange']
    onReferenceSearchStateChange: AgentChatViewProps['onReferenceSearchStateChange']
}) {
    const { AgentChatView } = props.dashboardProps.uiCapabilities.agentChat
    const isVisible = props.placement !== 'hidden'
    const topBarActionsHostElement = useDomHost(
        props.topBarActionsHost,
        props.hasMobileTopBar && isVisible,
    )
    const topBarLeadingHostElement = useDomHost(
        props.topBarLeadingHost,
        props.hasMobileTopBar && isVisible,
    )
    const { dashboardViewType, sidebarControlledState } = props
    const shouldCenterEmptyAIChatComposer =
        dashboardViewType !== 'mobilePhone' &&
        props.columnAvailableWidth >= DASHBOARD_EMPTY_AI_CHAT_CENTER_MIN_WIDTH
    const shouldShowEmptyAIChatComposerTitle =
        shouldCenterEmptyAIChatComposer || dashboardViewType === 'mobilePhone'
    const shouldRenderAIChatHistoryAsMobileBottomSheet =
        props.isMobilePhone && props.dashboardContext !== 'sidebar'
    return (
        <DashboardSurfacePane
            testId="dashboard-surface-ai-chat"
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
                        props.logic.onDrop('agent-chat')
                    }}
                    className={'flex-auto w-full flex flex-col min-w-0'}
                >
                    <div
                        className={cn(
                            'relative flex-1 w-full min-w-0 overflow-hidden',
                            props.isResizing && 'pointer-events-none',
                            'flex flex-col',
                        )}
                    >
                        <UnifiedAskSearchSurfaceFrame showComposerRail>
                            {({ renderFrame, setSearchScrolled }) => (
                                <div
                                    className={
                                        'flex-auto min-h-0 flex overflow-hidden'
                                    }
                                >
                                    <Suspense fallback={null}>
                                        <AgentChatView
                                            displayContext={
                                                props.dashboardContext ===
                                                'sidebar'
                                                    ? 'sidebar'
                                                    : 'dashboard'
                                            }
                                            isUnifiedSurface
                                            isUnifiedComposerActive
                                            isSurfaceActive={isVisible}
                                            requireProviderConnection={
                                                props.dashboardProps
                                                    .isLandingDemoRoute
                                            }
                                            agentSessionId={
                                                props.activeAgentSessionId
                                            }
                                            onAgentSessionChange={
                                                props.onAgentSessionChange
                                            }
                                            useExternalInnerColumn
                                            renderUnifiedSurface={renderFrame}
                                            renderTopLevelComposerExternally
                                            centerEmptyUnifiedComposer={
                                                shouldCenterEmptyAIChatComposer
                                            }
                                            showEmptyUnifiedComposerTitle={
                                                shouldShowEmptyAIChatComposerTitle
                                            }
                                            externalHistorySidebarHost={
                                                shouldRenderAIChatHistoryAsMobileBottomSheet
                                                    ? undefined
                                                    : props.sidebarHostElement
                                            }
                                            controlledHistorySidebarState={
                                                shouldRenderAIChatHistoryAsMobileBottomSheet
                                                    ? undefined
                                                    : {
                                                          isOpen:
                                                              sidebarControlledState?.isOpen ??
                                                              false,
                                                          mode:
                                                              sidebarControlledState?.mode ??
                                                              'overlay',
                                                          onPreviewOpen:
                                                              sidebarControlledState?.onPreviewOpen ??
                                                              (() => undefined),
                                                          onToggleOpen:
                                                              props.isSharedSidebarControlledState
                                                                  ? props.logic
                                                                        .openActiveSidebarOverlay
                                                                  : (sidebarControlledState?.onPreviewOpen ??
                                                                    (() =>
                                                                        undefined)),
                                                          onMouseLeave:
                                                              sidebarControlledState?.onMouseLeave,
                                                      }
                                            }
                                            renderHistorySidebarAsBottomSheet={
                                                shouldRenderAIChatHistoryAsMobileBottomSheet
                                            }
                                            showDashboardHistoryButton
                                            externalTopBarLeadingHost={
                                                topBarLeadingHostElement
                                            }
                                            externalTopBarActionsHost={
                                                topBarActionsHostElement
                                            }
                                            onReferenceSearchStateChange={
                                                props.onReferenceSearchStateChange
                                            }
                                            onMainContentScrolledChange={
                                                setSearchScrolled
                                            }
                                        />
                                    </Suspense>
                                </div>
                            )}
                        </UnifiedAskSearchSurfaceFrame>
                    </div>
                </div>
            </FrozenDashboardSurface>
        </DashboardSurfacePane>
    )
}

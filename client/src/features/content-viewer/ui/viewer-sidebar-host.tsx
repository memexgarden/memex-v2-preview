import { Button } from '@/features/core/ui/coss/button'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { ChevronRightIcon, ExternalLinkIcon } from '@/features/icons'
import { useLogic } from '@/features/core/logic/use-logic'
import { ViewerSidebarHostLogic } from './viewer-sidebar-host-logic'
import type { FC, RefObject } from 'react'

import type { OptionsContextType } from '@/options-script/types'
import type { PhoneShellHostAdapter } from '@/features/in-page-ui/phone-shell/types'
import { InPageSidebar as Sidebar } from '@/ui-scripts/ui-capabilities'

type ViewerSidebarDefaultTab = 'notes' | 'agent-chat' | 'reader'

type ViewerSidebarHostProps = {
    context: OptionsContextType
    viewerLayoutRef: RefObject<HTMLDivElement | null>
    documentSurfaceRef: RefObject<HTMLElement | null>
    isMobilePhone: boolean
    viewportWidth: number
    isPdfDocument: boolean
    initiallyOpen: boolean
    originalUrl?: string
    hasResolvedSidebarEntity: boolean
    resolvedContentEntityId: string | null
    sourceContextKey: string
    onSidebarReady?: () => void
    defaultTab: ViewerSidebarDefaultTab
    phoneShellAdapter?: PhoneShellHostAdapter
    onResizeActiveChange: (isActive: boolean) => void
}

export const ViewerSidebarHost: FC<ViewerSidebarHostProps> = ({
    context,
    viewerLayoutRef,
    documentSurfaceRef,
    isMobilePhone,
    viewportWidth,
    isPdfDocument,
    initiallyOpen,
    originalUrl,
    hasResolvedSidebarEntity,
    resolvedContentEntityId,
    sourceContextKey,
    onSidebarReady,
    defaultTab,
    phoneShellAdapter,
    onResizeActiveChange,
}) => {
    const { logic, state } = useLogic({
        LogicClass: ViewerSidebarHostLogic,
        deps: {
            viewerLayoutRef,
            documentSurfaceRef,
            errorHandling: context.bgModules.errorHandling,
        },
        inputs: {
            isMobilePhone,
            viewportWidth,
            isPdfDocument,
            onResizeActiveChange,
            events: context.events,
        },
    })
    if (isMobilePhone) {
        return (
            <Sidebar
                key={`viewer-sidebar-mobile-${resolvedContentEntityId ?? 'pending'}:${sourceContextKey}`}
                {...context}
                defaultSidebarMode="overlay"
                defaultTab={defaultTab}
                onSidebarReady={onSidebarReady}
                showContentLoadingState={!hasResolvedSidebarEntity}
                forceMobileSidebarLayout
                phoneShellAdapter={phoneShellAdapter}
            />
        )
    }

    return (
        <Sidebar
            key={`viewer-sidebar-${resolvedContentEntityId ?? 'pending'}:${sourceContextKey}`}
            {...context}
            defaultSidebarMode="sideBySide"
            forceInitialSidebarOpen={initiallyOpen}
            initialWidth={state.readerNotesWidth}
            maxWidth={state.readerNotesMaxWidth}
            defaultTab={defaultTab}
            onSidebarReady={onSidebarReady}
            showContentLoadingState={!hasResolvedSidebarEntity}
            onResizeStart={logic.startResize}
            onResizeEnd={logic.endResize}
            onHostLayoutUpdate={logic.updateViewerSidebarLayout}
            useDocumentFlowSidepanel
            hideDashboardSidebarCloseAction
            dashboardHeaderActions={
                <>
                    <LazyTooltip
                        content="Collapse sidebar"
                        placement="left"
                        render={
                            <Button
                                variant="ghost"
                                size="icon-xl"
                                aria-label="Collapse sidebar"
                                onClick={logic.collapseSidebar}
                            />
                        }
                    >
                        <ChevronRightIcon />
                    </LazyTooltip>
                    {originalUrl && (
                        <LazyTooltip
                            content="Open original"
                            placement="left"
                            render={
                                <Button
                                    variant="ghost"
                                    size="icon-xl"
                                    render={
                                        <a
                                            href={originalUrl}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            aria-label="Open original"
                                        />
                                    }
                                />
                            }
                        >
                            <ExternalLinkIcon />
                        </LazyTooltip>
                    )}
                </>
            }
        />
    )
}

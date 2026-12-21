import { useLogic } from '@/features/core/logic/use-logic'
import type { DashboardDisplayContext } from '../../action-bar/layout'
import type { DashboardLogic } from '../dashboard-logic'
import type { DashboardInnerProps } from '../../types'
import type { DashboardOverlayType } from '../../utils/dashboard-overlay-meta'
import type { DashboardColumnsLogic } from '../dashboard-columns-logic'
import { DashboardOverlaysLogic } from '../dashboard-overlays-logic'
import type { DashboardRouteOpenersLogic } from '../dashboard-route-openers-logic'

export type DashboardOverlaysParams = {
    props: DashboardInnerProps
    logic: DashboardLogic
    columnsLogic: DashboardColumnsLogic
    openersLogic: DashboardRouteOpenersLogic
    dashboardContext: DashboardDisplayContext
    activeOverlayType: DashboardOverlayType | null
}

export function useDashboardOverlays(params: DashboardOverlaysParams) {
    const { props, dashboardContext } = params
    return useLogic({
        LogicClass: DashboardOverlaysLogic,
        deps: {},
        inputs: {
            dashboard: {
                setActiveRoute: params.logic.setActiveRoute,
                setShowNotes: params.logic.setShowNotes,
                setShowSettings: params.logic.setShowSettings,
            },
            isNotesEditorDirty: params.logic.isNotesEditorDirty,
            openSettingsRoute: params.openersLogic.openSettingsRoute,
            hasActiveSidebarRoute: () =>
                params.columnsLogic.state.activeSidebarRoute != null,
            clearTranscriptContent: params.openersLogic.clearTranscriptContent,
            setIsSettingsOverlayRequested:
                params.columnsLogic.setIsSettingsOverlayRequested,
            dashboardContext,
            onSidebarRouteClosed: props.onSidebarRouteClosed,
            activeOverlayType: params.activeOverlayType,
        },
    })
}

export function getDashboardSize(
    props: DashboardInnerProps,
    dashboardContext: DashboardDisplayContext,
) {
    if (dashboardContext === 'sidebar') {
        return { dashboardWidth: '100%', dashboardHeight: '100%' }
    }
    return {
        dashboardWidth: props.previewViewportWidth
            ? `${props.previewViewportWidth}px`
            : '100vw',
        dashboardHeight: props.previewViewportHeight
            ? `${props.previewViewportHeight}px`
            : '100dvh',
    }
}

import { DashboardLogic } from '../dashboard-logic'
import type { DashboardDisplayContext } from '../../action-bar/layout'
import { useLogic } from '@/features/core/logic/use-logic'
import type { BrowserDeviceInfo } from '@/features/ui-environment/device-info'
import type { DashboardInnerProps } from '../../types'
import {
    DashboardEventRoutingLogic,
    type DashboardEventRoutingInputs,
} from '../dashboard-event-routing-logic'
import type { DashboardRouteVisibilityResult } from '../state/use-dashboard-route-visibility'
import type { DashboardRouteOpenersLogic } from '../dashboard-route-openers-logic'
import type { DashboardSearchNavigationLogic } from '../dashboard-search-navigation-logic'
import type { DashboardEditorCommandsLogic } from '../dashboard-editor-commands-logic'

export type DashboardEventRoutingParams = {
    handleDashboardRouteRequest: DashboardRouteOpenersLogic['handleDashboardRouteRequest']
    openNotesRoute: DashboardRouteOpenersLogic['openNotesRoute']
    canConsumeDashboardBack: DashboardRouteVisibilityResult['canConsumeDashboardBack']
    logic: DashboardLogic
    openSearchRoute: DashboardSearchNavigationLogic['openSearchRoute']
    addMentionToDashboardEditor: DashboardEditorCommandsLogic['addMentionToDashboardEditor']
    executeDashboardEditorCommand: DashboardEditorCommandsLogic['executeDashboardEditorCommand']
    viewNoteRoute: DashboardRouteOpenersLogic['viewNoteRoute']
    dashboardContext: DashboardDisplayContext
    props: DashboardInnerProps
    deviceInfo: BrowserDeviceInfo
}

export function useDashboardEventRouting(params: DashboardEventRoutingParams) {
    const {
        handleDashboardRouteRequest,
        openNotesRoute,
        canConsumeDashboardBack,
        logic,
        openSearchRoute,
        addMentionToDashboardEditor,
        executeDashboardEditorCommand,
        viewNoteRoute,
        dashboardContext,
        props,
        deviceInfo,
    } = params
    const inputs: DashboardEventRoutingInputs = {
        dashboardContext,
        isMobileAppWebView: deviceInfo.isMobileAppWebView,
        canConsumeDashboardBack,
        openRoute: handleDashboardRouteRequest,
        showNotes: openNotesRoute,
        addMention: addMentionToDashboardEditor,
        executeEditorCommand: executeDashboardEditorCommand,
        viewNote: viewNoteRoute,
        openSearchRoute,
        handleNotesRouteBack: logic.handleNotesRouteBack,
        deleteNotesForSelector: logic.deleteNotesForSelector,
    }
    useLogic({
        LogicClass: DashboardEventRoutingLogic,
        deps: {
            services: { logger: props.services.logger },
            events: props.events,
            promptTemplates: props.bgModules.promptTemplates,
        },
        inputs,
    })
}

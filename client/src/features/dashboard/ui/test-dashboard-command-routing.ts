import { setupLogicTest } from "@/features/core/tests/full-application";
import { resolveDashboardEditorCommandEditorId } from "../utils/dashboard-editor-lookup";
import { DashboardEditorCommandsLogic } from "./dashboard-editor-commands-logic";
import {
  DashboardEventRoutingLogic,
  type DashboardEventRoutingInputs,
} from "./dashboard-event-routing-logic";
import type { DashboardLogic, DashboardDependencies } from "./dashboard-logic";

export async function setupCommandRouting(
  dashboard: DashboardLogic,
  deps: DashboardDependencies,
) {
  const { services, globalLogic, bgModules } = deps;
  const { events } = globalLogic;
  const openSearchRoute = () => dashboard.setActiveRoute("search");
  const { logic: commands } = await setupLogicTest(
    {},
    () =>
      new DashboardEditorCommandsLogic({
        services,
        initialInputs: {
          resolveEditorId: (request) =>
            resolveDashboardEditorCommandEditorId(globalLogic, request),
          getEditor: (id) => globalLogic.getEditor(id),
          getPendingEditorCommands: (id) =>
            globalLogic.getPendingEditorCommands(id),
          enqueuePendingEditorCommand: (id, request) =>
            globalLogic.enqueuePendingEditorCommand(id, request),
          getCurrentContentEntityId: () =>
            globalLogic.state.currentContentEntity,
          hasActiveAgentSession: () => false,
          isInitialRouteResolved: () => true,
          openAgentChatRoute: () => dashboard.setActiveRoute("agent-chat"),
          openSearchRoute,
          shouldBlockAgentChat: () => false,
          openNotesRoute: dashboard.showNotesForDashboardRequest,
          events,
          initialEventBatch: undefined,
          dashboardContext: "dashboard",
          initialFocusedColumn: "search",
          initialRouteThreadRequest: undefined,
          shouldStartActionBarOnly: false,
          hasResolvedInitialRoute: true,
        },
      }),
  );
  const routingInputs: DashboardEventRoutingInputs = {
    dashboardContext: "dashboard",
    isMobileAppWebView: false,
    canConsumeDashboardBack: true,
    openRoute: ({ route }) => dashboard.setActiveRoute(route),
    handleNotesRouteBack: dashboard.handleNotesRouteBack,
    showNotes: dashboard.showNotesForDashboardRequest,
    viewNote: dashboard.viewNoteForSelector,
    openSearchRoute,
    addMention: commands.addMentionToDashboardEditor,
    executeEditorCommand: commands.executeDashboardEditorCommand,
    deleteNotesForSelector: dashboard.deleteNotesForSelector,
  };
  const { logic: routing } = await setupLogicTest(
    {},
    () =>
      new DashboardEventRoutingLogic({
        services,
        events,
        promptTemplates: bgModules.promptTemplates,
        initialInputs: routingInputs,
      }),
  );
  return { commands, routing, events, routingInputs };
}

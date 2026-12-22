import { useDomHost } from "@/features/core/logic/dom-host";
import { useDashboardEventRouting } from "../routes/use-dashboard-event-routing";
import { useDashboardFileDrop } from "./use-dashboard-file-drop";
import {
  getDashboardSize,
  useDashboardOverlays,
} from "./use-dashboard-overlays";
import { useDashboardInPageMcpHandlers } from "../routes/use-dashboard-in-page-mcp-handlers";
import { getDashboardRouteLayout } from "../routes/dashboard-route-layout";
import { DashboardEditorCommandsLogic } from "../dashboard-editor-commands-logic";
import { resolveDashboardEditorCommandEditorId } from "../../utils/dashboard-editor-lookup";
import { useLogic } from "@/features/core/logic/use-logic";
import type { DashboardInnerProps } from "../../types";
import type { DashboardInnerRouteState } from "./use-dashboard-inner-route-state";

export function useDashboardInnerOverlayState({
  props,
  routeModel,
}: {
  props: DashboardInnerProps;
  routeModel: DashboardInnerRouteState;
}) {
  const {
    uiContext,
    deviceInfo,
    dashboardContext,
    viewportSize,
    isMobilePhone,
    shouldUseSingleRouteLayout,
    initialFocusedColumn,
    logic,
    state,
    columnsLogic,
    navigationLogic,
    openersLogic,
    askSearchMode,
    secondaryColumn,
    hasResolvedInitialRoute,
    secondaryColumnSidebarOpenColumn,
    visibleActiveRoute,
    shouldShowDashboardSidebar,
    shouldRenderNotesAsSheet,
    activeOverlayType,
    canConsumeDashboardBack,
    hasCompletedFirstFrame,
  } = routeModel;
  const { logic: overlaysLogic, state: overlaysState } = useDashboardOverlays({
    props,
    logic,
    columnsLogic,
    openersLogic,
    dashboardContext,
    activeOverlayType,
  });
  // Callback refs are read apart from the Logic, so the compiler does not
  // treat the Logic itself as a ref.
  const { setSettingsHandle } = overlaysLogic;
  const {
    isMobileAccountMenuOpen,
    isMobileAccountMenuFullHeight,
    referenceSearchRequest,
    showUnsavedSettingsPrompt,
    isSavingSettingsBeforeClose,
  } = overlaysState;
  const {
    availableSurfaceStackWidth,
    sideColumnWidth,
    effectiveActiveSidebarMode,
    shouldForceActiveSidebarOverlay,
    focusedColumn,
    activeActionModes,
    effectiveIsActiveSidebarDockedInline,
  } = getDashboardRouteLayout({
    askSearchMode,
    secondaryColumn,
    state,
    dashboardContext,
    isMobilePhone,
    viewportWidth: viewportSize.width,
  });
  const { attach: setDashboardContainerElement } =
    overlaysLogic.dashboardContainer;
  const dashboardContainerElement = useDomHost(
    overlaysLogic.dashboardContainer,
    activeOverlayType != null ||
      shouldRenderNotesAsSheet ||
      (shouldUseSingleRouteLayout &&
        (isMobileAccountMenuOpen || referenceSearchRequest != null)),
  );
  const dashboardSidebarHostElement = useDomHost(
    overlaysLogic.dashboardSidebarHost,
    shouldShowDashboardSidebar &&
      (state.activeSidebarIsOpen ||
        state.activeSidebarShouldAnimate ||
        hasCompletedFirstFrame),
  );
  const secondaryColumnSidebarHostElement = useDomHost(
    overlaysLogic.secondaryColumnSidebarHost,
    secondaryColumnSidebarOpenColumn != null ||
      (shouldShowDashboardSidebar &&
        secondaryColumn != null &&
        hasCompletedFirstFrame),
  );
  const { logic: editorCommandsLogic } = useLogic({
    LogicClass: DashboardEditorCommandsLogic,
    deps: { services: { logger: uiContext.services.logger } },
    inputs: {
      resolveEditorId: (request) =>
        resolveDashboardEditorCommandEditorId(props.globalLogic, request),
      getEditor: (editorId) => props.globalLogic.getEditor(editorId),
      getPendingEditorCommands: (editorId) =>
        props.globalLogic.getPendingEditorCommands(editorId),
      enqueuePendingEditorCommand: (editorId, request) =>
        props.globalLogic.enqueuePendingEditorCommand(editorId, request),
      getCurrentContentEntityId: () =>
        props.globalLogic.state.currentContentEntity,
      hasActiveAgentSession: () =>
        navigationLogic.state.activeAgentSessionId != null,
      isInitialRouteResolved: columnsLogic.isInitialRouteResolved,
      openAgentChatRoute: navigationLogic.openAgentChatRoute,
      openSearchRoute: navigationLogic.openSearchRoute,
      shouldBlockAgentChat: navigationLogic.shouldBlockAgentChat,
      openNotesRoute: openersLogic.openNotesRoute,
      events: props.events,
      initialEventBatch: props.initialEventBatch,
      dashboardContext,
      initialFocusedColumn,
      initialRouteThreadRequest: props.initialRouteThreadRequest,
      shouldStartActionBarOnly: props.shouldStartActionBarOnly,
      hasResolvedInitialRoute,
    },
  });
  useDashboardInPageMcpHandlers({
    props,
    navigationLogic,
    openersLogic,
    dashboardContext,
  });
  const { openSearchRoute, syncAgentSessionRoute, selectUnifiedMode } =
    navigationLogic;
  const {
    openNotesRoute,
    openSettingsRoute,
    openNotesOverlayOrRoute,
    openViewsEditorOverlay,
    clearViewsRouteOpenRequest,
    handleDashboardRouteRequest,
    viewNoteRoute,
  } = openersLogic;
  const {
    executeDashboardEditorCommand,
    addViewToAIChat,
    addMentionToDashboardEditor,
    openAgentChatWithQuery,
  } = editorCommandsLogic;
  const { dashboardWidth, dashboardHeight } = getDashboardSize(
    props,
    dashboardContext,
  );
  const actionBarActiveRoute =
    dashboardContext === "sidebar"
      ? (visibleActiveRoute ?? undefined)
      : state.activeRoute;
  const {
    closeActiveSidebarRoute,
    openSettingsFromMobileAccountMenu,
    closeReferenceSearch,
    discardUnsavedSettingsAndClose,
    saveUnsavedSettingsAndClose,
    closeActiveOverlay,
    shouldCloseActiveOverlay,
  } = overlaysLogic;
  const { fileDropLogic, fileDropState } = useDashboardFileDrop({
    props,
    logic,
    isFileDragActive: state.isFileDragActive,
  });
  const { isFileDropOverlayOpen, droppedKindleImport } = fileDropState;
  const {
    handleFileDrop,
    handleFileDragEnter,
    handleFileDragOver,
    handleFileDragLeave,
    openFileDropOverlay,
    closeFileDropOverlay,
    openFilePicker,
    handleFilePickerChange,
    setFilePickerInput,
  } = fileDropLogic;
  useDashboardEventRouting({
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
  });
  return {
    overlaysLogic,
    setSettingsHandle,
    isMobileAccountMenuOpen,
    isMobileAccountMenuFullHeight,
    referenceSearchRequest,
    showUnsavedSettingsPrompt,
    isSavingSettingsBeforeClose,
    availableSurfaceStackWidth,
    sideColumnWidth,
    effectiveActiveSidebarMode,
    shouldForceActiveSidebarOverlay,
    focusedColumn,
    activeActionModes,
    effectiveIsActiveSidebarDockedInline,
    setDashboardContainerElement,
    dashboardContainerElement,
    dashboardSidebarHostElement,
    secondaryColumnSidebarHostElement,
    openSearchRoute,
    syncAgentSessionRoute,
    selectUnifiedMode,
    openSettingsRoute,
    openNotesOverlayOrRoute,
    openViewsEditorOverlay,
    clearViewsRouteOpenRequest,
    addViewToAIChat,
    openAgentChatWithQuery,
    dashboardWidth,
    dashboardHeight,
    actionBarActiveRoute,
    closeActiveSidebarRoute,
    openSettingsFromMobileAccountMenu,
    closeReferenceSearch,
    discardUnsavedSettingsAndClose,
    saveUnsavedSettingsAndClose,
    closeActiveOverlay,
    shouldCloseActiveOverlay,
    fileDropLogic,
    isFileDropOverlayOpen,
    droppedKindleImport,
    handleFileDrop,
    handleFileDragEnter,
    handleFileDragOver,
    handleFileDragLeave,
    openFileDropOverlay,
    closeFileDropOverlay,
    openFilePicker,
    handleFilePickerChange,
    setFilePickerInput,
  };
}

export type DashboardInnerOverlayState = ReturnType<
  typeof useDashboardInnerOverlayState
>;

import { createPortal } from "react-dom";
import { Button } from "@/features/core/ui/coss/button";
import type { ContextSidebarShellProps } from "@/features/core/ui/components/context-sidebar/types";
import { MobileBottomSheetPortal } from "@/features/mobile-bottom-sheet/ui";
import { PlusIcon } from "@/features/icons/ui";
import type { AgentChatViewProps } from "./agent-chat-view-props";
import type { AIChatLogic } from "./ai-chat-logic";
import type {
  AIChatState,
  AIChatViewSourceSnapshot,
} from "./ai-chat-logic-types";
import {
  AIChatHistorySidebar,
  AIChatHistorySidebarContent,
  type AIChatHistorySidebarContentProps,
} from "./ai-chat-history-sidebar";

type ContextSidebarMode = NonNullable<ContextSidebarShellProps["mode"]>;

const AI_CHAT_HISTORY_FULLSCREEN_MAX_WIDTH_PX = 560;

/**
 * Builds the thread history sidebar of the chat in its docked, overlay, host
 * and phone sheet forms, with the flags that its history buttons use. It calls
 * no hooks; it is a hook only so that the React Compiler memoises its result.
 */
export const useAgentChatThreadHistorySidebar = ({
  props,
  state,
  logic,
  viewSource,
  isAIChatReadOnly,
  shouldUseHoverInteractions,
  shadowRoot,
}: {
  props: AgentChatViewProps;
  state: Readonly<AIChatState>;
  logic: AIChatLogic;
  viewSource: AIChatViewSourceSnapshot;
  isAIChatReadOnly: boolean;
  shouldUseHoverInteractions: boolean;
  shadowRoot: ShadowRoot | null | undefined;
}) => {
  const canShowThreadHistorySidebar =
    (!isAIChatReadOnly || state.isHistoryOnlyThread) &&
    props.sharedThreadEntities == null;
  const shouldUseFullscreenThreadHistorySidebar =
    state.threadHistorySidebarAvailableWidth > 0 &&
    state.threadHistorySidebarAvailableWidth <
      AI_CHAT_HISTORY_FULLSCREEN_MAX_WIDTH_PX;
  const resolvedThreadHistorySidebarMode: ContextSidebarMode =
    shouldUseFullscreenThreadHistorySidebar
      ? "fullscreen"
      : (props.controlledHistorySidebarState?.mode ??
        state.threadHistorySidebarMode);
  const isThreadHistorySidebarVisible =
    props.controlledHistorySidebarState?.isOpen ??
    (state.showThreadHistory && state.isThreadHistorySidebarOpen);
  const usesControlledDashboardHistorySidebar =
    props.controlledHistorySidebarState != null;
  const shouldUseThreadHistoryMobileBottomSheet =
    props.renderHistorySidebarAsBottomSheet === true &&
    canShowThreadHistorySidebar;
  const shouldRenderThreadHistoryAsMobileBottomSheet =
    shouldUseThreadHistoryMobileBottomSheet && isThreadHistorySidebarVisible;
  const threadHistorySidebarContentProps: AIChatHistorySidebarContentProps = {
    touchMode: !shouldUseHoverInteractions,
    threadMenu: state.threadHistoryMenu,
    menuPortalContainer: shadowRoot,
    onOpenThreadMenu: logic.openThreadHistoryMenu,
    onCloseThreadMenu: logic.closeThreadHistoryMenu,
    history: logic.plugins.threadHistory,
    activeThreadId: state.threadId,
    loadingThreadId: state.loadingThreadId,
    deletingThreadId: state.deletingThreadId,
    deleteErrorMessage: state.deleteThreadError,
    isNewThreadDisabled: logic.getIsNewThreadDisabledFor(viewSource),
    onCreateNewThread: () => void logic.createNewThreadWithConfirmation(),
    onSelectThread: (threadId) => {
      props.controlledHistorySidebarState?.onThreadSelected?.();
      if (state.loadingThreadId === threadId) {
        return;
      }

      logic.loadThread(threadId);
    },
    onDeleteThread: (threadId) => void logic.deleteThread(threadId),
  };
  const threadHistorySidebar =
    !canShowThreadHistorySidebar ||
    shouldUseThreadHistoryMobileBottomSheet ? null : usesControlledDashboardHistorySidebar ? (
      <AIChatHistorySidebarContent {...threadHistorySidebarContentProps} />
    ) : (
      <AIChatHistorySidebar
        isOpen={isThreadHistorySidebarVisible}
        mode={resolvedThreadHistorySidebarMode}
        isDockedInline={resolvedThreadHistorySidebarMode === "locked"}
        {...threadHistorySidebarContentProps}
        onToggleOpen={
          props.controlledHistorySidebarState?.onToggleOpen ??
          logic.toggleThreadHistorySidebar
        }
        onMouseLeave={
          props.controlledHistorySidebarState?.onMouseLeave ??
          (resolvedThreadHistorySidebarMode === "overlay"
            ? logic.closeThreadHistorySidebarOverlayPreview
            : undefined)
        }
      />
    );
  const mobileThreadHistorySidebar =
    shouldRenderThreadHistoryAsMobileBottomSheet &&
    typeof document !== "undefined" ? (
      <MobileBottomSheetPortal
        portalContainer={shadowRoot ?? document.body}
        title={"Chat history"}
        ariaLabel={"Chat history"}
        contentVariant={"content"}
        bodyPadding={"default"}
        panelHeight={"90vh"}
        panelTestId={"dashboard-mobile-chat-history-sheet"}
        headerActions={
          <Button
            onClick={threadHistorySidebarContentProps.onCreateNewThread}
            disabled={threadHistorySidebarContentProps.isNewThreadDisabled}
            variant="default"
            size="sm"
          >
            <PlusIcon className="shrink-0" />
            {"New chat"}
          </Button>
        }
        onClose={logic.hideThreadHistorySidebar}
      >
        <div className="flex flex-auto min-h-0">
          <AIChatHistorySidebarContent
            {...threadHistorySidebarContentProps}
            showNewChatButton={false}
            compactSheetLayout
          />
        </div>
      </MobileBottomSheetPortal>
    ) : null;
  const shouldRenderThreadHistorySidebarExternally =
    threadHistorySidebar != null &&
    props.externalHistorySidebarHost != null &&
    (usesControlledDashboardHistorySidebar ||
      resolvedThreadHistorySidebarMode === "locked");
  const externalThreadHistorySidebar =
    shouldRenderThreadHistorySidebarExternally
      ? createPortal(
          threadHistorySidebar,
          props.externalHistorySidebarHost as HTMLElement,
        )
      : null;
  const isThreadHistorySidebarLockedExpanded =
    isThreadHistorySidebarVisible &&
    resolvedThreadHistorySidebarMode === "locked";
  const shouldShowDashboardNewChatButton =
    resolvedThreadHistorySidebarMode !== "locked";
  const shouldShowDashboardHistoryButton =
    props.showDashboardHistoryButton === true &&
    canShowThreadHistorySidebar &&
    !isThreadHistorySidebarLockedExpanded;
  const shouldShowInlineDashboardHistoryButton =
    props.displayContext === "dashboard" &&
    props.isUnifiedSurface !== true &&
    canShowThreadHistorySidebar &&
    !isThreadHistorySidebarLockedExpanded;
  const handleDashboardHistoryButtonClick =
    props.controlledHistorySidebarState?.onToggleOpen ??
    logic.previewThreadHistorySidebarOverlay;

  return {
    threadHistorySidebar,
    mobileThreadHistorySidebar,
    externalThreadHistorySidebar,
    shouldRenderThreadHistorySidebarExternally,
    shouldShowDashboardNewChatButton,
    shouldShowDashboardHistoryButton,
    shouldShowInlineDashboardHistoryButton,
    handleDashboardHistoryButtonClick,
  };
};

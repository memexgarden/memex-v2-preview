import { lazySurface } from "@/features/core/ui/lazy-surface";
import { useEffect, type FC } from "react";
import { useOverlay } from "@/features/core/ui/components/overlay";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { ConfirmationDialog } from "@/features/core/ui/components/confirmation-dialog";
import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { AIChatLogic } from "./ai-chat-logic";
import type {
  AIChatLogicIdentityDependencies,
  AIChatLogicProps,
} from "./ai-chat-logic-types";
import type { AgentChatViewProps } from "./agent-chat-view-props";
import { AIChatReferenceCountersLogic } from "./ai-chat-reference-counters-logic";
import { CHAT_TYPOGRAPHY_STYLE } from "@/features/core/ui/components/shared-composer/types";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import { isAskAIGlobalDebugOverrideEnabled } from "./debug";
import { lazySearchContainer } from "@/features/core/live/ui/lazy-app-ui-modules";
import { lazyTagPicker } from "@/features/core/live/ui/lazy-ui-modules";
import { AgentChatPromptTemplates } from "./agent-chat-prompt-templates";
import { AgentChatShareDropdown } from "./agent-chat-share-dropdown";
import {
  AgentChatHistoryOnlyNotice,
  AgentChatSendMessageError,
  AgentChatThreadLoadError,
} from "./agent-chat-thread-notices";
import { useAgentChatThreadHistorySidebar } from "./agent-chat-thread-history-sidebar";
import { AgentChatThreadLoadingSkeleton } from "./agent-chat-thread-loading-skeleton";
import { AgentChatThreadMessages } from "./agent-chat-thread-messages";
import {
  AgentChatDashboardTopBar,
  AgentChatExternalTopBarButtons,
  AgentChatInlineToolbar,
} from "./agent-chat-top-bars";
import { AgentChatUserComposer } from "./agent-chat-user-composer";
import { useAgentChatViewModel } from "./agent-chat-view-model";

// Only an unconfigured provider or a model access setup renders these, so
// the empty composer does not load their code.
const ProviderConnectionGate = lazySurface(() =>
  import("./provider-connection-gate").then(
    (module) => module.ProviderConnectionGate,
  ),
);
const ProviderConnectionOverlay = lazySurface(() =>
  import("./provider-connection-gate").then(
    (module) => module.ProviderConnectionOverlay,
  ),
);

export const AgentChatView: FC<
  AgentChatViewProps &
    Pick<AIChatLogicProps, "buildReferenceRuntime"> &
    Pick<AIChatLogicIdentityDependencies, "createVoiceInputs">
> = (props) => {
  const context = useUIContext();
  // The global values AIChatLogic reacts to (auth gate) and
  // the ones render derives the model, credit and draft values from.
  const globalState = useLogicState(context.globalLogic);
  const settingsState = useLogicState(context.globalLogic.plugins.settings);
  const hasUser = globalState.user != null;
  const hasAuthSession = globalState.hasAuthSession;
  const userEntitlements = globalState.user?.entitlements;
  const storedAiChatSettings = settingsState.settings?.aiChat;
  const logicInputs2 = {
    hasUser,
    hasAuthSession,
    events: context.events,
    uiCapabilities: context.uiCapabilities,
    shadowRoot: context.shadowRoot,
    ...props,
    controlledThreadHistorySidebarIsOpen:
      props.controlledHistorySidebarState?.isOpen,
  };
  const { state, logic } = useLogic({
    LogicClass: AIChatLogic,
    deps: {
      services: context.services,
      globalLogic: context.globalLogic,
      bgModules: context.bgModules,
      storage: context.storage,
      createVoiceInputs: props.createVoiceInputs,
    },
    inputs: logicInputs2,
  });
  const viewSource = logic.getViewSource({
    state,
    storedAiChatSettings,
    userEntitlements,
  });
  const {
    state: { counters: externalReferenceCounters },
  } = useLogic({
    LogicClass: AIChatReferenceCountersLogic,
    deps: {},
    inputs: {
      referenceMap: state.referenceMap,
      contentEntities: globalState.contentEntities,
    },
  });
  const shouldShowProviderConnectionGate =
    props.requireProviderConnection === true &&
    !state.isHistoryOnlyThread &&
    state.providerRuntimeConnectionState === "unconfigured";
  const canUseCustomModels = logic.modelSelection.canUseCustomAiModels;
  const debugAskAIEnabled =
    state.debugAskAIEnabled || isAskAIGlobalDebugOverrideEnabled();
  const popoverOverlay1 = useOverlay({
    kind: "popover",
    onClose: logic.closeShareDropdown,
    targetRef: state.shareAnchorElement ?? null,
    placement: "bottom-end",
    width: 320,
    portalContainer: context.shadowRoot ?? undefined,
    isOpen: state.isShareDropdownOpen,
  });
  if (debugAskAIEnabled) {
    context.services.logger.debug("[AskAI][ai-chat-view] render", {
      threadId: state.threadId,
      agentSessionId: props.agentSessionId ?? state.threadId,
      draftEditorGeneration: state.draftEditorGeneration,
      loadState: state.loadState,
      threadLoadState: state.threadLoadState,
      isStreaming: state.isStreaming,
      authGateState: state.authGateState,
      externalUnifiedComposerHostPresent: props.renderUnifiedSurface != null,
      renderTopLevelComposerExternally: props.renderTopLevelComposerExternally,
      messages: state.messages.map((message) => ({
        id: message.id,
        role: message.llmMessage?.role ?? "draft",
      })),
    });
  }

  const viewModel = useAgentChatViewModel({ props, state, logic, viewSource });
  const {
    activeDraftEditMode,
    activeDraftMessage,
    canShareThread,
    currentSharedThreadLink,
    hasSendMessageError,
    hasThreadTimelineRows,
    isAIChatReadOnly,
    isInitialDraftComposerReady,
    isSidebarDisplay,
    isSurfaceActive,
    isThreadSwitching,
    isUnifiedComposerActive,
    lastMessageIndex,
    shouldExternalizeActiveDraft,
    shouldInsetThreadTimeline,
    shouldRenderPromptTemplates,
    shouldRenderThreadLoadErrorInMessageList,
    shouldRenderThreadMessages,
    shouldShowThreadLoadingSkeleton,
    shouldUseThreadMessageListPadding,
    threadTopInsetClassName,
  } = viewModel;
  // Effect: 250 ms timer that preloads the lazy reference search and tag picker chunks once the chat is idle.
  useEffect(() => {
    if (
      !isSurfaceActive ||
      state.loadState === "running" ||
      isThreadSwitching ||
      state.isStreaming
    ) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      void Promise.all([
        lazySearchContainer.load(),
        lazyTagPicker.load(),
      ]).catch((error) => {
        context.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "AI chat inline overlay preloading",
            errorClass: "red",
          },
        });
      });
    }, 250);
    return () => window.clearTimeout(timeoutId);
  }, [
    context.bgModules.errorHandling,
    isSurfaceActive,
    isThreadSwitching,
    state.isStreaming,
    state.loadState,
  ]);
  const renderUserComposer = (
    msg: (typeof state.messages)[number],
    index: number,
    isActiveDraftMessage: boolean,
  ) => (
    <AgentChatUserComposer
      viewProps={props}
      state={state}
      logic={logic}
      viewSource={viewSource}
      viewModel={viewModel}
      debugAskAIEnabled={debugAskAIEnabled}
      canUseCustomModels={canUseCustomModels}
      externalReferenceCounters={externalReferenceCounters}
      msg={msg}
      index={index}
      isActiveDraftMessage={isActiveDraftMessage}
    />
  );

  const {
    threadHistorySidebar,
    mobileThreadHistorySidebar,
    externalThreadHistorySidebar,
    shouldRenderThreadHistorySidebarExternally,
    shouldShowDashboardNewChatButton,
    shouldShowDashboardHistoryButton,
    shouldShowInlineDashboardHistoryButton,
    handleDashboardHistoryButtonClick,
  } = useAgentChatThreadHistorySidebar({
    props,
    state,
    logic,
    viewSource,
    isAIChatReadOnly,
    shouldUseHoverInteractions:
      globalState.deviceInfo.shouldUseHoverInteractions,
    shadowRoot: context.shadowRoot,
  });
  const isNewThreadDisabled = logic.getIsNewThreadDisabledFor(viewSource);
  const createNewThread = () => void logic.createNewThreadWithConfirmation();
  const isInExternalTopBar =
    props.externalTopBarLeadingHost != null &&
    props.externalTopBarActionsHost != null;
  const externalTopBarButtons = isInExternalTopBar ? (
    <AgentChatExternalTopBarButtons
      leadingHost={props.externalTopBarLeadingHost as HTMLElement}
      actionsHost={props.externalTopBarActionsHost as HTMLElement}
      shouldShowHistoryButton={shouldShowDashboardHistoryButton}
      shouldShowNewChatButton={shouldShowDashboardNewChatButton}
      isNewThreadDisabled={isNewThreadDisabled}
      canShareThread={canShareThread}
      onHistory={handleDashboardHistoryButtonClick}
      onCreateNewThread={createNewThread}
      onOpenShareDropdown={logic.openShareDropdown}
      setShareButtonElement={(element) => logic.setShareButtonElement(element)}
    />
  ) : null;
  const externalDashboardTopBar =
    props.isUnifiedSurface === true &&
    props.renderUnifiedSurface != null &&
    isUnifiedComposerActive &&
    !isInExternalTopBar ? (
      <AgentChatDashboardTopBar
        shouldShowHistoryButton={shouldShowDashboardHistoryButton}
        shouldShowNewChatButton={shouldShowDashboardNewChatButton}
        isNewThreadDisabled={isNewThreadDisabled}
        onHistory={handleDashboardHistoryButtonClick}
        onCreateNewThread={createNewThread}
      />
    ) : null;

  const hasComposerSlot =
    shouldExternalizeActiveDraft && activeDraftEditMode === "edit";
  // With messages on screen the composer overlays the timeline, which ends
  // with space for it; otherwise it sits below the list.
  const shouldOverlayThreadComposer =
    hasThreadTimelineRows && activeDraftMessage != null && !hasComposerSlot;
  const content = (
    <div
      ref={(element) => logic.setChatSurfaceElement(element)}
      data-memex-t3-chat=""
      style={CHAT_TYPOGRAPHY_STYLE}
      className={
        "flex flex-col h-full min-h-0 overflow-hidden relative w-full text-sm leading-relaxed text-foreground antialiased"
      }
    >
      <ConfirmationDialog logic={logic.plugins.confirmation} />
      {externalTopBarButtons}
      {externalThreadHistorySidebar}
      {mobileThreadHistorySidebar}
      <div className={"relative flex-1 min-h-0 w-full flex items-stretch"}>
        {props.controlledHistorySidebarState == null &&
          !shouldRenderThreadHistorySidebarExternally &&
          threadHistorySidebar}
        <div className={"relative flex-1 min-w-0 min-h-0 flex flex-col"}>
          {shouldShowProviderConnectionGate ? (
            <ProviderConnectionGate
              bgModules={context.bgModules}
              globalLogic={context.globalLogic}
              services={context.services}
              isDashboard={props.displayContext === "dashboard"}
              onConnected={
                logic.modelSelection.refreshProviderRuntimeConnection
              }
            />
          ) : (
            <>
              {((!props.isUnifiedSurface && !isAIChatReadOnly) ||
                props.onClose) && (
                <AgentChatInlineToolbar
                  shouldShowInlineDashboardHistoryButton={
                    shouldShowInlineDashboardHistoryButton
                  }
                  shouldShowNewChatButton={shouldShowDashboardNewChatButton}
                  isNewThreadDisabled={isNewThreadDisabled}
                  onHistory={handleDashboardHistoryButtonClick}
                  onCreateNewThread={createNewThread}
                  onClose={props.onClose}
                />
              )}
              <div
                className={cn(
                  "relative w-full min-w-0 h-full min-h-0 mx-auto my-0 flex-1 flex flex-col items-center",
                  props.isUnifiedSurface ? "max-w-184" : "max-w-none",
                  props.useExternalInnerColumn && "max-w-full m-0",
                )}
              >
                <div
                  data-testid={"ai-chat-message-list"}
                  onScroll={logic.handleMessageListScroll}
                  ref={(element) => logic.setMessageListElement(element)}
                  className={cn(
                    "flex-auto overflow-hidden flex flex-col box-border w-full max-w-184 relative min-h-0",
                    "justify-normal",
                    shouldExternalizeActiveDraft || shouldInsetThreadTimeline
                      ? "pt-0"
                      : shouldUseThreadMessageListPadding
                        ? threadTopInsetClassName
                        : "pt-0",
                    shouldUseThreadMessageListPadding ? "pr-2" : "pr-0",
                    shouldUseThreadMessageListPadding ? "pl-2" : "pl-0",
                    shouldUseThreadMessageListPadding &&
                      isSidebarDisplay &&
                      "px-1",
                  )}
                >
                  {!(
                    shouldExternalizeActiveDraft || shouldInsetThreadTimeline
                  ) && !shouldUseThreadMessageListPadding ? (
                    <div
                      aria-hidden="true"
                      className="h-(--memex-ai-chat-content-top-offset) shrink-0"
                    />
                  ) : null}
                  {shouldShowThreadLoadingSkeleton && (
                    <AgentChatThreadLoadingSkeleton />
                  )}
                  {shouldRenderThreadLoadErrorInMessageList && (
                    <AgentChatThreadLoadError message={state.threadLoadError} />
                  )}
                  {hasSendMessageError &&
                    (!shouldRenderThreadMessages ||
                      activeDraftMessage == null) && (
                      <AgentChatSendMessageError
                        message={state.sendMessageError}
                        inset
                        onDismiss={logic.dismissSendMessageError}
                      />
                    )}
                  {state.isHistoryOnlyThread && (
                    <AgentChatHistoryOnlyNotice
                      canStartNewChat={props.readOnly !== true}
                      onStartNewChat={() => void logic.createNewThread()}
                    />
                  )}
                  {shouldRenderThreadMessages && (
                    <AgentChatThreadMessages
                      viewProps={props}
                      state={state}
                      logic={logic}
                      viewSource={viewSource}
                      viewModel={viewModel}
                      externalReferenceCounters={externalReferenceCounters}
                      isInExternalTopBar={isInExternalTopBar}
                      hasComposerSlot={hasComposerSlot}
                      shouldOverlayThreadComposer={shouldOverlayThreadComposer}
                      renderUserComposer={renderUserComposer}
                    />
                  )}
                  {shouldRenderPromptTemplates &&
                    !shouldExternalizeActiveDraft && (
                      <div
                        className={cn(
                          "h-full flex items-start justify-center pt-2 pr-2 pb-2 pl-2",
                          shouldExternalizeActiveDraft ? "pt-0" : "pt-6",
                          !isInitialDraftComposerReady && "hidden",
                        )}
                      >
                        <AgentChatPromptTemplates
                          logic={logic}
                          state={state}
                          viewSource={viewSource}
                        />
                      </div>
                    )}
                </div>
              </div>
            </>
          )}
        </div>
        {state.isModelAccessSetupOpen ? (
          <ProviderConnectionOverlay
            onClose={() => logic.modelSelection.setModelAccessSetupOpen(false)}
            bgModules={context.bgModules}
            globalLogic={context.globalLogic}
            services={context.services}
            isDashboard={props.displayContext === "dashboard"}
            title={"Access premium models"}
            subtitle={
              "Add an API key or subscription to access premium models."
            }
            onConnected={logic.modelSelection.connectModelAccess}
          />
        ) : null}
      </div>
      {state.isShareDropdownOpen ? (
        <AgentChatShareDropdown
          overlay={popoverOverlay1}
          state={state}
          logic={logic}
          canShareThread={canShareThread}
          currentSharedThreadLink={currentSharedThreadLink}
        />
      ) : null}
    </div>
  );
  return props.renderUnifiedSurface
    ? props.renderUnifiedSurface({
        topBar: externalDashboardTopBar,
        content,
        composer:
          !shouldShowProviderConnectionGate &&
          shouldRenderThreadMessages &&
          hasComposerSlot &&
          activeDraftMessage
            ? renderUserComposer(activeDraftMessage, lastMessageIndex, true)
            : null,
      })
    : content;
};

import { MessagePanel } from "@/features/core/ui/components/message-panel";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { LibraryIcon } from "@/features/icons/ui";
import type { AgentChatViewProps } from "./agent-chat-view-props";
import { AIChatLogic } from "./ai-chat-logic";
import type {
  AIChatState,
  AIChatViewSourceSnapshot,
} from "./ai-chat-logic-types";
import { AIChatMessageComposer } from "./ai-chat-message-composer";
import { AgentChatPromptTemplates } from "./agent-chat-prompt-templates";
import {
  AgentChatSendMessageError,
  AgentChatStopError,
  AgentChatThreadLoadError,
} from "./agent-chat-thread-notices";
import type { AgentChatViewModel } from "./agent-chat-view-model";
import { hasNonWhitespaceText } from "./message-display";

/**
 * The composer of one user message. A draft of the unified surface renders in
 * the external composer slot instead, with its notices and prompt templates.
 */
export const AgentChatUserComposer = ({
  viewProps: props,
  state,
  logic,
  viewSource,
  viewModel,
  debugAskAIEnabled,
  canUseCustomModels,
  externalReferenceCounters,
  msg,
  index,
  isActiveDraftMessage,
}: {
  viewProps: AgentChatViewProps;
  state: Readonly<AIChatState>;
  logic: AIChatLogic;
  viewSource: AIChatViewSourceSnapshot;
  viewModel: AgentChatViewModel;
  debugAskAIEnabled: boolean;
  canUseCustomModels: boolean;
  externalReferenceCounters: Record<string, number>;
  msg: AIChatState["messages"][number];
  index: number;
  isActiveDraftMessage: boolean;
}) => {
  const {
    sentMessages,
    activeDraftMessage,
    lastMessageIndex,
    isAnonymousAuthBlocked,
    hasAssistantResponse,
    isAIChatReadOnly,
    shouldExternalizeActiveDraft,
    shouldCenterEmptyUnifiedComposer,
    shouldShowEmptyUnifiedComposerTitle,
    isUnifiedComposerActive,
    isSidebarDisplay,
    hasSendMessageError,
    shouldRenderPromptTemplates,
    isInitialDraftComposerReady,
    shouldRenderThreadLoadErrorExternally,
  } = viewModel;
  const isLastMessage = index === lastMessageIndex;
  const isSentUserMessage = msg.llmMessage?.role === "user";
  const resolvedEditMode = state.editModes?.[msg.id] ?? "view";
  const isStreamingSentMessage =
    state.isStreaming &&
    isSentUserMessage &&
    sentMessages.length > 0 &&
    sentMessages[sentMessages.length - 1]?.id === msg.id;
  const isFollowUpDraftComposer =
    isActiveDraftMessage && sentMessages.length > 0;
  const isRunningComposer =
    state.isStreaming &&
    (isActiveDraftMessage ||
      (isStreamingSentMessage && activeDraftMessage == null)) &&
    !(isFollowUpDraftComposer && hasNonWhitespaceText(msg.content)) &&
    // An edit of a queued message owns the composer: no Stop then.
    !(isActiveDraftMessage && state.editingQueuedFollowUpId != null);
  const isUnifiedPrimaryComposer =
    props.isUnifiedSurface &&
    isActiveDraftMessage &&
    resolvedEditMode === "edit";
  const shouldRenderExternally =
    shouldExternalizeActiveDraft && isUnifiedPrimaryComposer;
  const showAnonymousSignupGate =
    isAnonymousAuthBlocked &&
    isFollowUpDraftComposer &&
    props.readOnly !== true;

  const composer = (
    <div className={"flex w-full flex-col gap-2"}>
      {isRunningComposer && state.hasStopFailed && (
        // The composer can float over the timeline.
        <div className="rounded-xl bg-background">
          <AgentChatStopError onDismiss={logic.dismissStopError} />
        </div>
      )}
      <AIChatMessageComposer
        key={`${logic.getEditorCacheId(msg.id.toString())}:${
          state.draftEditorGeneration
        }`}
        logic={logic}
        viewProps={props}
        msg={msg}
        index={index}
        isLastMessage={isLastMessage}
        isSentUserMessage={isSentUserMessage}
        isActiveDraftMessage={isActiveDraftMessage}
        isUnifiedPrimaryComposer={isUnifiedPrimaryComposer}
        isRunningComposer={isRunningComposer}
        resolvedEditMode={resolvedEditMode}
        debugAskAIEnabled={debugAskAIEnabled}
        canUseCustomModels={canUseCustomModels}
        usesProviderNativeModelSelector={
          AIChatLogic.usesProviderNativeModelSelector
        }
        canChangeSelectedModel={AIChatLogic.canChangeSelectedModel}
        isAIChatReadOnly={isAIChatReadOnly}
        isAnonymousAuthBlocked={isAnonymousAuthBlocked}
        showAnonymousSignupGate={showAnonymousSignupGate}
        hasAssistantResponse={hasAssistantResponse}
        shouldShowEmptyUnifiedComposerTitle={
          shouldShowEmptyUnifiedComposerTitle
        }
        isUnifiedComposerActive={isUnifiedComposerActive}
        externalReferenceCounters={externalReferenceCounters}
      />
    </div>
  );

  if (!shouldRenderExternally) {
    return composer;
  }

  return (
    <div
      data-testid={"ai-chat-external-unified-composer"}
      data-empty-dashboard-centered={String(shouldCenterEmptyUnifiedComposer)}
      className={cn(
        "mx-auto w-full max-w-184 px-3 pt-1 pb-3 flex flex-col gap-3 sm:px-6",
        isSidebarDisplay && "px-1.5 sm:px-3",
        isUnifiedComposerActive
          ? "relative visible pointer-events-auto"
          : "absolute inset-0 invisible pointer-events-none",
      )}
    >
      {shouldShowEmptyUnifiedComposerTitle ? (
        <MessagePanel
          icon={<LibraryIcon />}
          title={
            <>
              Your knowledge at
              <br />
              your fingertips
            </>
          }
          size="compact"
          className="flex-none"
        />
      ) : null}
      {composer}
      {hasSendMessageError && (
        <div className={"w-full"}>
          {
            <AgentChatSendMessageError
              message={state.sendMessageError}
              onDismiss={logic.dismissSendMessageError}
            />
          }
        </div>
      )}
      {shouldRenderPromptTemplates && (
        <div className={cn("w-full", !isInitialDraftComposerReady && "hidden")}>
          <AgentChatPromptTemplates
            logic={logic}
            state={state}
            viewSource={viewSource}
          />
        </div>
      )}
      {shouldRenderThreadLoadErrorExternally && (
        <div className={"w-full"}>
          <AgentChatThreadLoadError message={state.threadLoadError} />
        </div>
      )}
    </div>
  );
};

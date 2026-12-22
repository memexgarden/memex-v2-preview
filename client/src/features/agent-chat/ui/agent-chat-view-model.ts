import { extractReferencesFromTiptapJSON } from "@app/common/features/annotations/util/construct-annotation-storage-object";
import type { AgentChatViewProps } from "./agent-chat-view-props";
import type { AIChatLogic } from "./ai-chat-logic";
import type {
  AIChatState,
  AIChatViewSourceSnapshot,
} from "./ai-chat-logic-types";
import { getSendModelErrorFor } from "../utils/ai-chat-model-source";
import { isChatModelLoadingFor } from "../utils/ai-chat-model-picker";

/**
 * The values that the chat view derives from its state and props. It calls no
 * hooks; it is a hook only so that the React Compiler memoises its result.
 */
export const useAgentChatViewModel = ({
  props,
  state,
  logic,
  viewSource,
}: {
  props: AgentChatViewProps;
  state: Readonly<AIChatState>;
  logic: AIChatLogic;
  viewSource: AIChatViewSourceSnapshot;
}) => {
  const sentMessages = state.messages.filter((m) => m.llmMessage !== undefined);
  const hasAssistantResponse = state.messages.some(
    (message) => message.llmMessage?.role === "assistant",
  );
  const latestCompletedAssistantMessageId = state.messages
    .toReversed()
    .find((message) => message.llmMessage?.role === "assistant")?.id;
  const lastMessageIndex = state.messages.length - 1;
  const lastMessage =
    lastMessageIndex >= 0 ? state.messages[lastMessageIndex] : null;
  const latestSentUserMessage = state.messages
    .toReversed()
    .find((message) => message.llmMessage?.role === "user");
  const latestSentUserMessageId = latestSentUserMessage?.id ?? null;
  const isStreamingMessage = state.isStreaming;
  const optimisticReadContentIds =
    isStreamingMessage && latestSentUserMessage
      ? [
          ...extractReferencesFromTiptapJSON({
            content: latestSentUserMessage.content.content ?? [],
          }).referenceContentIds,
        ]
      : [];
  const hasThreadLoadError =
    state.threadLoadState === "error" &&
    typeof state.threadLoadError === "string" &&
    state.threadLoadError.trim().length > 0;
  const hasSendMessageError =
    typeof state.sendMessageError === "string" &&
    state.sendMessageError.trim().length > 0;
  const isThreadSwitching = state.threadLoadState === "running";
  const shouldShowThreadLoadingSkeleton = isThreadSwitching;
  const isAnonymousAuthBlocked = state.authGateState === "blocked";
  const isAIChatReadOnly =
    props.readOnly === true ||
    isAnonymousAuthBlocked ||
    state.isHistoryOnlyThread;
  const isSurfaceActive = props.isSurfaceActive !== false;

  const canCreateSharedThreadLink =
    !isAIChatReadOnly &&
    Boolean(state.threadId) &&
    sentMessages.length > 0 &&
    state.threadLoadState !== "running";
  const currentSharedThreadLink = state.threadId
    ? (state.sharedThreadLinks.find(
        (link) => link.contentId === state.threadId,
      ) ?? null)
    : null;
  const canShareThread =
    canCreateSharedThreadLink && hasAssistantResponse && !state.isStreaming;
  const activeDraftMessage =
    lastMessageIndex >= 0 &&
    state.messages[lastMessageIndex]?.llmMessage == null
      ? state.messages[lastMessageIndex]
      : null;
  const activeDraftMessageId = activeDraftMessage?.id ?? null;
  const activeDraftEditMode =
    activeDraftMessageId == null
      ? null
      : (state.editModes?.[activeDraftMessageId] ?? "view");
  const activeDraftEditorId =
    activeDraftMessageId == null
      ? null
      : logic.getEditorCacheId(activeDraftMessageId.toString());
  const isInitialDraftComposerReady =
    activeDraftEditorId != null &&
    logic.composer.isInitialComposerEditorReady(activeDraftEditorId, state);
  const hasPendingInstantExecuteCommand =
    activeDraftEditorId != null &&
    logic.composer.hasPendingInstantExecuteCommand(activeDraftEditorId, state);
  // From its first frame an instant execute shows the draft as sent and the
  // run as working; the composer that sends it stays mounted but hidden.
  const instantExecuteDraft =
    activeDraftMessage != null &&
    activeDraftEditorId != null &&
    !state.isStreaming &&
    logic.composer.isInstantExecuteInFlight(activeDraftEditorId, state)
      ? activeDraftMessage
      : null;
  // A model the client knows is unusable gets its error instead of a run.
  const instantExecuteShowsWorking =
    instantExecuteDraft != null &&
    (isChatModelLoadingFor(viewSource) ||
      getSendModelErrorFor(viewSource) == null);
  const instantExecuteDraftContent =
    instantExecuteDraft != null && activeDraftEditorId != null
      ? logic.composer.getInstantExecuteDraftContent(
          activeDraftEditorId,
          instantExecuteDraft.content,
          state,
        )
      : null;
  const instantExecuteAssistantRowId =
    instantExecuteShowsWorking && instantExecuteDraft != null
      ? Number(instantExecuteDraft.id) + 1
      : null;
  const instantExecuteReadContentIds = instantExecuteDraftContent
    ? [
        ...extractReferencesFromTiptapJSON({
          content: instantExecuteDraftContent.content ?? [],
        }).referenceContentIds,
      ]
    : [];
  const isInstantExecuteDraftActive =
    hasPendingInstantExecuteCommand || instantExecuteDraft != null;
  const shouldRenderTopLevelComposerExternally =
    props.isUnifiedSurface === true &&
    props.renderTopLevelComposerExternally === true &&
    props.renderUnifiedSurface != null;
  const hasChatLoadingState =
    state.loadState === "running" ||
    state.threadLoadState === "running" ||
    state.isStreaming;

  const isVanillaChatThread =
    sentMessages.length === 0 && !hasChatLoadingState && !hasThreadLoadError;
  const shouldExternalizeActiveDraft =
    shouldRenderTopLevelComposerExternally &&
    sentMessages.length === 0 &&
    !isInstantExecuteDraftActive &&
    !shouldShowThreadLoadingSkeleton;
  const shouldRenderThreadLoadErrorExternally =
    hasThreadLoadError && shouldExternalizeActiveDraft;
  const shouldRenderThreadLoadErrorInMessageList =
    hasThreadLoadError && !shouldRenderThreadLoadErrorExternally;
  const shouldUseThreadMessageListPadding =
    props.isUnifiedSurface === true &&
    shouldRenderTopLevelComposerExternally &&
    (sentMessages.length > 0 ||
      shouldShowThreadLoadingSkeleton ||
      isInstantExecuteDraftActive ||
      shouldRenderThreadLoadErrorInMessageList);
  const hasThreadTimelineRows =
    instantExecuteDraft != null ||
    state.messages.length > (activeDraftMessage == null ? 0 : 1);
  // List padding lets thread rows scroll under the floating top bar.
  const threadTopInsetClassName = "pt-(--memex-search-results-top-offset,0px)";
  const shouldInsetThreadTimeline =
    shouldUseThreadMessageListPadding && hasThreadTimelineRows;
  const shouldRenderThreadMessages =
    !isThreadSwitching &&
    state.messages.length > 0 &&
    (!hasThreadLoadError || shouldRenderThreadLoadErrorExternally);
  const isSidebarDisplay = props.displayContext === "sidebar";
  const shouldCenterEmptyUnifiedComposer =
    props.centerEmptyUnifiedComposer === true &&
    props.displayContext === "dashboard" &&
    isVanillaChatThread;
  const shouldShowEmptyUnifiedComposerTitle =
    shouldCenterEmptyUnifiedComposer ||
    (props.showEmptyUnifiedComposerTitle === true &&
      props.displayContext === "dashboard" &&
      isVanillaChatThread);
  const isUnifiedComposerActive = props.isUnifiedComposerActive !== false;
  // The templates mount with the draft, so their list loads while the editor
  // starts, and show once the editor is on screen.
  const shouldRenderPromptTemplates =
    !isAIChatReadOnly &&
    activeDraftEditorId != null &&
    !isThreadSwitching &&
    !isStreamingMessage &&
    !isInstantExecuteDraftActive &&
    !hasThreadLoadError &&
    sentMessages.length === 0;

  return {
    sentMessages,
    hasAssistantResponse,
    latestCompletedAssistantMessageId,
    lastMessageIndex,
    isStreamingMessage,
    optimisticReadContentIds,
    hasSendMessageError,
    isThreadSwitching,
    shouldShowThreadLoadingSkeleton,
    isAnonymousAuthBlocked,
    isAIChatReadOnly,
    isSurfaceActive,
    currentSharedThreadLink,
    canShareThread,
    activeDraftMessage,
    activeDraftEditMode,
    isInitialDraftComposerReady,
    instantExecuteDraft,
    instantExecuteDraftContent,
    instantExecuteAssistantRowId,
    instantExecuteReadContentIds,
    shouldExternalizeActiveDraft,
    shouldRenderThreadLoadErrorExternally,
    shouldRenderThreadLoadErrorInMessageList,
    shouldUseThreadMessageListPadding,
    hasThreadTimelineRows,
    threadTopInsetClassName,
    shouldInsetThreadTimeline,
    shouldRenderThreadMessages,
    isSidebarDisplay,
    shouldCenterEmptyUnifiedComposer,
    shouldShowEmptyUnifiedComposerTitle,
    isUnifiedComposerActive,
    shouldRenderPromptTemplates,
  };
};

export type AgentChatViewModel = ReturnType<typeof useAgentChatViewModel>;

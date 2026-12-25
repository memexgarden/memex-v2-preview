import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import type { AgentChatViewProps } from "./agent-chat-view-props";
import type { AIChatLogic } from "./ai-chat-logic";
import type { AIChatState } from "./ai-chat-logic-types";
import { AIChatInput } from "./ai-chat-input";
import {
  getSelectedThinkingLevelFor,
  isChatModelLoadingFor,
  getSelectedModelPickerValueFor,
  getOpenRouterSelectedModelIdsFor,
  getSelectedModelsFor,
  getFavoriteModelIdsFor,
  getSelectedSpeedFor,
  getIncludeWebResultsFor,
  getModelPickerProvidersFor,
  getModelPickerModelsFor,
} from "../utils/ai-chat-model-picker";
import {
  getOpenRouterApiKeyStatusFor,
  getHasValidOpenRouterApiKeyFor,
} from "../utils/ai-chat-model-access";

const EMPTY_MOBILE_DASHBOARD_COMPOSER_MIN_HEIGHT = "160px";

type AIChatMessageComposerProps = {
  logic: AIChatLogic;
  viewProps: AgentChatViewProps;
  msg: AIChatState["messages"][number];
  index: number;
  isLastMessage: boolean;
  isSentUserMessage: boolean;
  isActiveDraftMessage: boolean;
  isUnifiedPrimaryComposer: boolean | undefined;
  isRunningComposer: boolean;
  resolvedEditMode: "edit" | "view";
  debugAskAIEnabled: boolean;
  canUseCustomModels: boolean;
  usesProviderNativeModelSelector: boolean;
  canChangeSelectedModel: boolean;
  isAIChatReadOnly: boolean;
  isAnonymousAuthBlocked: boolean;
  showAnonymousSignupGate: boolean;
  hasAssistantResponse: boolean;
  shouldShowEmptyUnifiedComposerTitle: boolean;
  isUnifiedComposerActive: boolean;
  externalReferenceCounters: Record<string, number>;
};

/**
 * Passes the message and view props to the composer input. These props can
 * change when the chat view renders again.
 */
export const AIChatMessageComposer = ({
  logic,
  viewProps,
  msg,
  index,
  isLastMessage,
  isSentUserMessage,
  isActiveDraftMessage,
  isUnifiedPrimaryComposer,
  isRunningComposer,
  resolvedEditMode,
  debugAskAIEnabled,
  canUseCustomModels,
  usesProviderNativeModelSelector,
  canChangeSelectedModel,
  isAIChatReadOnly,
  isAnonymousAuthBlocked,
  showAnonymousSignupGate,
  hasAssistantResponse,
  shouldShowEmptyUnifiedComposerTitle,
  isUnifiedComposerActive,
  externalReferenceCounters,
}: AIChatMessageComposerProps) => (
  <AIChatMessageComposerInput
    logic={logic}
    viewProps={viewProps}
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
    usesProviderNativeModelSelector={usesProviderNativeModelSelector}
    canChangeSelectedModel={canChangeSelectedModel}
    isAIChatReadOnly={isAIChatReadOnly}
    isAnonymousAuthBlocked={isAnonymousAuthBlocked}
    showAnonymousSignupGate={showAnonymousSignupGate}
    hasAssistantResponse={hasAssistantResponse}
    shouldShowEmptyUnifiedComposerTitle={shouldShowEmptyUnifiedComposerTitle}
    isUnifiedComposerActive={isUnifiedComposerActive}
    externalReferenceCounters={externalReferenceCounters}
  />
);

/**
 * Observes the model, key and per-message fields of the chat state that the
 * input shows, so it renders again only when one of them changes.
 */
const AIChatMessageComposerInput = ({
  logic,
  viewProps,
  msg,
  index,
  isLastMessage,
  isSentUserMessage,
  isActiveDraftMessage,
  isUnifiedPrimaryComposer,
  isRunningComposer,
  resolvedEditMode,
  debugAskAIEnabled,
  canUseCustomModels,
  usesProviderNativeModelSelector,
  canChangeSelectedModel,
  isAIChatReadOnly,
  isAnonymousAuthBlocked,
  showAnonymousSignupGate,
  hasAssistantResponse,
  shouldShowEmptyUnifiedComposerTitle,
  isUnifiedComposerActive,
  externalReferenceCounters,
}: AIChatMessageComposerProps) => {
  const context = useUIContext();
  const globalState = useLogicState(context.globalLogic);
  const settingsState = useLogicState(context.globalLogic.plugins.settings);
  const state = useLogicState(logic);
  const viewSource = logic.getViewSource({
    state,
    storedAiChatSettings: settingsState.settings?.aiChat,
    userEntitlements: globalState.user?.entitlements,
  });
  return (
    <AIChatInput
      logic={logic}
      debugAskAIEnabled={debugAskAIEnabled}
      editorId={logic.getEditorCacheId(msg.id.toString())}
      onContentRendered={() => {
        if (isSentUserMessage) {
          logic.restoreUserMessageFromStoredContent(msg.id);
        }
      }}
      onInitialDisplayReady={() =>
        logic.composer.markInitialComposerEditorReady(
          logic.getEditorCacheId(msg.id.toString()),
        )
      }
      onFocus={() => {
        logic.setActiveEditorId(msg.id.toString());
        logic.setEditMode(msg.id.toString(), "edit");
      }}
      onConfirm={(options) =>
        logic.composer.confirmMessage(msg, {
          index,
          isLastMessage,
          debugAskAIEnabled,
          options,
        })
      }
      onCancel={() => logic.cancelMessageEdit(msg.id.toString())}
      selectedModelValue={getSelectedModelPickerValueFor(viewSource)}
      onSelectedModelChange={(value) =>
        void logic.modelSelection.selectModel(value)
      }
      selectedThinkingLevel={getSelectedThinkingLevelFor(viewSource)}
      onSelectedThinkingLevelChange={(value) =>
        void logic.modelSelection.setSelectedThinkingLevel(value)
      }
      selectedModels={getSelectedModelsFor(viewSource)}
      modelPickerProviders={getModelPickerProvidersFor(viewSource)}
      modelPickerModels={getModelPickerModelsFor(viewSource)}
      favoriteModelIds={getFavoriteModelIdsFor(viewSource)}
      onToggleFavoriteModel={(value) =>
        void logic.modelSelection.toggleFavoriteModel(value)
      }
      onSelectFavoriteModel={logic.modelSelection.selectFavoriteModel}
      selectedSpeed={getSelectedSpeedFor(viewSource)}
      onSelectedSpeedChange={(value) =>
        void logic.modelSelection.setSelectedSpeed(value)
      }
      includeWebResults={getIncludeWebResultsFor(viewSource)}
      onIncludeWebResultsToggle={() =>
        void logic.modelSelection.toggleIncludeWebResults()
      }
      onReconnectProvider={logic.modelSelection.requestProviderReconnectFor}
      modelPreferenceError={state.modelPreferenceError}
      selectedModelIds={getOpenRouterSelectedModelIdsFor(viewSource)}
      hasOpenRouterKey={
        canUseCustomModels && getHasValidOpenRouterApiKeyFor(viewSource)
      }
      openRouterKeyStatus={getOpenRouterApiKeyStatusFor(viewSource)}
      isSavingOpenRouterKey={state.openRouterKeySaveState === "running"}
      openRouterKeySaveError={state.openRouterKeySaveError}
      openRouterKeyMutationResult={state.openRouterKeyMutationResult}
      openRouterKeyOptimisticStatus={state.openRouterKeyOptimisticStatus}
      canUseCustomModels={canUseCustomModels}
      providerNativeModelSelector={usesProviderNativeModelSelector}
      modelSelectionEnabled={canChangeSelectedModel}
      isModelLoading={isChatModelLoadingFor(viewSource)}
      onRequestModelSelectionUpgrade={() =>
        void logic.modelSelection.requestUpgradeForModelSelection()
      }
      onRequestModelAccessSetup={
        usesProviderNativeModelSelector &&
        state.providerRuntimeConnectionState !== "configured"
          ? logic.modelSelection.requestProviderForInsufficientCredits
          : undefined
      }
      isModelPickerOpen={state.isModelPickerOpen}
      onModelSelectorOpen={logic.modelSelection.loadSelectedModelMetadata}
      onRefreshModels={logic.modelSelection.refreshSelectedModelMetadata}
      isRefreshingModels={
        state.providerRuntimeModelsLoadState === "running" ||
        state.availableModelsLoadState === "running"
      }
      onModelPickerToggle={(isOpen) =>
        void logic.modelSelection.setModelPickerOpen(isOpen)
      }
      openRouterKeyDraft={state.openRouterKeyDraft}
      onOpenRouterKeyDraftChange={logic.modelSelection.setOpenRouterKeyDraft}
      onSaveOpenRouterKey={() =>
        void logic.modelSelection.saveOpenRouterKeyAndLoadModels()
      }
      onRemoveOpenRouterKey={() =>
        void logic.modelSelection.removeOpenRouterKey()
      }
      availableModelsLoadState={
        usesProviderNativeModelSelector &&
        !getHasValidOpenRouterApiKeyFor(viewSource)
          ? state.providerRuntimeModelsLoadState
          : state.availableModelsLoadState
      }
      availableModelsError={
        usesProviderNativeModelSelector &&
        !getHasValidOpenRouterApiKeyFor(viewSource)
          ? state.providerRuntimeModelsLoadError
          : state.availableModelsLoadError
      }
      isRunning={isRunningComposer}
      onStop={() => logic.stopStream({ preservePartialResponse: true })}
      queuedFollowUpMessages={
        isLastMessage ? state.queuedFollowUpMessages : undefined
      }
      onSteerQueuedFollowUpMessage={(messageId) =>
        void logic.followUpQueue
          .steerQueuedFollowUpMessage(messageId)
          .catch((error) =>
            logic.followUpQueue.handleQueuedFollowUpSteeringError(error),
          )
      }
      steeringQueuedFollowUpId={
        isLastMessage ? state.steeringQueuedFollowUpId : undefined
      }
      editingQueuedFollowUpId={
        isLastMessage && msg.llmMessage == null
          ? state.editingQueuedFollowUpId
          : undefined
      }
      sendsDuringRun={
        state.isStreaming && isLastMessage && msg.llmMessage == null
      }
      runCanSteer={state.isStreaming && state.activeRunSupportsSteering}
      onAlternateSend={() =>
        logic.followUpQueue.sendFollowUpWhileRunning(Number(msg.id), true)
      }
      onEditLatestQueuedFollowUpMessage={() =>
        logic.followUpQueue.editLatestQueuedFollowUp()
      }
      hidePrimaryAction={viewProps.readOnly}
      placeholder={
        shouldShowEmptyUnifiedComposerTitle
          ? "Ask questions about everything you saved or organise your library"
          : "Ask anything. Reference content with @"
      }
      mobileMinHeight={
        shouldShowEmptyUnifiedComposerTitle
          ? EMPTY_MOBILE_DASHBOARD_COMPOSER_MIN_HEIGHT
          : undefined
      }
      editable={!isAIChatReadOnly}
      submitLabel={isSentUserMessage ? "Rerun" : "Send"}
      focusWhenReady={
        isUnifiedComposerActive &&
        isLastMessage &&
        !msg.llmMessage &&
        resolvedEditMode === "edit"
      }
      // It can appear after the person sent a message and moved on.
      keepTextInUse={isActiveDraftMessage && index > 0}
      content={msg.content}
      onContentChanged={(content) => {
        if (debugAskAIEnabled) {
          context.services.logger.debug(
            "[AskAI][ai-chat-view] onContentChanged",
            {
              messageId: msg.id,
            },
          );
        }
        logic.handleMessageContentChanged(msg.id.toString(), content);
      }}
      onDraftContentChanged={(content) => {
        if (debugAskAIEnabled) {
          context.services.logger.debug(
            "[AskAI][ai-chat-view] onDraftContentChanged",
            {
              messageId: msg.id,
            },
          );
        }
        logic.handleMessageContentChanged(msg.id.toString(), content);
      }}
      editMode={resolvedEditMode}
      isSearchOpen={state.isSearchOpen?.[msg.id]}
      onSearchToggle={(isOpen) =>
        logic.setSearchOpen(msg.id.toString(), isOpen)
      }
      onSearchSelect={(entity) => {
        return logic.handleSearchSelect(msg.id.toString(), entity);
      }}
      isTagPickerOpen={state.isTagPickerOpen?.[msg.id]}
      onTagPickerToggle={(isOpen) =>
        logic.setTagPickerOpen(msg.id.toString(), isOpen)
      }
      onTagSelect={(tag) => logic.handleTagSelect(msg.id.toString(), tag)}
      externalReferenceCounters={externalReferenceCounters}
      isUnifiedSurface={viewProps.isUnifiedSurface}
      isActiveDraft={isActiveDraftMessage}
      isTopLevelUnifiedDraft={false}
      isUnifiedPrimaryComposer={isUnifiedPrimaryComposer}
      onShareThread={hasAssistantResponse ? logic.openShareDropdown : undefined}
      onReferenceSearchStateChange={viewProps.onReferenceSearchStateChange}
      {...viewProps}
      readOnly={isAIChatReadOnly}
      onReadOnlyActivation={
        isAnonymousAuthBlocked || viewProps.onAnonymousAuthRequest != null
          ? viewProps.onAnonymousAuthRequest
          : undefined
      }
      showAnonymousSignupGate={showAnonymousSignupGate}
    />
  );
};

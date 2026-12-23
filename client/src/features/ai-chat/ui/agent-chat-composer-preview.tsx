import { forwardRef } from "react";
import {
  type AIChatSelectedModel,
  DEFAULT_AI_CHAT_MODEL,
  DEFAULT_AI_CHAT_SELECTED_MODEL_IDS,
} from "@app/common/features/ai-chat/types";
import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import type { MemexEditorRef } from "@/features/editor/types";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import { AIChatLogic } from "./ai-chat-logic";
import type {
  AIChatLogicIdentityDependencies,
  AIChatLogicProps,
} from "./ai-chat-logic-types";
import type { AIChatInputProps } from "./ai-chat-input-props";
import { isAskAIGlobalDebugOverrideEnabled } from "./debug";
import { AIChatInput } from "./ai-chat-input";

type AgentChatComposerPreviewProps = Pick<
  AIChatInputProps,
  | "editorId"
  | "onConfirm"
  | "onCancel"
  | "placeholder"
  | "minHeight"
  | "editable"
  | "editMode"
  | "focusWhenReady"
  | "content"
  | "onContentChanged"
  | "onDraftContentChanged"
  | "onReferenceSearchStateChange"
  | "hidePrimaryAction"
  | "hideMentionAction"
  | "hideModelSelector"
  | "hideFooterActions"
  | "disableVoiceInput"
  | "showBeforeInitialDisplayReady"
> &
  Pick<AIChatLogicProps, "buildReferenceRuntime"> &
  Pick<AIChatLogicIdentityDependencies, "createVoiceInputs">;

const DEFAULT_AGENT_CHAT_PREVIEW_MODELS: AIChatSelectedModel[] =
  DEFAULT_AI_CHAT_SELECTED_MODEL_IDS.map((id) => ({ id }));

export const AgentChatComposerPreview = forwardRef<
  MemexEditorRef,
  AgentChatComposerPreviewProps
>((props, ref) => {
  const context = useUIContext();
  // The global values AIChatLogic reacts to (auth gate).
  const globalState = useLogicState(context.globalLogic);
  const hasUser = globalState.user != null;
  const hasAuthSession = globalState.hasAuthSession;
  const logicInputs1 = {
    hasUser,
    hasAuthSession,
    events: context.events,
    uiCapabilities: context.uiCapabilities,
    shadowRoot: context.shadowRoot,
    disableThreadBootstrap: true,
    buildReferenceRuntime: props.buildReferenceRuntime,
  };
  const { logic } = useLogic({
    LogicClass: AIChatLogic,
    deps: {
      services: context.services,
      globalLogic: context.globalLogic,
      bgModules: context.bgModules,
      storage: context.storage,
      createVoiceInputs: props.createVoiceInputs,
    },
    inputs: logicInputs1,
  });
  return (
    <AIChatInput
      logic={logic}
      debugAskAIEnabled={isAskAIGlobalDebugOverrideEnabled()}
      ref={ref}
      editorId={props.editorId}
      minHeight={props.minHeight}
      selectedModelValue={DEFAULT_AI_CHAT_MODEL}
      onSelectedModelChange={() => undefined}
      selectedThinkingLevel={"auto"}
      onSelectedThinkingLevelChange={() => undefined}
      selectedModels={DEFAULT_AGENT_CHAT_PREVIEW_MODELS}
      selectedModelIds={DEFAULT_AI_CHAT_SELECTED_MODEL_IDS}
      hasOpenRouterKey={false}
      isModelPickerOpen={false}
      onModelPickerToggle={() => undefined}
      openRouterKeyDraft={""}
      openRouterKeyStatus={null}
      onOpenRouterKeyDraftChange={() => undefined}
      onSaveOpenRouterKey={() => undefined}
      availableModelsLoadState={"pristine"}
      availableModelsError={null}
      onConfirm={props.onConfirm}
      onCancel={props.onCancel}
      placeholder={props.placeholder}
      editable={props.editable}
      editMode={props.editMode}
      focusWhenReady={props.focusWhenReady}
      content={props.content}
      onContentChanged={props.onContentChanged}
      onDraftContentChanged={props.onDraftContentChanged}
      hidePrimaryAction={props.hidePrimaryAction}
      hideMentionAction={props.hideMentionAction}
      hideModelSelector={props.hideModelSelector}
      hideFooterActions={props.hideFooterActions}
      disableVoiceInput={props.disableVoiceInput ?? true}
      showBeforeInitialDisplayReady={props.showBeforeInitialDisplayReady}
      onReferenceSearchStateChange={props.onReferenceSearchStateChange}
    />
  );
});

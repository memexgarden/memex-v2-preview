import type { JSONContent } from "@tiptap/core";
import type { MemexEditorRef } from "@/features/editor/types";
import type { EditorConfirmEditOptions } from "@/features/dashboard/types";
import { AI_CHAT_AUTO_MODEL_ID } from "@app/common/features/ai-chat/constants";
import type {
  EditorVoiceInputPlugin,
  EditorVoiceInputLogicProps,
} from "@/features/voice-input/ui/editor-voice-input/logic";
import type { AIChatComposerProps } from "./ai-chat-composer-types";
import type { AIChatComposerUiState, AIChatState } from "./ai-chat-logic-types";
import type { AIChatOperationContext } from "./ai-chat-operation-context";

export type AIChatComposerStateContext = Pick<
  AIChatOperationContext,
  "events" | "getState" | "setState"
>;

function getComposerRefs(
  ctx: Pick<AIChatOperationContext, "fields">,
  editorId: string,
) {
  let refs = ctx.fields.composerRefs.get(editorId);
  if (!refs) {
    refs = {
      editor: null,
    };
    ctx.fields.composerRefs.set(editorId, refs);
  }
  return refs;
}

function getDefaultComposerUiState(): AIChatComposerUiState {
  return {
    isModelDropdownOpen: false,
    isOpenRouterKeyManagerOpen: false,
    isInitialEditorDisplayReady: false,
    instantExecute: {
      confirmed: false,
      observedRunning: false,
      completed: false,
    },
  };
}

export function getComposerUiState(
  ctx: Pick<AIChatOperationContext, "getState">,
  editorId: string,
  state = ctx.getState(),
): AIChatComposerUiState {
  return state.composerUiByEditorId[editorId] ?? getDefaultComposerUiState();
}

function setComposerUiState(
  ctx: AIChatComposerStateContext,
  editorId: string,
  updates: Partial<AIChatComposerUiState>,
): void {
  const current = getComposerUiState(ctx, editorId);
  ctx.setState({
    composerUiByEditorId: {
      ...ctx.getState().composerUiByEditorId,
      [editorId]: { ...current, ...updates },
    },
  });
  if (
    !current.isOpenRouterKeyManagerOpen &&
    ctx.getState().composerUiByEditorId[editorId]?.isOpenRouterKeyManagerOpen
  ) {
    ctx.events.emitDetached({
      type: "openRouterKeyManagerOpened",
      editorId,
    });
  }
}

export function resetComposerInstantExecute(
  ctx: AIChatComposerStateContext,
  editorId?: string,
): void {
  const entries = ctx.getState().composerUiByEditorId;
  if (editorId != null) {
    const current = entries[editorId];
    if (!current?.instantExecute.confirmed) return;
    setComposerUiState(ctx, editorId, {
      instantExecute: {
        confirmed: false,
        observedRunning: false,
        completed: false,
      },
    });
    return;
  }
  let changed = false;
  const next: Record<string, AIChatComposerUiState> = {};
  for (const [key, value] of Object.entries(entries)) {
    if (value.instantExecute.confirmed) {
      changed = true;
      next[key] = {
        ...value,
        instantExecute: {
          confirmed: false,
          observedRunning: false,
          completed: false,
        },
      };
    } else {
      next[key] = value;
    }
  }
  if (changed) {
    ctx.setState({ composerUiByEditorId: next });
  }
}

/**
 * Receives a composer's props after each commit, from the composer's own
 * Logic, and reacts to the changes that need the chat Logic.
 */
export function updateComposer(
  ctx: Pick<
    AIChatOperationContext,
    | "deps"
    | "events"
    | "fields"
    | "getSignal"
    | "getState"
    | "plugins"
    | "setState"
  >,
  props: AIChatComposerProps,
): void {
  const previous = ctx.fields.composerProps.get(props.editorId);
  ctx.fields.composerProps.set(props.editorId, props);
  const refs = getComposerRefs(ctx, props.editorId);
  refs.latestContent = props.content;

  if (
    !previous ||
    previous.content !== props.content ||
    previous.modelSelectionEnabled !== props.modelSelectionEnabled ||
    previous.isRunning !== props.isRunning ||
    previous.availableModelsLoadState !== props.availableModelsLoadState ||
    previous.selectedModelIds.join("\n") !==
      props.selectedModelIds.join("\n") ||
    previous.providerNativeModelSelector !== props.providerNativeModelSelector
  ) {
    syncComposerAfterRender(ctx, props.editorId);
  }
  if (
    !previous ||
    previous.selectedModelValue !== props.selectedModelValue ||
    previous.hasOpenRouterKey !== props.hasOpenRouterKey ||
    previous.readOnly !== props.readOnly ||
    previous.isRunning !== props.isRunning ||
    previous.hidePrimaryAction !== props.hidePrimaryAction ||
    previous.hideFooterActions !== props.hideFooterActions ||
    previous.editMode !== props.editMode
  ) {
    updateComposerVoiceInputs(ctx, props.editorId);
  }
}

function syncComposerAfterRender(
  ctx: Pick<
    AIChatOperationContext,
    "events" | "fields" | "getSignal" | "getState" | "setState"
  >,
  editorId: string,
): void {
  const props = ctx.fields.composerProps.get(editorId);
  if (!props || ctx.getSignal().aborted) return;
  const composerUi = getComposerUiState(ctx, editorId);
  if (props.modelSelectionEnabled === false && composerUi.isModelDropdownOpen) {
    setComposerUiState(ctx, editorId, { isModelDropdownOpen: false });
  }
  if (!props.providerNativeModelSelector) {
    props.onModelSelectorOpen?.();
  }
  if (props.onContentRendered && props.content != null) {
    props.onContentRendered();
  }
  const current = getComposerUiState(ctx, editorId);
  if (!current.instantExecute.confirmed) return;
  if (props.isRunning && !current.instantExecute.observedRunning) {
    setComposerUiState(ctx, editorId, {
      instantExecute: {
        ...current.instantExecute,
        observedRunning: true,
      },
    });
  } else if (
    current.instantExecute.observedRunning &&
    !props.isRunning &&
    !current.instantExecute.completed
  ) {
    setComposerUiState(ctx, editorId, {
      instantExecute: { ...current.instantExecute, completed: true },
    });
  }
}

/**
 * Reads the global editor command queue live. Render passes the chat
 * state so the value is read again on each chat state change.
 */
export function hasPendingInstantExecuteCommand(
  ctx: Pick<AIChatOperationContext, "deps">,
  editorId: string,
  _state: Readonly<AIChatState>,
): boolean {
  return (ctx.deps.globalLogic.getPendingEditorCommands?.(editorId) ?? []).some(
    (command) =>
      command.operations.some(
        (operation) =>
          operation.type === "confirmEdit" &&
          operation.options?.instantExecute === true,
      ),
  );
}

/**
 * An instant execute runs through the draft composer: the command fills
 * and confirms it, then the send moves the draft into the thread. Until
 * then the timeline shows the draft as already sent.
 */
export function isInstantExecuteInFlight(
  ctx: Pick<AIChatOperationContext, "deps" | "getState">,
  editorId: string,
  state: Readonly<AIChatState>,
): boolean {
  return (
    hasPendingInstantExecuteCommand(ctx, editorId, state) ||
    getComposerUiState(ctx, editorId, state).instantExecute.confirmed
  );
}

/** The prompt of an instant execute, before the composer holds it. */
export function getInstantExecuteDraftContent(
  ctx: Pick<AIChatOperationContext, "deps">,
  editorId: string,
  draftContent: JSONContent,
  _state: Readonly<AIChatState>,
): JSONContent {
  for (const command of ctx.deps.globalLogic.getPendingEditorCommands?.(
    editorId,
  ) ?? []) {
    const operation = command.operations.find(
      (candidate) => candidate.type === "setDocumentContent",
    );
    if (operation?.type === "setDocumentContent") {
      return operation.content;
    }
  }
  return draftContent;
}

export function setComposerEditorRef(
  ctx: Pick<AIChatOperationContext, "fields">,
  editorId: string,
  instance: MemexEditorRef | null,
  forwardedRef?:
    | ((instance: MemexEditorRef | null) => void)
    | { current: MemexEditorRef | null }
    | null,
): void {
  getComposerRefs(ctx, editorId).editor = instance;
  if (typeof forwardedRef === "function") {
    forwardedRef(instance);
  } else if (forwardedRef) {
    forwardedRef.current = instance;
  }
}

export function onComposerContentChanged(
  ctx: Pick<AIChatOperationContext, "deps" | "fields">,
  editorId: string,
  content: JSONContent,
): void {
  const props = ctx.fields.composerProps.get(editorId);
  if (!props) return;
  getComposerRefs(ctx, editorId).latestContent = content;
  if (props.debugAskAIEnabled) {
    ctx.deps.services.logger.debug("[AskAI][ai-chat-input] content changed", {
      editorId,
      editMode: props.editMode,
    });
  }
  props.onDraftContentChanged?.(content);
}

export function onComposerConfirm(
  ctx: Pick<
    AIChatOperationContext,
    "events" | "fields" | "getState" | "setState"
  >,
  editorId: string,
  options?: EditorConfirmEditOptions,
): void {
  const props = ctx.fields.composerProps.get(editorId);
  if (!props) return;
  if (options?.instantExecute) {
    const current = getComposerUiState(ctx, editorId);
    setComposerUiState(ctx, editorId, {
      instantExecute: { ...current.instantExecute, confirmed: true },
    });
  }
  const content = getComposerRefs(ctx, editorId).latestContent;
  if (content != null) props.onContentChanged?.(content);
  getComposerRefs(ctx, editorId).editor?.onBlur();
  props.onConfirm(options);
}

export function onComposerActivation(
  ctx: Pick<AIChatOperationContext, "fields">,
  editorId: string,
): void {
  const props = ctx.fields.composerProps.get(editorId);
  if (props?.readOnly && props.onReadOnlyActivation) {
    props.onReadOnlyActivation();
    return;
  }
  props?.onFocus?.();
}

export function onInactiveComposerMouseDown(
  ctx: Pick<AIChatOperationContext, "fields">,
  editorId: string,
): void {
  const props = ctx.fields.composerProps.get(editorId);
  if (props?.readOnly && props.onReadOnlyActivation) {
    props.onReadOnlyActivation();
    return;
  }
  getComposerRefs(ctx, editorId).editor?.focusWithoutHostScroll(true);
}

export function toggleComposerModelDropdown(
  ctx: Pick<
    AIChatOperationContext,
    "events" | "fields" | "getState" | "setState"
  >,
  editorId: string,
): void {
  const current = getComposerUiState(ctx, editorId);
  const isModelDropdownOpen = !current.isModelDropdownOpen;
  setComposerUiState(ctx, editorId, { isModelDropdownOpen });
  if (isModelDropdownOpen)
    ctx.fields.composerProps.get(editorId)?.onModelSelectorOpen?.();
}

export function setComposerModelDropdownOpen(
  ctx: AIChatComposerStateContext,
  editorId: string,
  isModelDropdownOpen: boolean,
): void {
  setComposerUiState(ctx, editorId, { isModelDropdownOpen });
}

export function setComposerOpenRouterKeyManagerOpen(
  ctx: AIChatComposerStateContext,
  editorId: string,
  isOpenRouterKeyManagerOpen: boolean,
): void {
  setComposerUiState(ctx, editorId, { isOpenRouterKeyManagerOpen });
}

export function markComposerInitialDisplayReady(
  ctx: Pick<
    AIChatOperationContext,
    "events" | "fields" | "getState" | "setState"
  >,
  editorId: string,
): void {
  setComposerUiState(ctx, editorId, { isInitialEditorDisplayReady: true });
  ctx.fields.composerProps.get(editorId)?.onInitialDisplayReady?.();
}

function getComposerVoiceInputProps(
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "events" | "fields" | "getState" | "setState"
  >,
  editorId: string,
  props = ctx.fields.composerProps.get(editorId),
): EditorVoiceInputLogicProps {
  const refs = getComposerRefs(ctx, editorId);
  const editorRef = {
    get current() {
      return refs.editor;
    },
  } as { current: MemexEditorRef | null };
  return {
    voiceCaptureService: ctx.deps.services.voiceCapture,
    mediaTranscription: ctx.deps.bgModules.mediaTranscription,
    browserFile: ctx.deps.services.browserFile,
    editorRef,
    modelSelection:
      props?.selectedModelValue === AI_CHAT_AUTO_MODEL_ID
        ? ({ kind: "auto" } as const)
        : {
            kind: "custom" as const,
            modelId: props?.selectedModelValue ?? "",
            fundingSource: "byok" as const,
          },
    disabled:
      props?.readOnly ||
      props?.isRunning ||
      props?.hidePrimaryAction === true ||
      props?.hideFooterActions === true ||
      props?.editMode !== "edit",
    onSend: (userActionId: string) =>
      onComposerConfirm(ctx, editorId, { userActionId }),
  };
}

export function getComposerVoiceInputLogic(
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "events" | "fields" | "getState" | "plugins" | "setState"
  >,
  editorId: string,
  props: AIChatComposerProps,
): EditorVoiceInputPlugin {
  return ctx.plugins.voiceInputs.get(
    editorId,
    getComposerVoiceInputProps(ctx, editorId, props),
  );
}

function updateComposerVoiceInputs(
  ctx: Pick<
    AIChatOperationContext,
    | "deps"
    | "events"
    | "fields"
    | "getSignal"
    | "getState"
    | "plugins"
    | "setState"
  >,
  editorId: string,
): void {
  if (ctx.getSignal().aborted) return;
  ctx.plugins.voiceInputs.updateComposerInputs(
    editorId,
    getComposerVoiceInputProps(ctx, editorId),
  );
}

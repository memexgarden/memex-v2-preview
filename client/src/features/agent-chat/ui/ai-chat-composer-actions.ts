import type { JSONContent } from "@tiptap/core";

import { MemexEditorRef } from "@/features/editor/ui";
import type { EditorConfirmEditOptions } from "@/features/dashboard/types";
import type { AIChatComposerProps } from "./ai-chat-composer-types";
import type { AIChatComposerUiState, AIChatState } from "./ai-chat-logic-types";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import { confirmMessage } from "./ai-chat-composer-confirm";
import {
  getComposerUiState,
  getComposerVoiceInputLogic,
  getInstantExecuteDraftContent,
  hasPendingInstantExecuteCommand,
  isInstantExecuteInFlight,
  markComposerInitialDisplayReady,
  onComposerActivation,
  onComposerConfirm,
  onComposerContentChanged,
  onInactiveComposerMouseDown,
  setComposerEditorRef,
  setComposerModelDropdownOpen,
  setComposerOpenRouterKeyManagerOpen,
  toggleComposerModelDropdown,
  updateComposer,
} from "./ai-chat-composer-state";
import {
  isInitialComposerEditorReady,
  markInitialComposerEditorReady,
} from "./ai-chat-main-view";

/**
 * The actions of the chat composers. They read and change the state of the
 * chat Logic through the operation context.
 */
export function createAIChatComposerActions(
  ctx: Pick<
    AIChatOperationContext,
    | "aiChatSettings"
    | "continueReadOnlyThreadInNewThread"
    | "defaultChatModel"
    | "deps"
    | "events"
    | "fields"
    | "generateThreadId"
    | "getEditorCacheId"
    | "getInputs"
    | "getSignal"
    | "getState"
    | "getViewSource"
    | "handleSendMessageError"
    | "hasValidOpenRouterApiKey"
    | "insufficientCreditsDisplayMessage"
    | "loadOpenRouterFavoriteModelDetails"
    | "loadSelectedModelMetadata"
    | "openRouterApiKey"
    | "openRouterSelectedModelIds"
    | "plugins"
    | "registerCleanup"
    | "resolveContentEntityByAnyId"
    | "selectedModelSelection"
    | "selectedThinkingLevel"
    | "sendNextQueuedFollowUpMessage"
    | "setState"
    | "subscribe"
    | "waitForInitialization"
  >,
) {
  return {
    getComposerUiState(
      editorId: string,
      state = ctx.getState(),
    ): AIChatComposerUiState {
      return getComposerUiState(ctx, editorId, state);
    },
    /**
     * Receives a composer's props after each commit, from the composer's own
     * Logic, and reacts to the changes that need the chat Logic.
     */
    updateComposer(props: AIChatComposerProps): void {
      return updateComposer(ctx, props);
    },
    /**
     * Reads the global editor command queue live. Render passes the chat
     * state so the value is read again on each chat state change.
     */
    hasPendingInstantExecuteCommand(
      editorId: string,
      _state: Readonly<AIChatState>,
    ): boolean {
      return hasPendingInstantExecuteCommand(ctx, editorId, _state);
    },
    /**
     * An instant execute runs through the draft composer: the command fills
     * and confirms it, then the send moves the draft into the thread. Until
     * then the timeline shows the draft as already sent.
     */
    isInstantExecuteInFlight(
      editorId: string,
      state: Readonly<AIChatState>,
    ): boolean {
      return isInstantExecuteInFlight(ctx, editorId, state);
    },
    /** The prompt of an instant execute, before the composer holds it. */
    getInstantExecuteDraftContent(
      editorId: string,
      draftContent: JSONContent,
      _state: Readonly<AIChatState>,
    ): JSONContent {
      return getInstantExecuteDraftContent(ctx, editorId, draftContent, _state);
    },
    setComposerEditorRef(
      editorId: string,
      instance: MemexEditorRef | null,
      forwardedRef?:
        | ((instance: MemexEditorRef | null) => void)
        | { current: MemexEditorRef | null }
        | null,
    ): void {
      return setComposerEditorRef(ctx, editorId, instance, forwardedRef);
    },
    onComposerContentChanged(editorId: string, content: JSONContent): void {
      return onComposerContentChanged(ctx, editorId, content);
    },
    onComposerConfirm(
      editorId: string,
      options?: EditorConfirmEditOptions,
    ): void {
      return onComposerConfirm(ctx, editorId, options);
    },
    /**
     * The confirm action of a message's composer: sends the message, or queues
     * it as a follow-up while a reply is streaming.
     */
    confirmMessage(
      msg: AIChatState["messages"][number],
      params: {
        index: number;
        isLastMessage: boolean;
        debugAskAIEnabled: boolean;
        options?: EditorConfirmEditOptions;
      },
    ): void {
      return confirmMessage(ctx, msg, params);
    },
    onComposerActivation(editorId: string): void {
      return onComposerActivation(ctx, editorId);
    },
    onInactiveComposerMouseDown(editorId: string): void {
      return onInactiveComposerMouseDown(ctx, editorId);
    },
    toggleComposerModelDropdown(editorId: string): void {
      return toggleComposerModelDropdown(ctx, editorId);
    },
    setComposerModelDropdownOpen(
      editorId: string,
      isModelDropdownOpen: boolean,
    ): void {
      return setComposerModelDropdownOpen(ctx, editorId, isModelDropdownOpen);
    },
    setComposerOpenRouterKeyManagerOpen(
      editorId: string,
      isOpenRouterKeyManagerOpen: boolean,
    ): void {
      return setComposerOpenRouterKeyManagerOpen(
        ctx,
        editorId,
        isOpenRouterKeyManagerOpen,
      );
    },
    markComposerInitialDisplayReady(editorId: string): void {
      return markComposerInitialDisplayReady(ctx, editorId);
    },
    getComposerVoiceInputLogic(editorId: string, props: AIChatComposerProps) {
      return getComposerVoiceInputLogic(ctx, editorId, props);
    },
    markInitialComposerEditorReady(editorId: string): void {
      return markInitialComposerEditorReady(ctx, editorId);
    },
    isInitialComposerEditorReady(
      editorId: string,
      state = ctx.getState(),
    ): boolean {
      return isInitialComposerEditorReady(ctx, editorId, state);
    },
  };
}

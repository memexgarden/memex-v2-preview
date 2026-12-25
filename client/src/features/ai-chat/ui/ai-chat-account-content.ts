import { createInitialAIChatState } from "../utils/ai-chat-initial-state";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import type { AIChatState } from "./ai-chat-logic-types";
import { getLiveGlobalState } from "./ai-chat-view-source";

/**
 * Empties the chat when its account leaves. The whole state starts again, so
 * a new field cannot show content to the next account. Only what describes
 * the view stays. The next account reads a thread that still loads, so its
 * address stays too.
 */
export function clearAccountChat(
  ctx: Pick<
    AIChatOperationContext,
    | "deps"
    | "fields"
    | "getEditorCacheId"
    | "getInputs"
    | "getState"
    | "plugins"
    | "setState"
  >,
  { isThreadLoading }: { isThreadLoading: boolean },
): void {
  const { deps, fields, plugins } = ctx;
  const inputs = ctx.getInputs();
  // The page of a shared link owns its thread and loads it itself.
  if (inputs.readOnly || inputs.sharedThreadEntities) return;

  const state = ctx.getState();
  plugins.confirmation.cancel();
  plugins.voiceInputs.cancelRecordings();
  plugins.threadHistory.clear();
  fields.readOnlyLoadedThreadId = null;
  fields.lastAuthFailureProvider = null;
  fields.queuedFollowUpEditStash = null;
  fields.messageEditSnapshots.clear();
  fields.providerApprovalExecutionIds.clear();
  const { activeEditorId } = getLiveGlobalState(ctx);
  if (
    state.messages.some(
      ({ id }) => ctx.getEditorCacheId(String(id)) === activeEditorId,
    )
  ) {
    deps.globalLogic.setActiveEditorId(null);
  }

  // The composer starts again with its generation.
  const draftEditorGeneration = state.draftEditorGeneration + 1;
  const withoutValues: Partial<AIChatState> = Object.fromEntries(
    Object.keys(state).map((key) => [key, undefined]),
  );
  ctx.setState({
    ...withoutValues,
    ...createInitialAIChatState({ ...deps, initialInputs: inputs }),
    threadId: undefined,
    threadTimelineKey: `new-thread:${draftEditorGeneration}`,
    draftEditorGeneration,
    initializeState: state.initializeState,
    initializeError: state.initializeError,
    debugAskAIEnabled: state.debugAskAIEnabled,
    shareAnchorElement: state.shareAnchorElement,
    threadHistorySidebarMode: state.threadHistorySidebarMode,
    threadHistorySidebarAvailableWidth:
      state.threadHistorySidebarAvailableWidth,
    threadComposerOverlayHeight: state.threadComposerOverlayHeight,
  });
  if (state.threadId && !isThreadLoading) {
    inputs.onAgentSessionChange?.(undefined);
  }
}

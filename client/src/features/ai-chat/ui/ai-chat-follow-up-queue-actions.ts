import type { AIChatOperationContext } from "./ai-chat-operation-context";
import {
  beginQueuedFollowUpEdit,
  cancelQueuedFollowUpEdit,
  dropQueuedFollowUp,
  editLatestQueuedFollowUp,
  handleQueuedFollowUpSteeringError,
  removeQueuedFollowUpMessage,
  sendFollowUpWhileRunning,
  steerNextQueuedFollowUpMessage,
  steerQueuedFollowUpMessage,
  toggleShowAllQueuedFollowUps,
} from "./ai-chat-follow-up-queue";

/**
 * The actions of the follow-up queue: the messages that wait while a reply
 * streams. They change the state of the chat Logic through the operation
 * context.
 */
export function createAIChatFollowUpQueueActions(
  ctx: Pick<
    AIChatOperationContext,
    | "deps"
    | "fields"
    | "getEditorCacheId"
    | "getInputs"
    | "getState"
    | "setState"
  >,
) {
  return {
    /**
     * Sends the follow-up draft while a reply streams, as T3 Code's composer
     * does (ported from bb18f08c resolveComposerDispatchMode): it steers the
     * running reply by default when the provider can take steering, and
     * queues otherwise; the alternate send (Mod+Enter, Mod-click) does the
     * other one, and always queues when the reply cannot be steered.
     */
    sendFollowUpWhileRunning(messageId: number, alternate: boolean): void {
      return sendFollowUpWhileRunning(ctx, messageId, alternate);
    },
    steerNextQueuedFollowUpMessage(): Promise<void> {
      return steerNextQueuedFollowUpMessage(ctx);
    },
    dropQueuedFollowUp(
      event: {
        preventDefault: () => void;
        dataTransfer: { getData: (format: string) => string };
      },
      targetId: string,
    ): void {
      return dropQueuedFollowUp(ctx, event, targetId);
    },
    toggleShowAllQueuedFollowUps(): void {
      return toggleShowAllQueuedFollowUps(ctx);
    },
    removeQueuedFollowUpMessage(messageId: string): void {
      return removeQueuedFollowUpMessage(ctx, messageId);
    },
    /**
     * Edits a queued follow-up in the composer, as T3 Code's
     * useQueuedRunEdit beginEdit (bb18f08c): the thread draft is kept aside,
     * the composer shows the queued message, and the queue row says it is
     * being edited. Editing another message discards the first edit.
     */
    beginQueuedFollowUpEdit(messageId: string): void {
      return beginQueuedFollowUpEdit(ctx, messageId);
    },
    /**
     * T3 Code's edit-latest shortcut (Alt+ArrowUp at the start of the
     * composer): edits the last queued message. False leaves the key to the
     * editor.
     */
    editLatestQueuedFollowUp(): boolean {
      return editLatestQueuedFollowUp(ctx);
    },
    cancelQueuedFollowUpEdit(): void {
      return cancelQueuedFollowUpEdit(ctx);
    },
    steerQueuedFollowUpMessage(messageId: string): Promise<void> {
      return steerQueuedFollowUpMessage(ctx, messageId);
    },
    handleQueuedFollowUpSteeringError(error: unknown): void {
      return handleQueuedFollowUpSteeringError(ctx, error);
    },
  };
}

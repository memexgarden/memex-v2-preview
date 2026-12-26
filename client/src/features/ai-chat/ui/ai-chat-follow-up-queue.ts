import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import type { JSONContent } from "@tiptap/core";
import { emitErrorToContentScript } from "@/features/core/live/content-script/events";
import { EMPTY_DOC } from "./chat-content-helpers";
import { extractPlainTextFromEditorNode } from "./chat-message-helpers";
import type { QueuedFollowUpMessage } from "./ai-chat-logic-types";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import { setEditMode } from "./ai-chat-message-editing";
import { sendMessageEffect } from "./ai-chat-send-message";

export type AIChatFollowUpQueueContext = Pick<
  AIChatOperationContext,
  "deps" | "fields" | "getEditorCacheId" | "getState" | "setState"
>;

function getDraftEditor(
  ctx: Pick<AIChatOperationContext, "deps" | "getEditorCacheId">,
  messageId: number,
) {
  return ctx.deps.globalLogic.getEditor?.(
    ctx.getEditorCacheId(messageId.toString()),
  );
}

function setFollowUpDraftContent(
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "getEditorCacheId" | "getState" | "setState"
  >,
  messageId: number,
  content: JSONContent,
) {
  getDraftEditor(ctx, messageId)?.setContent(content);
  ctx.setState({
    messages: ctx
      .getState()
      .messages.map((message) =>
        message.id === messageId ? { ...message, content } : message,
      ),
  });
}

function enqueueFollowUpMessage(
  ctx: Pick<
    AIChatOperationContext,
    "deps" | "getEditorCacheId" | "getState" | "setState"
  >,
  messageId: number,
): string | null {
  const draftMessage = ctx.getState().messages.at(-1);
  if (
    !ctx.getState().isStreaming ||
    !draftMessage ||
    draftMessage.id !== messageId ||
    draftMessage.llmMessage != null
  ) {
    return null;
  }

  const content = getDraftEditor(ctx, messageId)?.getEditorJSONState();
  const preview = extractPlainTextFromEditorNode(content).trim();

  if (!content || !preview) {
    return null;
  }

  const queuedMessageId = generateUUID();
  setFollowUpDraftContent(ctx, messageId, {
    type: "doc",
    content: [],
  } satisfies JSONContent);
  ctx.setState({
    queuedFollowUpMessages: [
      ...ctx.getState().queuedFollowUpMessages,
      {
        id: queuedMessageId,
        content,
        prompt: preview,
        preview: preview.replace(/\s+/g, " "),
      },
    ],
  });
  return queuedMessageId;
}

/**
 * Sends the follow-up draft while a reply streams, as T3 Code's composer
 * does (ported from bb18f08c resolveComposerDispatchMode): it steers the
 * running reply by default when the provider can take steering, and
 * queues otherwise; the alternate send (Mod+Enter, Mod-click) does the
 * other one, and always queues when the reply cannot be steered.
 */
export function sendFollowUpWhileRunning(
  ctx: Pick<
    AIChatOperationContext,
    | "deps"
    | "fields"
    | "getEditorCacheId"
    | "getInputs"
    | "getState"
    | "setState"
  >,
  messageId: number,
  alternate: boolean,
): void {
  const canSteer = ctx.getState().activeRunSupportsSteering;
  const steers = canSteer && !alternate;
  if (!steers) {
    enqueueFollowUpMessage(ctx, messageId);
    return;
  }
  // Queues the draft and sends it into the running reply at once. When the
  // reply cannot take it, it stays queued.
  const queuedMessageId = enqueueFollowUpMessage(ctx, messageId);
  if (queuedMessageId == null) return;
  void steerQueuedFollowUpMessage(ctx, queuedMessageId).catch((error) =>
    handleQueuedFollowUpSteeringError(ctx, error),
  );
}

export function steerNextQueuedFollowUpMessage(
  ctx: AIChatFollowUpQueueContext,
): Promise<void> {
  const nextMessage = ctx.getState().queuedFollowUpMessages[0];
  return nextMessage
    ? steerQueuedFollowUpMessage(ctx, nextMessage.id)
    : Promise.resolve();
}

function reorderQueuedFollowUpMessage(
  ctx: Pick<AIChatOperationContext, "getState" | "setState">,
  sourceId: string,
  targetId: string,
): void {
  if (sourceId === targetId) {
    return;
  }

  const messages = [...ctx.getState().queuedFollowUpMessages];
  const sourceIndex = messages.findIndex((message) => message.id === sourceId);
  const targetIndex = messages.findIndex((message) => message.id === targetId);
  if (sourceIndex < 0 || targetIndex < 0) {
    return;
  }

  const [message] = messages.splice(sourceIndex, 1);
  messages.splice(targetIndex, 0, message);
  ctx.setState({ queuedFollowUpMessages: messages });
}

export function dropQueuedFollowUp(
  ctx: Pick<AIChatOperationContext, "getState" | "setState">,
  event: {
    preventDefault: () => void;
    dataTransfer: { getData: (format: string) => string };
  },
  targetId: string,
): void {
  event.preventDefault();
  const sourceId = event.dataTransfer.getData("text/plain");
  if (sourceId) reorderQueuedFollowUpMessage(ctx, sourceId, targetId);
}

export function toggleShowAllQueuedFollowUps(
  ctx: Pick<AIChatOperationContext, "getState" | "setState">,
): void {
  ctx.setState({
    showAllQueuedFollowUps: !ctx.getState().showAllQueuedFollowUps,
  });
}

export function removeQueuedFollowUpMessage(
  ctx: AIChatFollowUpQueueContext,
  messageId: string,
): void {
  if (ctx.getState().editingQueuedFollowUpId === messageId) {
    cancelQueuedFollowUpEdit(ctx);
  }
  const queuedFollowUpMessages = ctx
    .getState()
    .queuedFollowUpMessages.filter(
      (queuedMessage) => queuedMessage.id !== messageId,
    );
  ctx.setState({
    queuedFollowUpMessages,
    ...(queuedFollowUpMessages.length === 0
      ? { showAllQueuedFollowUps: false }
      : {}),
  });
}

/**
 * Edits a queued follow-up in the composer, as T3 Code's
 * useQueuedRunEdit beginEdit (bb18f08c): the thread draft is kept aside,
 * the composer shows the queued message, and the queue row says it is
 * being edited. Editing another message discards the first edit.
 */
export function beginQueuedFollowUpEdit(
  ctx: AIChatFollowUpQueueContext,
  messageId: string,
): void {
  const queuedMessage = ctx
    .getState()
    .queuedFollowUpMessages.find((message) => message.id === messageId);
  const draftMessage = ctx.getState().messages.at(-1);
  if (
    !queuedMessage ||
    !draftMessage ||
    draftMessage.llmMessage != null ||
    ctx.getState().steeringQueuedFollowUpId != null
  ) {
    return;
  }
  const editor = getDraftEditor(ctx, draftMessage.id);
  if (ctx.getState().editingQueuedFollowUpId == null) {
    ctx.fields.queuedFollowUpEditStash =
      editor?.getEditorJSONState() ?? draftMessage.content ?? EMPTY_DOC;
  }
  setFollowUpDraftContent(ctx, draftMessage.id, queuedMessage.content);
  ctx.setState({ editingQueuedFollowUpId: messageId });
  setEditMode(ctx, draftMessage.id.toString(), "edit");
  editor?.focusEndWithoutHostScroll(true);
}

/**
 * T3 Code's edit-latest shortcut (Alt+ArrowUp at the start of the
 * composer): edits the last queued message. False leaves the key to the
 * editor.
 */
export function editLatestQueuedFollowUp(
  ctx: AIChatFollowUpQueueContext,
): boolean {
  const latest = ctx.getState().queuedFollowUpMessages.at(-1);
  if (
    !latest ||
    ctx.getState().editingQueuedFollowUpId != null ||
    ctx.getState().steeringQueuedFollowUpId != null
  ) {
    return false;
  }
  ctx.setState({ showAllQueuedFollowUps: true });
  beginQueuedFollowUpEdit(ctx, latest.id);
  return true;
}

/** Ends the edit and puts the thread draft back into the composer. */
function endQueuedFollowUpEdit(ctx: AIChatFollowUpQueueContext): void {
  const draftMessage = ctx.getState().messages.at(-1);
  const stash = ctx.fields.queuedFollowUpEditStash ?? EMPTY_DOC;
  ctx.fields.queuedFollowUpEditStash = null;
  ctx.setState({ editingQueuedFollowUpId: null });
  if (draftMessage && draftMessage.llmMessage == null) {
    setFollowUpDraftContent(ctx, draftMessage.id, stash);
    getDraftEditor(ctx, draftMessage.id)?.focusEndWithoutHostScroll(true);
  }
}

export function cancelQueuedFollowUpEdit(
  ctx: AIChatFollowUpQueueContext,
): void {
  if (ctx.getState().editingQueuedFollowUpId == null) return;
  endQueuedFollowUpEdit(ctx);
}

/**
 * "Update queued message": saves the composer's text into the queued
 * message. An empty composer saves nothing, as in T3 Code.
 */
export function saveQueuedFollowUpEdit(ctx: AIChatFollowUpQueueContext): void {
  const editingId = ctx.getState().editingQueuedFollowUpId;
  const draftMessage = ctx.getState().messages.at(-1);
  if (editingId == null || !draftMessage) return;
  const content = getDraftEditor(ctx, draftMessage.id)?.getEditorJSONState();
  const prompt = extractPlainTextFromEditorNode(content).trim();
  if (!content || !prompt) return;
  ctx.setState({
    queuedFollowUpMessages: ctx
      .getState()
      .queuedFollowUpMessages.map((message) =>
        message.id === editingId
          ? {
              ...message,
              content,
              prompt,
              preview: prompt.replace(/\s+/g, " "),
            }
          : message,
      ),
  });
  endQueuedFollowUpEdit(ctx);
}

/**
 * The queued message being edited left the queue (sent or steered). As in
 * T3 Code, the queued version goes; a changed edit stays in the composer
 * when the thread draft is empty, and is otherwise discarded with a
 * notice.
 */
function recoverQueuedFollowUpEdit(
  ctx: Pick<
    AIChatOperationContext,
    | "deps"
    | "fields"
    | "getEditorCacheId"
    | "getInputs"
    | "getState"
    | "setState"
  >,
  left: QueuedFollowUpMessage,
): void {
  const draftMessage = ctx.getState().messages.at(-1);
  const editContent = draftMessage
    ? (getDraftEditor(ctx, draftMessage.id)?.getEditorJSONState() ??
      draftMessage.content)
    : undefined;
  const editText = extractPlainTextFromEditorNode(editContent).trim();
  const changed = editText !== left.prompt;
  const stashEmpty =
    extractPlainTextFromEditorNode(
      ctx.fields.queuedFollowUpEditStash ?? EMPTY_DOC,
    ).trim().length === 0;
  if (changed && stashEmpty && editContent) {
    ctx.fields.queuedFollowUpEditStash = editContent;
  }
  endQueuedFollowUpEdit(ctx);
  if (changed && !stashEmpty) {
    emitErrorToContentScript({
      logger: ctx.deps.services.logger,
      events: ctx.getInputs().events,
      message:
        "The queued message is being sent. Your changes to it were lost. Type them again as a new message.",
      errorCategory: "red",
    });
  }
}

/** The steering has no page signal: it finishes also after the chat closes. */
export function steerQueuedFollowUpMessage(
  ctx: AIChatFollowUpQueueContext,
  messageId: string,
): Promise<void> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      const message = ctx
        .getState()
        .queuedFollowUpMessages.find(
          (queuedMessage) => queuedMessage.id === messageId,
        );
      const runId = ctx.getState().run?.id;
      if (
        !message ||
        !runId ||
        !ctx.getState().isStreaming ||
        ctx.getState().steeringQueuedFollowUpId != null ||
        ctx.getState().editingQueuedFollowUpId === messageId
      ) {
        return;
      }

      if (ctx.fields.activeProviderExecutionId !== runId) {
        return yield* Effect.fail(
          new Error(
            "The active chat could not accept this message. It remains queued.",
          ),
        );
      }
      // Like T3 Code, the message stays queued, with its actions disabled,
      // until the running reply has taken it.
      ctx.setState({ steeringQueuedFollowUpId: messageId });
      yield* Effect.tryPromise({
        try: () =>
          ctx.deps.bgModules.aiExecutions.steerExecution(runId, message.prompt),
        catch: (error) => error,
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => ctx.setState({ steeringQueuedFollowUpId: null })),
        ),
      );

      removeQueuedFollowUpMessage(ctx, messageId);
    }),
  );
}

export function handleQueuedFollowUpSteeringError(
  ctx: Pick<AIChatOperationContext, "deps" | "getInputs">,
  error: unknown,
): void {
  ctx.deps.bgModules.errorHandling.events.emitDetached({
    type: "captureError",
    error,
    options: {
      context: "AI chat follow-up steering failed",
      errorClass: "red",
    },
  });
  emitErrorToContentScript({
    logger: ctx.deps.services.logger,
    events: ctx.getInputs().events,
    message:
      "Could not add the message to the running reply. It will be sent after this reply.",
    errorCategory: "red",
  });
}

export function sendNextQueuedFollowUpMessage(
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
    | "resolveContentEntityByAnyId"
    | "selectedModelSelection"
    | "selectedThinkingLevel"
    | "sendNextQueuedFollowUpMessage"
    | "setState"
    | "waitForInitialization"
  >,
): Promise<void> {
  const nextMessage = ctx.getState().queuedFollowUpMessages[0];
  const draftMessage = ctx.getState().messages.at(-1);
  if (
    !nextMessage ||
    !draftMessage ||
    draftMessage.llmMessage != null ||
    ctx.getState().isStreaming
  ) {
    return Promise.resolve();
  }

  if (ctx.getState().editingQueuedFollowUpId === nextMessage.id) {
    recoverQueuedFollowUpEdit(ctx, nextMessage);
  }
  ctx.setState({
    queuedFollowUpMessages: ctx.getState().queuedFollowUpMessages.slice(1),
  });
  return runBoundaryEffect(
    sendMessageEffect(ctx, Number(draftMessage.id), {
      queuedContent: nextMessage.content,
    }).pipe(
      Effect.tapCause(() =>
        Effect.sync(() =>
          ctx.setState({
            queuedFollowUpMessages: [
              nextMessage,
              ...ctx.getState().queuedFollowUpMessages,
            ],
          }),
        ),
      ),
    ),
  );
}

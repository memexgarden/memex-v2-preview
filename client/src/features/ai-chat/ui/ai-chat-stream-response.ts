import { Effect } from "effect";
import { getEntityLookupIds } from "../utils/reference-counters";
import { resolveOnboardingSummarizeSubstepId } from "@/features/onboarding/utils/types";
import { MarkdownStreamBuffer } from "../utils/markdown-stream-buffer";
import {
  applyStreamFailureReply,
  readStreamErrorCode,
} from "../utils/ai-chat-stream-failure";
import { rewriteHydratedReferenceIds } from "../utils/hydrated-reference-ids";
import type { LegacyChatMessageEntity as ChatMessageEntity } from "@app/common/features/ai-chat/types";
import { emitErrorToContentScript } from "@/features/core/live/content-script/events";
import {
  extractStoredReferenceIds,
  replacePromptReferencesWithStoredTokens,
} from "@app/common/features/core/utils/ai/reference-tokens";
import type { AIChatStreamRequest, AIChatStreamEvent } from "../logic/types";
import {
  getAgentChatState,
  getFailedSendAgentChatState,
} from "../utils/agent-chat-state";
import { normalizeStreamChunk } from "../utils/ai-chat-stream-chunk";
import type { AiExecution } from "@app/common/features/ai-runtime/services/types";
import {
  readStreamTermination,
  type ActiveChatStreamSession,
} from "./chat-stream-lifecycle";
import { isEmptyJsonDoc } from "./chat-content-helpers";
import {
  getRuntimeReferenceIdForEntity,
  initializeCopyMenuStates,
  initializeEditModes,
  initializeSearchStates,
  initializeTagPickerStates,
  isMemexCreditError as matchesMemexCreditError,
  isUserOpenRouterCreditError,
} from "./chat-message-helpers";
import { AUTHENTICATION_REQUIRED_ERROR_CODE } from "../utils/ai-chat-model-source";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import {
  completeAgentActivity,
  syncAgentActivityClock,
} from "./ai-chat-agent-activity";
import { refreshProviderConnectionsAfterAuthFailure } from "./ai-chat-provider-access";
import type { AIChatReplyCallbacks } from "./ai-chat-provider-run-reply";
import {
  cacheContentEntities,
  ensureReferenceCounterForRenderedContentId,
  normalizeRuntimeReferenceId,
} from "./ai-chat-references";
import {
  USER_STOPPED_RESPONSE_MESSAGE,
  canStoppedSessionUpdateView,
  clearStreamSessionIfMatches,
  disposeSession,
  ensureSessionActiveOrThrowStop,
  isActiveStreamSession,
} from "./ai-chat-stream-sessions";
import { trackSummarizeStarts } from "./ai-chat-summarize-progress";
import { buildAssistantContentFromMarkdown } from "./ai-chat-assistant-content";

export type AIChatStreamResponseContext = Pick<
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
>;

/** `runReply` starts a run or connects to one, and gives its events. */
export function performStreamWithSessionEffect(
  ctx: AIChatStreamResponseContext,
  session: ActiveChatStreamSession,
  {
    request,
    runReply,
    pendingMessages,
  }: {
    request: Pick<
      AIChatStreamRequest,
      "editorContentJson" | "messageId" | "threadId"
    >;
    runReply: (callbacks: AIChatReplyCallbacks) => Effect.Effect<void, unknown>;
    pendingMessages?: ChatMessageEntity[];
  },
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const isCurrentRequest = () => isActiveStreamSession(ctx, session);
    const currentMessages = [...(pendingMessages ?? ctx.getState().messages)];
    const streamingMessageIndex = currentMessages.length - 2;
    let streamingMessage = currentMessages[streamingMessageIndex];
    if (!streamingMessage) {
      disposeSession(ctx, session);
      return yield* Effect.fail(new Error("Streaming message not found"));
    }
    if (!isCurrentRequest()) {
      disposeSession(ctx, session);
      return;
    }
    let streamBuffer = new MarkdownStreamBuffer();
    let promptReferenceIdsByNumber = new Map<number, string>();
    let firstToken = false;
    let streamedReasoning = "";
    ctx.setState({ streamingMarkdown: null, streamingReasoning: null });
    const completionEventRef: {
      current: Extract<AIChatStreamEvent, { type: "complete" }> | null;
    } = {
      current: null,
    };
    const summarizeSourceUrls = new Set<string>();
    let summarizeStarted = false;
    let executionAccepted = false;
    const sessionActive = Effect.try({
      try: () => ensureSessionActiveOrThrowStop(ctx, session),
      catch: (error) => error,
    });
    const showReply = Effect.gen(function* () {
      if (!(yield* sessionActive)) return;

      const handleExecutionAccepted = (execution: AiExecution) => {
        executionAccepted = true;
        const conversationRevision =
          execution.request.metadata?.conversationRevision;
        const persistedIdsByViewId = new Map([
          [request.messageId, `${execution.id}:user`],
          [streamingMessage.id, `${execution.id}:assistant`],
        ]);
        for (const [index, message] of currentMessages.entries()) {
          const persistedMessageId = persistedIdsByViewId.get(message.id);
          if (persistedMessageId) {
            currentMessages[index] = {
              ...message,
              persistedMessageId,
            };
          }
        }
        streamingMessage = currentMessages[streamingMessageIndex];
        if (!isCurrentRequest()) return;
        const acceptedEditModes = initializeEditModes(currentMessages);
        ctx.setState({
          providerConversationRevision:
            typeof conversationRevision === "number"
              ? conversationRevision
              : undefined,
          messages: pendingMessages
            ? [...currentMessages]
            : ctx.getState().messages.map((message) => {
                const persistedMessageId = persistedIdsByViewId.get(message.id);
                return persistedMessageId
                  ? { ...message, persistedMessageId }
                  : message;
              }),
          ...(pendingMessages
            ? {
                editModes: acceptedEditModes,
                isSearchOpen: initializeSearchStates(currentMessages),
                isTagPickerOpen: initializeTagPickerStates(currentMessages),
                isCopyMenuOpen: initializeCopyMenuStates(currentMessages),
              }
            : {}),
        });
      };

      const appendChunk = (chunk: string) => {
        if (!chunk) {
          return;
        }

        streamBuffer.append(chunk);
        const streamingMarkdown = replacePromptReferencesWithStoredTokens(
          streamBuffer.getFullContent(),
          {
            getContentIdForRefNumber: (number) =>
              promptReferenceIdsByNumber.get(number),
          },
        );
        for (const referenceId of extractStoredReferenceIds(
          streamingMarkdown,
        )) {
          ensureReferenceCounterForRenderedContentId(ctx, referenceId);
        }
        if (!firstToken && streamingMarkdown.trim()) {
          firstToken = true;
          ctx.setState({ loadState: "success", streamingMarkdown });
          return;
        }
        ctx.setState({ streamingMarkdown });
      };

      const handleStreamEvent = (token: AIChatStreamEvent) => {
        if (!ensureSessionActiveOrThrowStop(ctx, session)) {
          return;
        }

        if (token?.type === "references") {
          cacheContentEntities(ctx, token.references);
          for (const reference of token.references) {
            if (
              reference.url &&
              resolveOnboardingSummarizeSubstepId(reference.url)
            ) {
              summarizeSourceUrls.add(reference.url);
            }
          }
          promptReferenceIdsByNumber = new Map(
            token.references.map((reference, index) => [
              index + 1,
              getRuntimeReferenceIdForEntity(reference),
            ]),
          );
          const existingReferenceIds = [
            ...new Set([
              ...ctx.getState().existingReferenceIds,
              ...token.references.flatMap((reference) =>
                getEntityLookupIds(reference),
              ),
            ]),
          ];
          const resolvedReferenceIds = new Set(existingReferenceIds);
          const missingReferenceIds = ctx
            .getState()
            .missingReferenceIds.filter(
              (referenceId) =>
                !resolvedReferenceIds.has(referenceId) &&
                !resolvedReferenceIds.has(
                  normalizeRuntimeReferenceId(ctx, referenceId),
                ),
            );

          ctx.setState({
            existingReferenceIds,
            missingReferenceIds,
            streamingStage: "getting-answers",
          });
          return;
        }

        if (token?.type === "reset") {
          streamBuffer = new MarkdownStreamBuffer();
          ctx.setState({ streamingMarkdown: null });
          return;
        }

        if (token?.type === "reasoning") {
          streamedReasoning += token.content;
          ctx.setState({ streamingReasoning: streamedReasoning });
          return;
        }

        if (token?.type === "complete") {
          completionEventRef.current = token;
          return;
        }

        if (
          token != null &&
          typeof token === "object" &&
          "error" in token &&
          typeof token.error === "string"
        ) {
          const streamError = new Error(token.error) as Error & {
            errorCode?: string;
          };
          if (
            "errorCode" in token &&
            typeof token.errorCode === "string" &&
            token.errorCode
          ) {
            streamError.errorCode = token.errorCode;
          }
          throw streamError;
        }

        const chunk = normalizeStreamChunk(token);

        if (!chunk) {
          return;
        }

        if (!summarizeStarted) {
          summarizeStarted = true;
          trackSummarizeStarts(ctx, summarizeSourceUrls);
        }

        appendChunk(chunk);
      };

      session.streamStarted = true;
      yield* runReply({
        onExecutionAccepted: handleExecutionAccepted,
        onEvent: handleStreamEvent,
      });

      if (!(yield* sessionActive)) return;

      const rawAssistantContent = streamBuffer.getFullContent();
      const jsonContent = buildAssistantContentFromMarkdown(
        ctx,
        rawAssistantContent,
        promptReferenceIdsByNumber,
      );
      const assistantContentWithStoredReferences =
        replacePromptReferencesWithStoredTokens(rawAssistantContent, {
          getContentIdForRefNumber: (refNumber) =>
            promptReferenceIdsByNumber.get(refNumber),
        });

      currentMessages[streamingMessageIndex] = {
        ...streamingMessage,
        content: jsonContent,
        llmMessage: {
          role: "assistant",
          content: assistantContentWithStoredReferences,
        },
      };

      const hydratedReferenceIdMap =
        completionEventRef.current?.hydratedReferenceIdMap ?? {};
      rewriteHydratedReferenceIds(currentMessages, hydratedReferenceIdMap);

      const activityCompletedAtMs = Date.now();
      const completedAgentChat = completeAgentActivity(
        getAgentChatState(ctx.getState()),
        activityCompletedAtMs,
      );
      syncAgentActivityClock(ctx, completedAgentChat, false);
      ctx.setState({
        messages: currentMessages,
        isStreaming: false,
        streamingMarkdown: null,
        streamingReasoning: null,
        ...(streamedReasoning.trim()
          ? {
              reasoningByMessageId: {
                ...ctx.getState().reasoningByMessageId,
                [streamingMessage.id.toString()]: streamedReasoning,
              },
            }
          : {}),
        streamingStage: null,
        ...getAgentChatState(completedAgentChat),
        agentActivityNowMs: activityCompletedAtMs,
        editModes: initializeEditModes(currentMessages),
        isSearchOpen: initializeSearchStates(currentMessages),
        isTagPickerOpen: initializeTagPickerStates(currentMessages),
        isCopyMenuOpen: initializeCopyMenuStates(currentMessages),
      });

      if (completionEventRef.current) {
        ctx.setState({
          referencePersistenceState: "running",
          referencePersistenceLastError: null,
          referencePersistenceStats: null,
        });

        ctx.setState({
          referencePersistenceState: "success",
          referencePersistenceLastError: null,
          referencePersistenceStats: null,
        });
      }
      return true;
    });
    const showFailure = (
      err: unknown,
    ): Effect.Effect<true | undefined, unknown> =>
      Effect.gen(function* () {
        const termination = readStreamTermination(session);
        if (termination === "view-release") {
          return;
        }
        const wasStoppedByUser = termination === "explicit-stop";
        const canFinalizeStoppedView =
          wasStoppedByUser &&
          session.preservePartialResponse &&
          canStoppedSessionUpdateView(ctx, session) &&
          request.threadId === ctx.getState().threadId;
        if (pendingMessages && !executionAccepted) {
          if (canFinalizeStoppedView) {
            clearStreamSessionIfMatches(ctx, session);
            ctx.setState({
              isStreaming: false,
              loadState: "success",
              streamingMarkdown: null,
              streamingReasoning: null,
              streamingStage: null,
            });
            return;
          }
          if (!isCurrentRequest()) return;
          return yield* Effect.fail(err);
        }
        if (
          (!isCurrentRequest() && !canFinalizeStoppedView) ||
          ctx.getSignal().aborted
        )
          return;
        if (!wasStoppedByUser)
          ctx.deps.services.logger.error("Failed to stream chat response", {
            error: err,
          });
        const rawErrorText = wasStoppedByUser
          ? USER_STOPPED_RESPONSE_MESSAGE
          : err instanceof Error
            ? err.message
            : "Unexpected error while streaming response";
        const errorCode = readStreamErrorCode(err);
        const isMemexCreditError = matchesMemexCreditError(
          rawErrorText,
          errorCode,
        );
        // Missing credits and a provider sign-in that needs renewing are
        // the user's to fix and are shown on the reply; report the rest.
        if (
          !wasStoppedByUser &&
          !isMemexCreditError &&
          errorCode !== AUTHENTICATION_REQUIRED_ERROR_CODE
        ) {
          ctx.deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error: err,
            options: {
              context: "AI chat streaming response failed",
              errorClass: "red",
            },
          });
        }
        const errorText = isMemexCreditError
          ? ctx.insufficientCreditsDisplayMessage()
          : rawErrorText;
        const { partialAssistantContent, trailingDraftMessage } =
          applyStreamFailureReply({
            currentMessages,
            streamingMessageIndex,
            streamingMessage,
            liveDraft: ctx.getState().messages.at(-1),
            rawAssistantContent: streamBuffer.getFullContent(),
            promptReferenceIdsByNumber,
            buildAssistantContent: (markdown, promptReferenceIds) =>
              buildAssistantContentFromMarkdown(
                ctx,
                markdown,
                promptReferenceIds,
              ),
            errorText,
            errorCode,
            isMemexCreditError,
          });

        if (
          (!isCurrentRequest() && !canFinalizeStoppedView) ||
          ctx.getSignal().aborted
        )
          return;
        const survivingDraft = currentMessages.at(-1);
        if (
          !wasStoppedByUser &&
          survivingDraft &&
          survivingDraft.llmMessage == null &&
          isEmptyJsonDoc(survivingDraft.content)
        ) {
          currentMessages[currentMessages.length - 1] = {
            ...survivingDraft,
            content: request.editorContentJson,
          };
          ctx.deps.globalLogic
            .getEditor(ctx.getEditorCacheId(survivingDraft.id.toString()))
            ?.setContent(request.editorContentJson);
        }

        if (!isMemexCreditError && !wasStoppedByUser) {
          const message = isUserOpenRouterCreditError(rawErrorText)
            ? rawErrorText
            : `AI chat error: ${rawErrorText}`;
          emitErrorToContentScript({
            logger: ctx.deps.services.logger,
            events: ctx.getInputs().events,
            message: message,
          });
        }

        const activityCompletedAtMs = Date.now();
        // End the activity of a send that failed before its run started, as
        // handleSendMessageError does.
        const failedAgentChat = getFailedSendAgentChatState(ctx.getState());
        const completedAgentChat = completeAgentActivity(
          failedAgentChat,
          activityCompletedAtMs,
        );
        syncAgentActivityClock(ctx, completedAgentChat, false);
        ctx.setState({
          messages: currentMessages,
          isStreaming: false,
          loadState: wasStoppedByUser ? "success" : "error",
          streamingMarkdown: null,
          streamingReasoning: null,
          // Partial reasoning stays with a kept partial reply.
          ...(partialAssistantContent &&
          trailingDraftMessage &&
          streamedReasoning.trim()
            ? {
                reasoningByMessageId: {
                  ...ctx.getState().reasoningByMessageId,
                  [streamingMessage.id.toString()]: streamedReasoning,
                },
              }
            : {}),
          streamingStage: null,
          ...getAgentChatState(completedAgentChat),
          agentActivityNowMs: activityCompletedAtMs,
          editModes: initializeEditModes(currentMessages),
          isSearchOpen: initializeSearchStates(currentMessages),
          isTagPickerOpen: initializeTagPickerStates(currentMessages),
          isCopyMenuOpen: initializeCopyMenuStates(currentMessages),
        });
        if (
          !wasStoppedByUser &&
          errorCode === AUTHENTICATION_REQUIRED_ERROR_CODE
        ) {
          void refreshProviderConnectionsAfterAuthFailure(ctx);
        }
        return true;
      });
    const hasEnded = yield* showReply.pipe(
      // A step that throws must also end the reply with its error.
      Effect.catchDefect(Effect.fail),
      Effect.catch(showFailure),
      Effect.ensuring(Effect.sync(() => disposeSession(ctx, session))),
    );
    if (
      hasEnded &&
      readStreamTermination(session) !== "view-release" &&
      session.requestId === ctx.fields.latestStreamRequestId &&
      !ctx.getSignal().aborted &&
      session.ownerViewSignal === ctx.getSignal() &&
      !ctx.getState().isStreaming
    ) {
      yield* Effect.tryPromise({
        try: () => ctx.sendNextQueuedFollowUpMessage(),
        catch: (error) => error,
      }).pipe(
        Effect.catch((error) =>
          Effect.sync(() =>
            ctx.handleSendMessageError(
              error,
              "Queued AI chat follow-up failed to send",
            ),
          ),
        ),
      );
    }
  });
}

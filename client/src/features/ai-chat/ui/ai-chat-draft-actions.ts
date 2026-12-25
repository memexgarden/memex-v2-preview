import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { PromptTemplate } from "@app/common/features/prompt-templates/storage/types";
import { getPromptTemplateContent } from "@app/common/features/core/utils/settings/prompt-template-content";
import {
  createOpenRouterModelSelectionValue,
  createProviderRuntimeModelSelectionValue,
  parseModelSelectionValue,
} from "./model-selection";
import { appendPromptTemplateToDraftContent } from "./chat-content-helpers";
import type { AIChatOperationContext } from "./ai-chat-operation-context";
import { handleMessageContentChanged } from "./ai-chat-message-editing";
import {
  AIChatModelConfigUpdates,
  setSelectedModelId,
} from "./ai-chat-model-preferences";
import { readSelectedModelMetadata } from "./ai-chat-openrouter-models";
import { updateAIChatConfig } from "./ai-chat-provider-models";
import { trackAccount } from "./ai-chat-read-scope";
import { sendMessageEffect, type sendMessage } from "./ai-chat-send-message";
import {
  createNewThreadEffect,
  getDraftInputMessage,
} from "./ai-chat-thread-creation";
import { selectedModelSource } from "./ai-chat-view-source";

export type AIChatDraftActionsContext = Pick<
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

export function applyPromptTemplate(
  ctx: Pick<
    AIChatOperationContext,
    | "aiChatSettings"
    | "defaultChatModel"
    | "deps"
    | "fields"
    | "getEditorCacheId"
    | "getSignal"
    | "getState"
    | "getViewSource"
    | "hasValidOpenRouterApiKey"
    | "loadOpenRouterFavoriteModelDetails"
    | "openRouterApiKey"
    | "openRouterSelectedModelIds"
    | "selectedModels"
    | "setState"
  >,
  template: PromptTemplate,
): Promise<void> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      const draftMessage = getDraftInputMessage(ctx);
      if (!draftMessage) {
        return;
      }

      const nextContent = getPromptTemplateContent(template);
      const draftMessageId = draftMessage.id.toString();
      const draftEditor = ctx.deps.globalLogic.getEditor(
        ctx.getEditorCacheId(draftMessage.id.toString()),
      );
      const mergedContent = appendPromptTemplateToDraftContent(
        draftMessage.content,
        nextContent,
      );

      if (draftEditor?.insertStructuredContentAtCursor != null) {
        draftEditor.insertStructuredContentAtCursor(nextContent, {
          startOnNewLine: true,
        });
        handleMessageContentChanged(
          ctx,
          draftMessageId,
          draftEditor.getEditorJSONState(),
        );
      } else {
        handleMessageContentChanged(ctx, draftMessageId, mergedContent);
        draftEditor?.setContent(mergedContent);
      }

      const templateModel = template.model;
      const resolvedModel = templateModel ?? ctx.defaultChatModel();
      const storedSelectedModels = ctx.aiChatSettings().config.selectedModels;
      const shouldAddResolvedModel =
        resolvedModel != null &&
        !storedSelectedModels.some((model) => model.id === resolvedModel.id);
      const nextSelectedModels = shouldAddResolvedModel
        ? [...storedSelectedModels, resolvedModel]
        : storedSelectedModels;

      const modelConfig: AIChatModelConfigUpdates = {
        ...(shouldAddResolvedModel
          ? {
              selectedModels: nextSelectedModels,
              selectedModelsMode: "custom" as const,
            }
          : {}),
        selectedThinkingLevel: template.thinkingLevel ?? null,
      };
      yield* updateAIChatConfig(ctx, modelConfig);
      yield* readSelectedModelMetadata(
        ctx,
        resolvedModel != null ? [resolvedModel.id] : [],
      );
      const source = selectedModelSource(ctx);
      const providerConnection =
        source?.type === "provider_runtime"
          ? ctx
              .getState()
              .providerRuntimeConnections.find(
                (connection) => connection.id === source.connectionId,
              )
          : undefined;
      const selectedModelId =
        templateModel == null || parseModelSelectionValue(templateModel.id)
          ? (templateModel?.id ?? null)
          : providerConnection
            ? createProviderRuntimeModelSelectionValue(
                providerConnection.provider,
                templateModel.id,
              )
            : createOpenRouterModelSelectionValue(templateModel.id);
      yield* setSelectedModelId(ctx, selectedModelId, modelConfig);
    }),
  );
}

export function continueReadOnlyThreadInNewThread(
  ctx: AIChatDraftActionsContext,
  messageId: number,
  options?: Parameters<typeof sendMessage>[2],
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const editor =
      ctx.deps.globalLogic.getEditor?.(
        ctx.getEditorCacheId(messageId.toString()),
      ) ?? ctx.deps.globalLogic.getActiveEditor();
    const content =
      options?.queuedContent ??
      (editor != null && editor.isEmpty?.() !== true
        ? editor.getEditorJSONState()
        : null);
    if (content == null) {
      return;
    }

    const accountChanged = trackAccount(ctx);
    yield* createNewThreadEffect(ctx);
    if (accountChanged()) return;
    yield* sendMessageEffect(ctx, 1, { ...options, queuedContent: content });
  });
}

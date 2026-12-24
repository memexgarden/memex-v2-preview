import { runHandlerEffect } from "../../core/handlers/handler-effect";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import { backgroundWorkerServiceAuth } from "../../core/utils/background-worker-service-auth";
import { holdContentProcessingEffect } from "../../core/utils/content-processing-ownership";
import type { AutoTagContentInput, AutoTagContentOutput } from "../types";
import { runAutoTaggingForContentEntity } from "../utils/run-auto-tagging";

export type { AutoTagContentInput, AutoTagContentOutput };

export const autoTagContentOptions: FunctionHandlerOptions = {
  requiresAuth: false,
  serviceAuth: backgroundWorkerServiceAuth,
};

function getContentEntityId(input: AutoTagContentInput): string | null {
  const contentEntityId = input.content_entity_id ?? input.entity_id;
  if (typeof contentEntityId !== "string") {
    return null;
  }
  const trimmed = contentEntityId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export async function autoTagContent(
  input: AutoTagContentInput,
  deps: FunctionHandlerDeps,
): Promise<AutoTagContentOutput> {
  const contentEntityId = getContentEntityId(input);
  if (!contentEntityId) {
    return {
      success: false,
      message: "content_entity_id is required",
    };
  }

  const result = await runHandlerEffect(
    holdContentProcessingEffect({
      deps,
      requestId: input.processing_request_id,
      work: runAutoTaggingForContentEntity({
        deps,
        userId: input.user_id ?? deps.userId,
        contentEntityId,
        contentType: input.content_type,
        processingRequestId: input.processing_request_id,
      }),
    }),
  );

  return {
    success: true,
    appliedTagIds: result.appliedTagIds,
    skippedAiReason: result.skippedAiReason,
    skippedReason: result.skippedReason,
    errorMessage: result.errorMessage,
  };
}

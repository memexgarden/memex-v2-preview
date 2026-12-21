import type { AiExecutionStateChanges } from "@app/common/features/ai-runtime";
import type { AiExecution } from "../../core/types";

export function getPreparedSourceEffects(
  execution: AiExecution,
): AiExecutionStateChanges {
  const value = execution.request.metadata?.providerChatSourceEffects;
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const record = value as Record<string, unknown>;
  const strings = (candidate: unknown) =>
    Array.isArray(candidate)
      ? candidate.filter(
          (id): id is string => typeof id === "string" && id.trim().length > 0,
        )
      : [];
  return {
    contentEntityIds: strings(record.contentEntityIds),
    contentProcessingRequestIds: strings(record.contentProcessingRequestIds),
  };
}

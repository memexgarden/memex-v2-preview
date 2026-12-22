import type { AiExecution, AiExecutionStateChanges } from "../../core/types";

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

export function mergeExecutionStateChanges(
  current: AiExecutionStateChanges | undefined,
  sourceEffects: AiExecutionStateChanges,
): AiExecutionStateChanges {
  const mergeIds = (left?: string[], right?: string[]) => {
    const ids = [...new Set([...(left ?? []), ...(right ?? [])])];
    return ids.length ? ids : undefined;
  };
  const contentEntityIds = mergeIds(
    current?.contentEntityIds,
    sourceEffects.contentEntityIds,
  );
  const contentProcessingRequestIds = mergeIds(
    current?.contentProcessingRequestIds,
    sourceEffects.contentProcessingRequestIds,
  );
  return {
    ...(current ?? {}),
    ...(contentEntityIds ? { contentEntityIds } : {}),
    ...(contentProcessingRequestIds ? { contentProcessingRequestIds } : {}),
  };
}

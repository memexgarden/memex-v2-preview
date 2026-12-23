import type { AgentRunStateChanges } from "@app/common/features/agent-runs/types";

export function normalizeAgentRunStateChanges(
  value: unknown,
): AgentRunStateChanges | undefined {
  if (value == null || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }

  const stateChanges = value as AgentRunStateChanges;
  const contentEntityIds = Array.isArray(stateChanges.contentEntityIds)
    ? stateChanges.contentEntityIds.filter(
        (id): id is string => typeof id === "string" && id.length > 0,
      )
    : [];
  const tagEntityIds = Array.isArray(stateChanges.tagEntityIds)
    ? stateChanges.tagEntityIds.filter(
        (id): id is string => typeof id === "string" && id.length > 0,
      )
    : [];
  if (contentEntityIds.length === 0 && tagEntityIds.length === 0) {
    return undefined;
  }

  return {
    ...(contentEntityIds.length > 0
      ? { contentEntityIds: [...new Set(contentEntityIds)] }
      : {}),
    ...(tagEntityIds.length > 0
      ? { tagEntityIds: [...new Set(tagEntityIds)] }
      : {}),
  };
}

import type { SaveContentItemInput } from "@app/common/features/page-interactions/cloud-functions/types";

export function assertQueuedSaveContentPayload(
  value: unknown,
): asserts value is SaveContentItemInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Queued save content payload is not an object");
  }

  const data = (value as { data?: unknown }).data;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Queued save content payload is missing data");
  }
}

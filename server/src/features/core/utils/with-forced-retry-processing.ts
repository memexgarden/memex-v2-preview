import type { SaveContentItemInput } from "@app/common/features/page-interactions/handlers/types";
import type { ContentProcessingRetryPayload } from "../../content-processing/types";

export function withForcedRetryProcessing<T extends SaveContentItemInput>(
  payload: T,
): ContentProcessingRetryPayload<T> {
  return {
    ...payload,
    forceProcessing: true,
  };
}

import type { SaveContentItemInput } from "@app/common/features/page-interactions/cloud-functions/types";
import type { ContentProcessingRetryPayload } from "../../content-processing/types";

export function withForcedRetryProcessing<T extends SaveContentItemInput>(
  payload: T,
): ContentProcessingRetryPayload<T> {
  return {
    ...payload,
    forceProcessing: true,
  };
}

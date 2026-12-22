import { TiktokLogic } from "~/features/tiktok/logic/tiktok-logic";
import type { TiktokVideoFetchLogic } from "~/features/tiktok/logic/tiktok-video-fetch-logic";
import type { TiktokEnrichmentWorkflow } from "~/features/tiktok/types";
import type { FunctionHandlerDeps } from "../handlers/types";

type SiblingWorkflows = Pick<
  FunctionHandlerDeps,
  | "contentBillingWorkflow"
  | "contentProcessingWorkflow"
  | "socialProfileAssetsWorkflow"
  | "videoSummaryWorkflow"
>;

export function createTiktokEnrichmentWorkflow({
  storage,
  services,
  contentSummaryWorkflow,
  imageAnalysisWorkflow,
  selfHosted,
  getWorkflows,
  getVideoFetch,
}: Pick<
  FunctionHandlerDeps,
  "storage" | "services" | "contentSummaryWorkflow" | "imageAnalysisWorkflow"
> & {
  selfHosted: boolean;
  getWorkflows: () => SiblingWorkflows;
  getVideoFetch: () => Pick<TiktokVideoFetchLogic, "getTiktokVideoCoreData">;
}): TiktokEnrichmentWorkflow {
  return {
    enrichTiktokContent: (payload, userId) =>
      new TiktokLogic({
        storage,
        services,
        contentSummaryWorkflow,
        contentBillingWorkflow: getWorkflows().contentBillingWorkflow,
        contentProcessingWorkflow: getWorkflows().contentProcessingWorkflow,
        imageAnalysisWorkflow,
        videoSummaryWorkflow: getWorkflows().videoSummaryWorkflow,
        socialProfileAssetsWorkflow: getWorkflows().socialProfileAssetsWorkflow,
        fetchVideoCoreData: (videoId, options) =>
          getVideoFetch().getTiktokVideoCoreData(videoId, options),
        selfHosted,
      }).enrichTiktokContent(payload, userId),
  };
}

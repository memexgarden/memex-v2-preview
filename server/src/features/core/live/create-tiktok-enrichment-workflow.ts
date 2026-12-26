import { TiktokLogic } from "~/features/tiktok/logic/tiktok-logic";
import { TiktokVideoFetchLogic } from "~/features/tiktok/logic/tiktok-video-fetch-logic";
import type { TiktokEnrichmentWorkflow } from "~/features/tiktok/types";
import { transcribeMediaUrlWithBilling } from "~/features/media-transcription/utils/transcribe-media-url-with-billing";
import type { BackendLogicDeps, FunctionHandlerDeps } from "../handlers/types";
import type { BackendWorkflows } from "./types";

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
    enrichTiktokContent: (payload, userId, options) =>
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
      }).enrichTiktokContent(payload, userId, options),
  };
}

export function createTiktokVideoFetchLogic(
  deps: BackendLogicDeps,
  workflows: BackendWorkflows,
): TiktokVideoFetchLogic {
  return new TiktokVideoFetchLogic({
    services: deps.services,
    transcribeMediaUrl: (input) =>
      transcribeMediaUrlWithBilling({
        ...input,
        deps: {
          ...deps,
          ...workflows,
          // The function compiler only includes workflows it sees by name.
          mediaEnrichmentWorkflow: workflows.mediaEnrichmentWorkflow,
        },
      }),
  });
}

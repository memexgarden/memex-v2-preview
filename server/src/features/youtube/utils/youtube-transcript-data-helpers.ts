import type {
  FunctionHandlerDeps,
  YoutubeTranscriptDataPorts,
} from "../../core/handlers/types";

export type YoutubeTranscriptDataDeps = Pick<
  FunctionHandlerDeps,
  | "db"
  | "services"
  | "storage"
  | "contentBillingWorkflow"
  | "mediaEnrichmentWorkflow"
  | "mediaTranscriptionTimingLogs"
> &
  YoutubeTranscriptDataPorts;

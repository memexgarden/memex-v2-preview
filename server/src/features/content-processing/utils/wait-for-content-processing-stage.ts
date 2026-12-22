import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { ContentProcessingRequestRow } from "../storage/content-processing-storage";
import { ContentProcessingPendingError } from "../types";
import type { ContentProcessingStage } from "./processing-requests-helpers";

type ContentProcessingStageStatus =
  "pending" | "running" | "completed" | "failed" | "skipped";

const DEFAULT_STAGE_WAIT_TIMEOUT_MS = 6 * 60 * 1000;

const DEFAULT_STAGE_WAIT_POLL_INTERVAL_MS = 250;

function getStageStatus(
  row: Pick<
    ContentProcessingRequestRow,
    | "fetch_status"
    | "enrichment_status"
    | "indexing_status"
    | "auto_tagging_status"
  >,
  stage: ContentProcessingStage,
): ContentProcessingStageStatus {
  if (stage === "fetch") {
    return row.fetch_status as ContentProcessingStageStatus;
  }
  if (stage === "enrichment") {
    return row.enrichment_status as ContentProcessingStageStatus;
  }
  if (stage === "indexing") {
    return row.indexing_status as ContentProcessingStageStatus;
  }
  return row.auto_tagging_status as ContentProcessingStageStatus;
}

export async function waitForContentProcessingStage(params: {
  deps: FunctionHandlerDeps;
  requestId?: string;
  stage: ContentProcessingStage;
  timeoutMs?: number;
  pollIntervalMs?: number;
  stopWhenCanonicalChunksReady?: boolean;
}): Promise<void> {
  if (!params.requestId) {
    return;
  }

  const timeoutMs = params.timeoutMs ?? DEFAULT_STAGE_WAIT_TIMEOUT_MS;
  const pollIntervalMs =
    params.pollIntervalMs ?? DEFAULT_STAGE_WAIT_POLL_INTERVAL_MS;
  const deadline = Date.now() + timeoutMs;
  const waitForCanonicalChunks =
    params.stage === "indexing" && params.stopWhenCanonicalChunksReady === true;

  while (true) {
    const data = waitForCanonicalChunks
      ? await params.deps.storage.contentProcessing.loadIndexingWaitStatus(
          params.requestId,
        )
      : await params.deps.storage.contentProcessing.loadWaitStatus(
          params.requestId,
        );
    if (!data) {
      throw new Error(
        `Content processing request ${params.requestId} was not found`,
      );
    }

    const status = getStageStatus(
      data as Pick<
        ContentProcessingRequestRow,
        | "fetch_status"
        | "enrichment_status"
        | "indexing_status"
        | "auto_tagging_status"
      >,
      params.stage,
    );

    if (status === "completed" || status === "skipped") {
      return;
    }

    if ("indexing_checkpoint" in data) {
      const checkpoint = data.indexing_checkpoint as {
        indexingStartedAt?: unknown;
        result?: { success?: unknown };
      } | null;
      if (
        status === "running" &&
        data.indexing_started_at != null &&
        checkpoint?.indexingStartedAt === data.indexing_started_at &&
        checkpoint?.result?.success === true
      ) {
        return;
      }
    }

    if (status === "failed" || data.overall_status === "failed") {
      throw new Error(
        data.last_error_message ??
          `Content processing ${params.stage} stage failed`,
      );
    }

    if (Date.now() >= deadline) {
      throw new ContentProcessingPendingError(
        `Content processing ${params.stage} stage is still pending`,
        params.requestId,
        data.current_stage,
        pollIntervalMs,
      );
    }

    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }
}

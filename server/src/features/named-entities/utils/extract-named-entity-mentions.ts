import type { BackendServicesModules } from "../../core/services/types";
import type {
  ExtractedMention,
  ExtractionUnit,
  NamedEntityBatchLimits,
} from "../types";
import {
  extractNamedEntityBatch,
  isNamedEntityExtractionTimeoutError,
} from "./extract-named-entity-batch";
import { buildExtractionBatches } from "./extraction-plan";

const MAX_EXTRACTION_BATCH_CONCURRENCY = 100;

export async function extractNamedEntityMentions(params: {
  batchLimits: NamedEntityBatchLimits;
  logger: BackendServicesModules["logger"];
  openRouter: Pick<BackendServicesModules["openRouter"], "chat">;
  contentType: string;
  units: ExtractionUnit[];
}): Promise<ExtractedMention[]> {
  const batches = buildExtractionBatches({
    units: params.units,
    limits: params.batchLimits,
  });
  const mentions: ExtractedMention[] = [];

  for (
    let index = 0;
    index < batches.length;
    index += MAX_EXTRACTION_BATCH_CONCURRENCY
  ) {
    const batchGroup = batches.slice(
      index,
      index + MAX_EXTRACTION_BATCH_CONCURRENCY,
    );
    const batchResults = await Promise.allSettled(
      batchGroup.map((batch) =>
        extractNamedEntityBatch({
          openRouter: params.openRouter,
          contentType: params.contentType,
          batch,
        }),
      ),
    );
    for (const [batchIndex, result] of batchResults.entries()) {
      const batch = batchGroup[batchIndex];
      if (result.status === "fulfilled") {
        mentions.push(...result.value);
        continue;
      }
      if (
        !isNamedEntityExtractionTimeoutError(result.reason) ||
        batch.length <= 1
      ) {
        throw result.reason;
      }

      params.logger.warn(
        "Named entity extraction batch timed out; retrying units individually",
        { unitCount: batch.length },
      );
      const retryResults = await Promise.allSettled(
        batch.map((unit) =>
          extractNamedEntityBatch({
            openRouter: params.openRouter,
            contentType: params.contentType,
            batch: [unit],
          }),
        ),
      );
      for (const retryResult of retryResults) {
        if (retryResult.status === "fulfilled") {
          mentions.push(...retryResult.value);
          continue;
        }
        throw retryResult.reason;
      }
    }
  }

  return mentions;
}

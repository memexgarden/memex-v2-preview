import type { SearchChunkMatchContextsByResultId } from "@app/common/features/cloud-functions/services/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { ExecutedPreparedSearchOutput } from "./execute-prepared-search";

export type PreloadedChunkMatchContexts = {
  contextsByResultId: SearchChunkMatchContextsByResultId;
  requestedMatchKeys: Set<string>;
  failed: boolean;
  durationMs: number;
};

/** Loads the matched chunk texts of results before their page is complete. */
export async function preloadChunkMatchContextsForResultIds({
  deps,
  includeChunkContext,
  chunkMatches,
  resultIds,
  existingContextsByResultId,
}: {
  deps: FunctionHandlerDeps;
  includeChunkContext: boolean | undefined;
  chunkMatches: ExecutedPreparedSearchOutput["chunkMatches"];
  resultIds: string[];
  existingContextsByResultId?: SearchChunkMatchContextsByResultId;
}): Promise<PreloadedChunkMatchContexts | undefined> {
  if (includeChunkContext !== true || resultIds.length === 0) {
    return undefined;
  }
  const targetResultIds = new Set(resultIds);
  const existingMatchKeys = new Set(
    Object.entries(existingContextsByResultId ?? {})
      .filter(([resultId]) => targetResultIds.has(resultId))
      .flatMap(([resultId, contexts]) =>
        (contexts ?? []).map(
          (context) => `${resultId}:${context.matchedSourceContentId}`,
        ),
      ),
  );
  const matchesToLoad = chunkMatches.filter(
    (match) =>
      targetResultIds.has(match.resultId) &&
      !existingMatchKeys.has(
        `${match.resultId}:${match.sourceContentEntityId}`,
      ),
  );
  if (matchesToLoad.length === 0) {
    return undefined;
  }
  const requestedMatchKeys = new Set(
    matchesToLoad.map(
      (match) => `${match.resultId}:${match.sourceContentEntityId}`,
    ),
  );
  const chunkContextStartedAt = Date.now();
  try {
    const contextsByResultId =
      await deps.storage.pageInteractions.getSearchChunkMatchContexts({
        matches: matchesToLoad,
        neighborRadius: 0,
      });
    return {
      contextsByResultId,
      requestedMatchKeys,
      failed: false,
      durationMs: Date.now() - chunkContextStartedAt,
    };
  } catch (error) {
    deps.services.logger.error("Failed to load search chunk contexts", {
      error,
    });
    deps.services?.backendSentry?.captureException(error, {
      context: "search:preload-chunk-contexts",
    });
    return {
      contextsByResultId: {},
      requestedMatchKeys,
      failed: true,
      durationMs: Date.now() - chunkContextStartedAt,
    };
  }
}

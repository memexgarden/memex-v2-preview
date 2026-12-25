import { Effect, Schedule } from "effect";
import { clusterTranscript } from "@app/common/features/core/utils/social-media/cluster-transcript";
import type { TranscriptSegment } from "@app/common/features/youtube/types";
import { isVideoTranscriptSelectorType } from "@app/common/features/page-interactions/types";
import type {
  ContentEntity,
  HtmlChunk,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import { mapContentSearchChunkIdDeterministic } from "~/features/search/utils/search-chunk-ids";
import type { CommonJson } from "@app/common/features/core/database/database-client-types";
import type { PendingEmbedding } from "./types";
import type { FunctionHandlerDeps } from "../../../core/handlers/types";
import { attempt } from "../../../core/utils/attempt";

import {
  SEARCH_CHUNK_STRATEGY_KEY,
  SEARCH_CHUNK_STRATEGY_VERSION,
  type SelectorChunkSpec,
} from "../../types";

export {
  SEARCH_CHUNK_STRATEGY_KEY,
  SEARCH_CHUNK_STRATEGY_VERSION,
} from "../../types";

const DEFAULT_SELECTOR_COLOR = 1;
const DEFAULT_STRUCTURAL_INDEX_BATCH_SIZE = 50;
const DEFAULT_CONTENT_EMBEDDING_JOB_BATCH_SIZE = 25;
const DEFAULT_CONTENT_EMBEDDING_MAX_ATTEMPTS = 2;
const TRANSIENT_DB_ERROR_CODES = new Set(["57014", "40P01", "55P03"]);
const TRANSIENT_BATCH_RETRY_DELAYS_MS = [250, 1_000, 2_500];

const toCommonJson = (value: unknown): CommonJson => value as CommonJson;

import type {
  EmbeddingJob,
  PersistedManualSelectorSearchChunk,
  PersistSelectorChunksResult,
  PreparedSelectorChunk,
} from "./selector-chunks-types";

export type {
  PersistedManualSelectorSearchChunk,
  PersistSelectorChunksResult,
} from "./selector-chunks-types";

export function buildGenericSelectorChunkSpecs(
  items: Array<
    PendingEmbedding & {
      fieldKey: string;
      itemKey?: string;
      index?: number;
      selectorType?: SelectorChunkSpec["selectorType"];
    }
  >,
): SelectorChunkSpec[] {
  return items.map((item, index) => ({
    selectorContentId: "",
    selectorLibraryId: "",
    selectorType:
      item.selectorType ?? resolveSelectorTypeForEmbedding(item.type),
    chunkRole: item.type,
    index: item.index ?? index,
    fieldKey: item.fieldKey,
    ...(item.itemKey ? { itemKey: item.itemKey } : {}),
    text: item.text,
    externalId: "",
    metadata: item.metadata,
  }));
}

function resolveSelectorTypeForEmbedding(
  embeddingType: PendingEmbedding["type"],
): SelectorChunkSpec["selectorType"] {
  switch (embeddingType) {
    case "imageDescription":
      return "image_description";
    case "summary":
    case "videoSummary":
      return "summary";
    case "title":
      return "title";
    case "description":
      return "description";
    case "video_transcript":
    case "transcript-segment":
      return "transcript_chunk";
    default:
      return "text_chunk";
  }
}

export function buildWebSelectorChunkSpecs(params: {
  chunks: HtmlChunk[];
}): SelectorChunkSpec[] {
  return params.chunks.map((chunk, index) => ({
    selectorContentId: "",
    selectorLibraryId: "",
    selectorType: "text_chunk",
    chunkRole: "chunk",
    index,
    fieldKey: "pageChunk",
    position: index,
    text: chunk.text,
    anchorText: chunk.anchorText,
    externalId: "",
    elementType: chunk.elementType,
    metadata: {
      ...(chunk.headingPath && chunk.headingPath.length > 0
        ? { heading_path: chunk.headingPath }
        : {}),
      ...(chunk.sourceElementTypes && chunk.sourceElementTypes.length > 0
        ? { source_element_types: chunk.sourceElementTypes }
        : {}),
    },
  }));
}

export function buildYoutubeSelectorChunkSpecs(params: {
  transcript: TranscriptSegment[];
  minDuration?: number;
  maxDuration?: number;
  fieldKey?: string;
  itemKey?: string;
}): SelectorChunkSpec[] {
  const clusters = clusterTranscript({
    transcript: params.transcript,
    minDuration: params.minDuration ?? 25,
    maxDuration: params.maxDuration ?? 40,
  });

  return clusters.map((cluster, index) => ({
    selectorContentId: "",
    selectorLibraryId: "",
    selectorType: "transcript_chunk",
    chunkRole: "video_transcript",
    index,
    fieldKey: params.fieldKey ?? "transcriptSegment",
    ...(params.itemKey ? { itemKey: params.itemKey } : {}),
    startTime: cluster.offset,
    endTime: cluster.offset + cluster.duration,
    text: cluster.text,
    externalId: "",
  }));
}

function buildSelectorMetadata(params: {
  spec: SelectorChunkSpec;
}): Record<string, unknown> {
  const { spec } = params;
  const anchorText = (spec.anchorText ?? spec.text).trim();
  const inheritedMetadata = { ...(spec.metadata ?? {}) };
  const mediaIndex =
    typeof inheritedMetadata.media_index === "number" &&
    Number.isFinite(inheritedMetadata.media_index)
      ? inheritedMetadata.media_index
      : undefined;
  const baseMetadata: Record<string, unknown> = {
    selector_type: spec.selectorType,
    ...(mediaIndex != null ? { media_index: mediaIndex } : {}),
    index: spec.index,
    ...inheritedMetadata,
  };

  if (isVideoTranscriptSelectorType(spec.selectorType)) {
    return {
      ...baseMetadata,
      text: anchorText,
      start_time: spec.startTime ?? 0,
      ...(typeof spec.endTime === "number" ? { end_time: spec.endTime } : {}),
    };
  }

  return {
    ...baseMetadata,
    quote: anchorText,
    color: DEFAULT_SELECTOR_COLOR,
    ...(spec.selectorType === "text_chunk"
      ? {
          position: spec.position ?? spec.index,
          element_type: spec.elementType ?? "paragraph",
        }
      : {}),
  };
}

/**
 * Materializes the same transient selector shape that indexing will later
 * persist for a canonical chunk. The target entity is intentionally omitted:
 * callers already receive the root entity once and must not duplicate its
 * potentially large source payload for every chunk.
 */
export function buildCanonicalChunkReferenceEntity(params: {
  parentContentEntity: ContentEntity;
  chunk: SelectorChunkSpec;
}): SelectorEntity {
  return {
    id: params.chunk.selectorContentId,
    type: "selector",
    external_id: params.chunk.externalId,
    target_id: params.parentContentEntity.id,
    ...buildSelectorMetadata({ spec: params.chunk }),
  } as SelectorEntity;
}

function buildSearchChunkMetadata(params: {
  spec: SelectorChunkSpec;
}): Record<string, unknown> {
  const { spec } = params;

  return {
    ...(spec.metadata ?? {}),
    index: spec.index,
    chunk_role: spec.chunkRole,
    selector_type: spec.selectorType,
    anchor_selector_content_id: spec.selectorContentId,
    ...(typeof spec.position === "number" ? { position: spec.position } : {}),
    ...(typeof spec.startTime === "number"
      ? { start_time: spec.startTime }
      : {}),
    ...(typeof spec.endTime === "number" ? { end_time: spec.endTime } : {}),
    ...(spec.elementType ? { element_type: spec.elementType } : {}),
  };
}

async function resolveSearchChunkId(params: {
  parentContentEntityId: string;
  spec: SelectorChunkSpec;
}): Promise<string> {
  if (params.spec.searchChunkId) {
    return params.spec.searchChunkId;
  }

  return mapContentSearchChunkIdDeterministic({
    contentEntityId: params.parentContentEntityId,
    strategyKey: SEARCH_CHUNK_STRATEGY_KEY,
    strategyVersion: SEARCH_CHUNK_STRATEGY_VERSION,
    chunkKind: params.spec.selectorType,
    ordinal: params.spec.index,
  });
}

function chunkArray<T>(items: T[], chunkSize: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += chunkSize) {
    chunks.push(items.slice(index, index + chunkSize));
  }
  return chunks;
}

function resolveManualSelectorOrdinal(selectorId: string): number {
  let hash = 2166136261;
  for (let index = 0; index < selectorId.length; index += 1) {
    hash ^= selectorId.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  return hash >>> 1;
}

const resolveManualSelectorParentContentEntityId = Effect.fnUntraced(
  function* (params: {
    deps: FunctionHandlerDeps;
    selectorId: string;
    contentRow: Record<string, unknown>;
  }) {
    const { search } = params.deps.storage;
    const candidateIds = [
      yield* attempt(() =>
        search.getFirstRelationshipTarget(params.selectorId),
      ),
      params.contentRow.target_id,
    ];
    for (const candidateId of candidateIds) {
      if (
        typeof candidateId !== "string" ||
        !candidateId ||
        candidateId === params.selectorId
      ) {
        continue;
      }
      const parentId = yield* attempt(() =>
        search.getContentEntityId(candidateId),
      );
      if (parentId) return parentId;
    }
    return null;
  },
);

export const deleteManualSelectorSearchChunks = Effect.fnUntraced(
  function* (params: {
    deps: FunctionHandlerDeps;
    selectorId: string;
    keepSearchChunkId?: string;
  }): Effect.fn.Return<void, unknown> {
    const { search, searchQdrant } = params.deps.storage;
    const searchChunkIds = [
      ...new Set(
        yield* attempt(() =>
          search.getSearchChunkIdsForSelector(params.selectorId),
        ),
      ),
    ];
    for (const batchIds of chunkArray(
      searchChunkIds,
      DEFAULT_STRUCTURAL_INDEX_BATCH_SIZE,
    )) {
      const rows = yield* attempt(() =>
        search.getSearchChunkMetadataByIds(batchIds),
      );
      const staleIds = rows
        .filter((row) => {
          const metadata =
            row.metadata != null && typeof row.metadata === "object"
              ? (row.metadata as Record<string, unknown>)
              : {};
          return (
            metadata.manual_selector_content_id === params.selectorId &&
            row.id !== params.keepSearchChunkId
          );
        })
        .map((row) => row.id);
      if (staleIds.length === 0) continue;
      yield* attempt(async () => searchQdrant?.deletePoints(staleIds));
      yield* attempt(() => search.deleteSearchChunks(staleIds));
    }
  },
);

export const persistManualSelectorSearchChunk = Effect.fnUntraced(
  function* (params: {
    deps: FunctionHandlerDeps;
    selectorId: string;
    contentRow: Record<string, unknown>;
    selectorType: string;
    text: string;
  }): Effect.fn.Return<PersistedManualSelectorSearchChunk | null, unknown> {
    const { deps, selectorId } = params;
    const { search, searchQdrant } = deps.storage;
    const parentContentEntityId =
      yield* resolveManualSelectorParentContentEntityId(params);
    if (!parentContentEntityId || parentContentEntityId === selectorId) {
      yield* deleteManualSelectorSearchChunks({ deps, selectorId });
      return null;
    }

    const ordinal = resolveManualSelectorOrdinal(selectorId);
    const searchChunkId = yield* attempt(() =>
      mapContentSearchChunkIdDeterministic({
        contentEntityId: parentContentEntityId,
        strategyKey: SEARCH_CHUNK_STRATEGY_KEY,
        strategyVersion: SEARCH_CHUNK_STRATEGY_VERSION,
        chunkKind: params.selectorType,
        ordinal,
      }),
    );

    // The old chunk goes last. A run that fails in between leaves the highlight
    // in the search, and the next run deletes the old chunk.
    yield* attempt(() =>
      search.upsertManualSelectorSearchChunk({
        searchChunk: {
          id: searchChunkId,
          content_entity_id: parentContentEntityId,
          strategy_key: SEARCH_CHUNK_STRATEGY_KEY,
          strategy_version: SEARCH_CHUNK_STRATEGY_VERSION,
          chunk_type: params.selectorType,
          ordinal,
          text: params.text,
          metadata: toCommonJson({
            index: ordinal,
            chunk_role: "manual_selector",
            selector_type: params.selectorType,
            anchor_selector_content_id: selectorId,
            manual_selector_content_id: selectorId,
          }),
        },
        anchor: {
          search_chunk_id: searchChunkId,
          selector_content_entity_id: selectorId,
          role: "primary",
          ordinal: 0,
        },
      }),
    );
    // The database drops the embedding of a changed text. Its point still has
    // the vector of the old text, which a search must not match.
    const changedIds = yield* attempt(() =>
      search.getSearchChunkIdsMissingEmbeddings([searchChunkId]),
    );
    if (searchQdrant && changedIds.length > 0) {
      yield* searchQdrant.deleteDenseVector(searchChunkId);
    }
    // The point is also written when embeddings are off. An embedding only
    // adds the dense vector.
    const chunks = yield* attempt(() =>
      search.getSearchChunks({
        contentEntityId: parentContentEntityId,
        searchChunkIds: [searchChunkId],
      }),
    );
    yield* attempt(() =>
      deps.searchWorkflow.prepareSearchContentChunks({
        entityId: parentContentEntityId,
        chunks,
      }),
    );
    yield* deleteManualSelectorSearchChunks({
      deps,
      selectorId,
      keepSearchChunkId: searchChunkId,
    });

    return { parentContentEntityId, searchChunkId };
  },
);

function getErrorCode(error: unknown): string | null {
  return error && typeof error === "object" && "code" in error
    ? String((error as { code?: unknown }).code)
    : null;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (error && typeof error === "object" && "message" in error) {
    return String((error as { message?: unknown }).message);
  }
  return String(error);
}

function isTransientDbError(error: unknown): boolean {
  const code = getErrorCode(error);
  if (code && TRANSIENT_DB_ERROR_CODES.has(code)) {
    return true;
  }

  const message = getErrorMessage(error).toLowerCase();
  return (
    message.includes("statement timeout") ||
    message.includes("canceling statement due to statement timeout") ||
    message.includes("deadlock detected") ||
    message.includes("lock timeout")
  );
}

/**
 * One transaction. A stop waits for its answer, and the pauses between the
 * attempts can stop.
 */
function writeWithRetries(
  write: () => Promise<unknown>,
): Effect.Effect<void, unknown> {
  return attempt(write).pipe(
    Effect.uninterruptible,
    Effect.retry({
      while: isTransientDbError,
      schedule: Schedule.recurs(TRANSIENT_BATCH_RETRY_DELAYS_MS.length).pipe(
        Schedule.addDelay(({ attempt: tries }) =>
          Effect.succeed(TRANSIENT_BATCH_RETRY_DELAYS_MS[tries - 1] ?? 0),
        ),
      ),
    }),
    Effect.asVoid,
  );
}

async function prepareSelectorChunk(params: {
  parentContentEntityId: string;
  chunk: SelectorChunkSpec;
}): Promise<PreparedSelectorChunk> {
  const { chunk } = params;
  const searchChunkId = await resolveSearchChunkId({
    parentContentEntityId: params.parentContentEntityId,
    spec: chunk,
  });
  const selectorMetadata = buildSelectorMetadata({
    spec: chunk,
  });
  const searchChunkMetadata = buildSearchChunkMetadata({
    spec: chunk,
  });

  return {
    type: chunk.chunkRole,
    text: chunk.text,
    metadata: chunk.metadata,
    index: chunk.index,
    sourceContentEntityId: chunk.selectorContentId,
    searchChunkId,
    selectorRow: {
      id: chunk.selectorContentId,
      external_id: chunk.externalId,
      metadata: selectorMetadata,
    },
    relationshipRow: {
      source_id: chunk.selectorContentId,
      target_id: params.parentContentEntityId,
      relationship_type: "chunks",
    },
    searchChunkRow: {
      id: searchChunkId,
      content_entity_id: params.parentContentEntityId,
      strategy_key: SEARCH_CHUNK_STRATEGY_KEY,
      strategy_version: SEARCH_CHUNK_STRATEGY_VERSION,
      chunk_type: chunk.selectorType,
      ordinal: chunk.index,
      text: chunk.text,
      metadata: searchChunkMetadata,
    },
    anchorRow: {
      search_chunk_id: searchChunkId,
      selector_content_entity_id: chunk.selectorContentId,
      role: "primary",
      ordinal: 0,
    },
  };
}

function buildEmbeddingJobs(params: {
  chunks: PreparedSelectorChunk[];
  batchSize: number;
  maxAttempts: number;
}): EmbeddingJob[] {
  return chunkArray(params.chunks, params.batchSize).map((chunkBatch) => ({
    chunk_index_start: chunkBatch[0]?.index ?? 0,
    batch_limit: chunkBatch.length,
    search_chunk_ids: chunkBatch.map((chunk) => chunk.searchChunkId),
    max_attempts: params.maxAttempts,
  }));
}

export function persistSelectorChunks(params: {
  deps: FunctionHandlerDeps;
  userId?: string | null;
  parentContentEntityId: string;
  parentLibraryId?: string;
  parentContentType: string;
  preserveStaleSelectorRows?: boolean;
  skipStaleCleanup?: boolean;
  selectorChunks: SelectorChunkSpec[];
  queueEmbeddingJobs?: {
    batchSize?: number;
    maxAttempts?: number;
  };
}): Effect.Effect<PersistSelectorChunksResult, unknown> {
  const { deps, parentContentEntityId, queueEmbeddingJobs } = params;
  const { search } = deps.storage;
  const pruneStaleSelectorRows =
    !params.preserveStaleSelectorRows && params.parentContentType !== "pdf";
  const selectorChunks = params.selectorChunks
    .map((chunk) => ({
      ...chunk,
      text: chunk.text.trim(),
      anchorText: (chunk.anchorText ?? chunk.text).trim(),
    }))
    .filter((chunk) => chunk.text.length > 0);

  return Effect.gen(function* () {
    const hadPriorIndexRows = params.skipStaleCleanup
      ? false
      : yield* attempt(() =>
          search.hasPriorContentIndexRows({
            parentContentEntityId,
            pruneStaleSelectorRows,
          }),
        );
    const preparedChunks = yield* attempt(() =>
      Promise.all(
        selectorChunks.map((chunk) =>
          prepareSelectorChunk({ parentContentEntityId, chunk }),
        ),
      ),
    );
    let embeddingJobCount = 0;
    const rows = (
      batch: PreparedSelectorChunk[],
      key: "selectorRow" | "relationshipRow" | "searchChunkRow" | "anchorRow",
    ) => toCommonJson(batch.map((chunk) => chunk[key]));

    for (const batch of chunkArray(
      preparedChunks,
      DEFAULT_STRUCTURAL_INDEX_BATCH_SIZE,
    )) {
      const embeddingJobs = queueEmbeddingJobs
        ? buildEmbeddingJobs({
            chunks: batch,
            batchSize:
              queueEmbeddingJobs.batchSize ??
              DEFAULT_CONTENT_EMBEDDING_JOB_BATCH_SIZE,
            maxAttempts:
              queueEmbeddingJobs.maxAttempts ??
              DEFAULT_CONTENT_EMBEDDING_MAX_ATTEMPTS,
          })
        : [];
      embeddingJobCount += embeddingJobs.length;

      yield* writeWithRetries(() =>
        search.persistContentIndexChunkBatch({
          parentContentEntityId,
          userId: params.userId ?? deps.userId,
          selectorRows: rows(batch, "selectorRow"),
          relationshipRows: rows(batch, "relationshipRow"),
          searchChunkRows: rows(batch, "searchChunkRow"),
          anchorRows: rows(batch, "anchorRow"),
          embeddingJobs: toCommonJson(embeddingJobs),
        }),
      );
    }

    if (hadPriorIndexRows) {
      yield* writeWithRetries(() =>
        search.cleanupStaleContentIndexRows({
          parentContentEntityId,
          keepSearchChunkIds: preparedChunks.map(
            (chunk) => chunk.searchChunkId,
          ),
          keepSelectorContentIds: preparedChunks.map(
            (chunk) => chunk.sourceContentEntityId,
          ),
          pruneStaleSelectorRows,
        }),
      );
    }

    return {
      chunks: preparedChunks.map((chunk) => ({
        type: chunk.type,
        text: chunk.text,
        metadata: chunk.metadata,
        index: chunk.index,
        sourceContentEntityId: chunk.sourceContentEntityId,
        searchChunkId: chunk.searchChunkId,
      })),
      embeddingJobCount,
      hadPriorIndexRows,
    };
  });
}

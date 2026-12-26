import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { readDatabase } from "@app/common/features/core/storage/storage-read";
import type {
  CommonDataClient,
  CommonJson,
} from "@app/common/features/core/database/database-client-types";
import type {
  SearchChunkContext,
  SearchChunkContextEntry,
} from "@app/common/features/cloud-functions/services/types";
import { requireSearchChunkText } from "@app/common/features/core/utils/search/search-chunk-text";
import {
  DEFAULT_IN_FILTER_BATCH_SIZE,
  fetchWithInFilter,
} from "@app/common/features/core/utils/in-filter";
import { HybridSearchChunkMatch } from "@app/common/features/core/utils/search/hybrid-search-row-mapping";

type SearchChunkContextSourceRow = {
  id: string;
  content_entity_id: string;
  chunk_type: string;
  ordinal: number;
  text: string;
  metadata: CommonJson | null;
};

export type SearchChunkAnchorRow = {
  search_chunk_id: string;
  selector_content_entity_id: string;
  role: string;
  ordinal: number;
};

type SearchChunkOrdinalWindow = {
  contentEntityId: string;
  startOrdinal: number;
  endOrdinal: number;
};

const SEARCH_CHUNK_ORDINAL_WINDOW_BATCH_SIZE = 25;

function buildSearchChunkOrdinalWindows(params: {
  chunks: SearchChunkContextSourceRow[];
  neighborRadius: number;
}): SearchChunkOrdinalWindow[] {
  const windowsByContentEntityId = new Map<
    string,
    SearchChunkOrdinalWindow[]
  >();

  for (const chunk of params.chunks) {
    const window = {
      contentEntityId: chunk.content_entity_id,
      startOrdinal: Math.max(0, chunk.ordinal - params.neighborRadius),
      endOrdinal: chunk.ordinal + params.neighborRadius,
    };
    const windows = windowsByContentEntityId.get(chunk.content_entity_id);
    if (windows) {
      windows.push(window);
    } else {
      windowsByContentEntityId.set(chunk.content_entity_id, [window]);
    }
  }

  return [...windowsByContentEntityId.values()].flatMap((windows) =>
    mergeSearchChunkOrdinalWindows(windows),
  );
}

function mergeSearchChunkOrdinalWindows(
  windows: SearchChunkOrdinalWindow[],
): SearchChunkOrdinalWindow[] {
  const sortedWindows = [...windows].sort(
    (left, right) =>
      left.startOrdinal - right.startOrdinal ||
      left.endOrdinal - right.endOrdinal,
  );
  const mergedWindows: SearchChunkOrdinalWindow[] = [];

  for (const window of sortedWindows) {
    const previousWindow = mergedWindows[mergedWindows.length - 1];
    if (
      previousWindow &&
      previousWindow.contentEntityId === window.contentEntityId &&
      window.startOrdinal <= previousWindow.endOrdinal + 1
    ) {
      previousWindow.endOrdinal = Math.max(
        previousWindow.endOrdinal,
        window.endOrdinal,
      );
      continue;
    }

    mergedWindows.push({ ...window });
  }

  return mergedWindows;
}

async function fetchSearchChunksByOrdinalWindows(
  db: CommonDataClient,
  windows: SearchChunkOrdinalWindow[],
): Promise<SearchChunkContextSourceRow[]> {
  const rows: SearchChunkContextSourceRow[] = [];

  for (
    let index = 0;
    index < windows.length;
    index += SEARCH_CHUNK_ORDINAL_WINDOW_BATCH_SIZE
  ) {
    const batch = windows.slice(
      index,
      index + SEARCH_CHUNK_ORDINAL_WINDOW_BATCH_SIZE,
    );
    const filter = batch
      .map(
        (window) =>
          `and(content_entity_id.eq.${window.contentEntityId},ordinal.gte.${window.startOrdinal},ordinal.lte.${window.endOrdinal})`,
      )
      .join(",");
    const { data, error } = await db
      .from("content_search_chunks")
      .select(
        "id, content_entity_id, chunk_type, ordinal, text:chunk_text, metadata",
      )
      .or(filter);

    if (error) {
      throw error;
    }

    rows.push(
      ...((data ?? []).map((row) => ({
        ...row,
        text: requireSearchChunkText(row),
      })) as SearchChunkContextSourceRow[]),
    );
  }

  return rows;
}

export async function resolveSearchChunkContextsFromSearchChunks(
  db: CommonDataClient,
  params: {
    matches: Array<{
      resultId: string;
      contentEntityId: string;
      sourceContentEntityId: string;
      evidenceScore?: number;
      contributionScore?: number;
    }>;
    neighborRadius: number;
    signal?: AbortSignal;
  },
): Promise<
  Array<{
    match: HybridSearchChunkMatch;
    context: SearchChunkContext;
  }>
> {
  const sourceContentEntityIds = [
    ...new Set(params.matches.map((match) => match.sourceContentEntityId)),
  ];
  if (sourceContentEntityIds.length === 0) {
    return [];
  }

  const matchedAnchorRows = await fetchWithInFilter({
    ids: sourceContentEntityIds,
    batchSize: DEFAULT_IN_FILTER_BATCH_SIZE,
    fetchByIds: async (batchIds) => {
      params.signal?.throwIfAborted();
      const data = await runBoundaryEffect(
        readDatabase(() =>
          db
            .from("content_search_chunk_anchors")
            .select(
              "search_chunk_id, selector_content_entity_id, role, ordinal",
            )
            .in("selector_content_entity_id", batchIds),
        ),
        { signal: params.signal },
      );

      return (data ?? []) as SearchChunkAnchorRow[];
    },
  });

  const matchedAnchors = matchedAnchorRows;
  if (matchedAnchors.length === 0) {
    return [];
  }

  const matchedChunkIds = [
    ...new Set(matchedAnchors.map((row) => row.search_chunk_id)),
  ];
  const matchedChunkRows = await fetchWithInFilter({
    ids: matchedChunkIds,
    batchSize: DEFAULT_IN_FILTER_BATCH_SIZE,
    fetchByIds: async (batchIds) => {
      params.signal?.throwIfAborted();
      const data = await runBoundaryEffect(
        readDatabase(() =>
          db
            .from("content_search_chunks")
            .select(
              "id, content_entity_id, chunk_type, ordinal, text:chunk_text, metadata",
            )
            .in("id", batchIds),
        ),
        { signal: params.signal },
      );

      return (data ?? []).map((row) => ({
        ...row,
        text: requireSearchChunkText(row),
      })) as SearchChunkContextSourceRow[];
    },
  });

  const matchedChunksById = new Map(
    matchedChunkRows.map((row) => [row.id, row]),
  );
  const matchedAnchorBySelectorId = new Map(
    matchedAnchors
      .filter((row) => matchedChunksById.has(row.search_chunk_id))
      .map((row) => [row.selector_content_entity_id, row]),
  );
  // Radius 0 needs only the matched chunks, so the window and sibling
  // anchor queries are skipped.
  const loadNeighbors = params.neighborRadius > 0;
  const siblingChunkRows = loadNeighbors
    ? await fetchSearchChunksByOrdinalWindows(
        db,
        buildSearchChunkOrdinalWindows({
          chunks: matchedChunkRows,
          neighborRadius: params.neighborRadius,
        }),
      )
    : [];
  const siblingChunksById = new Map(
    siblingChunkRows.map((row) => [row.id, row]),
  );
  for (const chunk of matchedChunkRows) {
    siblingChunksById.set(chunk.id, chunk);
  }
  const siblingChunks = [...siblingChunksById.values()];
  const siblingChunkIds = siblingChunks.map((row) => row.id);
  const siblingAnchorRows = loadNeighbors
    ? await fetchWithInFilter({
        ids: siblingChunkIds,
        batchSize: DEFAULT_IN_FILTER_BATCH_SIZE,
        fetchByIds: async (batchIds) => {
          const { data, error } = await db
            .from("content_search_chunk_anchors")
            .select(
              "search_chunk_id, selector_content_entity_id, role, ordinal",
            )
            .in("search_chunk_id", batchIds);

          if (error) {
            throw error;
          }

          return (data ?? []) as SearchChunkAnchorRow[];
        },
      })
    : [];

  const primaryAnchorByChunkId = new Map<string, string>();
  for (const row of siblingAnchorRows.sort((left, right) => {
    const leftRoleRank = left.role === "primary" ? 0 : 1;
    const rightRoleRank = right.role === "primary" ? 0 : 1;
    return (
      leftRoleRank - rightRoleRank ||
      left.ordinal - right.ordinal ||
      left.selector_content_entity_id.localeCompare(
        right.selector_content_entity_id,
      )
    );
  })) {
    if (!primaryAnchorByChunkId.has(row.search_chunk_id)) {
      primaryAnchorByChunkId.set(
        row.search_chunk_id,
        row.selector_content_entity_id,
      );
    }
  }

  return params.matches.flatMap((match) => {
    const matchedAnchor = matchedAnchorBySelectorId.get(
      match.sourceContentEntityId,
    );
    if (!matchedAnchor) {
      return [];
    }

    const matchedChunk = matchedChunksById.get(matchedAnchor.search_chunk_id);
    if (!matchedChunk) {
      return [];
    }

    const startIndex = Math.max(
      0,
      matchedChunk.ordinal - params.neighborRadius,
    );
    const endIndex = matchedChunk.ordinal + params.neighborRadius;
    const chunks = siblingChunks
      .filter(
        (row) =>
          row.content_entity_id === matchedChunk.content_entity_id &&
          row.ordinal >= startIndex &&
          row.ordinal <= endIndex,
      )
      .sort((left, right) => left.ordinal - right.ordinal)
      .flatMap((row): SearchChunkContextEntry[] => {
        const anchorId =
          row.id === matchedChunk.id
            ? match.sourceContentEntityId
            : primaryAnchorByChunkId.get(row.id);
        if (!anchorId) {
          return [];
        }

        const metadata =
          row.metadata != null && typeof row.metadata === "object"
            ? (row.metadata as Record<string, unknown>)
            : {};

        return [
          {
            id: anchorId,
            index: row.ordinal,
            type: row.chunk_type,
            text: row.text,
            metadata: {
              ...metadata,
              search_chunk_id: row.id,
              anchor_selector_content_id: anchorId,
            } as CommonJson,
          },
        ];
      });

    if (chunks.length === 0) {
      return [];
    }

    return [
      {
        match,
        context: {
          matchedSourceContentId: match.sourceContentEntityId,
          chunks,
        },
      },
    ];
  });
}

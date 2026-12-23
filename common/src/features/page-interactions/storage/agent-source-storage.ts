import {
  readDatabase,
  type StorageReadOptions,
} from "@app/common/features/core/storage/storage-read";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import { requireSearchChunkText } from "@app/common/features/core/utils/search/search-chunk-text";
import { type SearchChunkAnchorRow } from "./search-chunk-window-storage";

type AgentSourceSearchChunkRow = {
  id: string;
  strategy_version: number;
  ordinal: number;
  text: string;
};

export type AgentSourceContentBlock = {
  id: string;
  text: string;
};

export async function getAgentSourceContentBlocks(
  db: CommonDataClient,
  contentEntityId: string,
  read?: StorageReadOptions,
): Promise<AgentSourceContentBlock[]> {
  read?.signal?.throwIfAborted();
  const pageSize = 100;
  const blocks: AgentSourceContentBlock[] = [];
  let currentStrategyVersion: number | undefined;
  let offset = 0;

  for (;;) {
    const query = db
      .from("content_search_chunks")
      .select("id, strategy_version, ordinal, text:chunk_text")
      .eq("content_entity_id", contentEntityId)
      .eq("strategy_key", "canonical-chunks")
      .order("strategy_version", { ascending: false })
      .order("ordinal", { ascending: true })
      .order("id", { ascending: true });
    if (currentStrategyVersion != null) {
      query.eq("strategy_version", currentStrategyVersion);
    }
    const data = await readDatabase(read, () =>
      query.range(offset, offset + pageSize - 1),
    );

    currentStrategyVersion ??= data?.[0]?.strategy_version;
    if (currentStrategyVersion == null) {
      throw new Error(
        `Full content is unavailable for ${contentEntityId}: no persisted canonical blocks`,
      );
    }
    const chunks = (data ?? [])
      .filter((row) => row.strategy_version === currentStrategyVersion)
      .map((row) => ({ ...row, text: requireSearchChunkText(row) }));
    if (chunks.length === 0) break;
    blocks.push(
      ...(await getAgentSourceBlocksForChunkPage(
        db,
        contentEntityId,
        chunks,
        read,
      )),
    );
    offset += chunks.length;
  }
  return blocks;
}

async function getAgentSourceBlocksForChunkPage(
  db: CommonDataClient,
  contentEntityId: string,
  chunks: AgentSourceSearchChunkRow[],
  read?: StorageReadOptions,
): Promise<AgentSourceContentBlock[]> {
  read?.signal?.throwIfAborted();
  if (chunks.some((chunk) => !chunk.text.trim())) {
    throw new Error(
      `Full content is unavailable for ${contentEntityId}: a persisted block has no text`,
    );
  }

  const chunkIds = chunks.map((chunk) => chunk.id);
  const storedAnchors = await readDatabase(read, () =>
    db
      .from("content_search_chunk_anchors")
      .select("search_chunk_id, selector_content_entity_id, role, ordinal")
      .in("search_chunk_id", chunkIds)
      .eq("role", "primary"),
  );

  const primaryAnchorByChunkId = new Map<string, string>();
  for (const anchor of (storedAnchors ?? []) as SearchChunkAnchorRow[]) {
    if (primaryAnchorByChunkId.has(anchor.search_chunk_id)) {
      throw new Error(
        `Full content is unavailable for ${contentEntityId}: persisted block ${anchor.search_chunk_id} has multiple primary selectors`,
      );
    }
    primaryAnchorByChunkId.set(
      anchor.search_chunk_id,
      anchor.selector_content_entity_id,
    );
  }
  const missingAnchor = chunks.find(
    (chunk) => !primaryAnchorByChunkId.has(chunk.id),
  );
  if (missingAnchor) {
    throw new Error(
      `Full content is unavailable for ${contentEntityId}: persisted block ${missingAnchor.id} has no durable primary selector`,
    );
  }

  const selectorIds = chunks.map((chunk) =>
    primaryAnchorByChunkId.get(chunk.id)!,
  );
  const storedSelectors = await readDatabase(read, () =>
    db
      .from("content_entities")
      .select("id")
      .in("id", selectorIds)
      .eq("type", "selector"),
  );

  const selectorsById = new Map(
    (storedSelectors ?? []).map((row) => [row.id, row]),
  );
  const unavailableSelectorId = selectorIds.find(
    (selectorId) => !selectorsById.has(selectorId),
  );
  if (unavailableSelectorId) {
    throw new Error(
      `Full content is unavailable for ${contentEntityId}: selector ${unavailableSelectorId} is missing or unauthorized`,
    );
  }

  const selectorTargetRows = await readDatabase(read, () =>
    db
      .from("content_entities_relationships")
      .select("source_id, target_id")
      .in("source_id", selectorIds)
      .eq("relationship_type", "chunks"),
  );
  const targetIdBySelectorId = new Map<string, string>();
  for (const row of selectorTargetRows ?? []) {
    if (targetIdBySelectorId.has(row.source_id)) {
      throw new Error(
        `Full content is unavailable for ${contentEntityId}: selector ${row.source_id} has multiple durable targets`,
      );
    }
    targetIdBySelectorId.set(row.source_id, row.target_id);
  }
  const missingTargetSelectorId = selectorIds.find(
    (selectorId) => !targetIdBySelectorId.has(selectorId),
  );
  if (missingTargetSelectorId) {
    throw new Error(
      `Full content is unavailable for ${contentEntityId}: selector ${missingTargetSelectorId} has no durable target`,
    );
  }
  const mismatchedSelectorId = selectorIds.find(
    (selectorId) => targetIdBySelectorId.get(selectorId) !== contentEntityId,
  );
  if (mismatchedSelectorId) {
    throw new Error(
      `Full content is unavailable for ${contentEntityId}: selector ${mismatchedSelectorId} targets another content item`,
    );
  }

  return chunks.map((chunk) => ({
    id: primaryAnchorByChunkId.get(chunk.id)!,
    text: chunk.text.trim(),
  }));
}

import type { PendingEmbedding } from "./types";

type PersistedSelectorChunk = PendingEmbedding & {
  index: number;
  sourceContentEntityId: string;
  searchChunkId: string;
};

export type PersistSelectorChunksResult = {
  chunks: PersistedSelectorChunk[];
  embeddingJobCount: number;
  hadPriorIndexRows: boolean;
};

export type PreparedSelectorChunk = PersistedSelectorChunk & {
  selectorRow: {
    id: string;
    external_id: string;
    metadata: Record<string, unknown>;
  };
  relationshipRow: {
    source_id: string;
    target_id: string;
    relationship_type: "chunks";
  };
  searchChunkRow: {
    id: string;
    content_entity_id: string;
    strategy_key: string;
    strategy_version: number;
    chunk_type: string;
    ordinal: number;
    text: string;
    metadata: Record<string, unknown>;
  };
  anchorRow: {
    search_chunk_id: string;
    selector_content_entity_id: string;
    role: "primary";
    ordinal: number;
  };
};

export type EmbeddingJob = {
  chunk_index_start: number;
  batch_limit: number;
  search_chunk_ids: string[];
  max_attempts: number;
};

export type PersistedManualSelectorSearchChunk = {
  parentContentEntityId: string;
  searchChunkId: string;
};

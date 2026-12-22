export const QDRANT_DENSE_DIMENSIONS = 1536;

export const QDRANT_DENSE_VECTOR = "dense";

export const QDRANT_LEXICAL_VECTOR = "lexical";

export interface QdrantFilter {
  must?: QdrantCondition[];
  should?: QdrantCondition[];
  must_not?: QdrantCondition[];
}

export type QdrantCondition =
  | QdrantFilter
  | {
      key: string;
      match:
        | { value: string | number | boolean }
        | { any: string[] | number[] }
        | { text: string };
    }
  | {
      key: string;
      range: {
        gt?: number | string;
        gte?: number | string;
        lt?: number | string;
        lte?: number | string;
      };
    }
  | { nested: { key: string; filter: QdrantFilter } }
  | { is_empty: { key: string } }
  | { is_null: { key: string } }
  | { has_id: string[] };

export interface QdrantPayload {
  content_id: string;
  revision: number;
  chunk_type?: string;
  user_ids?: string[];
}

export interface QdrantPoint {
  id: string;
  dense?: number[] | null;
  text: string;
  payload: QdrantPayload;
}

export interface QdrantDenseVectorUpdate {
  id: string;
  dense: number[];
}

export type QdrantSearchQuery = {
  filter: QdrantFilter;
  limit: number;
  scoreThreshold?: number;
  // HNSW search width; Qdrant otherwise searches max(limit, ef_construct) wide.
  hnswEf?: number;
} & ({ kind: "dense"; vector: number[] } | { kind: "lexical"; text: string });

export type QdrantGroupedSearchQuery = QdrantSearchQuery & {
  groupBy: "content_id";
  groupSize: number;
};

export interface QdrantSearchHit {
  id: string;
  score: number;
  payload: QdrantPayload;
}

export interface QdrantChunkScore {
  id: string;
  score: number;
}

export interface QdrantSearchGroup {
  id: string;
  hits: QdrantSearchHit[];
}

export interface QdrantCollectionStorageInfo {
  denseOnDisk: boolean | null;
  lexicalIndexOnDisk: boolean | null;
  onDiskPayload: boolean | null;
  quantization: unknown;
}

export interface QdrantCollectionInfo {
  status: string;
  optimizerStatus: unknown;
  pointsCount: number | null;
  indexedVectorsCount: number | null;
  storage?: QdrantCollectionStorageInfo;
}

export interface QdrantSnapshot {
  name: string;
  size: number;
  checksum: string | null;
  creationTime: string | null;
}

import type { Effect } from "effect";

export type CachedContentViewerFile = {
  cacheKey: string;
  sourceUrl: string;
  contentType: string;
  bytes: Uint8Array;
  byteLength: number;
  metadataTitle?: string;
  createdAt: number;
  lastAccessed: number;
};

export interface ContentViewerFilesStorageInterface {
  getFile(cacheKeys: string[]): Effect.Effect<CachedContentViewerFile | null>;
  saveFile(file: CachedContentViewerFile): Effect.Effect<void>;
}

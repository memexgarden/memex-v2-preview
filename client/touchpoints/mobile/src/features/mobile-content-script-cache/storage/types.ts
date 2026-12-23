import type { StorageReadOptions } from "@app/common/features/core/storage/storage-read";
import type {
  MobileContentScriptCacheEnvelope,
  MobileContentScriptCacheMetadata,
} from "../types";

/** Where a cached script's source is: inline or in a file. */
export type MobileContentScriptSourceLocation = Pick<
  MobileContentScriptCacheMetadata,
  "source" | "sourceFileUri"
>;

export interface MobileContentScriptAsyncStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export interface MobileContentScriptSourceFileStorage {
  cacheDirectory: string | null;
  makeDirectoryAsync(
    fileUri: string,
    options?: { intermediates?: boolean },
  ): Promise<void>;
  readAsStringAsync(fileUri: string): Promise<string>;
  writeAsStringAsync(fileUri: string, contents: string): Promise<void>;
  getInfoAsync(fileUri: string): Promise<{ exists: boolean }>;
  deleteAsync(
    fileUri: string,
    options?: { idempotent?: boolean },
  ): Promise<void>;
}

/** A drawer chunk of one runtime version. */
export interface MobileContentScriptChunkKey {
  version: string;
  chunkId: string;
}

export interface MobileContentScriptStorageDeps {
  asyncStorage: MobileContentScriptAsyncStorage;
  sourceFileStorage?: MobileContentScriptSourceFileStorage;
  cacheMetadataKey?: string;
  instanceScope?: string;
}

export interface MobileContentScriptStorageInterface {
  readEnvelope(
    read?: StorageReadOptions,
  ): Promise<MobileContentScriptCacheEnvelope>;
  readSource(
    metadata: MobileContentScriptSourceLocation,
    read?: StorageReadOptions,
  ): Promise<string | null>;
  writeEnvelope(
    envelope: MobileContentScriptCacheEnvelope,
  ): Promise<MobileContentScriptCacheEnvelope>;
  /** Whether the chunk file for this version exists. */
  hasChunkSource(
    key: MobileContentScriptChunkKey,
    read?: StorageReadOptions,
  ): Promise<boolean>;
  /** A chunk's source from disk, or null when it is missing or empty. */
  readChunkSource(
    key: MobileContentScriptChunkKey,
    read?: StorageReadOptions,
  ): Promise<string | null>;
  /** Writes a chunk whose hash the caller verified. */
  writeChunkSource(
    key: MobileContentScriptChunkKey,
    source: string,
  ): Promise<void>;
  /** Deletes every chunk of a runtime version. */
  deleteChunkSources(version: string): Promise<void>;
  deleteRuntimeSources(
    metadata: MobileContentScriptCacheMetadata,
  ): Promise<void>;
}

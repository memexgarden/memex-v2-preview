import type { Effect } from "effect";
import type {
  ObjectStorageResult,
  ObjectStorageServiceInterface,
} from "@app/common/features/object-storage/types";

/** Object storage with reads that an Effect can interrupt. */
export interface BackendObjectStorageServiceInterface extends ObjectStorageServiceInterface {
  downloadEffect(
    params: Parameters<ObjectStorageServiceInterface["download"]>[0],
  ): Effect.Effect<ObjectStorageResult<Blob>, unknown>;
  createSignedUrlEffect(
    params: Parameters<ObjectStorageServiceInterface["createSignedUrl"]>[0],
  ): Effect.Effect<ObjectStorageResult<{ signedUrl: string }>, unknown>;
}

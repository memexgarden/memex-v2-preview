import type { ObjectStorageServiceInterface } from "@app/common/features/object-storage/types";

/**
 * Opens object storage for one read. The HTTP request and its response body end
 * with `signal`. Uploads, moves and deletions have no such form, because an
 * accepted write must finish (Rule W).
 */
type OpenObjectReads = (
  signal: AbortSignal,
) => Pick<ObjectStorageServiceInterface, "download" | "createSignedUrl">;

/** What the composition roots give to the Storage classes. */
export type ObjectStorageAccess = {
  objectStorage: ObjectStorageServiceInterface;
  openObjectReads: OpenObjectReads;
};

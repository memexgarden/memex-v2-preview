import type { Effect } from "effect";

export type ObjectStorageTransform = {
  width?: number;
  height?: number;
  resize?: "cover" | "contain" | "fill";
  quality?: number;
  format?: "origin";
};

type ObjectStorageBody = ArrayBuffer | Blob | Uint8Array | string;

export type ObjectUpload = {
  bucket: string;
  path: string;
  body: ObjectStorageBody;
  contentType: string;
  upsert?: boolean;
  // Canonical PDFs have content-based paths, without the uploader's ID.
  ownerUserId?: string;
  pendingSourcePath?: string;
};

export type ObjectStorageResult<T> =
  { data: T; error: null } | { data: null; error: ObjectStorageError };

export interface ObjectStorageServiceInterface {
  upload(params: ObjectUpload): Promise<ObjectStorageResult<{ path: string }>>;
  download(params: {
    bucket: string;
    path: string;
    transform?: ObjectStorageTransform;
  }): Promise<ObjectStorageResult<Blob>>;
  downloadEffect(params: {
    bucket: string;
    path: string;
    transform?: ObjectStorageTransform;
  }): Effect.Effect<ObjectStorageResult<Blob>, unknown>;
  remove(params: {
    bucket: string;
    paths: string[];
  }): Promise<ObjectStorageResult<unknown[]>>;
  move(params: {
    bucket: string;
    fromPath: string;
    toPath: string;
  }): Promise<ObjectStorageResult<{ message: string }>>;
  createSignedUrl(params: {
    bucket: string;
    path: string;
    expiresIn: number;
  }): Promise<ObjectStorageResult<{ signedUrl: string }>>;
  createSignedUrlEffect(params: {
    bucket: string;
    path: string;
    expiresIn: number;
  }): Effect.Effect<ObjectStorageResult<{ signedUrl: string }>, unknown>;
  createSignedUploadUrl(params: {
    bucket: string;
    path: string;
    upsert?: boolean;
  }): Promise<
    ObjectStorageResult<{ signedUrl: string; token: string; path: string }>
  >;
  getPublicUrl(params: {
    bucket: string;
    path: string;
    transform?: ObjectStorageTransform;
  }): string;
  listBuckets(): Promise<
    ObjectStorageResult<Array<{ id: string; name: string; public: boolean }>>
  >;
}

type StorageOperation<K extends keyof ObjectStorageServiceInterface> = (
  ...args: Parameters<ObjectStorageServiceInterface[K]>
) => Effect.Effect<
  Awaited<ReturnType<ObjectStorageServiceInterface[K]>>,
  unknown
>;

export interface ObjectStorageEffectsServiceInterface {
  upload: StorageOperation<"upload">;
  download: ObjectStorageServiceInterface["downloadEffect"];
  remove: StorageOperation<"remove">;
  move: StorageOperation<"move">;
  createSignedUrl: ObjectStorageServiceInterface["createSignedUrlEffect"];
  createSignedUploadUrl: StorageOperation<"createSignedUploadUrl">;
  getPublicUrl: ObjectStorageServiceInterface["getPublicUrl"];
  listBuckets: StorageOperation<"listBuckets">;
}

export class ObjectStorageError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "ObjectStorageError";
  }
}

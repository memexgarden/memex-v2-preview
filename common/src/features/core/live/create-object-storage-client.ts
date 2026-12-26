import type { Effect } from "effect";
import { runBoundaryEffect } from "../utils/boundary-effect";
import { ObjectStorageEffectsService } from "../../object-storage/services/object-storage-effects-service";
import type {
  ObjectStorageResult,
  ObjectStorageServiceInterface,
  ObjectStorageTransform,
  ObjectUpload,
} from "../../object-storage/types";

function createObjectStorageClient(
  deps: ConstructorParameters<typeof ObjectStorageEffectsService>[0],
): ObjectStorageServiceInterface {
  const storage = new ObjectStorageEffectsService(deps);
  return {
    upload: (params) => runBoundaryEffect(storage.upload(params)),
    download: (params) => runBoundaryEffect(storage.download(params)),
    downloadEffect: (params) => storage.download(params),
    remove: (params) => runBoundaryEffect(storage.remove(params)),
    move: (params) => runBoundaryEffect(storage.move(params)),
    createSignedUrl: (params) =>
      runBoundaryEffect(storage.createSignedUrl(params)),
    createSignedUrlEffect: (params) => storage.createSignedUrl(params),
    createSignedUploadUrl: (params) =>
      runBoundaryEffect(storage.createSignedUploadUrl(params)),
    getPublicUrl: (params) => storage.getPublicUrl(params),
    listBuckets: () => runBoundaryEffect(storage.listBuckets()),
  };
}

// Keep the published constructor for callers that instantiate the client directly.
export class ObjectStorageClient implements ObjectStorageServiceInterface {
  private readonly client: ObjectStorageServiceInterface;

  constructor(deps: Parameters<typeof createObjectStorageClient>[0]) {
    this.client = createObjectStorageClient(deps);
  }

  upload(params: ObjectUpload): Promise<ObjectStorageResult<{ path: string }>> {
    return this.client.upload(params);
  }

  download(params: {
    bucket: string;
    path: string;
    transform?: ObjectStorageTransform;
  }): Promise<ObjectStorageResult<Blob>> {
    return this.client.download(params);
  }

  downloadEffect(params: {
    bucket: string;
    path: string;
    transform?: ObjectStorageTransform;
  }): Effect.Effect<ObjectStorageResult<Blob>, unknown> {
    return this.client.downloadEffect(params);
  }

  remove(params: {
    bucket: string;
    paths: string[];
  }): Promise<ObjectStorageResult<unknown[]>> {
    return this.client.remove(params);
  }

  move(params: {
    bucket: string;
    fromPath: string;
    toPath: string;
  }): Promise<ObjectStorageResult<{ message: string }>> {
    return this.client.move(params);
  }

  createSignedUrl(params: {
    bucket: string;
    path: string;
    expiresIn: number;
  }): Promise<ObjectStorageResult<{ signedUrl: string }>> {
    return this.client.createSignedUrl(params);
  }

  createSignedUrlEffect(params: {
    bucket: string;
    path: string;
    expiresIn: number;
  }): Effect.Effect<ObjectStorageResult<{ signedUrl: string }>, unknown> {
    return this.client.createSignedUrlEffect(params);
  }

  createSignedUploadUrl(params: {
    bucket: string;
    path: string;
    upsert?: boolean;
  }): Promise<
    ObjectStorageResult<{ signedUrl: string; token: string; path: string }>
  > {
    return this.client.createSignedUploadUrl(params);
  }

  getPublicUrl(params: {
    bucket: string;
    path: string;
    transform?: ObjectStorageTransform;
  }): string {
    return this.client.getPublicUrl(params);
  }

  listBuckets(): Promise<
    ObjectStorageResult<Array<{ id: string; name: string; public: boolean }>>
  > {
    return this.client.listBuckets();
  }
}

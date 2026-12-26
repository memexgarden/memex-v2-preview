import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { getUploadLimitError } from "@app/common/features/core/utils/instance/upload-limit-error";
import { Effect } from "effect";
import { IndexedDbAdapter } from "@/features/core/utils/indexed-db-adapter";

export interface CachedImage {
  url: string;
  bytesBase64: string;
  mimeType: string;
  lastAccessed: number;
  fetchedAt?: number;
}

export class ImageSupportStorage {
  private readonly storeName = "images";
  private readonly db: IndexedDbAdapter;

  constructor(
    private readonly deps: {
      logger: LoggerServiceInterface;
      getIndexedDBFactory: () => IDBFactory | undefined;
      createUploadRequest: (() => XMLHttpRequest) | undefined;
      fetch: typeof globalThis.fetch;
    },
  ) {
    this.db = new IndexedDbAdapter({
      dbName: "image-support-cache",
      version: 2,
      getIndexedDBFactory: deps.getIndexedDBFactory,
      stores: [
        {
          name: this.storeName,
          keyPath: "url",
          indexes: [{ name: "lastAccessed", keyPath: "lastAccessed" }],
        },
      ],
    });
  }

  private read<T>(options: {
    request: Effect.Effect<T, unknown>;
    operation: string;
    fallback: T;
  }): Effect.Effect<T> {
    return options.request.pipe(
      Effect.catch((error) => {
        if (!this.db.isUnavailableError(error)) {
          this.deps.logger.error("Image cache read failed", {
            operation: options.operation,
            error,
          });
        }
        return Effect.succeed(options.fallback);
      }),
    );
  }

  getCachedImage(url: string): Effect.Effect<CachedImage | null> {
    return this.read({
      request: this.db.get<CachedImage>(this.storeName, url),
      operation: "getCachedImage",
      fallback: null,
    });
  }

  cacheImage(image: CachedImage): Effect.Effect<void> {
    return this.db.put(this.storeName, image).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          if (!this.db.isUnavailableError(error)) {
            this.deps.logger.error("Failed to cache image", { error });
          }
        }),
      ),
      Effect.uninterruptible,
    );
  }

  deleteImage(url: string): Effect.Effect<void> {
    return this.db.delete(this.storeName, url).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          if (!this.db.isUnavailableError(error)) {
            this.deps.logger.error("Error deleting image", { error });
          }
        }),
      ),
      Effect.uninterruptible,
    );
  }

  getOldestImages(limit: number): Effect.Effect<CachedImage[]> {
    return this.read({
      request: this.db.getAllFromIndex<CachedImage>({
        storeName: this.storeName,
        indexName: "lastAccessed",
        limit,
      }),
      operation: "getOldestImages",
      fallback: [],
    });
  }

  getCount(): Effect.Effect<number> {
    return this.read({
      request: this.db.count(this.storeName),
      operation: "getCount",
      fallback: 0,
    });
  }

  /** An interruption aborts the request. */
  upload(params: {
    signedUploadUrl: string;
    bytes: Uint8Array;
    mimeType: string;
    fileName?: string;
    onProgress?: (progress: number) => void;
  }): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (params.bytes.byteLength === 0) {
        return yield* Effect.fail(new Error("Image bytes are empty"));
      }
      const body = yield* Effect.try({
        try: () => createUploadBody(params),
        catch: (error) => error,
      });
      const createRequest = this.deps.createUploadRequest;
      yield* createRequest
        ? uploadWithProgress(createRequest, params, body)
        : this.uploadWithFetch(params.signedUploadUrl, body);
      params.onProgress?.(1);
    });
  }

  private uploadWithFetch(
    signedUploadUrl: string,
    body: FormData,
  ): Effect.Effect<void, unknown> {
    return Effect.tryPromise({
      try: async (signal) => {
        const response = await this.deps.fetch(signedUploadUrl, {
          method: "PUT",
          headers: { "x-upsert": "true" },
          body,
          signal,
        });
        if (!response.ok) {
          throw (
            getUploadLimitError(response.status, await response.text()) ??
            new Error(`Failed to upload image: ${response.status}`)
          );
        }
      },
      catch: (error) => error,
    });
  }
}

function createUploadBody(params: {
  bytes: Uint8Array;
  mimeType: string;
  fileName?: string;
}): FormData {
  const body = new FormData();
  body.append("cacheControl", "3600");
  body.append(
    "",
    new Blob(
      [
        params.bytes.buffer.slice(
          params.bytes.byteOffset,
          params.bytes.byteOffset + params.bytes.byteLength,
        ) as ArrayBuffer,
      ],
      { type: params.mimeType },
    ),
    params.fileName || "image",
  );
  return body;
}

function uploadWithProgress(
  createRequest: () => XMLHttpRequest,
  params: { signedUploadUrl: string; onProgress?: (progress: number) => void },
  body: FormData,
): Effect.Effect<void, unknown> {
  return Effect.callback<void, unknown>((resume) => {
    const request = createRequest();
    request.upload.onprogress = (event) => {
      if (!event.lengthComputable || event.total <= 0) return;
      params.onProgress?.(event.loaded / event.total);
    };
    request.onload = () => {
      resume(
        request.status < 200 || request.status >= 300
          ? Effect.fail(
              getUploadLimitError(request.status, request.responseText) ??
                new Error(`Failed to upload image: ${request.status}`),
            )
          : Effect.void,
      );
    };
    request.onerror = () =>
      resume(Effect.fail(new Error("Failed to upload image")));
    request.onabort = () =>
      resume(Effect.fail(new Error("Image upload was aborted")));
    request.open("PUT", params.signedUploadUrl);
    request.setRequestHeader("x-upsert", "true");
    request.send(body);
    return Effect.sync(() => request.abort());
  });
}

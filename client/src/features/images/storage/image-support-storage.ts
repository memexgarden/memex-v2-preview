import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { getUploadLimitError } from "@app/common/features/core/utils/instance/upload-limit-error";
import { Effect } from "effect";
import { IndexedDbAdapter } from "@/features/core/utils/indexed-db-adapter";
import { runCacheRead } from "@/features/core/utils/cache-read";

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
    signal?: AbortSignal;
    operation: string;
    fallback: T;
  }): Promise<T> {
    return runCacheRead(
      options.request.pipe(
        Effect.catch((error) => {
          if (!this.db.isUnavailableError(error)) {
            this.deps.logger.error("Image cache read failed", {
              operation: options.operation,
              error,
            });
          }
          return Effect.succeed(options.fallback);
        }),
      ),
      options.signal,
    );
  }

  getCachedImage(
    url: string,
    signal?: AbortSignal,
  ): Promise<CachedImage | null> {
    return this.read({
      request: this.db.get<CachedImage>(this.storeName, url),
      signal,
      operation: "getCachedImage",
      fallback: null,
    });
  }

  async cacheImage(image: CachedImage): Promise<void> {
    try {
      const db = await this.db.open();
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction(this.storeName, "readwrite");
        const store = transaction.objectStore(this.storeName);
        const request = store.put(image);

        transaction.oncomplete = () => {
          resolve();
        };

        transaction.onerror = (event) => {
          this.deps.logger.error("Transaction error in cacheImage", {
            error: transaction.error,
          });
          reject(transaction.error);
        };

        request.onerror = () => {
          this.deps.logger.error("Put request error in cacheImage", {
            error: request.error,
          });
        };
      });
    } catch (e) {
      if (!this.db.isUnavailableError(e)) {
        this.deps.logger.error("Failed to cache image", { error: e });
      }
    }
  }

  async deleteImage(url: string): Promise<void> {
    try {
      const db = await this.db.open();
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction(this.storeName, "readwrite");
        const store = transaction.objectStore(this.storeName);
        const request = store.delete(url);

        request.onsuccess = () => {
          resolve();
        };

        request.onerror = () => {
          reject(request.error);
        };
      });
    } catch (e) {
      if (!this.db.isUnavailableError(e)) {
        this.deps.logger.error("Error deleting image", { error: e });
      }
    }
  }

  getOldestImages(limit: number, signal?: AbortSignal): Promise<CachedImage[]> {
    return this.read({
      request: this.db.getAllFromIndex<CachedImage>({
        storeName: this.storeName,
        indexName: "lastAccessed",
        limit,
      }),
      signal,
      operation: "getOldestImages",
      fallback: [],
    });
  }

  getCount(signal?: AbortSignal): Promise<number> {
    return this.read({
      request: this.db.count(this.storeName),
      signal,
      operation: "getCount",
      fallback: 0,
    });
  }

  upload(params: {
    signedUploadUrl: string;
    bytes: Uint8Array;
    mimeType: string;
    fileName?: string;
    onProgress?: (progress: number) => void;
  }): Promise<void> {
    if (params.bytes.byteLength === 0) {
      throw new Error("Image bytes are empty");
    }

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

    const createRequest = this.deps.createUploadRequest;
    if (!createRequest) {
      return this.deps
        .fetch(params.signedUploadUrl, {
          method: "PUT",
          headers: { "x-upsert": "true" },
          body,
        })
        .then(async (response) => {
          if (!response.ok) {
            throw (
              getUploadLimitError(response.status, await response.text()) ??
              new Error(`Failed to upload image: ${response.status}`)
            );
          }
          params.onProgress?.(1);
        });
    }

    return new Promise((resolve, reject) => {
      const request = createRequest();
      request.upload.onprogress = (event) => {
        if (!event.lengthComputable || event.total <= 0) return;
        params.onProgress?.(event.loaded / event.total);
      };
      request.onload = () => {
        if (request.status < 200 || request.status >= 300) {
          reject(
            getUploadLimitError(request.status, request.responseText) ??
              new Error(`Failed to upload image: ${request.status}`),
          );
          return;
        }
        params.onProgress?.(1);
        resolve();
      };
      request.onerror = () => reject(new Error("Failed to upload image"));
      request.onabort = () => reject(new Error("Image upload was aborted"));
      request.open("PUT", params.signedUploadUrl);
      request.setRequestHeader("x-upsert", "true");
      request.send(body);
    });
  }
}

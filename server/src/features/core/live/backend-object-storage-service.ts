import { Effect } from "effect";
import { ObjectStorageService } from "@app/common/features/object-storage/services/object-storage-service";
import type { BackendObjectStorageServiceInterface } from "../../object-storage/types";

type ObjectStorageOptions = ConstructorParameters<
  typeof ObjectStorageService
>[0];

/**
 * Object storage whose reads stop with the Effect that runs them. An
 * interruption aborts the HTTP request and its response body. Uploads, moves and
 * deletions take no signal, because an accepted write must finish (Rule W).
 */
export class BackendObjectStorageService
  extends ObjectStorageService
  implements BackendObjectStorageServiceInterface
{
  constructor(private readonly options: ObjectStorageOptions) {
    super(options);
  }

  downloadEffect(params: Parameters<ObjectStorageService["download"]>[0]) {
    return this.readEffect((storage) => storage.download(params));
  }

  createSignedUrlEffect(
    params: Parameters<ObjectStorageService["createSignedUrl"]>[0],
  ) {
    return this.readEffect((storage) => storage.createSignedUrl(params));
  }

  private readEffect<A>(
    read: (storage: ObjectStorageService) => Promise<A>,
  ): Effect.Effect<A, unknown> {
    return Effect.tryPromise({
      try: (signal) =>
        read(
          new ObjectStorageService({
            ...this.options,
            fetch: async (input, init) => {
              const response = await this.options.fetch(input, {
                ...init,
                signal,
              });
              // A transport can ignore the abort. Do not read its late body.
              signal.throwIfAborted();
              return response;
            },
          }),
        ),
      catch: (error) => error,
    });
  }
}

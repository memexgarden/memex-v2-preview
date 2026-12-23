import { Effect } from "effect";
import type { ObjectStorageServiceInterface } from "@app/common/features/object-storage/types";
import type { BackendObjectStorageServiceInterface } from "../types";

type Fetch = typeof globalThis.fetch;
type ObjectReads = Pick<
  ObjectStorageServiceInterface,
  "download" | "createSignedUrl"
>;

/**
 * Object reads that stop with the Effect that runs them. An interruption aborts
 * the HTTP request and its response body. Uploads, moves and deletions have no
 * such form, because an accepted write must finish (Rule W).
 */
export function createInterruptibleObjectReads({
  fetch,
  openStorage,
}: {
  fetch: Fetch;
  /** Opens storage that sends the requests of one read through `fetch`. */
  openStorage: (fetch: Fetch) => ObjectReads;
}): Pick<
  BackendObjectStorageServiceInterface,
  "downloadEffect" | "createSignedUrlEffect"
> {
  const readEffect = <A>(read: (storage: ObjectReads) => Promise<A>) =>
    Effect.tryPromise({
      try: (signal) =>
        read(
          openStorage(async (input, init) => {
            const response = await fetch(input, { ...init, signal });
            // A transport can ignore the abort. Do not read its late body.
            signal.throwIfAborted();
            return response;
          }),
        ),
      catch: (error) => error,
    });
  return {
    downloadEffect: (params) =>
      readEffect((storage) => storage.download(params)),
    createSignedUrlEffect: (params) =>
      readEffect((storage) => storage.createSignedUrl(params)),
  };
}

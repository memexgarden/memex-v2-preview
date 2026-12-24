import { Effect } from "effect";
import { getUploadLimitError } from "@app/common/features/core/utils/instance/upload-limit-error";
import { SignedObjectUploadError } from "../utils/signed-object-upload-error";

export interface SignedObjectUploadStorageInterface {
  upload(params: {
    signedUploadUrl: string;
    bytes: Uint8Array;
    mimeType: string;
  }): Effect.Effect<void, unknown>;
}

export class SignedObjectUploadStorage implements SignedObjectUploadStorageInterface {
  constructor(private readonly deps: { fetch: typeof globalThis.fetch }) {}

  upload(params: {
    signedUploadUrl: string;
    bytes: Uint8Array;
    mimeType: string;
  }): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const response = yield* Effect.tryPromise({
        try: () => {
          const bodyBytes = new Uint8Array(params.bytes.byteLength);
          bodyBytes.set(params.bytes);
          const formData = new FormData();
          formData.append("cacheControl", "3600");
          formData.append(
            "",
            new Blob([bodyBytes.buffer], { type: params.mimeType }),
          );
          return this.deps.fetch(params.signedUploadUrl, {
            method: "PUT",
            headers: { "x-upsert": "true" },
            body: formData,
          });
        },
        catch: (error) => error,
      });
      if (response.ok) return;
      const body = yield* Effect.tryPromise({
        try: () => response.text(),
        catch: (error) => error,
      });
      return yield* Effect.fail(
        getUploadLimitError(response.status, body) ??
          new SignedObjectUploadError(response.status),
      );
    });
  }
}

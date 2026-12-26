import { Effect } from "effect";
import type { NativeSharedFileServiceInterface } from "./types";

export class NativeSharedFileService implements NativeSharedFileServiceInterface {
  constructor(
    private readonly deps: {
      createRequest(): XMLHttpRequest;
      createReader(): FileReader;
    },
  ) {}

  readAsDataUrl(
    path: string,
    options?: { timeoutMs?: number },
  ): Effect.Effect<string, unknown> {
    return Effect.callback<string, unknown>((resume) => {
      let request: XMLHttpRequest;
      try {
        request = this.deps.createRequest();
      } catch (error) {
        return resume(Effect.fail(error));
      }
      let reader: FileReader | undefined;
      const releaseRequest = () => {
        request.onload =
          request.onerror =
          request.ontimeout =
          request.onabort =
            null;
      };
      const release = () => {
        releaseRequest();
        if (reader) reader.onloadend = reader.onerror = reader.onabort = null;
      };
      const fail = (error: unknown) => {
        release();
        resume(Effect.fail(error));
      };
      const cancelled = () => fail(new Error("Shared file read aborted"));
      request.onabort = cancelled;
      request.onerror = () => fail(new Error("Failed to load shared file"));
      request.ontimeout = () =>
        fail(new Error("Timed out loading shared file"));
      request.onload = () => {
        releaseRequest();
        try {
          const status = request.status;
          if (status !== 0 && (status < 200 || status >= 300)) {
            throw new Error(
              `Unexpected shared file response status: ${status}`,
            );
          }
          const blob = request.response;
          if (!(blob instanceof Blob)) {
            throw new Error("Shared file response did not return a Blob");
          }
          const activeReader = this.deps.createReader();
          reader = activeReader;
          reader.onabort = cancelled;
          reader.onerror = () => fail(new Error("Failed to read shared file"));
          reader.onloadend = () => {
            const value = activeReader.result;
            release();
            if (typeof value !== "string") {
              resume(
                Effect.fail(new Error("Shared file read returned no data URL")),
              );
              return;
            }
            resume(Effect.succeed(value));
          };
          reader.readAsDataURL(blob);
        } catch (error) {
          fail(error);
        }
      };
      try {
        request.responseType = "blob";
        if (options?.timeoutMs != null) request.timeout = options.timeoutMs;
        request.open("GET", encodeURI(normalizeSharedFilePath(path)), true);
        request.send();
      } catch (error) {
        fail(error);
      }
      return Effect.sync(() => {
        release();
        (reader ?? request).abort();
      });
    });
  }
}

function normalizeSharedFilePath(path: string): string {
  return /^[a-z]+:\/\//i.test(path) ? path : `file://${path}`;
}

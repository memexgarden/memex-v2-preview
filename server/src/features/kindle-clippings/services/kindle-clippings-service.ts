import { Effect } from "effect";
import { readEffect } from "../../core/utils/read-effect";
import type { KindleClippingsServiceInterface } from "../types";

function isImageResponse(response: Response): boolean {
  return (
    response.ok &&
    (response.headers.get("content-type")?.startsWith("image/") ?? false)
  );
}

export class KindleClippingsService implements KindleClippingsServiceInterface {
  constructor(private readonly deps: { fetch: typeof globalThis.fetch }) {}

  isReachableImageUrl(url: string): Effect.Effect<boolean> {
    const request = (init: RequestInit) =>
      readEffect((signal) => this.deps.fetch(url, { ...init, signal }));
    return Effect.gen(function* () {
      const head = yield* request({ method: "HEAD" });
      if (isImageResponse(head)) return true;
      if (head.status !== 405) return false;
      return isImageResponse(
        yield* request({ headers: { Range: "bytes=0-0" } }),
      );
    }).pipe(
      Effect.timeout("4 seconds"),
      Effect.orElseSucceed(() => false),
    );
  }
}

import { Effect } from "effect";
import type { BrowserFileServiceInterface } from "@/features/ui-environment/services/types";

export function blobToBase64({
  blob,
  browserFile,
  signal,
}: {
  blob: Blob;
  browserFile: Pick<BrowserFileServiceInterface, "readBlobAsDataUrl">;
  signal?: AbortSignal;
}): Effect.Effect<string, unknown> {
  return browserFile
    .readBlobAsDataUrl(blob, signal)
    .pipe(Effect.map((dataUrl) => dataUrl.split(",")[1]));
}

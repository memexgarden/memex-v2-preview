import type { Effect } from "effect";
export interface PdfSourceServiceInterface {
  fetchPdfSource(
    sourceUrl: string,
    signal?: AbortSignal,
  ): Effect.Effect<Uint8Array, unknown>;
}

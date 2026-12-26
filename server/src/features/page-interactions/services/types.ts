import type { Effect } from "effect";
import type { FetchedPublicUrlContent, WebFetchFailedError } from "../types";
import type { PdfSourceFetchError } from "../utils/pdf-source-fetch-error";

export interface PageInteractionsServiceInterface {
  fetchPdfSource(params: {
    url: string;
    rangeHeader: string | null;
    timeoutMs: number;
    maxResponseBytes: number;
  }): Effect.Effect<Response, PdfSourceFetchError>;
  fetchPublicUrlResponse(params: {
    url: string;
    headers: Record<string, string>;
    timeoutMs: number;
    ignoreConfiguredPrivateHosts?: boolean;
  }): Effect.Effect<
    { response: Response; bytes: Uint8Array },
    WebFetchFailedError
  >;
  /** The text of a feed. A response that is not ok has no text. */
  fetchFeedCandidate(
    feedUrl: string,
    method: "HEAD" | "GET",
  ): Effect.Effect<{ ok: boolean; status: number; text: string }, unknown>;
  fetchFirecrawlWebContentEffect(
    url: string,
    options?: { waitForMs?: number; maxAgeMs?: number },
  ): Effect.Effect<FetchedPublicUrlContent, WebFetchFailedError>;
  fetchRedirectResponse(url: string): Effect.Effect<Response, unknown>;
}

export type SaveContentBulkImportRunnerTriggerInput = {
  parentRequestId: string;
};

export type MediaTranscriptionRunnerTriggerInput = {
  contentEntityId: string;
  requestIds: string[];
};

export interface SaveContentBulkImportRunnerServiceInterface {
  trigger(
    input: SaveContentBulkImportRunnerTriggerInput,
  ): Effect.Effect<void, unknown>;
}

export interface MediaTranscriptionRunnerServiceInterface {
  trigger(
    input: MediaTranscriptionRunnerTriggerInput,
  ): Effect.Effect<void, unknown>;
}

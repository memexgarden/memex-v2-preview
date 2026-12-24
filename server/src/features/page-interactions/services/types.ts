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
  }): Promise<{ response: Response; bytes: Uint8Array }>;
  fetchFeedCandidateResponse(
    feedUrl: string,
    method: "HEAD" | "GET",
  ): Promise<Response>;
  fetchFirecrawlWebContent(
    url: string,
    options?: { waitForMs?: number; maxAgeMs?: number },
  ): Promise<FetchedPublicUrlContent>;
  fetchRedirectResponse(url: string): Promise<Response>;
}

export interface FetchPageInteractionsServiceInterface extends Omit<
  PageInteractionsServiceInterface,
  "fetchFirecrawlWebContent"
> {
  fetchFirecrawlWebContentEffect(
    url: string,
    options?: { waitForMs?: number; maxAgeMs?: number },
  ): Effect.Effect<FetchedPublicUrlContent, WebFetchFailedError>;
}

export type SaveContentBulkImportRunnerTriggerInput = {
  parentRequestId?: string;
  claimBatchSize?: number;
  refillBatchSize?: number;
  concurrency?: number;
  staleAfterMinutes?: number;
};

export type MediaTranscriptionRunnerTriggerInput = {
  requestIds?: string[];
  contentEntityId?: string;
  mediaIndex?: number;
  claimBatchSize?: number;
  concurrency?: number;
  staleAfterMinutes?: number;
};

export interface SaveContentBulkImportRunnerServiceInterface {
  trigger(input?: SaveContentBulkImportRunnerTriggerInput): Promise<void>;
}

export interface MediaTranscriptionRunnerServiceInterface {
  trigger(input?: MediaTranscriptionRunnerTriggerInput): Promise<void>;
}

import type {
  FetchFaviconInput,
  FetchFaviconOutput,
} from "@app/common/features/favicons/types";

export interface FaviconFetcherLogicInterface {
  /** A caller that leaves stops the discovery. A started save finishes. */
  fetch(
    params: FetchFaviconInput,
    options?: { signal?: AbortSignal },
  ): Promise<FetchFaviconOutput>;
}

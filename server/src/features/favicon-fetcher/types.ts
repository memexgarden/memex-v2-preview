import type {
  FetchFaviconInput,
  FetchFaviconOutput,
} from "@app/common/features/favicons/types";

export interface FaviconFetcherLogicInterface {
  fetch(params: FetchFaviconInput): Promise<FetchFaviconOutput>;
}

import type { Effect } from "effect";
import type {
  FetchFaviconInput,
  FetchFaviconOutput,
} from "@app/common/features/favicons/types";

export interface FaviconFetcherLogicInterface {
  /** A caller that leaves stops the discovery. A started save finishes. */
  fetch(params: FetchFaviconInput): Effect.Effect<FetchFaviconOutput>;
}

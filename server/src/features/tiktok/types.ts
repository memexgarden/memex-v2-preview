import type { Effect } from "effect";
import type { TiktokContentEntity } from "@app/common/features/page-interactions/types";
import type { FunctionHandlerDeps } from "../core/handlers/types";
import type { ImagesFetchedAsset } from "../images/services/types";
import type { MediaTranscriptionResponse } from "../media-transcription/types";
import type {
  EnrichContentResult,
  EnrichmentStopOptions,
} from "../core/utils/deferred-enrichment";

export interface TiktokServiceInterface {
  fetchPostDetail(videoId: string): Effect.Effect<unknown, unknown>;
  fetchRemoteAsset(
    sourceUrl: string,
  ): Effect.Effect<ImagesFetchedAsset, unknown>;
  fetchSubtitle(subtitleUrl: string): Effect.Effect<string, unknown>;
}

/** Requests that go to TikTok without the social content provider. */
export interface DirectTiktokServiceInterface extends Pick<
  TiktokServiceInterface,
  "fetchRemoteAsset" | "fetchSubtitle"
> {}

export type EnrichTiktokContentInput = {
  entity_id?: string;
  waitForEnrichment?: boolean;
  skipBilling?: boolean;
  processingRequestId?: string;
};

export interface TiktokEnrichmentWorkflow {
  enrichTiktokContent(
    payload: EnrichTiktokContentInput,
    userId: string | null,
    options?: EnrichmentStopOptions,
  ): Promise<EnrichContentResult>;
}

export interface TiktokSaveWorkflow {
  getTiktokVideoCoreData(
    videoId: string,
    options?: { existingEntity?: Partial<TiktokContentEntity> | null },
  ): Effect.Effect<TiktokContentEntity, unknown>;
}

export type TiktokVideoFetchDeps = Pick<FunctionHandlerDeps, "services"> & {
  transcribeMediaUrl: (input: {
    url: string;
    billing: { userId: string; action: string } | null;
  }) => Effect.Effect<MediaTranscriptionResponse, unknown>;
};

export interface GetTiktokVideoCoreDataOptions {
  existingEntity?: Partial<TiktokContentEntity> | null;
  fetchTranscript?: boolean;
  // Who pays for transcribing the video; nobody when unset.
  billingUserId?: string | null;
}

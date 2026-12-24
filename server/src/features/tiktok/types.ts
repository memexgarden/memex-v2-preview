import type { Effect } from "effect";
import type { TiktokContentEntity } from "@app/common/features/page-interactions/types";
import type { FunctionHandlerDeps } from "../core/handlers/types";
import type { MediaTranscriptionResponse } from "../media-transcription/types";
import type { EnrichContentResult } from "../core/utils/deferred-enrichment";

export interface TiktokServiceInterface {
  fetchPostDetail(videoId: string): Promise<unknown>;
  fetchRemoteAsset(sourceUrl: string): Promise<{
    bytes: Uint8Array;
    contentType: string;
  }>;
  fetchSubtitle(subtitleUrl: string): Promise<string>;
}

/** Requests that go to TikTok without the social content provider. */
export interface DirectTiktokServiceInterface extends Pick<
  TiktokServiceInterface,
  "fetchRemoteAsset"
> {
  fetchSubtitleEffect(subtitleUrl: string): Effect.Effect<string, unknown>;
}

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
  ): Promise<EnrichContentResult>;
}

export interface TiktokSaveWorkflow {
  getTiktokVideoCoreData(
    videoId: string,
    options?: { existingEntity?: Partial<TiktokContentEntity> | null },
  ): Promise<TiktokContentEntity>;
}

export type TiktokVideoFetchDeps = Pick<
  FunctionHandlerDeps,
  | "services"
  | "storage"
  | "imageAnalysisWorkflow"
  | "socialProfileAssetsWorkflow"
> & {
  transcribeMediaUrl: (input: {
    url: string;
    billing: { userId: string; action: string } | null;
  }) => Promise<MediaTranscriptionResponse>;
};

export interface GetTiktokVideoCoreDataOptions {
  existingEntity?: Partial<TiktokContentEntity> | null;
  fetchTranscript?: boolean;
  uploadCoverAsset?: boolean;
  // Who pays for transcribing the video; nobody when unset.
  billingUserId?: string | null;
}

import type { Effect } from "effect";
import type { ImagesFetchedAsset } from "../images/services/types";
import type {
  AvatarMediaEntry,
  ImageMediaEntry,
  VideoMediaEntry,
  InstagramContentEntity,
  InstagramProfileContentEntity,
} from "@app/common/features/page-interactions/types";

export type InstagramAnalyzableMedia =
  ImageMediaEntry | AvatarMediaEntry | VideoMediaEntry;

export type InstagramMediaPersistenceInput = {
  callerId: string | null;
  media: InstagramAnalyzableMedia[];
  contentType: "instagram" | "instagramProfile";
  entityId: string;
};

export interface InstagramServiceInterface {
  fetchContent(contentUrl: string): Effect.Effect<unknown, unknown>;
  fetchProfile(username: string): Effect.Effect<unknown, unknown>;
  fetchRemoteAsset(
    sourceUrl: string,
  ): Effect.Effect<ImagesFetchedAsset, unknown>;
}

/** Requests that go to Instagram without the social content provider. */
export interface DirectInstagramServiceInterface extends Pick<
  InstagramServiceInterface,
  "fetchRemoteAsset"
> {}

export type EnrichInstagramContentInput = {
  entity_id?: string;
  reason?: string;
  waitForEnrichment?: boolean;
  skipBilling?: boolean;
  processingRequestId?: string;
};

export interface InstagramContentDataLogicInterface {
  getInstagramPostData(params: {
    sourceUrl?: string;
    shortcode?: string;
    kind?: "post" | "reel";
    existingEntity?: Partial<InstagramContentEntity> | null;
  }): Effect.Effect<InstagramContentEntity, unknown>;
  getInstagramProfileData(params: {
    sourceUrl?: string;
    handle?: string;
    existingEntity?: Partial<InstagramProfileContentEntity> | null;
  }): Effect.Effect<InstagramProfileContentEntity, unknown>;
}

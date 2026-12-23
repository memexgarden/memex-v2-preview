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
  fetchContent(contentUrl: string): Promise<unknown>;
  fetchProfile(username: string): Promise<unknown>;
  fetchRemoteAsset(
    sourceUrl: string,
  ): Promise<{ bytes: Uint8Array; contentType: string }>;
}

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
  }): Promise<InstagramContentEntity>;
  getInstagramProfileData(params: {
    sourceUrl?: string;
    handle?: string;
    existingEntity?: Partial<InstagramProfileContentEntity> | null;
  }): Promise<InstagramProfileContentEntity>;
}

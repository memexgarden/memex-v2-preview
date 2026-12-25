import type { Effect } from "effect";
import type {
  LinkedInCompanyContentEntity,
  LinkedInContentEntity,
  LinkedInProfileContentEntity,
} from "@app/common/features/page-interactions/types";

const LINKEDIN_PUBLIC_POST_ERROR_CODE =
  "LINKEDIN_POST_NOT_PUBLIC_OR_UNSUPPORTED";

const LINKEDIN_PUBLIC_POST_ERROR_MESSAGE =
  "This LinkedIn post is not public or could not be fetched while logged out.";

export type LinkedInPublicPostFailureReason =
  | "invalid-url"
  | "non-linkedin-url"
  | "http-status"
  | "empty-response"
  | "missing-json-ld"
  | "malformed-json-ld"
  | "missing-social-media-posting"
  | "missing-article-body"
  | "unavailable-marker"
  | "timeout"
  | "network-error";

export class LinkedInPublicPostFetchError extends Error {
  readonly code = LINKEDIN_PUBLIC_POST_ERROR_CODE;
  readonly reason: LinkedInPublicPostFailureReason;
  readonly status?: number;
  readonly url?: string;

  constructor(params: {
    reason: LinkedInPublicPostFailureReason;
    status?: number;
    url?: string;
    cause?: unknown;
  }) {
    super(LINKEDIN_PUBLIC_POST_ERROR_MESSAGE);
    this.name = "LinkedInPublicPostFetchError";
    this.reason = params.reason;
    this.status = params.status;
    this.url = params.url;
    if (params.cause !== undefined) {
      this.cause = params.cause;
    }
  }
}

export type LinkedInPostAcquisition = {
  entity: Partial<LinkedInContentEntity> & {
    type: "linkedin";
    external_id: string;
    text: string;
  };
  profile?: Partial<LinkedInProfileContentEntity> & {
    type: "linkedinProfile";
    external_id: string;
    title: string;
    author_name: string;
  };
  quotedPostUrl?: string;
};

export type LinkedInCompanyAcquisition =
  Partial<LinkedInCompanyContentEntity> & {
    type: "linkedinCompany";
    external_id: string;
    title: string;
    url: string;
    canonical_url: string;
  };

export interface LinkedInServiceInterface {
  fetchPublicPost(url: string): Effect.Effect<LinkedInPostAcquisition, unknown>;
  fetchPublicCompany(
    url: string,
  ): Effect.Effect<LinkedInCompanyAcquisition, unknown>;
  fetchPublicPostHtmlEffect(url: string): Effect.Effect<string, unknown>;
}

/** Requests that go to LinkedIn without the social content provider. */
export interface DirectLinkedInServiceInterface {
  fetchPublicPostHtmlEffect(url: string): Effect.Effect<string, unknown>;
}

export type EnrichLinkedInContentInput = {
  entity_id?: string;
  waitForEnrichment?: boolean;
  skipMediaTranscription?: boolean;
  processingRequestId?: string;
};

export type EnrichLinkedInProfileContentInput = {
  entity_id?: string;
  waitForEnrichment?: boolean;
};

export type LinkedInSaveDataOperations = {
  getLinkedInCompanySaveData: (
    inputUrl: string,
    service: LinkedInServiceInterface,
  ) => Effect.Effect<LinkedInCompanySaveData, unknown>;
  getLinkedInPostSaveData: (
    inputUrl: string,
    service: LinkedInServiceInterface,
  ) => Effect.Effect<LinkedInPostSaveData, unknown>;
  getLinkedInProfileSaveData: (
    inputUrl: string,
    service: LinkedInServiceInterface,
  ) => Effect.Effect<LinkedInProfileSaveData, unknown>;
};

export type LinkedInCompanySaveData = Partial<LinkedInCompanyContentEntity> & {
  type: "linkedinCompany";
  external_id: string;
  title: string;
  url: string;
  canonical_url: string;
};

export interface LinkedInPostSaveData {
  entity: LinkedInPostSaveEntity;
  profile?: LinkedInProfileSaveEntity;
  quotedPostUrl?: string;
}

export type LinkedInPostSaveEntity = Partial<LinkedInContentEntity> & {
  type: "linkedin";
  external_id: string;
  text: string;
};

export type LinkedInProfileSaveEntity =
  Partial<LinkedInProfileContentEntity> & {
    type: "linkedinProfile";
    external_id: string;
    title: string;
    author_name: string;
  };

export type LinkedInProfileSaveData = LinkedInProfileSaveEntity;

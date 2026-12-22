import type { PublicWebDetectionEvidence } from "@app/common/features/page-interactions/public-web-detection";
import type {
  PageContentDecision,
  PageCopyComparisonDecision,
} from "./assess-page-content";
import type {
  FetchedPublicUrlContent,
  WebFetchFailureReason,
} from "./save-content-entity-shared";
import { WebFetchFailedError } from "./save-content-entity-shared";

type WebRetrievalWinner =
  | "origin"
  | "provider"
  | "browser_personal"
  | "origin_paywalled_personal"
  | "memex_v1_personal"
  | "browser_self_hosted";

/** Compact record of a retrieval decision: no page text, HTML, titles or query strings. */
export type WebRetrievalSummary = {
  winner?: WebRetrievalWinner;
  hadBrowserCopy: boolean;
  originOutcome: "passed" | "skipped" | WebFetchFailureReason;
  originStatus?: number;
  redirected?: boolean;
  proseContainment?: number;
  fullContainment?: number;
  jsonLdContainment?: number;
  jevDecision?: PageContentDecision;
  jevGreyZoneDecision?: PageCopyComparisonDecision;
  firecrawlAttempted: boolean;
  firecrawlOutcome?: "passed" | WebFetchFailureReason;
};

export type PublicWebFetchFailedEvidence = Extract<
  PublicWebDetectionEvidence,
  { type: "public-fetch-failed" }
>;

export type PersonalCopyEvidence =
  | PublicWebFetchFailedEvidence
  | Extract<PublicWebDetectionEvidence, { type: "self-hosted-browser-copy" }>;

export type PageContentRetrievalResult =
  | { kind: "public"; content: FetchedPublicUrlContent }
  | {
      kind: "personal";
      winner: Exclude<WebRetrievalWinner, "origin" | "provider">;
      /** Cleaned HTML to save, or undefined to save the page with its metadata only. */
      html?: string;
      /** The copy the personal copy came from, for its metadata. */
      sourceHtml: string;
      /** The fetched teaser, for a paywalled page. */
      originContent?: FetchedPublicUrlContent;
      memexV1SourceId?: string;
      /** Undefined when the page was not fetched (self-hosted browser copy). */
      failure?: WebFetchFailedError;
      evidence: PersonalCopyEvidence;
    };

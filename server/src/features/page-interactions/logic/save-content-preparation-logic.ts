import { Effect } from "effect";
import { attempt, attemptWrite } from "../../core/utils/attempt";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  ContentEntity,
  LinkedInProfileContentEntity,
  PageEntity,
  PdfContentEntity,
  SubstackPostEntity,
  TagEntity,
  TwitterProfileContentEntity,
} from "@app/common/features/page-interactions/types";
import {
  classifyPublicWebContent,
  type PublicWebDetectionResult,
} from "@app/common/features/core/utils/content/public-web-detection";
import {
  isContentBodyRef,
  transcriptRefHasSegments,
} from "@app/common/features/content-bodies/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { PageInteractionsRuntimeWorkflow } from "../../core/handlers/page-interactions-workflow-types";
import { extractHtmlText } from "../../core/utils/extract-html-text";
import {
  WebFetchFailedError,
  type PageContentRetrieval,
  type PageRetrievalRequest,
} from "../types";
import {
  detectSubstackPost,
  isSharedContentType,
  normalizeUrl,
} from "../utils/save-content-entity-shared";
import { discoverPublicWebFeedUrl } from "../utils/discover-public-web-feed-url";
import { getPreferredNumber } from "../utils/get-preferred-number";
import { getPreferredString } from "../utils/get-preferred-string";
import { resolveVerifiedPublicWebContent } from "../utils/resolve-verified-public-web-content";
import { selectPageLikeSaveHtml } from "../utils/select-page-like-save-html";
import { shouldProbePublicWebFeeds } from "../utils/should-probe-public-web-feeds";
import { extractDescriptionFromHtml } from "../utils/extract-description-from-html";
import { extractPublishedAtFromHtml } from "../utils/extract-published-at-from-html";
import { extractSocialPreviewImageFromHtml } from "../utils/extract-social-preview-image-from-html";
import { extractTitleFromHtml } from "../utils/extract-title-from-html";
import { stripUtmSourceQueryParamFromUrl } from "../utils/strip-utm-source-query-param-from-url";
import { getPdfSourceUrlForIngestion } from "../utils/get-pdf-source-url-for-ingestion";
import type {
  SaveContentInputInternal,
  FetchPublicWebPageContentOperation,
} from "./types";

type SaveContentPreparationDeps = {
  skipAutoTaggingStage: (params: {
    requestId?: string;
    resultPatch: Record<string, unknown>;
  }) => Promise<void>;
  storage: Pick<
    FunctionHandlerDeps["storage"],
    "contentBodies" | "pageInteractions"
  >;
  services: Pick<
    FunctionHandlerDeps["services"],
    "pageInteractions" | "pdfIngestionRunner" | "logger"
  >;
} & Pick<
  PageInteractionsRuntimeWorkflow,
  | "buildRequiredSocialIdentitySearchChunks"
  | "resolveRequestedSaveTags"
  | "uploadInlinePdfSourceForInitialization"
  | "hasRequiredSocialIdentitySearchChunks"
>;

export class SaveContentPreparationLogic extends Logic<
  SaveContentPreparationDeps,
  Record<string, never>
> {
  constructor(deps: SaveContentPreparationDeps) {
    super({ deps, initialState: {} });
  }

  completeAutoTaggingSkippedIfNoActiveRules(params: {
    userId?: string;
    processingRequestId?: string;
  }): Effect.Effect<boolean, unknown> {
    return Effect.gen({ self: this }, function* () {
      const userId = params.userId?.trim();
      if (
        userId &&
        (yield* attempt(() =>
          this.deps.storage.pageInteractions.hasActiveLibraryAutoTaggingRule(
            userId,
          ),
        ))
      ) {
        return false;
      }

      yield* attemptWrite(() =>
        this.deps.skipAutoTaggingStage({
          requestId: params.processingRequestId,
          resultPatch: {
            autoTagging: {
              skipped: true,
              reason: "no-active-library-rules",
            },
          },
        }),
      );
      return true;
    });
  }

  /**
   * An earlier error could store one item two times for one person. Gives the
   * row that a save then uses: the one in the library, else the oldest. Gives
   * null for an item that is stored one time or not at all.
   */
  findRowOfItemStoredTwice(params: {
    type: ContentEntity["type"];
    externalId: string;
    userId: string;
  }): Effect.Effect<string | null, unknown> {
    // The ID of these types tells which row to use, or all users share the row.
    if (
      ["pdf", "selector", "substack", "web"].includes(params.type) ||
      isSharedContentType(params.type)
    )
      return Effect.succeed(null);
    return this.deps.storage.pageInteractions.listOwnedContentRows(params).pipe(
      Effect.map((rows) => {
        if (rows.length < 2) return null;
        return (rows.find((row) => row.isInLibrary) ?? rows[0]).id;
      }),
    );
  }

  applyPublicWebDetectionForTypedSave(
    incomingEntity: Partial<PageEntity | SubstackPostEntity>,
    retrievePageContent: (
      request: Pick<PageRetrievalRequest, "url" | "browserHtml" | "title">,
    ) => ReturnType<PageContentRetrieval["retrieve"]>,
    requireSharedWebPage?: boolean,
  ): Effect.Effect<Partial<PageEntity | SubstackPostEntity>, unknown> {
    return Effect.gen({ self: this }, function* () {
      const sourceUrl = getPreferredString(incomingEntity.url);
      if (!sourceUrl) {
        return yield* Effect.fail(
          new WebFetchFailedError("No public page URL is available"),
        );
      }
      const retrieval = yield* retrievePageContent({
        url: sourceUrl,
        browserHtml: getPreferredString(incomingEntity.html),
        title: incomingEntity.title,
      });
      if (retrieval.kind === "personal") {
        if (requireSharedWebPage) {
          return yield* Effect.fail(
            retrieval.failure ??
              new WebFetchFailedError("Linked page requires a personal copy"),
          );
        }
        const teaser = retrieval.originContent;
        return {
          ...incomingEntity,
          type: "web",
          html: retrieval.html,
          ...(teaser
            ? {
                title: getPreferredString(incomingEntity.title, teaser.title),
                description: getPreferredString(
                  incomingEntity.description,
                  teaser.description,
                ),
                image_url: getPreferredString(
                  incomingEntity.image_url,
                  teaser.image_url,
                ),
                published_at: getPreferredNumber(
                  incomingEntity.published_at,
                  teaser.published_at,
                ),
              }
            : {}),
          public_web_scope: "user-scoped-web",
          public_web_detection_evidence: [retrieval.evidence],
        };
      }

      const resolvedFetchedContent = retrieval.content;
      if (!resolvedFetchedContent.html?.trim()) {
        return yield* Effect.fail(
          new WebFetchFailedError("Fetched URL did not return HTML content"),
        );
      }
      const verifiedPublicWebContent = resolveVerifiedPublicWebContent({
        requestedUrl: sourceUrl,
        initialFetchedContent: resolvedFetchedContent,
      });
      const resolvedHtml = selectPageLikeSaveHtml({
        fetchedHtml: resolvedFetchedContent?.html,
      });
      const pageUrl = resolvedFetchedContent.url || sourceUrl;
      const initialDetection = verifiedPublicWebContent.detection;
      if (
        requireSharedWebPage &&
        initialDetection.scope !== "shared-public-web"
      ) {
        return yield* Effect.fail(
          new WebFetchFailedError(
            "Linked page is not verified for public sharing",
          ),
        );
      }
      const publicWebFeedUrl = shouldProbePublicWebFeeds(initialDetection)
        ? yield* discoverPublicWebFeedUrl(
            pageUrl,
            this.deps.services.pageInteractions,
          )
        : null;
      const detection: PublicWebDetectionResult =
        initialDetection.scope === "user-scoped-web" && publicWebFeedUrl
          ? classifyPublicWebContent({
              pageUrl,
              html: resolvedHtml,
              xRobotsTag: resolvedFetchedContent?.xRobotsTag,
              feedUrl: publicWebFeedUrl,
              ...(resolvedFetchedContent?.html
                ? { publicFetchUrl: pageUrl }
                : {}),
            })
          : initialDetection;
      return {
        ...incomingEntity,
        ...(resolvedHtml ? { html: resolvedHtml } : {}),
        title: getPreferredString(
          resolvedFetchedContent?.title,
          incomingEntity.title,
        ),
        description: getPreferredString(
          resolvedFetchedContent?.description,
          incomingEntity.description,
        ),
        image_url: getPreferredString(
          resolvedFetchedContent?.image_url,
          incomingEntity.image_url,
        ),
        published_at: getPreferredNumber(
          resolvedFetchedContent?.published_at,
          incomingEntity.published_at,
        ),
        public_web_scope: detection.scope,
        public_web_detection_evidence: detection.evidence,
      };
    });
  }

  hydrateWebEntityForSave(params: {
    incomingEntity: Partial<PageEntity | SubstackPostEntity>;
    existingEntity: PageEntity | SubstackPostEntity | null;
    type?: "web" | "substack";
    fetchPublicWebPageContent: FetchPublicWebPageContentOperation;
  }): Effect.Effect<Partial<PageEntity | SubstackPostEntity>, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { incomingEntity, existingEntity } = params;
      const now = Date.now();
      const sourceUrl = getPreferredString(
        incomingEntity.url,
        existingEntity?.url,
      );

      if (!sourceUrl) {
        return {
          ...existingEntity,
          ...incomingEntity,
        };
      }
      const entityUrl = stripUtmSourceQueryParamFromUrl(sourceUrl);

      const normalizedUrl =
        getPreferredString(
          incomingEntity.normalized_url,
          existingEntity?.normalized_url,
        ) ?? normalizeUrl(sourceUrl);
      const incomingHtml = getPreferredString(incomingEntity.html);
      const fetchedContent = yield* params
        .fetchPublicWebPageContent({
          url: sourceUrl,
          service: this.deps.services.pageInteractions,
          logger: this.deps.services.logger,
        })
        .pipe(
          Effect.catch((error) => {
            const hasIncomingMetadata = Boolean(
              getPreferredString(
                incomingEntity.title,
                incomingEntity.description,
                incomingEntity.image_url,
              ),
            );
            if (!incomingHtml && !hasIncomingMetadata) {
              return Effect.fail(error);
            }

            return Effect.succeed({
              html: incomingHtml,
              title: incomingHtml
                ? extractTitleFromHtml(incomingHtml)
                : incomingEntity.title,
              description: incomingHtml
                ? extractDescriptionFromHtml(incomingHtml)
                : incomingEntity.description,
              image_url: incomingHtml
                ? extractSocialPreviewImageFromHtml(incomingHtml, sourceUrl)
                : incomingEntity.image_url,
              published_at: undefined,
            });
          }),
        );
      const resolvedHtml = selectPageLikeSaveHtml({
        fetchedHtml: fetchedContent.html,
        providedHtml: incomingHtml,
      });
      let resolvedTitle: string | undefined;
      let resolvedDescription: string | undefined;
      let resolvedImageUrl: string | undefined;
      let resolvedPublishedAt: number | undefined;

      if (resolvedHtml) {
        resolvedTitle =
          extractTitleFromHtml(resolvedHtml) ?? fetchedContent.title;
        resolvedDescription =
          extractDescriptionFromHtml(resolvedHtml) ??
          fetchedContent.description;
        resolvedImageUrl =
          extractSocialPreviewImageFromHtml(resolvedHtml, sourceUrl) ??
          fetchedContent.image_url;
        resolvedPublishedAt = yield* attempt(() =>
          extractPublishedAtFromHtml(resolvedHtml, sourceUrl),
        );
        resolvedPublishedAt ??= fetchedContent.published_at;
      }
      const resolvedType =
        params.type === "substack" ||
        incomingEntity.type === "substack" ||
        existingEntity?.type === "substack" ||
        detectSubstackPost({
          url: sourceUrl,
          html: fetchedContent.html ?? resolvedHtml,
        })
          ? "substack"
          : "web";

      return {
        ...existingEntity,
        ...incomingEntity,
        type: resolvedType,
        external_id: incomingEntity.external_id ?? existingEntity?.external_id,
        url: entityUrl,
        normalized_url: normalizedUrl,
        title:
          getPreferredString(
            fetchedContent.title,
            resolvedTitle,
            incomingEntity.title,
            existingEntity?.title,
            sourceUrl,
          ) ?? sourceUrl,
        description: getPreferredString(
          fetchedContent.description,
          resolvedDescription,
          incomingEntity.description,
          existingEntity?.description,
        ),
        image_url: getPreferredString(
          fetchedContent.image_url,
          resolvedImageUrl,
          incomingEntity.image_url,
          existingEntity?.image_url,
        ),
        published_at: getPreferredNumber(
          fetchedContent.published_at,
          resolvedPublishedAt,
          incomingEntity.published_at,
          existingEntity?.published_at,
        ),
        html: resolvedHtml ?? existingEntity?.html,
        public_web_scope:
          resolvedType === "web" ? incomingEntity.public_web_scope : undefined,
        public_web_detection_evidence:
          resolvedType === "web"
            ? incomingEntity.public_web_detection_evidence
            : undefined,
        created_at:
          getPreferredNumber(
            incomingEntity.created_at,
            existingEntity?.created_at,
          ) ?? now,
        updated_at: now,
      };
    });
  }

  hasCompleteSocialIdentitySearchChunks(params: {
    contentEntityId: string;
    contentType: Parameters<
      PageInteractionsRuntimeWorkflow["buildRequiredSocialIdentitySearchChunks"]
    >[0]["contentType"];
    entity: Partial<TwitterProfileContentEntity | LinkedInProfileContentEntity>;
  }): Effect.Effect<boolean, unknown> {
    return Effect.gen({ self: this }, function* () {
      const requiredChunks = this.deps.buildRequiredSocialIdentitySearchChunks({
        contentType: params.contentType,
        metadata: params.entity,
      });

      const data = yield* attempt(() =>
        this.deps.storage.pageInteractions.listCanonicalSearchChunks(
          params.contentEntityId,
        ),
      );

      return this.deps.hasRequiredSocialIdentitySearchChunks({
        rows: data,
        requiredChunks,
      });
    });
  }

  hasCompleteTwitterProfileSearchChunks(params: {
    contentEntityId: string;
    entity: Partial<TwitterProfileContentEntity>;
  }): Effect.Effect<boolean, unknown> {
    return this.hasCompleteSocialIdentitySearchChunks({
      ...params,
      contentType: "twitterProfile",
    });
  }

  hasUsableFetchedAutoTaggingContent(
    entity: Partial<ContentEntity>,
  ): Effect.Effect<boolean, unknown> {
    return Effect.gen({ self: this }, function* () {
      const content = entity as Record<string, unknown>;
      if (entity.type === "web" || entity.type === "substack") {
        const { html_ref: htmlRef } = content;
        const html =
          typeof content.html === "string"
            ? content.html
            : isContentBodyRef(htmlRef)
              ? yield* attempt(() =>
                  this.deps.storage.contentBodies.readBody(htmlRef),
                )
              : undefined;
        const htmlText = html
          ? yield* attempt(() => extractHtmlText(html))
          : "";
        return (
          htmlText.trim().length > 0 ||
          (typeof content.description === "string" &&
            content.description.trim().length > 0) ||
          (typeof content.title === "string" &&
            content.title.trim().length > 0 &&
            content.title !== content.url)
        );
      }

      const hasText = [
        "title",
        "description",
        "text",
        "content",
        "html",
        "body",
        "caption",
        "full_text",
        "article_body",
        "abstract",
      ].some((key) => {
        const value = content[key];
        return typeof value === "string" && value.trim().length > 0;
      });
      if (hasText) return true;
      // Stored bodies are only kept when they are non-empty.
      if (
        (isContentBodyRef(content.html_ref) && content.html_ref.bytes > 0) ||
        (isContentBodyRef(content.full_text_ref) &&
          content.full_text_ref.bytes > 0)
      ) {
        return true;
      }

      return (
        Array.isArray(content.media) &&
        content.media.some((entry) => {
          if (!entry || typeof entry !== "object") return false;
          const media = entry as Record<string, unknown>;
          return (
            (typeof media.description === "string" &&
              media.description.trim().length > 0) ||
            transcriptRefHasSegments(media.transcript_ref) ||
            (media.transcript != null &&
              typeof media.transcript === "object" &&
              Object.values(media.transcript).some(
                (segments) => Array.isArray(segments) && segments.length > 0,
              ))
          );
        })
      );
    });
  }

  applyRequestedSaveTagsToContentEntity(params: {
    userId: string;
    contentEntityId: string;
    payload: Pick<SaveContentInputInternal, "tags" | "tag_ids">;
  }): Effect.Effect<TagEntity[], unknown> {
    return Effect.gen({ self: this }, function* () {
      const tags = yield* this.deps.resolveRequestedSaveTags({
        userId: params.userId,
        payload: params.payload,
      });

      for (const tag of tags) {
        yield* attemptWrite(() =>
          this.deps.storage.pageInteractions.addTagRelationship(
            params.contentEntityId,
            tag.id,
            { user_id: params.userId },
          ),
        );
      }

      return tags;
    });
  }

  async initializePdfContentForSave(params: {
    userId: string;
    payload: SaveContentInputInternal;
    entity: Partial<PdfContentEntity>;
    processingRequestId?: string;
    maxBillablePages?: number;
  }) {
    const sourceStorage =
      params.payload.pdfSourceStorage ??
      (await this.deps.uploadInlinePdfSourceForInitialization({
        userId: params.userId,
        pdfSource: params.payload.pdfSource,
      }));
    const sourceUrl = getPdfSourceUrlForIngestion(params.entity);

    return this.deps.services.pdfIngestionRunner.initializePdfSource({
      userId: params.userId,
      ...(sourceUrl ? { sourceUrl } : {}),
      ...(sourceStorage ? { sourceStorage } : {}),
      metadata: params.entity,
      processingRequestId: params.processingRequestId,
      ...(params.maxBillablePages != null
        ? { maxBillablePages: params.maxBillablePages }
        : {}),
    });
  }
}

import {
  type ContentTypeRenderParams,
  type ContentTypeRenderSpec,
} from "./render-spec";
import { ResultCardFrame } from "@/features/search/ui/result-cards/result-card-frame";
import { LoadingRowSkeleton } from "../result-cards/loading-row-skeleton";
import { ResultCardMediaSlot } from "../result-cards/media-slot";
import { cn } from "@/features/core/ui/coss/lib/utils";
import {
  ContentEntity,
  LinkedInContentEntity,
} from "@app/common/features/page-interactions/types";
import {
  getGlobalImageAssetPath,
  getPublicAssetUrl,
  getPublicImageUrl,
} from "@app/common/features/image-support/utils/image-url";
import { resolveEntityFromCache } from "../result-cards/logic";
import { ResultCardReferenceContent } from "../result-cards/search-result-details";
import { describeLinkedInPostTextBodyForView } from "./list-text-body-layouts";
import {
  buildSocialMediaPreviewItems,
  SocialMediaPreviewGrid,
} from "../result-cards/utils/social-media-preview-grid";
import { RowMediaPlaceholder } from "./annotation";
import { ImageWithLoading } from "./image";
import { applyAdaptiveTextBodyShrink } from "./render-spec";
import {
  LinkedInContent,
  QuotedLinkedInPostCard,
} from "./linkedin-post-content";
export { renderLinkedInProfileResultCardContent } from "./linkedin-profile";
const getLinkedInMediaUrl = (
  assetId: string,
  runtimeConfig: ContentTypeRenderParams["runtimeConfig"],
): string =>
  getPublicAssetUrl(
    {
      path: getGlobalImageAssetPath(assetId),
    },
    runtimeConfig,
  );
const getLinkedInQuotePostContentId = (
  entity: LinkedInContentEntity,
): string | undefined => {
  const quotePostContentId = entity.quote_post?.trim();
  return quotePostContentId ? quotePostContentId : undefined;
};
export const renderLinkedInResultCardContent = (
  params: ContentTypeRenderParams,
): ContentTypeRenderSpec => {
  const linkedinEntity = params.entity as LinkedInContentEntity;
  const userId = (params.props.userId as string) || params.currentUserId;
  const downloadUrl = userId
    ? getPublicImageUrl(
        {
          userId,
          imageId: linkedinEntity.id,
        },
        params.runtimeConfig,
      )
    : undefined;
  const linkedInPreviewItems = buildSocialMediaPreviewItems({
    mediaEntries: Array.isArray(linkedinEntity.media)
      ? linkedinEntity.media
      : [],
    getAssetUrl: (assetId) =>
      getLinkedInMediaUrl(assetId, params.runtimeConfig),
    preferStoredAssets: true,
  });
  const rootLinkedInMediaPreview =
    linkedInPreviewItems.length > 0 ? (
      <SocialMediaPreviewGrid
        items={linkedInPreviewItems}
        matchedMediaIndices={params.matchedMediaIndices}
        bgModules={params.bgModules}
      />
    ) : downloadUrl ? (
      <ImageWithLoading
        src={downloadUrl}
        frameHeight="200px"
        $contentId={linkedinEntity.id}
        $isMatched={params.hasImageBackedMatch}
        bgModules={params.bgModules}
      />
    ) : null;
  const quotedPostContentId = getLinkedInQuotePostContentId(linkedinEntity);
  const shouldRenderQuotedPostBlock = quotedPostContentId != null;
  const linkedInMediaPreview = shouldRenderQuotedPostBlock
    ? null
    : rootLinkedInMediaPreview;
  const getQuotedPreview = (
    reference: ContentEntity | null | undefined,
    isCompact: boolean,
  ) => {
    const resolvedQuotedPost =
      reference?.type === "linkedin"
        ? (reference as LinkedInContentEntity)
        : undefined;
    const quotedPostPreviewItems = resolvedQuotedPost
      ? buildSocialMediaPreviewItems({
          mediaEntries: Array.isArray(resolvedQuotedPost.media)
            ? resolvedQuotedPost.media
            : [],
          getAssetUrl: (assetId) =>
            getLinkedInMediaUrl(assetId, params.runtimeConfig),
          preferStoredAssets: true,
        })
      : [];
    const quotedPostPreviewGrid =
      quotedPostPreviewItems.length > 0 ? (
        <SocialMediaPreviewGrid
          items={quotedPostPreviewItems}
          matchedMediaIndices={new Set()}
          bgModules={params.bgModules}
        />
      ) : null;
    const quotedPostListMedia =
      quotedPostPreviewGrid ??
      (params.viewMode === "list" && resolvedQuotedPost ? (
        <RowMediaPlaceholder entityType="linkedin" />
      ) : null);

    if (params.viewMode === "list") {
      return resolvedQuotedPost ? (
        <div
          data-testid="linkedin-list-quoted-post-row"
          className={cn(
            "w-full min-w-0 min-h-21 flex items-stretch",
            "gap-3",
            "box-border",
            cn("p-0.5", "bg-muted"),
          )}
        >
          <div
            data-testid="linkedin-list-quoted-post-media"
            className={cn("contents")}
          >
            {
              <ResultCardMediaSlot viewMode="list" className="m-1">
                {quotedPostListMedia ?? (
                  <RowMediaPlaceholder entityType="linkedin" />
                )}
              </ResultCardMediaSlot>
            }
          </div>
          {
            <div
              data-testid="linkedin-list-quoted-post-text"
              className={cn(
                "w-full min-w-0 flex flex-col [.result-card-frame[data-view-mode='list'][data-result-card-expanded='true']_&]:m-4",
                cn(
                  "flex-auto self-stretch justify-center [.result-card-frame[data-view-mode='list'][data-result-card-expanded='true']_&]:justify-start",
                ),
              )}
            >
              {
                <LinkedInContent
                  entity={resolvedQuotedPost}
                  query={params.query}
                  searchResultDateFormat={params.searchResultDateFormat}
                  isCompact={isCompact}
                  bgModules={params.bgModules}
                  runtimeConfig={params.runtimeConfig}
                />
              }
            </div>
          }
        </div>
      ) : (
        <LoadingRowSkeleton
          cardFrame={({ children, className, "data-testid": testId }) => (
            <div
              className={cn(
                "w-full min-w-0 min-h-21 flex items-stretch gap-3 box-border p-0.5 bg-muted",
                className,
              )}
              data-testid={testId ?? "twitter-list-quoted-tweet-row"}
            >
              {children}
            </div>
          )}
          mediaSlotFrame={({
            children,
            className,
            $anchorToBottom,
            $hasCollapsedGap,
            $hasTopSpacing,
            ...props
          }) => (
            <div
              {...props}
              className={cn(
                "relative box-border overflow-hidden m-1 w-40 min-w-40 max-w-40 h-22.5 min-h-22.5 max-h-22.5",
                $anchorToBottom &&
                  !$hasCollapsedGap &&
                  !$hasTopSpacing &&
                  "pt-1",
                className,
              )}
            >
              {children}
            </div>
          )}
          viewMode="list"
          testId="linkedin-quoted-post-loading"
          className={cn("w-full", undefined)}
        />
      );
    }
    return resolvedQuotedPost ? (
      <QuotedLinkedInPostCard
        {...params.cardDataProps}
        entity={resolvedQuotedPost}
        query={params.query}
        media={quotedPostPreviewGrid}
        runtimeConfig={params.runtimeConfig}
        NestedResultCard={params.NestedResultCard}
      />
    ) : (
      <LoadingRowSkeleton
        cardFrame={({
          children,
          className,
          $viewMode,
          "data-view-mode": mode,
          ...props
        }) => (
          <ResultCardFrame
            {...props}
            className={cn("result-card-frame", className)}
            data-view-mode={mode ?? $viewMode ?? "list"}
            $viewMode={mode === "grid" ? "grid" : ($viewMode ?? "list")}
            $suppressHoverStyle
          >
            {children}
          </ResultCardFrame>
        )}
        mediaSlotFrame={({
          children,
          className,
          $anchorToBottom,
          $hasCollapsedGap,
          $hasTopSpacing,
          ...props
        }) => (
          <div
            {...props}
            className={cn(
              "relative box-border overflow-hidden m-1 w-40 min-w-40 max-w-40 h-22.5 min-h-22.5 max-h-22.5",
              $anchorToBottom && !$hasCollapsedGap && !$hasTopSpacing && "pt-1",
              className,
            )}
          >
            {children}
          </div>
        )}
        viewMode={params.viewMode}
        testId="linkedin-quoted-post-loading"
        className={cn("aspect-video min-h-37.5 w-full", undefined)}
      />
    );
  };
  const quotedPostMedia =
    quotedPostContentId != null ? (
      <ResultCardReferenceContent
        referenceId={quotedPostContentId}
        expectedType="linkedin"
        quotedContentLoad={params.quotedContentLoad}
        entity={resolveEntityFromCache(
          params.contentEntitiesById,
          quotedPostContentId,
        )}
      >
        {(reference) => getQuotedPreview(reference, false)}
      </ResultCardReferenceContent>
    ) : null;

  const shouldRenderQuotedPostAsListRows =
    params.viewMode === "list" && shouldRenderQuotedPostBlock;
  const spec: ContentTypeRenderSpec = {
    media:
      linkedInMediaPreview && quotedPostMedia ? (
        <div className={cn("flex flex-col gap-2")}>
          {linkedInMediaPreview}
          {quotedPostMedia}
        </div>
      ) : (
        (linkedInMediaPreview ?? quotedPostMedia)
      ),
    useOverlayCollapseControl: shouldRenderQuotedPostBlock,
  };
  if (shouldRenderQuotedPostAsListRows) {
    spec.wrapListContentColumn = false;
    spec.suppressRowMediaPlaceholder = true;
    spec.media = null;
  }
  applyAdaptiveTextBodyShrink(spec, params);
  spec.pretextTextBody = describeLinkedInPostTextBodyForView({
    viewMode: params.viewMode,
    text: linkedinEntity.text,
    snippets: params.snippets,
    chunkMatches: params.previewChunkMatches,
  });
  spec.children = ({
    isCompact,
    textBodyRef,
    isTextBodyClamped,
    collapsedTextLines,
  }) =>
    shouldRenderQuotedPostAsListRows ? (
      <div
        data-testid="linkedin-list-post-rows"
        className={cn("w-full min-w-0 flex flex-col gap-1")}
      >
        <div
          data-testid="linkedin-list-root-post-row"
          className={cn(
            "w-full min-w-0 min-h-21 flex items-stretch",
            "gap-3",
            "box-border",
          )}
        >
          <div
            data-testid="linkedin-list-root-post-media"
            className={cn("contents")}
          >
            {
              <ResultCardMediaSlot viewMode="list" className="m-1">
                {linkedInMediaPreview ?? (
                  <RowMediaPlaceholder entityType="linkedin" />
                )}
              </ResultCardMediaSlot>
            }
          </div>
          {
            <div
              data-testid="linkedin-list-root-post-text"
              className={cn(
                "w-full min-w-0 flex flex-col [.result-card-frame[data-view-mode='list'][data-result-card-expanded='true']_&]:m-4",
                cn(
                  "flex-auto self-stretch justify-center [.result-card-frame[data-view-mode='list'][data-result-card-expanded='true']_&]:justify-start",
                ),
              )}
            >
              {
                <LinkedInContent
                  entity={linkedinEntity}
                  query={params.query}
                  snippets={params.snippets}
                  chunkMatches={params.previewChunkMatches}
                  viewMode={params.viewMode}
                  searchResultDateFormat={params.searchResultDateFormat}
                  isCompact={isCompact}
                  bgModules={params.bgModules}
                  textBodyRef={textBodyRef}
                  isTextBodyClamped={isTextBodyClamped}
                  collapsedTextLines={collapsedTextLines}
                  runtimeConfig={params.runtimeConfig}
                />
              }
            </div>
          }
        </div>
        {quotedPostContentId != null && (
          <ResultCardReferenceContent
            referenceId={quotedPostContentId}
            expectedType="linkedin"
            quotedContentLoad={params.quotedContentLoad}
            entity={resolveEntityFromCache(
              params.contentEntitiesById,
              quotedPostContentId,
            )}
          >
            {(reference) => getQuotedPreview(reference, isCompact)}
          </ResultCardReferenceContent>
        )}
      </div>
    ) : (
      <LinkedInContent
        entity={linkedinEntity}
        query={params.query}
        snippets={params.snippets}
        chunkMatches={params.previewChunkMatches}
        viewMode={params.viewMode}
        searchResultDateFormat={params.searchResultDateFormat}
        isCompact={isCompact}
        bgModules={params.bgModules}
        textBodyRef={textBodyRef}
        isTextBodyClamped={isTextBodyClamped}
        collapsedTextLines={collapsedTextLines}
        runtimeConfig={params.runtimeConfig}
      />
    );
  return spec;
};

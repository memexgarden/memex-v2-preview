import {
  type ContentTypeRenderParams,
  type ContentTypeRenderSpec,
} from "./render-spec";
import { ExtUIContextType } from "@/features/core/live/ui/types";
import { cn } from "@/features/core/ui/coss/lib/utils";
import Icon from "@/features/core/ui/components/icon";
import {
  getGlobalImageAssetPath,
  getPublicAssetUrl,
} from "@app/common/features/image-support/utils/image-url";
import {
  FAVICON_IMAGE_CACHE_TTL_MS,
  getFaviconCandidateSources,
} from "../../utils/search-snippets";
import { SearchResultEntity } from "../search-container/logic";
import { HighlightedText } from "../result-cards/utils";
import { formatSearchResultDate } from "../result-cards/utils/format-search-result-date";
import {
  getDisplayHost,
  getStoredWebPreviewAssetContentId,
  trimNonEmptyString,
} from "../result-cards/utils/top-level-helpers";
import { CachedImage } from "@/features/image-support/ui/cached-image";
import { ImageWithLoading } from "./image";
import { applyAdaptiveTextBodyShrink } from "./render-spec";
import { ResultCardMediaSkeleton } from "./result-card-skeletons";
import { describePlainTextBodyForView } from "./list-text-body-layouts";
import { GlobeIcon } from "@/features/icons/ui";
import { WebContent, type WebLikeEntity } from "./web-content";
import {
  WebFaviconLoadingFallback,
  WebMetadataLine,
} from "./web-metadata-line";

const WebPreviewPlaceholder = ({
  entity,
  bgModules,
  runtimeConfig,
}: {
  entity: WebLikeEntity;
  bgModules?: ExtUIContextType["bgModules"];
  runtimeConfig: ContentTypeRenderParams["runtimeConfig"];
}) => {
  const faviconCandidates = getFaviconCandidateSources(entity, runtimeConfig);
  const entityFaviconUrl = trimNonEmptyString(entity.favicon_url);
  const hasFavicon =
    entityFaviconUrl != null &&
    (faviconCandidates.src != null ||
      faviconCandidates.fallbackSrcs.length > 0);
  return (
    <div
      data-testid="web-preview-placeholder"
      className={cn(
        "f3-ThumbnailContainer overflow-hidden relative",
        "bg-background",
        cn(
          "w-full aspect-video block bg-card",
          cn("flex items-center justify-center bg-muted", undefined),
        ),
      )}
    >
      {hasFavicon ? (
        <CachedImage
          src={faviconCandidates.src}
          fallbackSrcs={faviconCandidates.fallbackSrcs}
          retryUnavailable={{
            maxAttempts: 5,
            intervalMs: 5_000,
          }}
          retryUnavailableFallbackSrcs={
            faviconCandidates.retryUnavailableFallbackSrcs
          }
          maxAgeMs={FAVICON_IMAGE_CACHE_TTL_MS}
          component="img"
          loadingFallback={<WebFaviconLoadingFallback height="32px" />}
          bgModules={bgModules}
          className="w-8 h-8"
        />
      ) : (
        <GlobeIcon size="32px" className="shrink-0" />
      )}
    </div>
  );
};
export const renderWebResultCardContent = (
  params: ContentTypeRenderParams,
): ContentTypeRenderSpec => {
  const {
    bgModules,
    entity,
    isStreamingImport = false,
    matchedMediaIndices,
    props,
    query,
    searchResultDateFormat,
    runtimeConfig,
    snippets,
    previewChunkMatches,
    uiContext,
    viewMode,
  } = params;
  const webEntity = entity as WebLikeEntity;
  const spec: ContentTypeRenderSpec = {};
  if (
    props.isCurrentPage ||
    (entity as SearchResultEntity).fakeType === "add-current-page"
  ) {
    const faviconCandidates = getFaviconCandidateSources(
      webEntity,
      runtimeConfig,
    );
    const hasFavicon =
      faviconCandidates.src || faviconCandidates.fallbackSrcs.length > 0;
    const isAddCurrentPageOption =
      (entity as SearchResultEntity).fakeType === "add-current-page";
    spec.children = (
      <>
        {uiContext === "search-results" && isAddCurrentPageOption && (
          <div
            data-result-card-mobile-action-target="true"
            className={cn(
              "flex items-center gap-3 min-w-0 shrink-0",
              viewMode === "list" && "mr-24",
            )}
          >
            {hasFavicon && (
              <CachedImage
                src={faviconCandidates.src}
                fallbackSrcs={faviconCandidates.fallbackSrcs}
                retryUnavailable={{
                  maxAttempts: 5,
                  intervalMs: 5_000,
                }}
                retryUnavailableFallbackSrcs={
                  faviconCandidates.retryUnavailableFallbackSrcs
                }
                maxAgeMs={FAVICON_IMAGE_CACHE_TTL_MS}
                component="img"
                loadingFallback={<WebFaviconLoadingFallback height="16px" />}
                bgModules={bgModules}
                className="w-4 h-4"
              />
            )}
            <div className={cn("flex flex-1 flex-col gap-1.5 min-w-0")}>
              <div
                data-result-card-mobile-action-target="true"
                className={cn(
                  "text-base text-foreground whitespace-nowrap overflow-hidden text-ellipsis flex-1 min-w-0",
                )}
              >
                Current Page
              </div>
              {
                <div
                  className={cn(
                    "text-base text-muted-foreground block overflow-visible",
                    cn("wrap-anywhere", "break-words"),
                    cn("text-muted-foreground text-sm"),
                  )}
                  data-result-card-description="true"
                >
                  {
                    <HighlightedText
                      text={webEntity.title || webEntity.url}
                      query={query}
                    />
                  }
                </div>
              }
            </div>
          </div>
        )}
        {uiContext === "search-results" && !isAddCurrentPageOption && (
          <>
            {
              <div
                data-result-card-mobile-action-target="true"
                className={cn(
                  "flex items-center gap-3 min-w-0 shrink-0",
                  viewMode === "list" ? "mr-24 pb-1.5" : "pb-2",
                )}
              >
                {
                  <div
                    data-result-card-mobile-action-target="true"
                    className={cn(
                      "text-base text-foreground whitespace-nowrap overflow-hidden text-ellipsis flex-1 min-w-0",
                    )}
                  >
                    <HighlightedText
                      text={webEntity.title || webEntity.url}
                      query={query}
                    />
                  </div>
                }
              </div>
            }
            <WebMetadataLine
              faviconCandidates={faviconCandidates}
              hasFavicon={Boolean(hasFavicon)}
              displayDomain={getDisplayHost(webEntity.url)}
              displayAuthor={trimNonEmptyString(webEntity.author)}
              displayPublishedDate={
                typeof webEntity.published_at === "number" &&
                Number.isFinite(webEntity.published_at)
                  ? formatSearchResultDate(
                      webEntity.published_at,
                      searchResultDateFormat,
                    )
                  : undefined
              }
              bgModules={bgModules}
            />
          </>
        )}
        {!isAddCurrentPageOption && (
          <div className="result-card-text-section">
            {webEntity.description && (
              <div
                className={cn(
                  "text-base text-muted-foreground block overflow-visible",
                  cn("wrap-anywhere", "break-words"),
                )}
                data-result-card-description="true"
              >
                {<HighlightedText text={webEntity.description} query={query} />}
              </div>
            )}
          </div>
        )}
      </>
    );
    return spec;
  }
  if ((entity as SearchResultEntity).fakeType === "add-everything") {
    spec.children = (
      <>
        {uiContext === "search-results" && (
          <div
            data-result-card-mobile-action-target="true"
            className={cn(
              "flex items-center gap-3 min-w-0 shrink-0",
              viewMode === "list" && "mr-24",
            )}
          >
            <Icon icon="memexLogoSolid" size="20px" />
            <div className={cn("flex flex-1 flex-col gap-1.5 min-w-0")}>
              <div
                data-result-card-mobile-action-target="true"
                className={cn(
                  "text-base text-foreground whitespace-nowrap overflow-hidden text-ellipsis flex-1 min-w-0",
                )}
              >
                Include my Library
              </div>
              {
                <div
                  className={cn(
                    "text-base text-muted-foreground block overflow-visible",
                    cn("wrap-anywhere", "break-words"),
                    cn("text-muted-foreground text-sm"),
                  )}
                  data-result-card-description="true"
                >
                  {"Finds relevant content for your prompt"}
                </div>
              }
            </div>
          </div>
        )}
      </>
    );
    return spec;
  }
  const webPreviewAssetContentId = getStoredWebPreviewAssetContentId(webEntity);
  const originalPreviewImageUrl = webEntity.image_url?.trim();
  const storedPreviewImageUrl = originalPreviewImageUrl
    ? getPublicAssetUrl(
        {
          path: getGlobalImageAssetPath(webPreviewAssetContentId),
        },
        runtimeConfig,
      )
    : null;
  if (storedPreviewImageUrl) {
    spec.media = (
      <ImageWithLoading
        src={storedPreviewImageUrl}
        fallbackSrc={originalPreviewImageUrl}
        fallbackSrcs={[storedPreviewImageUrl]}
        retryUnavailable={{
          maxAttempts: 5,
          intervalMs: 5_000,
        }}
        retryUnavailableFallbackSrcs={[storedPreviewImageUrl]}
        fallbackContent={
          <WebPreviewPlaceholder
            entity={webEntity}
            bgModules={bgModules}
            runtimeConfig={runtimeConfig}
          />
        }
        $contentId={webEntity.id}
        $isMatched={matchedMediaIndices.has(0)}
        containerComponent="div"
        imageComponent="img"
        bgModules={bgModules}
        containerClassName="f3-ThumbnailContainer overflow-hidden relative bg-background h-(--thumbnail-container-20) flex items-center justify-center w-full aspect-video block bg-card"
        imageClassName="object-cover"
      />
    );
  } else if (isStreamingImport) {
    spec.media = <ResultCardMediaSkeleton viewMode={viewMode} />;
  }
  applyAdaptiveTextBodyShrink(spec, params);
  spec.preserveTagsWhenShrunk = true;
  spec.pretextTextBody = describePlainTextBodyForView({
    viewMode,
    text: webEntity.description,
    snippets,
    chunkMatches: previewChunkMatches,
  });
  if (storedPreviewImageUrl || isStreamingImport) {
    spec.collapsedTextLines = 2;
  } else if (viewMode === "list") {
    spec.media = (
      <WebPreviewPlaceholder
        entity={webEntity}
        bgModules={bgModules}
        runtimeConfig={runtimeConfig}
      />
    );
  }
  spec.children = ({
    isCompact,
    textBodyRef,
    isTextBodyClamped,
    collapsedTextLines,
    listMetadataTags,
  }) => (
    <WebContent
      entity={webEntity}
      snippets={snippets}
      chunkMatches={previewChunkMatches}
      query={query}
      viewMode={viewMode}
      isCompact={isCompact}
      textBodyRef={textBodyRef}
      isTextBodyClamped={isTextBodyClamped}
      collapsedTextLines={collapsedTextLines}
      bgModules={bgModules}
      listMetadataTags={listMetadataTags}
      searchResultDateFormat={searchResultDateFormat}
      runtimeConfig={runtimeConfig}
      isStreamingImport={isStreamingImport}
    />
  );
  return spec;
};

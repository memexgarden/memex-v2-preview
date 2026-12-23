import type { ContentTypeRenderParams } from "./render-spec";
import type { ResultCardViewMode } from "../result-cards/logic";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { SearchResultDateFormatConfig } from "@app/common/features/users/types";
import { Badge } from "@/features/core/ui/coss/badge";
import { cn } from "@/features/core/ui/coss/lib/utils";
import type {
  PageEntity,
  SubstackPostEntity,
} from "@app/common/features/page-interactions/types";
import { formatSecondsToHHMMSS } from "@app/common/features/core/utils/format-time";
import {
  extractSnippetsFromChunkMatches,
  getFaviconCandidateSources,
} from "../../utils/search-snippets";
import type { SearchResultEntity } from "../search-container/logic";
import type { SearchSnippet } from "../search-container/search-logic-types";
import { HighlightedText } from "../result-cards/utils";
import { formatSearchResultDate } from "../result-cards/utils/format-search-result-date";
import {
  getDisplayHost,
  trimNonEmptyString,
} from "../result-cards/utils/top-level-helpers";
import {
  ResultCardDescriptionSkeleton,
  ResultCardTitleSkeleton,
} from "./result-card-skeletons";
import { ResultCardTitleRow, WebMetadataLine } from "./web-metadata-line";

const MAX_VISIBLE_MATCH_SNIPPETS = 3;
const mergeSnippetTimestampsFromChunkMatches = (params: {
  snippets?: SearchSnippet[];
  chunkMatches?: SearchResultEntity["searchChunkMatches"];
}): SearchSnippet[] => {
  const directSnippets = params.snippets ?? [];
  const chunkDerivedSnippets = extractSnippetsFromChunkMatches(
    params.chunkMatches,
    MAX_VISIBLE_MATCH_SNIPPETS,
  ) as SearchSnippet[];
  if (directSnippets.length === 0) {
    return chunkDerivedSnippets;
  }
  if (!chunkDerivedSnippets.some(isTimestampSearchSnippet)) {
    return directSnippets;
  }
  return directSnippets.map((snippet, index) => {
    if (isTimestampSearchSnippet(snippet)) {
      return snippet;
    }
    const exactTimestampMatch = chunkDerivedSnippets.find(
      (candidate) =>
        isTimestampSearchSnippet(candidate) && candidate.text === snippet,
    );
    if (exactTimestampMatch) {
      return exactTimestampMatch;
    }
    const indexedCandidate = chunkDerivedSnippets[index];
    if (
      indexedCandidate != null &&
      isTimestampSearchSnippet(indexedCandidate) &&
      indexedCandidate.text === snippet
    ) {
      return indexedCandidate;
    }
    return snippet;
  });
};
const renderMatchSnippetDescriptions = (params: {
  snippets?: SearchSnippet[];
  query?: string;
  chunkMatches?: SearchResultEntity["searchChunkMatches"];
  shouldShrink?: boolean;
  renderLatex?: boolean;
  maxVisibleSnippets?: number;
  clampRowsToOneLine?: boolean;
}): React.ReactNode | null => {
  const displaySnippets = mergeSnippetTimestampsFromChunkMatches({
    snippets: params.snippets,
    chunkMatches: params.chunkMatches,
  });
  if (!displaySnippets.length) {
    return null;
  }
  return displaySnippets
    .slice(0, params.maxVisibleSnippets ?? MAX_VISIBLE_MATCH_SNIPPETS)
    .map((snippet, index) => (
      <div
        key={index}
        data-match-snippet-preview={index === 0 ? "true" : undefined}
        data-line-clamp={params.clampRowsToOneLine ? "1" : undefined}
        className={cn(
          "text-base text-muted-foreground block relative py-2 px-3 bg-card",
          cn("wrap-anywhere", "break-words"),
          "not-last:mb-3",
          cn(
            params.shouldShrink && index === 0 && "max-h-50 overflow-hidden",
            (params.clampRowsToOneLine ? 1 : undefined) != null &&
              "flex items-center gap-2 overflow-hidden text-ellipsis whitespace-nowrap",
          ),
        )}
      >
        {isTimestampSearchSnippet(snippet) ? (
          <Badge className={cn("shrink-0", undefined)}>
            {formatSecondsToHHMMSS(snippet.offset)}
          </Badge>
        ) : null}
        <span
          className={cn(
            "whitespace-pre-line",
            cn("wrap-anywhere", "break-words"),
            params.clampRowsToOneLine && "block min-w-0 truncate",
          )}
        >
          <HighlightedText
            text={isTimestampSearchSnippet(snippet) ? snippet.text : snippet}
            query={params.query ?? ""}
            renderLatex={params.renderLatex}
          />
        </span>
      </div>
    ));
};
const isTimestampSearchSnippet = (
  snippet: SearchSnippet,
): snippet is {
  text: string;
  offset: number;
} => typeof snippet !== "string";
type ShrinkableTextBodyRenderProps = {
  textBodyRef?: React.Ref<HTMLDivElement>;
  isTextBodyClamped?: boolean;
  isPreviewCollapsed?: boolean;
  collapsedTextLines?: number;
};
export type WebLikeEntity = PageEntity | SubstackPostEntity;
export const WebContent = ({
  entity,
  snippets = [],
  chunkMatches,
  query = "",
  shouldResolveImages,
  viewMode,
  isCompact = false,
  textBodyRef,
  isTextBodyClamped,
  collapsedTextLines,
  listMetadataTags,
  bgModules,
  searchResultDateFormat,
  runtimeConfig,
  isStreamingImport = false,
}: {
  entity: WebLikeEntity;
  snippets?: SearchSnippet[];
  chunkMatches?: SearchResultEntity["searchChunkMatches"];
  query?: string;
  shouldResolveImages?: boolean;
  viewMode?: ResultCardViewMode;
  isCompact?: boolean;
  listMetadataTags?: React.ReactNode;
  bgModules?: ExtUIContextType["bgModules"];
  searchResultDateFormat?: SearchResultDateFormatConfig;
  runtimeConfig: ContentTypeRenderParams["runtimeConfig"];
  isStreamingImport?: boolean;
} & ShrinkableTextBodyRenderProps) => {
  const faviconCandidates = getFaviconCandidateSources(entity, runtimeConfig);
  const hasFavicon =
    faviconCandidates.src || faviconCandidates.fallbackSrcs.length > 0;
  const showFaviconSkeleton =
    isStreamingImport && !trimNonEmptyString(entity.favicon_url);
  const trimmedTitle = trimNonEmptyString(entity.title);
  const showTitleSkeleton =
    isStreamingImport &&
    (!trimmedTitle || trimmedTitle === trimNonEmptyString(entity.url));
  const displayDomain = getDisplayHost(entity.url);
  const displayAuthor = trimNonEmptyString(entity.author);
  const displayPublishedDate =
    typeof entity.published_at === "number" &&
    Number.isFinite(entity.published_at)
      ? formatSearchResultDate(entity.published_at, searchResultDateFormat)
      : undefined;
  const matchDescriptions = renderMatchSnippetDescriptions({
    snippets,
    query,
    chunkMatches,
    shouldShrink: isCompact,
  });
  const showDescriptionSkeleton =
    isStreamingImport &&
    !matchDescriptions &&
    !trimNonEmptyString(entity.description);
  return (
    <>
      <ResultCardTitleRow viewMode={viewMode}>
        {showTitleSkeleton ? (
          <ResultCardTitleSkeleton />
        ) : (
          <HighlightedText text={entity.title || entity.url} query={query} />
        )}
      </ResultCardTitleRow>
      <WebMetadataLine
        faviconCandidates={showFaviconSkeleton ? undefined : faviconCandidates}
        hasFavicon={!showFaviconSkeleton && Boolean(hasFavicon)}
        showFaviconSkeleton={showFaviconSkeleton}
        displayDomain={displayDomain}
        omitTextSpacing={
          viewMode === "grid" &&
          !matchDescriptions &&
          !entity.description &&
          !showDescriptionSkeleton
        }
        displayAuthor={displayAuthor}
        displayPublishedDate={displayPublishedDate}
        shouldResolveImages={shouldResolveImages}
        bgModules={bgModules}
        listMetadataTags={viewMode === "list" ? listMetadataTags : undefined}
      />
      {
        <div
          className={cn(
            "result-card-text-section",
            (viewMode !== "grid" ||
              matchDescriptions ||
              entity.description ||
              showDescriptionSkeleton) &&
              "pt-1",
          )}
        >
          {showDescriptionSkeleton ? (
            <ResultCardDescriptionSkeleton viewMode={viewMode} />
          ) : matchDescriptions ? (
            <div
              className={cn(
                "min-w-0",
                isTextBodyClamped === true &&
                  collapsedTextLines != null &&
                  cn(
                    "line-clamp-(--shrinkable-text-body-10)",
                    "max-h-(--shrinkable-text-max-height)",
                    "text-ellipsis",
                  ),
              )}
              style={
                {
                  "--shrinkable-text-body-10": collapsedTextLines,
                  "--shrinkable-text-max-height":
                    collapsedTextLines != null
                      ? `calc(${collapsedTextLines} * 1.7em + 0.35em)`
                      : undefined,
                } as React.CSSProperties
              }
              ref={textBodyRef}
              data-testid="shrinkable-text-body"
              data-is-clamped={isTextBodyClamped === true ? "true" : undefined}
              data-line-clamp={collapsedTextLines?.toString()}
            >
              {matchDescriptions}
            </div>
          ) : (
            entity.description && (
              <div
                className={cn(
                  "text-base text-muted-foreground block overflow-visible",
                  cn("wrap-anywhere", "break-words"),
                  cn(
                    viewMode === "list" &&
                      "line-clamp-1 [.result-card-frame[data-result-card-expanded='true']_&]:line-clamp-none",
                    isCompact === false && "block overflow-visible",
                  ),
                )}
                data-result-card-description="true"
              >
                {
                  <div
                    className={cn(
                      "min-w-0",
                      isTextBodyClamped === true &&
                        collapsedTextLines != null &&
                        cn(
                          "line-clamp-(--shrinkable-text-body-10)",
                          "max-h-(--shrinkable-text-max-height)",
                          "text-ellipsis",
                        ),
                    )}
                    style={
                      {
                        "--shrinkable-text-body-10": collapsedTextLines,
                        "--shrinkable-text-max-height":
                          collapsedTextLines != null
                            ? `calc(${collapsedTextLines} * 1.7em + 0.35em)`
                            : undefined,
                      } as React.CSSProperties
                    }
                    ref={textBodyRef}
                    data-testid="shrinkable-text-body"
                    data-is-clamped={
                      isTextBodyClamped === true ? "true" : undefined
                    }
                    data-line-clamp={collapsedTextLines?.toString()}
                  >
                    {
                      <HighlightedText
                        text={entity.description}
                        query={query}
                      />
                    }
                  </div>
                }
              </div>
            )
          )}
        </div>
      }
    </>
  );
};

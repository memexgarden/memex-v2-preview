import { type ContentTypeRenderParams } from "./render-spec";
import type { ResultCardViewMode } from "../result-cards/logic";
import { ExtUIContextType } from "@/features/core/live/ui/types";
import { type SearchResultDateFormatConfig } from "@app/common/features/users/types";
import { Badge } from "@/features/core/ui/coss/badge";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { LinkedInContentEntity } from "@app/common/features/page-interactions/types";
import { formatSecondsToHHMMSS } from "@app/common/features/core/utils/format-time";
import { useContext } from "react";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { extractSnippetsFromChunkMatches } from "../../utils/search-snippets";
import { SearchResultEntity } from "../search-container/logic";
import { SearchSnippet } from "../search-container/search-logic-types";
import { SHRUNK_TEXT_LINES_WITH_MEDIA } from "../result-cards/constants";
import { HighlightedText } from "../result-cards/utils";
import { PlainTextContent } from "../result-cards/utils/plain-text-content";
import {
  getLinkedInPostProfileAvatarUrl,
  getLinkedInStoredAuthorAvatarUrl,
} from "./linkedin-avatar-urls";
import { formatSearchResultDate } from "../result-cards/utils/format-search-result-date";
import { QuotedTweetExpansionContext } from "../result-cards/utils/top-level-helpers";
import { SocialAuthorHeader } from "./social-author-header";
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
          "wrap-anywhere break-words",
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
            "wrap-anywhere break-words",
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
const STABLE_LINKEDIN_QUOTE_NOOP = () => {};
type ShrinkableTextBodyRenderProps = {
  textBodyRef?: React.Ref<HTMLDivElement>;
  isTextBodyClamped?: boolean;
  isPreviewCollapsed?: boolean;
  collapsedTextLines?: number;
};
export const LinkedInContent = ({
  entity,
  query = "",
  snippets = [],
  chunkMatches,
  shouldResolveImages,
  viewMode,
  searchResultDateFormat,
  isCompact = false,
  bgModules,
  textBodyRef,
  isTextBodyClamped,
  collapsedTextLines,
  runtimeConfig,
}: {
  entity: LinkedInContentEntity;
  query?: string;
  snippets?: SearchSnippet[];
  chunkMatches?: SearchResultEntity["searchChunkMatches"];
  shouldResolveImages?: boolean;
  viewMode?: ResultCardViewMode;
  searchResultDateFormat?: SearchResultDateFormatConfig;
  isCompact?: boolean;
  bgModules?: ExtUIContextType["bgModules"];
  runtimeConfig: ContentTypeRenderParams["runtimeConfig"];
} & ShrinkableTextBodyRenderProps) => {
  const matchDescriptions = renderMatchSnippetDescriptions({
    snippets,
    query,
    chunkMatches,
    shouldShrink: isCompact,
  });
  const authorName =
    entity.author_name?.trim() || entity.author_handle?.trim() || "LinkedIn";
  const authorHandle = entity.author_handle?.trim();
  const publishedAt =
    typeof entity.published_at === "number" &&
    Number.isFinite(entity.published_at)
      ? entity.published_at
      : undefined;
  const formattedPublishedDate =
    publishedAt != null
      ? formatSearchResultDate(publishedAt, searchResultDateFormat)
      : undefined;
  const storedAuthorAvatarUrl = getLinkedInStoredAuthorAvatarUrl(
    authorHandle,
    runtimeConfig,
  );
  const storedProfileAvatarUrl = getLinkedInPostProfileAvatarUrl(
    entity,
    runtimeConfig,
  );
  const authorImageUrls = [
    storedAuthorAvatarUrl,
    storedProfileAvatarUrl,
    entity.author_avatar_url,
  ].filter(
    (url, index, urls): url is string => !!url && urls.indexOf(url) === index,
  );
  return (
    <>
      <SocialAuthorHeader
        authorImageUrl={authorImageUrls[0]}
        authorImageFallbackUrl={authorImageUrls[1]}
        authorImageFallbackUrls={authorImageUrls.slice(2)}
        authorName={authorName}
        authorHandle={authorHandle}
        metadataParts={[authorHandle, formattedPublishedDate]}
        platformIcon="linkedin"
        showAvatarPlatformBadge={false}
        query={query}
        shouldResolveImages={shouldResolveImages}
        viewMode={viewMode}
        bgModules={bgModules}
      />
      <div className="result-card-text-section">
        {matchDescriptions ? (
          <div
            className={cn(
              "min-w-0",
              isTextBodyClamped === true &&
                collapsedTextLines != null &&
                "line-clamp-(--shrinkable-text-body-10) max-h-(--shrinkable-text-max-height) text-ellipsis",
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
        ) : entity.text ? (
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
            {
              <div
                className={cn(
                  "text-base text-muted-foreground block overflow-visible",
                  "wrap-anywhere break-words",
                  cn(isCompact === false && "block overflow-visible"),
                )}
                data-result-card-description="true"
              >
                {<PlainTextContent text={entity.text} query={query} />}
              </div>
            }
          </div>
        ) : null}
      </div>
    </>
  );
};
export const QuotedLinkedInPostCard = ({
  entity,
  query,
  shouldResolveImages,
  media,
  runtimeConfig,
  NestedResultCard,
  ...cardDataProps
}: {
  entity: LinkedInContentEntity;
  query: string;
  shouldResolveImages?: boolean;
  media: React.ReactNode;
  runtimeConfig: ContentTypeRenderParams["runtimeConfig"];
  NestedResultCard: ContentTypeRenderParams["NestedResultCard"];
} & ContentTypeRenderParams["cardDataProps"]) => {
  const expansionLogic = useContext(QuotedTweetExpansionContext);
  const { shouldExpandQuotedTweet } = useLogicState(expansionLogic);
  return (
    <div data-testid="linkedin-quoted-post-card">
      <NestedResultCard
        key={shouldExpandQuotedTweet ? "expanded" : "collapsed"}
        {...cardDataProps}
        entity={entity as SearchResultEntity}
        onClick={STABLE_LINKEDIN_QUOTE_NOOP}
        disableActions
        hideMetadataFooter
        alignContentToStart
        disableClickToExpand
        disableExpandControls
        forceExpanded={shouldExpandQuotedTweet}
        forceShrinkable
        shrinkMode="text-body"
        collapsedTextLines={SHRUNK_TEXT_LINES_WITH_MEDIA}
        shrinkMeasurementKey={[
          entity.id,
          "quoted-linkedin",
          entity.updated_at ?? "",
          query.trim(),
        ].join("|")}
        media={shouldExpandQuotedTweet ? media : null}
      >
        {({
          isCompact,
          textBodyRef,
          isTextBodyClamped,
          collapsedTextLines,
        }) => (
          <LinkedInContent
            entity={entity}
            query={query}
            shouldResolveImages={shouldResolveImages}
            isCompact={isCompact}
            bgModules={cardDataProps.bgModules}
            searchResultDateFormat={cardDataProps.searchResultDateFormat}
            textBodyRef={textBodyRef}
            isTextBodyClamped={isTextBodyClamped}
            collapsedTextLines={collapsedTextLines}
            runtimeConfig={runtimeConfig}
          />
        )}
      </NestedResultCard>
    </div>
  );
};

import { Badge } from "@/features/core/ui/coss/badge";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { formatSecondsToHHMMSS } from "@app/common/features/core/utils/format-time";
import { extractSnippetsFromChunkMatches } from "../../../utils/search-snippets";
import { SearchResultEntity } from "../../search-container/logic";
import { SearchSnippet } from "../../search-container/search-logic-types";
import { HighlightedText } from "../utils.tsx";

export const MAX_VISIBLE_MATCH_SNIPPETS = 3;
export const mergeSnippetTimestampsFromChunkMatches = (params: {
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
export const renderMatchSnippetDescriptions = (params: {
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
          params.shouldShrink &&
            index === 0 &&
            cn(
              "max-h-50",
              "overflow-hidden",
              "after:absolute",
              "after:inset-x-0",
              "after:bottom-0",
              "after:h-7.5",
              "after:pointer-events-none",
            ),
          (params.clampRowsToOneLine ? 1 : undefined) != null &&
            cn(
              "flex",
              "items-center",
              "gap-2",
              "overflow-hidden",
              "text-ellipsis",
              "whitespace-nowrap",
            ),
          "not-last:mb-3",
        )}
      >
        {isTimestampSearchSnippet(snippet) ? (
          <Badge className="mb-2">
            {formatSecondsToHHMMSS(snippet.offset)}
          </Badge>
        ) : null}
        <span
          className={cn(
            "whitespace-pre-line wrap-anywhere break-words",
            params.clampRowsToOneLine &&
              "block min-w-0 overflow-hidden text-ellipsis whitespace-nowrap",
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
export const isTimestampSearchSnippet = (
  snippet: SearchSnippet,
): snippet is {
  text: string;
  offset: number;
} => typeof snippet !== "string";

import type { SearchResultEntity } from "../types";
import type { SearchSnippet } from "../ui/search-container/search-logic-types";
import {
  extractSnippetsFromChunkMatches,
  extractSnippetsFromText,
} from "./search-snippets";

export function computeSearchResultSnippets(
  result: SearchResultEntity,
  query: string,
): SearchSnippet[] | undefined {
  const chunkMatchSnippets = extractSnippetsFromChunkMatches(
    result.searchChunkMatches,
  );

  if (
    result.type === "youtube" ||
    result.type === "youtubeShorts" ||
    result.type === "tiktok" ||
    result.type === "rumble" ||
    result.type === "web" ||
    result.type === "substack" ||
    result.type === "pdf"
  ) {
    if (chunkMatchSnippets.length > 0) {
      return chunkMatchSnippets;
    }
    return undefined;
  }

  if (
    result.type === "facebook" ||
    result.type === "instagram" ||
    result.type === "instagramProfile" ||
    result.type === "twitter" ||
    result.type === "twitterProfile" ||
    result.type === "youtubeChannel" ||
    result.type === "rumbleChannel" ||
    result.type === "subreddit" ||
    result.type === "reddit" ||
    result.type === "linkedin"
  ) {
    if (
      result.type === "twitterProfile" ||
      result.type === "instagramProfile" ||
      result.type === "subreddit" ||
      result.type === "youtubeChannel" ||
      result.type === "rumbleChannel"
    ) {
      return chunkMatchSnippets.length > 0
        ? chunkMatchSnippets
        : extractSnippetsFromText(result.description || "", query);
    }
    if (result.type === "instagram") {
      return chunkMatchSnippets.length > 0
        ? chunkMatchSnippets
        : extractSnippetsFromText(result.caption || "", query);
    }
    return chunkMatchSnippets.length > 0
      ? chunkMatchSnippets
      : extractSnippetsFromText(result.text || "", query);
  }

  return undefined;
}

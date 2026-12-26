import { extractSubredditEmbedText } from "../../extractors/types/subreddit";
import { indexCanonicalContent } from "../shared/handler-utils";
import type { IndexingHandler } from "../shared/types";

export const indexSubredditContent: IndexingHandler = (context) =>
  indexCanonicalContent(context, {
    fallbackEmbedText: extractSubredditEmbedText(context.contentRow),
    embeddingErrorLabel: "Subreddit embedding error:",
  });

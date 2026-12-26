import { Effect } from "effect";
import { extractRedditEmbedText } from "../../extractors/types/reddit";
import { indexCanonicalContent } from "../shared/handler-utils";
import { linkAuthorTitle } from "../shared/link-author-title";
import type { IndexingHandler } from "../shared/types";

function getSubredditExternalId(value: unknown): string | null {
  const name = typeof value === "string" ? value.trim().toLowerCase() : "";
  return name ? `subreddit:${name}` : null;
}

export const indexRedditContent: IndexingHandler = (context) =>
  indexCanonicalContent(context, {
    fallbackEmbedText: extractRedditEmbedText(context.contentRow),
    embeddingErrorLabel: "Reddit embedding error:",
  }).pipe(
    Effect.tap(() =>
      linkAuthorTitle(context, {
        type: "subreddit",
        externalId: getSubredditExternalId(context.contentRow.subreddit_name),
        titleFields: ["title"],
        waitForIndexing: false,
      }),
    ),
  );

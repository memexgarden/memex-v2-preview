import { Effect } from "effect";
import { extractLinkedInEmbedText } from "../../extractors/types/linkedin";
import { indexCanonicalContent } from "../shared/handler-utils";
import { linkAuthorTitle } from "../shared/link-author-title";
import type { IndexingHandler } from "../shared/types";

function getProfileExternalId(
  row: Record<string, unknown>,
): string | undefined {
  const id = [row.author_url, row.author_id, row.author_handle].find(
    (value): value is string => typeof value === "string",
  );
  return id?.trim().toLowerCase();
}

export const indexLinkedInContent: IndexingHandler = (context) =>
  indexCanonicalContent(context, {
    fallbackEmbedText: extractLinkedInEmbedText(context.contentRow),
    embeddingErrorLabel: "LinkedIn embedding error:",
  }).pipe(
    Effect.tap(() =>
      linkAuthorTitle(context, {
        type: "linkedinProfile",
        externalId: getProfileExternalId(context.contentRow),
        titleFields: ["author_name", "title"],
        waitForIndexing: true,
      }),
    ),
  );

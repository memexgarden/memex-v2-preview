import { Effect } from "effect";
import { normalizeTwitterHandle } from "@app/common/features/social-media/utils/normalize-twitter-handle";
import { extractTwitterEmbedText } from "../../extractors/types/twitter";
import { indexCanonicalContent } from "../shared/handler-utils";
import { linkAuthorTitle } from "../shared/link-author-title";
import type { IndexingHandler } from "../shared/types";

function getHandle(value: unknown): string | null {
  return normalizeTwitterHandle(typeof value === "string" ? value : null);
}

export const indexTwitterContent: IndexingHandler = (context) =>
  indexCanonicalContent(context, {
    fallbackEmbedText: extractTwitterEmbedText(context.contentRow),
    embeddingErrorLabel: "Twitter embedding error:",
  }).pipe(
    Effect.tap(() =>
      linkAuthorTitle(context, {
        type: "twitterProfile",
        externalId: getHandle(context.contentRow.author_handle),
        titleFields: ["author_name"],
        waitForIndexing: true,
      }),
    ),
  );

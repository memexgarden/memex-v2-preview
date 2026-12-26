import { Effect } from "effect";
import { getRumbleChannelExternalIdFromUrl } from "@app/common/features/social-media/utils/rumble-url";
import {
  extractRumbleChannelEmbedText,
  extractRumbleEmbedText,
} from "../../extractors/types/rumble";
import { indexCanonicalContent } from "../shared/handler-utils";
import { linkAuthorTitle } from "../shared/link-author-title";
import type { IndexingHandler } from "../shared/types";

function getChannelExternalId(url: unknown): string | undefined {
  return getRumbleChannelExternalIdFromUrl(
    typeof url === "string" ? url : undefined,
  );
}

export const indexRumbleContent: IndexingHandler = (context) =>
  indexCanonicalContent(context, {
    fallbackEmbedText: extractRumbleEmbedText(context.contentRow),
    embeddingErrorLabel: "Rumble embedding error:",
  }).pipe(
    Effect.tap(() =>
      linkAuthorTitle(context, {
        type: "rumbleChannel",
        externalId: getChannelExternalId(context.contentRow.author_url),
        titleFields: ["title"],
        waitForIndexing: true,
      }),
    ),
  );

export const indexRumbleChannelContent: IndexingHandler = (context) =>
  indexCanonicalContent(context, {
    fallbackEmbedText: extractRumbleChannelEmbedText(context.contentRow),
    embeddingErrorLabel: "Rumble channel embedding error:",
  });

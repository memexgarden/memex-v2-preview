import { extractYoutubeChannelEmbedText } from "../../extractors/types/youtube-channel";
import { indexCanonicalContent } from "../shared/handler-utils";
import type { IndexingHandler } from "../shared/types";

export const indexYoutubeChannelContent: IndexingHandler = (context) =>
  indexCanonicalContent(context, {
    fallbackEmbedText: extractYoutubeChannelEmbedText(context.contentRow),
    embeddingErrorLabel: "YouTube channel embedding error:",
  });

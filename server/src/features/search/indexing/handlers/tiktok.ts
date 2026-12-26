import { extractTiktokEmbedText } from "../../extractors/types/tiktok";
import { indexCanonicalContent } from "../shared/handler-utils";
import type { IndexingHandler } from "../shared/types";

export const indexTiktokContent: IndexingHandler = (context) =>
  indexCanonicalContent(context, {
    fallbackEmbedText: extractTiktokEmbedText(context.contentRow),
    embeddingErrorLabel: "TikTok embedding error:",
  });
